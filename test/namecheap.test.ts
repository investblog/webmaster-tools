import { LIMITS, RateLimitedError, RateLimiter } from '@shared/rate';
import { describe, expect, it, vi } from 'vitest';
import { previewDomains } from '@/background/domain-steps';
import { TransientError } from '@/background/errors';
import { NamecheapDomains } from '@/background/nc-domains';
import {
  NamecheapClient,
  NamecheapError,
  readAnswer,
  refusal,
  sameNameservers,
  splitDomain,
} from '@/providers/namecheap/client';
import type { NcConnection } from '@/providers/namecheap/connections';

const CRED = { user: 'NcUser', key: 'k3y-s3cret', clientIp: '203.0.113.7' };
const ok = (inner: string) =>
  `<?xml version="1.0" encoding="utf-8"?><ApiResponse Status="OK" xmlns="http://api.namecheap.com/xml.response"><Errors /><CommandResponse>${inner}</CommandResponse></ApiResponse>`;
const err = (code: string, text: string) =>
  `<ApiResponse Status="ERROR"><Errors><Error Number="${code}">${text}</Error></Errors></ApiResponse>`;

/** A fetch that answers each POST with the next body and records what was sent. */
function fake(...bodies: string[]) {
  const sent: { url: string; body: URLSearchParams; method?: string }[] = [];
  const f = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    sent.push({ url: String(input), body: new URLSearchParams(String(init?.body ?? '')), method: init?.method });
    return new Response(bodies.shift() ?? '');
  }) as unknown as typeof fetch;
  return { f, sent };
}

describe('Namecheap answers (ADR-0016)', () => {
  it('OK gives the body; ERROR gives its first error, entities decoded; anything else is unknown', () => {
    expect(readAnswer(ok('<X/>'))).toContain('<X/>');
    const e = (() => {
      try {
        readAnswer(err('1011150', 'Parameter RequestIP is invalid &amp; locked'));
      } catch (x) {
        return x as NamecheapError;
      }
    })();
    expect(e).toBeInstanceOf(NamecheapError);
    expect([e?.code, e?.text]).toEqual(['1011150', 'Parameter RequestIP is invalid & locked']);
    expect(e && refusal(e)).toBe('ip');
    expect(() => readAnswer('<html>Just a moment...</html>')).toThrow('Namecheap unknown');
  });

  it('SLD is the first label, TLD the rest; nameservers compare as a set', () => {
    expect(splitDomain('Example.co.uk')).toEqual({ SLD: 'example', TLD: 'co.uk' });
    expect(splitDomain('xn--e1afmkfd.xn--p1ai')).toEqual({ SLD: 'xn--e1afmkfd', TLD: 'xn--p1ai' });
    expect(() => splitDomain('localhost')).toThrow();
    expect(sameNameservers(['A.ns.x.', 'b.ns.x'], ['b.ns.x', 'a.ns.x'])).toBe(true);
    expect(sameNameservers(['a.ns.x'], ['a.ns.x', 'b.ns.x'])).toBe(false);
  });
});

