import 'fake-indexeddb/auto';
import { NEVER, RUNNABLE } from '@shared/jobs/types';
import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { type ItemUpdate, openStore } from '@/background/store';

/**
 * Every order of the events that can meet one running step — a Cloudflare save, a Google sign-out, a
 * sign-in — while its lease is live or after it ran out, then its late result of each shape, then the
 * user fixing what is left. Three invariants hold in every case (§8, FR-AUTH-5):
 * 1. signed out at the end → the item is not runnable;
 * 2. signed in and the cause fixed → the item is runnable and due (never left at NEVER);
 * 3. a retry time the step returned is never lost.
 */

type Event = 'cfSave' | 'signOut' | 'signIn';
type Shape = 'blocked_cf' | 'working' | 'retry' | 'blocked_google' | 'done';

const T0 = 1_000_000;
const LEASE = 120_000;
const RETRY = T0 + 10 * LEASE;
const END = T0 + 3 * LEASE;
const A = { google: { sub: 's1', email: 'a@x.com' } };

const UPDATES: Record<Shape, ItemUpdate> = {
  // The engine's own shapes (engine.ts outcome): a block carries NEVER.
  blocked_cf: { status: 'blocked_cf', nextAttemptAt: NEVER },
  working: { status: 'working', step: 'verify' },
  retry: { attempt: 1, nextAttemptAt: RETRY },
  blocked_google: { status: 'blocked_google', nextAttemptAt: NEVER },
  done: { status: 'done' },
};

/** Every ordering of every subset of `events` (the empty one too). */
function orders(events: readonly Event[]): Event[][] {
  const out: Event[][] = [[]];
  for (const e of events) for (const rest of orders(events.filter((x) => x !== e))) out.push([e, ...rest]);
  return out;
}

/** What the user does after the result: fix things, or sign out first (an item already blocked waits too). */
const ENDINGS: Event[][] = [
  [],
  ['cfSave'],
  ['signIn'],
  ['signIn', 'cfSave'],
  ['cfSave', 'signIn'],
  ['signOut'],
  ['signOut', 'cfSave'],
  ['signOut', 'cfSave', 'signIn'],
  ['signOut', 'signIn', 'cfSave'],
];

interface Case {
  before: { event: Event; live: boolean }[];
  shape: Shape;
  after: Event[];
}

function cases(): Case[] {
  const all: Case[] = [];
  for (const order of orders(['cfSave', 'signOut', 'signIn']))
    for (let split = 0; split <= order.length; split++)
      for (const shape of Object.keys(UPDATES) as Shape[])
        for (const after of ENDINGS)
          all.push({ before: order.map((event, i) => ({ event, live: i < split })), shape, after });
  return all;
}

const name = (c: Case) =>
  `${c.before.map((b) => `${b.event}${b.live ? '(live)' : '(late)'}`).join(' ') || '-'} → ${c.shape} → ${c.after.join(' ') || '-'}`;

describe('marks of a running step: every order of events keeps the invariants', () => {
  it('holds for all cases', async () => {
    expect(cases()).toHaveLength(2205); // 49 event sequences × 5 result shapes × 9 endings
    const broken: string[] = [];
    for (const c of cases()) {
      const store = await openStore(new IDBFactory());
      try {
        const job = await store.createJob('domains', ['a.com'], A, T0);
        const [item] = await store.getItems(job.id);
        if (!item) throw new Error('no item');
        const lease = await store.claim(item.id, T0, LEASE);
        if (!lease) throw new Error('not claimed');
        let signedIn = true;
        let cfFixed = false;
        // A sign-in releases the late blocked_google: during the lease, after it ran out (the mark names the
        // lease, live or not), or after the commit.
        let releasedGoogle = false;
        const apply = async (event: Event, at: number) => {
          if (event === 'cfSave') {
            await store.unblock('blocked_cf', at);
            cfFixed = true;
          } else if (event === 'signOut') {
            await store.blockGoogle('s1', at);
            signedIn = false;
          } else {
            await store.unblock('blocked_google', at, 's1');
            signedIn = true;
            releasedGoogle = true;
          }
        };
        let k = 0;
        for (const { event, live } of c.before) await apply(event, (live ? T0 + 1_000 : T0 + LEASE + 1_000) + k++);
        await store.commit(item.id, lease, UPDATES[c.shape], T0 + 2 * LEASE);
        // After the result, at every step: signed out → not runnable (FR-AUTH-5), whatever else is fixed.
        for (const event of c.after) {
          await apply(event, T0 + 2 * LEASE + 1_000 + k++);
          const now = await store.getItem(item.id);
          if (!signedIn && now && RUNNABLE.has(now.status))
            broken.push(`${name(c)}: runnable while signed out after ${event}`);
        }

        const got = await store.getItem(item.id);
        if (!got) throw new Error('item gone');
        const runnable = RUNNABLE.has(got.status);
        const due = runnable && got.nextAttemptAt <= END;
        const fail = (why: string) => broken.push(`${name(c)}: ${why} (status ${got.status}, at ${got.nextAttemptAt})`);

        if (runnable && got.nextAttemptAt === NEVER) fail('runnable at NEVER');
        if (!signedIn) {
          if (runnable) fail('runnable while signed out');
          continue;
        }
        if (c.shape === 'done') {
          if (got.status !== 'done') fail('result lost');
        } else if (c.shape === 'retry') {
          if (!runnable || got.nextAttemptAt !== RETRY) fail('retry time lost');
        } else if (c.shape === 'working') {
          if (!due) fail('not due');
        } else if (c.shape === 'blocked_cf') {
          if (cfFixed && !due) fail('Cloudflare fixed, not due');
          if (!cfFixed && !(got.status === 'blocked_cf' || due)) fail('neither blocked_cf nor due');
        } else if (releasedGoogle && !due) fail('signed in again, not due');
        else if (!releasedGoogle && got.status !== 'blocked_google') fail('released with no sign-in');
      } finally {
        store.close();
      }
    }
    expect(broken).toEqual([]);
  }, 120_000);
});
