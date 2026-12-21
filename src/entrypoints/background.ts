import { t } from '@shared/i18n';
import { addNeeds, type Needs } from '@shared/jobs/attention';
import { type JobKind, jobCreateZone, jobDnsWait, jobSiteRecord, jobSwitchNs } from '@shared/jobs/types';
import { uninstallPage } from '@shared/links';
import {
  type AuthRequest,
  CONTENT_PREFIX,
  type Envelope,
  isAllowedSender,
  type PanelEvent,
  type PanelRequest,
  type VaultRequest,
} from '@shared/messaging';
import { publisherBuild } from '@shared/oauth';
import { type Area, loadSettings } from '@shared/settings';
import { type AuthApiDeps, connectionFor, serialAuth, zoneTargets } from '@/background/auth-api';
import { type ActionLike, indexingProgress, paintBadge, toolbarAction } from '@/background/badge';
import { ZoneResolver } from '@/background/cf-zones';
import { coalesce } from '@/background/coalesce';
import { domainStep, WAIT_LIMIT_MS } from '@/background/domain-steps';
import { Engine } from '@/background/engine';
import { findList } from '@/background/find';
import { handleContent, IndexingSessions } from '@/background/indexing-session';
import { handleJobs, type JobsApiDeps, summarize } from '@/background/jobs-api';
import { NamecheapDomains } from '@/background/nc-domains';
import { propertyLabel, reminderId, reminderTarget, remindQuota } from '@/background/quota-reminder';
import { jobConsole, sitemapStep } from '@/background/sitemap-steps';
import { openStore, StorageFullError } from '@/background/store';
import { Validations } from '@/background/validation';
import { memoryHold, sessionHold, Vault } from '@/background/vault';
import { openWelcomeOnce, WELCOME_PATH } from '@/background/welcome';
import { CloudflareClient } from '@/providers/cloudflare/client';
import { CloudflareConnections } from '@/providers/cloudflare/connections';
import { GoogleAccounts } from '@/providers/google/api/auth';
import { searchConsoles } from '@/providers/google/api/search-console';
import { siteVerifications } from '@/providers/google/api/site-verification';
import { NAMECHEAP_ORIGIN, NamecheapClient } from '@/providers/namecheap/client';
import { NamecheapConnections } from '@/providers/namecheap/connections';

// Firefox-only API, absent from WXT's Chromium-based `browser` typings.
type FirefoxSidebar = { sidebarAction: { toggle(): Promise<void> } };
// storage.local.setAccessLevel exists in Chromium, not in Firefox (U-17). It is hardening only: secrets
// never live in storage.local (ADR-0003), they live in the extension's IndexedDB.
type AccessLevelArea = { setAccessLevel?: (o: { accessLevel: 'TRUSTED_CONTEXTS' }) => Promise<void> };

const PULSE = 'pulse';
const STORAGE_FULL_KEY = 'storageFull';
/** Non-secret setting (FR-SET-1); the client secret, if any, lives in IndexedDB. */
const CLIENT_ID_KEY = 'googleClientId';

/** Panels may be closed — a broadcast with no listener is not an error. */
function notify(event: PanelEvent): void {
  browser.runtime.sendMessage(event).catch(() => {});
}

function logError(where: string): (e: unknown) => void {
  return (e) => console.error(`[webmaster-tools] ${where}:`, e);
}

