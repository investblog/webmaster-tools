import { describe, expect, it, vi } from 'vitest';
import {
  describe as describeRecords,
  isParked,
  MAX_COPY,
  mapHost,
  planImport,
  recordName,
} from '@/background/dns-import';
import type { CfRecord } from '@/providers/cloudflare/client';
import { NamecheapClient, NamecheapError, type NcHost } from '@/providers/namecheap/client';

const D = 'a.com';
const host = (type: string, name: string, address: string, more: Partial<NcHost> = {}): NcHost => ({
  type,
  name,
  address,
  ...more,
});

describe('a Namecheap host as a Cloudflare record (ADR-0018 p. 3)', () => {
  it('names are relative; an absolute one (a final dot) only under the domain; an empty one is none', () => {
    expect(recordName('@', D)).toBe(D);
    expect(recordName('www', D)).toBe(`www.${D}`);
    expect(recordName('*', D)).toBe(`*.${D}`);
    expect(recordName(`www.${D}`, D)).toBe(`www.${D}.${D}`);
    expect(recordName('Mail.A.com.', D)).toBe(`mail.${D}`);
    expect(recordName('x.other.example.', D)).toBeNull();
    expect(recordName('', D)).toBeNull();
    expect(recordName('  ', D)).toBeNull();
  });

  it('every mapped type; targets lose the trailing dot; TTL kept in 60–86400, else automatic', () => {
    expect(mapHost(host('A', '@', '192.0.2.1', { ttl: 1800 }), D)).toEqual({
      type: 'A',
      name: D,
      content: '192.0.2.1',
      ttl: 1800,
    });
    expect(mapHost(host('AAAA', 'v6', '2001:db8::1', { ttl: 30 }), D)).toMatchObject({
      content: '2001:db8::1',
      ttl: 1,
    });
    expect(mapHost(host('CNAME', 'www', 'Host.Example.', { ttl: 60000 }), D)).toEqual({
      type: 'CNAME',
      name: `www.${D}`,
      content: 'host.example',
      ttl: 60000,
    });
    expect(mapHost(host('ALIAS', '@', 'lb.example.'), D)).toMatchObject({
      type: 'CNAME',
      name: D,
      content: 'lb.example',
    });
    expect(mapHost(host('MX', '@', 'mx.example.', { mxPref: 5 }), D)).toMatchObject({
      type: 'MX',
      content: 'mx.example',
      priority: 5,
    });
    expect(mapHost(host('TXT', '_dmarc', 'v=DMARC1; p=none'), D)).toMatchObject({ content: 'v=DMARC1; p=none' });
    expect(mapHost(host('CAA', '@', '0 issue "letsencrypt.org"'), D)).toEqual({
      type: 'CAA',
      name: D,
      data: { flags: 0, tag: 'issue', value: 'letsencrypt.org' },
      ttl: 1,
    });
    expect(mapHost(host('NS', 'sub', 'ns1.other.example.'), D)).toMatchObject({ type: 'NS', name: `sub.${D}` });
    expect(mapHost(host('NS', '@', 'dns1.registrar-servers.com'), D)).toBe('skip');
  });

  it('no equivalent: redirects, MXE, SRV, an MX without a preference, a CAA in another form, an empty address', () => {
    for (const h of [
      host('URL', '@', 'http://x.example'),
      host('URL301', '@', 'http://x.example'),
      host('FRAME', '@', 'http://x.example'),
      host('MXE', '@', '192.0.2.1'),
      host('SRV', '_sip._tcp', '10 5 5060 sip.example'),
      host('MX', '@', 'mx.example'),
      host('CAA', '@', 'issue letsencrypt.org'),
      host('A', '@', ' '),
      host('A', '', '192.0.2.1'),
    ]) {
      expect(mapHost(h, D), h.type).toBeNull();
    }
  });
});

