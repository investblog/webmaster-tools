import { describe, expect, it } from 'vitest';
import { shortUrl } from '../src/panel/jobs';

// §8: a record's title — the URL without what the drawer heading says, its end always in view.
describe('shortUrl', () => {
  it('a URL inside a URL-prefix property loses the scheme and host; the last segment is the tail', () => {
    expect(shortUrl('https://example.com/tr/rating/free-bet-bookmakers/', 'https://example.com/')).toEqual({
      head: '/tr/rating/',
      tail: 'free-bet-bookmakers/',
      href: 'https://example.com/tr/rating/free-bet-bookmakers/',
    });
  });

  it('the query and fragment stay with the last segment', () => {
    const r = shortUrl('https://example.com/a/b?page=2#top', 'https://example.com/');
    expect([r.head, r.tail]).toEqual(['/a/', 'b?page=2#top']);
  });

  it('a slash in the query or fragment does not split: the last path segment stays whole', () => {
    const q = shortUrl('https://example.com/a/b?next=/x/y', 'https://example.com/');
    expect([q.head, q.tail]).toEqual(['/a/', 'b?next=/x/y']);
    const h = shortUrl('https://example.com/a/b#/x/y', 'https://example.com/');
    expect([h.head, h.tail]).toEqual(['/a/', 'b#/x/y']);
  });

  it('the property match is on a path boundary, as in sitemaps.ts', () => {
    // A base written without its slash: not a longer host, not a longer segment.
    const host = shortUrl('https://example.com.evil.org/page', 'https://example.com');
    expect(host.head + host.tail).toBe('https://example.com.evil.org/page');
    const seg = shortUrl('https://example.com/blogger/x', 'https://example.com/blog');
    expect(seg.head + seg.tail).toBe('https://example.com/blogger/x');
    expect(shortUrl('https://example.com/blog/x', 'https://example.com/blog')).toMatchObject({
      head: '/blog/',
      tail: 'x',
    });
  });

  it('the host goes as written: a port in a domain property, the text not re-encoded', () => {
    const port = shortUrl('https://example.com:443/a.xml', 'sc-domain:example.com');
    expect([port.head, port.tail]).toEqual(['/', 'a.xml']);
    const ru = shortUrl('https://example.com/статьи/привет', 'https://example.com/');
    expect([ru.head, ru.tail]).toEqual(['/статьи/', 'привет']);
    expect(shortUrl('https://EXAMPLE.com/x', 'sc-domain:example.com').head).toBe('/');
  });

  it('the property root is "/"', () => {
    const r = shortUrl('https://example.com/', 'https://example.com/');
    expect([r.head, r.tail]).toEqual(['', '/']);
    // Written without the slash: still "/", never an empty title.
    const bare = shortUrl('https://example.com', 'sc-domain:example.com');
    expect(bare.head + bare.tail).toBe('/');
  });

  it('a domain property: its host and only its host is left out', () => {
    expect(shortUrl('https://example.com/x/y', 'sc-domain:example.com')).toMatchObject({ head: '/x/', tail: 'y' });
    // A subdomain is part of a domain property, but the heading does not name it: it stays.
    const sub = shortUrl('https://blog.example.com/x/y', 'sc-domain:example.com');
    expect(sub.head + sub.tail).toBe('https://blog.example.com/x/y');
    expect(sub.tail).toBe('y');
  });

  it('outside the property, or no property: the whole URL', () => {
    const r = shortUrl('https://other.com/p/q', 'https://example.com/');
    expect(r.head + r.tail).toBe('https://other.com/p/q');
    expect(shortUrl('https://example.com/p', undefined).head).toBe('https://example.com/');
    // A prefix match is on the text: http is not inside an https property.
    expect(shortUrl('http://example.com/p', 'https://example.com/').head).toBe('http://example.com/');
  });

  it('not an http(s) URL: the whole text as the head, no link', () => {
    expect(shortUrl('webmaster.tg')).toEqual({ head: 'webmaster.tg', tail: '' });
    expect(shortUrl('javascript:alert(1)', 'https://example.com/')).toEqual({ head: 'javascript:alert(1)', tail: '' });
  });
});
