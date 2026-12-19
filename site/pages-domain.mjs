// Puts the site's domain (ORIGIN of build.mjs) on the Pages project: the apex CNAME in the zone
// (proxied, → <project>.pages.dev; a domain added through the API gets no record by itself) and the
// project's custom domain. Prints the project's domains and their status. Wrangler has no command for
// this (docs/site.md, deploy step 5). Run: pnpm site:domain.
// Credentials: the gitignored .env next to this file, the same one wrangler reads
// (CLOUDFLARE_API_TOKEN, or CLOUDFLARE_API_KEY + CLOUDFLARE_EMAIL). Nothing secret is printed.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ORIGIN } from './build.mjs';

const PROJECT = 'webmaster-tg';
const API = 'https://api.cloudflare.com/client/v4';
const DOMAIN = new URL(ORIGIN).hostname;

process.loadEnvFile(path.join(path.dirname(fileURLToPath(import.meta.url)), '.env'));
const env = process.env;
const headers = { 'Content-Type': 'application/json' };
if (env.CLOUDFLARE_API_TOKEN) headers.Authorization = `Bearer ${env.CLOUDFLARE_API_TOKEN}`;
else if (env.CLOUDFLARE_API_KEY && env.CLOUDFLARE_EMAIL) {
  headers['X-Auth-Key'] = env.CLOUDFLARE_API_KEY;
  headers['X-Auth-Email'] = env.CLOUDFLARE_EMAIL;
} else throw new Error('no Cloudflare credentials in site/.env');

async function call(method, url, body) {
  const res = await fetch(`${API}${url}`, { method, headers, body: body && JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!json.success) throw new Error(`${method} ${url}: ${res.status} ${JSON.stringify(json.errors ?? json)}`);
  return json.result;
}

const [zone] = await call('GET', `/zones?name=${DOMAIN}`);
if (!zone) throw new Error(`zone ${DOMAIN} is not in this account`);
console.log(`zone ${DOMAIN}: ${zone.status}`);

const records = await call('GET', `/zones/${zone.id}/dns_records?name=${DOMAIN}`);
for (const r of records) console.log(`record: ${r.type} ${r.name} → ${r.content} proxied=${r.proxied}`);
if (!records.length) {
  const r = await call('POST', `/zones/${zone.id}/dns_records`, {
    type: 'CNAME',
    name: DOMAIN,
    content: `${PROJECT}.pages.dev`,
    proxied: true,
    ttl: 1,
  });
  console.log(`created: CNAME ${r.name} → ${r.content} proxied=${r.proxied}`);
}

const domains = `/accounts/${zone.account.id}/pages/projects/${PROJECT}/domains`;
if (!(await call('GET', domains)).some((d) => d.name === DOMAIN)) {
  await call('POST', domains, { name: DOMAIN });
  console.log(`added ${DOMAIN} to ${PROJECT}`);
}
for (const d of await call('GET', domains))
  console.log(`${d.name}: status=${d.status} verification=${d.verification_data?.status}`);