describe('parked (ADR-0018 p. 4)', () => {
  const parking = [host('URL', '@', `http://www.${D}/`), host('CNAME', 'www', 'parkingpage.namecheap.com.')];

  it('redirects to itself and CNAMEs into namecheap.com — and TXT/CAA beside them — are parked', () => {
    expect(isParked(parking, D)).toBe(true);
    expect(isParked([...parking, host('TXT', '@', 'x'), host('CAA', '@', '0 issue "x"')], D)).toBe(true);
    expect(isParked([host('URL301', '@', `${D}/path`)], D)).toBe(true);
  });

  it('anything of its own is not parked: a redirect elsewhere, an A, an MX, a CNAME out', () => {
    expect(isParked([host('URL', '@', 'https://other.example/')], D)).toBe(false);
    expect(isParked([host('URL', '@', 'https://evil-a.com/')], D)).toBe(false);
    expect(isParked([host('URL', '@', 'not a url at all ::')], D)).toBe(false);
    expect(isParked([...parking, host('A', 'shop', '192.0.2.1')], D)).toBe(false);
    expect(isParked([...parking, host('MX', '@', 'mx.example', { mxPref: 1 })], D)).toBe(false);
    expect(isParked([host('URL', '@', `http://www.${D}/`), host('CNAME', 'www', 'notnamecheap.com')], D)).toBe(false);
    // A Namecheap-hosted product is a site, not the parking page.
    expect(isParked([host('URL301', '@', `https://www.${D}`), host('CNAME', 'www', 'shop.namecheap.com')], D)).toBe(
      false,
    );
  });
});

describe('the plan (ADR-0018 p. 4–5)', () => {
  const zone: CfRecord[] = [
    { type: 'TXT', name: D, content: '"google-site-verification=abc"' },
    { type: 'A', name: `www.${D}`, content: '203.0.113.9' },
  ];

  it('Namecheap mail, or an EmailType not known, holds the switch; none or a provider’s MX does not', () => {
    for (const emailType of ['FWD', 'OX', 'MXE', 'fwd', 'SOMETHINGNEW']) {
      expect(planImport(D, { emailType, hosts: [] }, [])).toEqual({
        kind: 'hold',
        reason: 'mail',
        detail: `EmailType ${emailType.toUpperCase()}`,
      });
    }
    for (const emailType of [undefined, 'MX', 'mx', 'NONE']) {
      expect(planImport(D, { emailType, hosts: [] }, [])).toMatchObject({ kind: 'copy', posts: [] });
    }
  });

  it('an MX already there with another priority is added; with the same one, not', () => {
    const mx = host('MX', '@', 'mx.example.', { mxPref: 10 });
    const zoneMx = (priority: number): CfRecord[] => [{ type: 'MX', name: D, content: 'mx.example', priority }];
    expect(planImport(D, { hosts: [mx] }, zoneMx(10))).toMatchObject({ posts: [], left: ['MX @ (already there)'] });
    expect(planImport(D, { hosts: [mx] }, zoneMx(20))).toMatchObject({ posts: [{ priority: 10 }] });
  });

  it('two A records on one name are both copied; an empty name holds', () => {
    const two = planImport(D, { hosts: [host('A', '@', '192.0.2.1'), host('A', '@', '192.0.2.2')] }, []);
    expect(two).toMatchObject({ kind: 'copy', posts: [{ content: '192.0.2.1' }, { content: '192.0.2.2' }] });
    expect(planImport(D, { hosts: [host('A', '', '192.0.2.1')] }, [])).toEqual({
      kind: 'hold',
      reason: 'not_portable',
      detail: 'A ?',
    });
  });

  it('every unportable row is named, by type and short name', () => {
    const plan = planImport(
      D,
      { hosts: [host('A', '@', '192.0.2.1'), host('URL', 'go', 'https://x.example'), host('SRV', '_x._tcp', '1')] },
      [],
    );
    expect(plan).toEqual({ kind: 'hold', reason: 'not_portable', detail: 'URL go, SRV _x._tcp' });
  });

  it('the zone wins on its A/AAAA/CNAME names; identical records (TXT unquoted, any case) are left out', () => {
    const plan = planImport(
      D,
      {
        hosts: [
          host('TXT', '@', 'google-site-verification=abc'),
          host('CNAME', 'WWW', 'host.example'),
          host('A', '@', '192.0.2.1'),
          host('A', '@', '192.0.2.1'),
        ],
      },
      zone,
    );
    expect(plan).toEqual({
      kind: 'copy',
      posts: [{ type: 'A', name: D, content: '192.0.2.1', ttl: 1 }],
      left: ['TXT @ (already there)', 'CNAME www (the zone has its own)', 'A @ (already there)'],
    });
  });

  it('more than a batch can take holds the switch', () => {
    const hosts = Array.from({ length: MAX_COPY + 1 }, (_, i) => host('A', `h${i}`, '192.0.2.1'));
    expect(planImport(D, { hosts }, [])).toMatchObject({ kind: 'hold', reason: 'too_many' });
    expect(planImport(D, { hosts: hosts.slice(1) }, [])).toMatchObject({ kind: 'copy' });
    // The zone's own records count toward its 200.
    expect(planImport(D, { hosts: hosts.slice(1) }, zone)).toMatchObject({ kind: 'hold', reason: 'too_many' });
  });

  it('the log line: type and short name only', () => {
    expect(
      describeRecords(
        [
          { type: 'A', name: D, content: '192.0.2.1', ttl: 1 },
          { type: 'TXT', name: `_dmarc.${D}`, content: 'v=DMARC1', ttl: 1 },
        ],
        D,
      ),
    ).toBe('A @, TXT _dmarc');
  });
});

