import { parseClientJson } from '@shared/client-json';
import { describe, expect, it } from 'vitest';

const REDIRECT = 'https://abcdefghijklmnopabcdefghijklmnop.chromiumapp.org/';
const file = (key: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    [key]: {
      client_id: ' 123-abc.apps.googleusercontent.com ',
      client_secret: 'fake-secret',
      redirect_uris: [REDIRECT],
      auth_uri: 'https://accounts.google.com/o/oauth2/auth',
      token_uri: 'https://oauth2.googleapis.com/token',
      ...extra,
    },
  });

describe('parseClientJson (FR-SET-1a)', () => {
  it('takes the client ID and secret of a Web client', () => {
    expect(parseClientJson(file('web'), REDIRECT)).toEqual({
      ok: true,
      clientId: '123-abc.apps.googleusercontent.com',
      clientSecret: 'fake-secret',
      hasRedirect: true,
    });
  });

  it('flags a file without this browser redirect, but still accepts it', () => {
    const r = parseClientJson(file('web', { redirect_uris: ['https://other.chromiumapp.org/'] }), REDIRECT);
    expect(r).toMatchObject({ ok: true, hasRedirect: false });
    expect(parseClientJson(file('web', { redirect_uris: undefined }), REDIRECT)).toMatchObject({ hasRedirect: false });
  });

  it('a file without a secret keeps the stored one (undefined, not empty)', () => {
    const r = parseClientJson(file('web', { client_secret: '' }), REDIRECT);
    expect(r).toMatchObject({ ok: true });
    expect(r.ok && r.clientSecret).toBeUndefined();
  });

  it('refuses a Desktop client: its redirect does not work in Chromium (U-1)', () => {
    expect(parseClientJson(file('installed'), REDIRECT)).toEqual({ ok: false, reason: 'desktop' });
  });

  it('refuses anything that is not an OAuth client JSON', () => {
    for (const text of ['', 'not json', '[]', 'null', '{}', '{"web": "x"}', file('web', { client_id: '  ' })]) {
      expect(parseClientJson(text, REDIRECT), text).toEqual({ ok: false, reason: 'invalid' });
    }
  });
});