async function start() {
  const store = await openStore();
  let storageFull = Boolean((await browser.storage.local.get(STORAGE_FULL_KEY))[STORAGE_FULL_KEY]);

  /**
   * §8: the toolbar badge — indexing that goes, else what waits for the user; recounted from the jobs after
   * each change, indexing session events included (at most once a second), and at every start of the
   * background (a badge does not outlive the browser).
   */
  const badge = coalesce(() => {
    summarize(store)
      .then((jobs) => {
        const action = toolbarAction(browser as unknown as { action?: ActionLike; browserAction?: ActionLike });
        if (!action) return;
        const needs = jobs.reduce<Needs>((sum, j) => addNeeds(sum, j.needs), {});
        const indexing = jobs.map(indexingProgress).filter((p) => p !== null);
        return paintBadge(action, needs, storageFull, t, indexing);
      })
      .catch(logError('badge'));
  }, 1000);

  /** FR-JOB-6: one place that stops everything when a write hits the quota. */
  const markStorageFull = async () => {
    storageFull = true;
    engine.halt();
    // Under a shared quota this write may fail too (U-18); the flag then lives in memory, and after a
    // restart the first claim fails again before any external call.
    await browser.storage.local.set({ [STORAGE_FULL_KEY]: true }).catch(() => {});
    notify({ type: 'STORAGE_FULL' });
    badge();
  };

  const google = new GoogleAccounts({
    secrets: store.secrets,
    clientId: async () => ((await browser.storage.local.get(CLIENT_ID_KEY))[CLIENT_ID_KEY] as string) || undefined,
    // FR-AUTH-1b: by the build target, never by the browser it is installed in.
    publisher: publisherBuild(import.meta.env.BROWSER, browser.identity.getRedirectURL()),
    // FR-AUTH-4: a dead token parks all of that account's jobs at once, not item by item.
    // Nothing else may write after it (a SITES_LIST call): a quota error here halts the engine too.
    onLost: (sub) =>
      void authRequest.lost(sub).catch(async (e) => {
        if (e instanceof StorageFullError) await markStorageFull();
        else logError('google lost')(e);
      }),
  });
  // ADR-0004: the single-account login has no account id; the user signs in again.
  google.dropLegacy().catch(logError('cleanup'));
  const sc = searchConsoles(google);
  const sv = siteVerifications(google);
  const getJob = (id: string) => store.getJob(id);
  const scFor = jobConsole(getJob, sc);

  const cf = new CloudflareClient();
  const cfConnections = new CloudflareConnections(store.secrets);
  const zones = new ZoneResolver(cfConnections, cf);
  // ADR-0016: Namecheap only through its optional host, checked before every call.
  const nc = new NamecheapClient(() => browser.permissions.contains({ origins: [NAMECHEAP_ORIGIN] }));
  const ncConnections = new NamecheapConnections(store.secrets);
  const ncDomains = new NamecheapDomains(ncConnections, nc);

  // Step handlers per job kind (indexing works through the GSC page, not here).
  const handlers = {
    sitemaps: sitemapStep(scFor, Date.now),
    domains: domainStep({
      google: jobConsole(getJob, (sub) => ({ sub, sv: sv(sub), sc: sc(sub) })),
      zones,
      cf,
      connections: cfConnections,
      stamps: store.secrets,
      now: Date.now,
      waitLimit: async (item) => {
        const job = await store.getJob(item.jobId);
        return (job && jobDnsWait(job)) ?? WAIT_LIMIT_MS;
      },
      createTarget: async (item) => {
        const job = await store.getJob(item.jobId);
        return (job && jobCreateZone(job)) ?? null;
      },
      siteRecord: async (item) => {
        const job = await store.getJob(item.jobId);
        return (job && jobSiteRecord(job)) ?? null;
      },
      connectionFor: (accountId) => connectionFor({ cf, cfConnections }, accountId),
      namecheap: {
        switchNs: async (item) => {
          const job = await store.getJob(item.jobId);
          return !!job && jobSwitchNs(job);
        },
        find: (domain) => ncDomains.find(domain),
        client: nc,
      },
    }),
  };
  // The panel learns about each finished step (§8), at most about once a second: a tick may run
  // many quick steps back to back.
  const stepDone = coalesce(() => notify({ type: 'JOBS_CHANGED' }), 1000);
  const engine = new Engine(store, handlers, {
    halted: storageFull,
    onStorageFull: markStorageFull,
    onStep: () => {
      stepDone();
      badge();
    },
  });
  const tick = () => engine.tick().catch(logError('tick'));

  const deps: JobsApiDeps = {
    store,
    now: Date.now,
    // Indexing has no engine steps: the GSC tab drives it (ADR-0008/0009).
    creatable: new Set([...(Object.keys(handlers) as JobKind[]), 'indexing']),
    listSites: (account) => sc(account).listSites(),
    googleAccount: async (account) => {
      const a = await google.get(account);
      return a?.signedIn ? { sub: a.sub, email: a.email } : undefined;
    },
    resolveZone: (domain) => zones.resolve(domain),
    zoneTargets: () => zoneTargets({ cf, cfConnections }),
    registrars: () => ncDomains.listings(),
    hasRegistrar: async () => (await ncConnections.list()).length > 0,
    find: (refresh) => {
      if (refresh) {
        zones.forget();
        ncDomains.forget();
      }
      return findList(
        () => zones.listings(),
        () => ncDomains.listings(),
      );
    },
    settings: () => loadSettings(browser.storage.local as unknown as Parameters<typeof loadSettings>[0]),
    storageFull: () => storageFull,
    changed: () => {
      void tick();
      notify({ type: 'JOBS_CHANGED' });
      badge();
    },
    freed: async () => {
      if (!storageFull) return;
      // Flip the state only after the persisted flag is gone; if removing fails, stay halted and let
      // the next delete try again.
      await browser.storage.local.remove(STORAGE_FULL_KEY);
      storageFull = false;
      engine.resume();
      badge();
    },
  };

  // ADR-0004: tokens moved from storage.session to IndexedDB; the old profile key is an orphan.
  browser.storage.local.remove('cloudflareProfile').catch(logError('cleanup'));
  // FR-VAULT, ADR-0017 p. 4: the unlocked key in the session area (TRUSTED_CONTEXTS — Chromium's
  // default, set again here); Firefox MV2 keeps it in memory.
  const sessionArea = import.meta.env.FIREFOX ? undefined : browser.storage.session;
  (sessionArea as AccessLevelArea | undefined)
    ?.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' })
    .catch(logError('setAccessLevel'));
  const vault = new Vault({
    secrets: store.secrets,
    hold: sessionArea ? sessionHold(sessionArea as Parameters<typeof sessionHold>[0]) : memoryHold(),
    now: Date.now,
  });
  const authDeps: AuthApiDeps = {
    vault,
    google,
    cf,
    cfConnections,
    cfChanged: () => zones.forget(),
    nc,
    ncConnections,
    ncChanged: () => ncDomains.forget(),
    store,
    now: Date.now,
    setClientId: (clientId) =>
      clientId ? browser.storage.local.set({ [CLIENT_ID_KEY]: clientId }) : browser.storage.local.remove(CLIENT_ID_KEY),
    changed: deps.changed,
    settings: browser.storage.local as unknown as Area,
  };

  const authRequest = serialAuth(authDeps);

  // ADR-0008: the indexing session of the GSC tab (the background half of FR-IDX-5…10).
  const sessions = new IndexingSessions(store, Date.now, deps.changed, () => storageFull);
  /** A quota error of a session event outside any request (pulse, closed tab) stops everything too (FR-JOB-6). */
  const quotaGuard = (p: Promise<void>) =>
    p.catch(async (e: unknown) => {
      if (e instanceof StorageFullError) await markStorageFull();
      else throw e;
    });
  // ADR-0010: the "Validate fix" step at the end of a job with a reason — swept and closed with the tab too.
  const validations = new Validations(store, Date.now, deps.changed, () => storageFull);
  // Both transactions are queued at once (Codex 01a2713c): a result sent after the tab closed is queued
  // after them, never between the two.
  const both = (a: Promise<void>, b: Promise<void>) => quotaGuard(Promise.all([a, b]).then(() => {}));
  const sweepSessions = () => both(sessions.sweep(), validations.sweep());
  const tabClosed = (tabId: number) => both(sessions.tabClosed(tabId), validations.tabClosed(tabId));

  /**
   * Routes a request; quota errors from any of them stop the engine (FR-JOB-6). `tabId`: the sender's
   * tab — content-script messages are refused without one.
   */
  const handle = async (msg: PanelRequest, tabId?: number): Promise<unknown> => {
    try {
      if (msg.type.startsWith(CONTENT_PREFIX)) {
        if (tabId === undefined) throw new Error('Not from a tab');
        return await handleContent(sessions, validations, msg, tabId, async () => {
          const s = await deps.settings();
          return { pauseMinSec: s.indexPauseMinSec, pauseMaxSec: s.indexPauseMaxSec };
        });
      }
      // FR-VAULT: no badge to recount, nothing the jobs see.
      if (msg.type.startsWith('VAULT_')) return await vault.handle(msg as VaultRequest);
      try {
        return msg.type.startsWith('AUTH_') ? await authRequest(msg as AuthRequest) : await handleJobs(msg, deps);
      } finally {
        // §8: every panel request may have changed what waits for the user — recounted (coalesced).
        badge();
      }
    } catch (e) {
      if (e instanceof StorageFullError) await markStorageFull();
      throw e;
    }
  };

  /** FR-IDX-8a: the quota reminder, on the pulse, only while the user has granted `notifications`. */
  const remind = () =>
    storageFull
      ? Promise.resolve()
      : remindQuota({
          granted: () => browser.permissions.contains({ permissions: ['notifications'] }),
          listJobs: () => store.listJobs(),
          getItems: (id) => store.getItems(id),
          area: browser.storage.local as unknown as Area,
          now: Date.now,
          show: async (r) => {
            await browser.notifications.create(reminderId(r), {
              type: 'basic',
              iconUrl: browser.runtime.getURL('/icons/icon-128.png'),
              title: t('quotaReminderTitle'),
              message: t('quotaReminderBody', propertyLabel(r.property), String(r.left)),
            });
          },
        });

  void tick();
  badge();
  return { engine, handle, tick, sweepSessions, tabClosed, remind, vault };
}