describe('getHosts (ADR-0018)', () => {
  const answer = (inner: string) =>
    `<ApiResponse Status="OK"><Errors /><CommandResponse>${inner}</CommandResponse></ApiResponse>`;
  const client = (body: string) =>
    new NamecheapClient(async () => true, vi.fn(async () => new Response(body)) as unknown as typeof fetch);
  const CRED = { user: 'u', key: 'k', clientIp: '203.0.113.7' };

  it('rows in any tag case, entities decoded, numbers read; EmailType when given', async () => {
    const xml = answer(
      '<DomainDNSGetHostsResult Domain="a.com" EmailType="mx" IsUsingOurDNS="true">' +
        '<Host HostId="1" FriendlyName="ignored" Name="@" Type="TXT" Address="v=spf1 include:x.example &amp; &quot;q&quot;" MXPref="10" TTL="1800" />' +
        '<host HostId="2" Name="@" Type="mx" Address="mx.example." MXPref="5" TTL="" />' +
        '</DomainDNSGetHostsResult>',
    );
    expect(await client(xml).hosts(CRED, 'a.com')).toEqual({
      emailType: 'MX',
      hosts: [
        { name: '@', type: 'TXT', address: 'v=spf1 include:x.example & "q"', mxPref: 10, ttl: 1800 },
        { name: '@', type: 'MX', address: 'mx.example.', mxPref: 5, ttl: undefined },
      ],
    });
  });

  it('an OK answer without its result, or not on Namecheap DNS, is a refusal — never "no records"', async () => {
    for (const [body, code] of [
      [answer(''), 'unreadable'],
      [answer('<DomainDNSGetHostsResult Domain="a.com" IsUsingOurDNS="false" />'), '2030288'],
      [answer('<DomainDNSGetHostsResult Domain="a.com" />'), '2030288'],
    ] as const) {
      await expect(client(body).hosts(CRED, 'a.com')).rejects.toMatchObject({ code });
    }
  });

  it('no rows: none; a domain on other nameservers is Namecheap’s refusal', async () => {
    expect(
      await client(answer('<DomainDNSGetHostsResult Domain="a.com" IsUsingOurDNS="true" />')).hosts(CRED, 'a.com'),
    ).toEqual({ hosts: [] });
    const refused = client(
      '<ApiResponse Status="ERROR"><Errors><Error Number="2030288">Cannot complete this command as this domain is not using proper DNS servers</Error></Errors></ApiResponse>',
    );
    await expect(refused.hosts(CRED, 'a.com')).rejects.toEqual(expect.any(NamecheapError));
  });
});
