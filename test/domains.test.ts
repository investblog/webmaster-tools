import { csvFirstColumn, isRootDomain, normalizeDomain, parseDomainList, parseSiteAddress } from '@shared/domains';
import { describe, expect, it } from 'vitest';

describe('normalizeDomain', () => {
  it('strips scheme, path, port and trailing dot, lowercases', () => {
    expect(normalizeDomain('HTTPS://Example.COM:8080/some/path?q=1')).toBe('example.com');
    expect(normalizeDomain('sub.example.com.')).toBe('sub.example.com');
  });

  it('converts IDN to punycode', () => {
    expect(normalizeDomain('пример.рф')).toBe('xn--e1afmkfd.xn--p1ai');
  });

  it('rejects non-hostnames', () => {
    expect(normalizeDomain('localhost')).toBeNull();
    expect(normalizeDomain('not a domain')).toBeNull();
    expect(normalizeDomain('')).toBeNull();
  });
});

describe('parseDomainList', () => {
  it('splits, dedupes and reports invalid entries', () => {
    const result = parseDomainList('example.com\nhttps://example.com/\nfoo.org, bar.net;  ???\n');
    expect(result.domains).toEqual(['example.com', 'foo.org', 'bar.net']);
    expect(result.invalid).toEqual(['???']);
  });
});

describe('csvFirstColumn (FR-DOM-1)', () => {
  it('takes the first cell of each line, quoted or not, with any separator', () => {
    const csv = 'domain,registrar\r\na.com,Namecheap\n"b.com","Reg, Inc"\nc.com;x\nd.com\te\n\n';
    expect(csvFirstColumn(csv)).toBe('domain\na.com\nb.com\nc.com\nd.com\n\n');
    // The header is just an invalid line: the preview shows it, the job leaves it out.
    expect(parseDomainList(csvFirstColumn(csv))).toEqual({
      domains: ['a.com', 'b.com', 'c.com', 'd.com'],
      invalid: ['domain'],
    });
  });
});

describe('isRootDomain (ADR-0007 p. 2)', () => {
  it('two labels, or three with a known second level; a subdomain is not', () => {
    for (const d of ['a.com', 'xn--e1afmkfd.xn--p1ai', 'shop.co.uk', 'a.com.au']) expect(isRootDomain(d)).toBe(true);
    for (const d of ['blog.a.com', 'a.b.co.uk', 'x.y.org.uk']) expect(isRootDomain(d)).toBe(false);
  });
});

describe('parseSiteAddress (FR-DOM-10)', () => {
  it('IPv4 → A; a bare host name → CNAME, punycoded and lowercased', () => {
    expect(parseSiteAddress(' 203.0.113.7 ')).toEqual({ type: 'A', content: '203.0.113.7' });
    expect(parseSiteAddress('0.0.0.0')).toEqual({ type: 'A', content: '0.0.0.0' });
    expect(parseSiteAddress('LB.Example.NET')).toEqual({ type: 'CNAME', content: 'lb.example.net' });
    expect(parseSiteAddress('хост.рф')).toEqual({ type: 'CNAME', content: 'xn--n1agdj.xn--p1ai' });
  });

  it('anything else is refused: URL, port, IPv6, bad octets, empty, a bare word', () => {
    const bad = [
      '',
      'https://lb.example.net',
      'lb.example.net:8080',
      'lb.example.net/x',
      '2001:db8::1',
      '256.1.1.1',
      '1.2.3',
      '01.2.3.4',
      'localhost',
      'a b.com',
      '127.10', // the URL parser would read these as IPv4 and pass them on as a host
      '0x7f.1',
      'lb.example.net\\path',
    ];
    for (const s of bad) expect(parseSiteAddress(s)).toBeNull();
  });
});