type Runtime = Awaited<ReturnType<typeof start>>;
let ready: Promise<Runtime> | null = null;

/** Starts once; a failed start is retried on the next event instead of poisoning the worker. */
function getReady(): Promise<Runtime> {
  ready ??= start().catch((e) => {
    ready = null;
    throw e;
  });
  return ready;
}

async function ensurePulse(): Promise<void> {
  if (!(await browser.alarms.get(PULSE))) await browser.alarms.create(PULSE, { periodInMinutes: 1 });
}

export default defineBackground(() => {
  // Registered first: nothing below may cost the welcome page (§8).
  browser.runtime.onInstalled.addListener(({ reason }) => {
    openWelcomeOnce(reason, {
      area: browser.storage.local as unknown as Area,
      open: () => browser.tabs.create({ url: browser.runtime.getURL(WELCOME_PATH) }),
    }).catch(logError('welcome'));
  });

  // Toolbar button opens the UI directly: side panel on Chromium, sidebar on Firefox.
  if (import.meta.env.FIREFOX) {
    // Firefox builds MV2: the toolbar button is browserAction there.
    (browser.action ?? browser.browserAction).onClicked.addListener(() => {
      void (browser as unknown as FirefoxSidebar).sidebarAction.toggle();
    });
  } else {
    void browser.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  }

  // §8: the page the browser opens when the extension is removed — set on every start, so that installs
  // from before it and a changed browser language get it too.
  browser.runtime.setUninstallURL(uninstallPage(browser.i18n.getUILanguage())).catch(logError('uninstall URL'));

  (browser.storage.local as AccessLevelArea)
    .setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' })
    .catch(logError('setAccessLevel'));

  // The pulse does not depend on the database opening.
  ensurePulse().catch(logError('alarms'));
  getReady().catch(logError('start'));

  // Listeners are registered synchronously so a wake-up event is not lost.
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name !== PULSE) return;
    getReady().then(({ tick, sweepSessions, remind, vault }) => {
      void tick();
      // FR-VAULT-2: auto-lock, also when no panel asks.
      vault.sweep().catch(logError('vault'));
      // FR-IDX-9a: an abandoned indexing session breaks (ADR-0008).
      sweepSessions().catch(logError('indexing session'));
      remind().catch(logError('quota reminder'));
    }, logError('start'));
  });

  // FR-IDX-8a: a reminder's click opens its property in Search Console. `notifications` exists only with
  // the optional permission, so the listener is added again when the user grants it.
  const reminderClicked = (id: string) => {
    const url = reminderTarget(id);
    if (!url) return;
    browser.tabs.create({ url }).catch(logError('quota reminder'));
    browser.notifications.clear(id).catch(logError('quota reminder'));
  };
  const listenReminders = () => {
    const api = browser.notifications;
    if (api && !api.onClicked.hasListener(reminderClicked)) api.onClicked.addListener(reminderClicked);
  };
  listenReminders();
  browser.permissions.onAdded.addListener(listenReminders);

  // FR-IDX-9: the indexing tab was closed. Needs no `tabs` permission (only the id is read).
  browser.tabs.onRemoved.addListener((tabId) => {
    getReady()
      .then(({ tabClosed }) => tabClosed(tabId), logError('start'))
      .catch(logError('indexing session'));
  });

  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const type = (message as { type?: unknown } | null)?.type;
    if (!isAllowedSender(sender, type, browser.runtime.id, browser.runtime.getURL(''))) return false;
    getReady()
      .then((rt) => rt.handle(message as PanelRequest, sender.tab?.id))
      .then((data) => sendResponse({ data } satisfies Envelope<unknown>))
      .catch((e: unknown) => sendResponse({ error: e instanceof Error ? e.message : String(e) }));
    return true; // async response
  });
});
