// The publisher client's exchange server, auth.webmaster.software (ADR-0014). It stores nothing:
// Google sends the browser to a fixed callback per extension, which forwards the query to that
// extension's own redirect URL; /token adds the client secret to a code exchange or a refresh and
// hands Google's answer back as it is. Never logs: the authorization code arrives in the URL.

const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
/** Callback path → the env var holding that extension's redirect URL. Nothing else is a target. */
const CALLBACKS = { chrome: 'REDIRECT_CHROME', edge: 'REDIRECT_EDGE', firefox: 'REDIRECT_FIREFOX' };
const MAX_BODY = 8 * 1024;
const CORS = { 'Access-Control-Allow-Origin': '*' };

const reply = (status, body, headers = {}) =>
  new Response(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
const json = (status, value) =>
  reply(status, JSON.stringify(value), { ...CORS, 'Content-Type': 'application/json; charset=utf-8' });

function callback(request, env, browser) {
  const target = Object.hasOwn(CALLBACKS, browser) ? env[CALLBACKS[browser]] : '';
  if (!target) return reply(404, 'Not found');
  if (request.method !== 'GET') return reply(405, 'Method not allowed', { Allow: 'GET' });
  return reply(302, null, { Location: target + new URL(request.url).search, 'Referrer-Policy': 'no-referrer' });
}

/**
 * The sign-in start: 302 to Google's consent page with the extension's parameters, our client ID
 * and this browser's callback. Firefox needs it — its launchWebAuthFlow refuses a `redirect_uri`
 * that is not the extension's own address, so the extension starts here without one.
 */
function start(request, env, browser) {
  if (!(Object.hasOwn(CALLBACKS, browser) && env[CALLBACKS[browser]])) return reply(404, 'Not found');
  if (request.method !== 'GET') return reply(405, 'Method not allowed', { Allow: 'GET' });
  const target = new URL(AUTH_ENDPOINT);
  for (const [k, v] of new URL(request.url).searchParams) target.searchParams.append(k, v);
  target.searchParams.set('client_id', env.GOOGLE_CLIENT_ID);
  target.searchParams.set('redirect_uri', `${env.PUBLIC_ORIGIN}/cb/${browser}`);
  return reply(302, null, { Location: target.href, 'Referrer-Policy': 'no-referrer' });
}

/** The fields Google gets for an allowed request, or null. Client ID and secret are always ours. */
function grant(fields, env) {
  const base = { client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET };
  const get = (name) => fields.get(name) ?? '';
  if (get('grant_type') === 'refresh_token') {
    return get('refresh_token') ? { ...base, grant_type: 'refresh_token', refresh_token: get('refresh_token') } : null;
  }
  if (get('grant_type') !== 'authorization_code') return null;
  const callbacks = Object.keys(CALLBACKS).map((b) => `${env.PUBLIC_ORIGIN}/cb/${b}`);
  if (!get('code') || !get('code_verifier') || !callbacks.includes(get('redirect_uri'))) return null;
  return {
    ...base,
    grant_type: 'authorization_code',
    code: get('code'),
    code_verifier: get('code_verifier'),
    redirect_uri: get('redirect_uri'),
  };
}

async function token(request, env) {
  if (request.method === 'OPTIONS') {
    return reply(204, null, {
      ...CORS,
      'Access-Control-Allow-Methods': 'POST',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
    });
  }
  if (request.method !== 'POST') return reply(405, 'Method not allowed', { Allow: 'POST, OPTIONS' });
  const text = await request.text();
  if (text.length > MAX_BODY) return json(413, { error: 'invalid_request' });
  const fields = grant(new URLSearchParams(text), env);
  if (!fields) return json(400, { error: 'invalid_request' });
  let res;
  try {
    res = await fetch(TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields),
    });
  } catch {
    return json(502, { error: 'upstream_unavailable' });
  }
  return reply(res.status, await res.text(), {
    ...CORS,
    'Content-Type': res.headers.get('Content-Type') ?? 'application/json; charset=utf-8',
  });
}

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (pathname === '/token') return token(request, env);
    const cb = /^\/cb\/([a-z]+)$/.exec(pathname);
    if (cb) return callback(request, env, cb[1]);
    const st = /^\/start\/([a-z]+)$/.exec(pathname);
    if (st) return start(request, env, st[1]);
    return reply(404, 'Not found');
  },
};