describe('NamecheapClient', () => {
  it('a form POST with the key in the body only; ClientIp as saved', async () => {
    const { f, sent } = fake(
      ok(
        '<DomainDNSGetListResult Domain="a.com" IsUsingOurDNS="false"><Nameserver>x.ns</Nameserver><Nameserver>y.ns</Nameserver></DomainDNSGetListResult>',
      ),
    );
    const c = new NamecheapClient(async () => true, f);
    expect(await c.nameservers(CRED, 'a.com')).toEqual({ namecheapDns: false, nameservers: ['x.ns', 'y.ns'] });
    expect(sent[0]?.url).toBe('https://api.namecheap.com/xml.response');
    expect(sent[0]?.url).not.toContain('k3y');
    expect(sent[0]?.method).toBe('POST');
    expect(Object.fromEntries(sent[0]?.body ?? [])).toEqual({
      ApiUser: 'NcUser',
      ApiKey: 'k3y-s3cret',
      UserName: 'NcUser',
      ClientIp: '203.0.113.7',
      Command: 'namecheap.domains.dns.getList',
      SLD: 'a',
      TLD: 'com',
    });
  });

  it('setCustom: the pair joined by commas; not Updated="true" is a refusal', async () => {
    const { f, sent } = fake(
      ok('<DomainDNSSetCustomResult Domain="a.com" Updated="true" />'),
      ok('<DomainDNSSetCustomResult Domain="a.com" Updated="false" />'),
    );
    const c = new NamecheapClient(async () => true, f);
    await c.setNameservers(CRED, 'a.com', ['ada.ns.cloudflare.com', 'bob.ns.cloudflare.com']);
    expect(sent[0]?.body.get('Nameservers')).toBe('ada.ns.cloudflare.com,bob.ns.cloudflare.com');
    expect(sent[0]?.body.get('Command')).toBe('namecheap.domains.dns.setCustom');
    await expect(c.setNameservers(CRED, 'a.com', ['x', 'y'])).rejects.toThrow('not_updated');
  });

  it('lists every page of 100 until the total', async () => {
    const page = (names: string[], total: number) =>
      ok(
        `<DomainGetListResult>${names.map((n) => `<Domain ID="1" Name="${n}" />`).join('')}</DomainGetListResult><Paging><TotalItems>${total}</TotalItems></Paging>`,
      );
    const first = Array.from({ length: 100 }, (_, i) => `d${i}.com`);
    const { f, sent } = fake(page(first, 101), page(['Last.COM'], 101));
    const c = new NamecheapClient(async () => true, f);
    const all = await c.listDomains(CRED);
    expect(all).toHaveLength(101);
    expect(all.at(-1)).toBe('last.com');
    expect(sent.map((s) => [s.body.get('PageSize'), s.body.get('Page')])).toEqual([
      ['100', '1'],
      ['100', '2'],
    ]);
  });

  it('nothing is sent without the host; the key never in what is thrown; 5xx is transient', async () => {
    const { f, sent } = fake(err('5050900', 'echo k3y-s3cret'), 'oops');
    const off = new NamecheapClient(async () => false, f);
    await expect(off.domainsPage(CRED, 1)).rejects.toMatchObject({ code: 'no_access' });
    await expect(off.myIp()).rejects.toMatchObject({ code: 'no_access' });
    expect(sent).toEqual([]);
    const c = new NamecheapClient(async () => true, f);
    const e = await c.domainsPage(CRED, 1).catch((x: Error) => x);
    expect(String(e)).toContain('5050900');
    expect(String(e)).not.toContain('k3y-s3cret');
    const down = new NamecheapClient(
      async () => true,
      (async () => new Response('down k3y-s3cret', { status: 503 })) as typeof fetch,
    );
    const t = await down.domainsPage(CRED, 1).catch((x: Error) => x);
    expect(t).toBeInstanceOf(TransientError);
    expect(String(t)).not.toContain('k3y-s3cret');
  });

  it('myIp reads the trace of the same host; no IPv4 there → null', async () => {
    const answers = ['fl=1\nh=api.namecheap.com\nip=198.51.100.4\nts=1\n', 'ip=2001:db8::1\n'];
    const f = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe('https://api.namecheap.com/cdn-cgi/trace');
      return new Response(answers.shift() ?? '');
    }) as unknown as typeof fetch;
    const c = new NamecheapClient(async () => true, f);
    expect(await c.myIp()).toBe('198.51.100.4');
    expect(await c.myIp()).toBeNull();
  });
});

describe('the hourly window (NFR-LIM)', () => {
  it('Namecheap: 40 a minute, 600 an hour — a full hour defers past the 5 s sleep', async () => {
    let t = 0;
    const l = new RateLimiter(LIMITS.namecheap, () => t);
    for (let i = 0; i < 600; i++) {
      if (l.waitMs() > 0) t += l.waitMs();
      l.take();
    }
    expect(l.waitMs()).toBeGreaterThan(60_000);
    await expect(l.acquire()).rejects.toBeInstanceOf(RateLimitedError);
    t += 3_600_000;
    expect(l.waitMs()).toBe(0);
  });
});

describe('NamecheapDomains (FR-DOM-12)', () => {
  const conn = (id: string, label: string, addedAt: number): NcConnection => ({
    id,
    user: id,
    key: `key-${id}`,
    clientIp: '203.0.113.7',
    label,
    addedAt,
  });

  it('finds the account that has the domain; a refused list is named, read once in 10 minutes', async () => {
    let t = 0;
    const listDomains = vi.fn(async (c: { user: string }) => {
      if (c.user === 'bad') throw new NamecheapError('1011102', 'API Key is invalid');
      return ['a.com', 'b.com'];
    });
    const d = new NamecheapDomains(
      { list: async () => [conn('bad', 'Old', 1), conn('good', 'Reg', 2)] },
      { listDomains },
      () => t,
    );
    expect(await d.find('A.com')).toMatchObject({ found: { id: 'good' }, failed: [{ label: 'Old' }] });
    expect(await d.find('c.com')).toEqual({ failed: [{ label: 'Old', error: '1011102 API Key is invalid' }] });
    expect(listDomains).toHaveBeenCalledTimes(2);
    t += 10 * 60_000;
    await d.find('a.com');
    expect(listDomains).toHaveBeenCalledTimes(4);
    d.forget();
    await d.find('a.com');
    expect(listDomains).toHaveBeenCalledTimes(6);
  });

  it('a transient failure goes to the caller, and is not kept', async () => {
    const listDomains = vi.fn().mockRejectedValueOnce(new TransientError('HTTP 503')).mockResolvedValue(['a.com']);
    const d = new NamecheapDomains({ list: async () => [conn('u', 'Reg', 1)] }, { listDomains });
    await expect(d.find('a.com')).rejects.toBeInstanceOf(TransientError);
    expect((await d.find('a.com')).found?.id).toBe('u');
  });
});

describe('the preview marks what a job can switch (FR-DOM-12)', () => {
  const pending = { id: 'z', name: 'p.com', status: 'pending', type: 'full', name_servers: ['a.ns', 'b.ns'] };
  const active = { ...pending, name: 'act.com', status: 'active' };
  const resolve = async (d: string) =>
    d === 'p.com' || d === 'blog.p.com'
      ? ({ kind: 'found', connection: { id: 'c', label: 'CF' }, zone: pending } as const)
      : d === 'act.com'
        ? ({ kind: 'found', connection: { id: 'c', label: 'CF' }, zone: active } as const)
        : ({ kind: 'none' } as const);

  it('pending and to-be-added domains at a Namecheap account get its label; active ones do not', async () => {
    const reg = { id: 'u', user: 'u', key: 'k', clientIp: '1.2.3.4', label: 'Reg', addedAt: 1 };
    const registrars = vi.fn(async () => [
      { conn: reg, names: new Set(['p.com', 'new.com', 'act.com']) },
      { conn: { ...reg, id: 'v', label: 'Dead' }, names: null, error: '1011102 bad' },
    ]);
    const r = await previewDomains(
      ['p.com', 'blog.p.com', 'new.com', 'act.com', 'other.com'],
      [],
      resolve,
      async () => [],
      registrars,
    );
    expect(r.domains.map((d) => [d.domain, d.registrar])).toEqual([
      ['p.com', 'Reg'],
      // A subdomain waits on its zone's apex: Namecheap holds p.com.
      ['blog.p.com', 'Reg'],
      ['new.com', 'Reg'],
      ['act.com', undefined],
      ['other.com', undefined],
    ]);
    expect(r.registrarFailed).toEqual([{ label: 'Dead', error: '1011102 bad' }]);
  });

  it('nothing to switch, or no Namecheap: no list is read; Namecheap down leaves the preview standing', async () => {
    const registrars = vi.fn(async () => []);
    await previewDomains(['act.com'], [], resolve, async () => [], registrars);
    expect(registrars).not.toHaveBeenCalled();
    const down = await previewDomains(
      ['p.com'],
      [],
      resolve,
      async () => [],
      async () => {
        throw new TransientError('HTTP 503');
      },
    );
    expect(down.domains[0]?.zone).toBe('ns_pending');
    expect(down.registrarFailed?.[0]?.label).toBe('Namecheap');
  });
});
