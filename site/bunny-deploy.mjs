// Deploy a built static site to bunny.net: storage zone + pull zone + custom hostname + free certificate,
// header Edge Rules, upload by SHA-256, purge, read-back through the CDN. Idempotent: creates what is
// missing, uploads changed files, deletes stale ones. Node >= 20.12, no dependencies.
//
// Use from a thin project wrapper that loads its own gitignored .env and passes the values in:
//   import { deploySite, readSite, cloudflareCname } from '<copy of this file>';
//   process.loadEnvFile('site/.env');
//   await deploySite({ apiKey: process.env.BUNNY_API_KEY, zone: 'my-site', region: 'DE',
//     files: readSite('dist'), host: 'www.example.com', rules: [...],
//     dns: (target) => cloudflareCname({ zoneName: 'example.com', host: 'www.example.com', target,
//       token: process.env.CLOUDFLARE_API_TOKEN }) });
// Nothing secret is printed. Copied into this repo from the maintainer's script library.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
/** The account API answers some lists as a bare array and others as {Items, HasMoreItems}. */
const items = (list) => (Array.isArray(list) ? list : (list?.Items ?? []));

/** A storage path, encoded segment by segment; '..' and empty segments are refused. */
export function storagePath(rel) {
  const parts = rel.split('/');
  if (parts.some((p) => p === '' || p === '.' || p === '..')) throw new Error(`bad storage path: ${rel}`);
  return parts.map(encodeURIComponent).join('/');
}

/**
 * Every file under dir as rel → bytes (forward slashes). skip: names left out (Pages' _headers,
 * _redirects). The 404 page is also put where bunny looks for it, bunnycdn_errors/404.html.
 */
export function readSite(dir, { skip = ['_headers', '_redirects'], notFound = '404.html' } = {}) {
  const walk = (d) =>
    fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
      const full = path.join(d, e.name);
      return e.isDirectory() ? walk(full) : [path.relative(dir, full).split(path.sep).join('/')];
    });
  const out = new Map();
  for (const rel of walk(dir)) if (!skip.includes(rel)) out.set(rel, fs.readFileSync(path.join(dir, rel)));
  if (notFound && out.has(notFound)) out.set('bunnycdn_errors/404.html', out.get(notFound));
  return out;
}

/** An account API client; 429 is retried after 2, 4, 8… s. */
export function bunnyApi(apiKey) {
  if (!apiKey) throw new Error('no bunny API key');
  return async function bunny(method, route, body) {
    let res;
    for (let attempt = 0; ; attempt++) {
      res = await fetch(`https://api.bunny.net${route}`, {
        method,
        headers: { AccessKey: apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (res.status !== 429 || attempt >= 5) break;
      await sleep(2000 * 2 ** attempt);
    }
    const text = await res.text();
    if (!res.ok) throw new Error(`${method} ${route}: HTTP ${res.status} ${text.slice(0, 300)}`);
    return text ? JSON.parse(text) : null;
  };
}

/**
 * host → target as a DNS-only CNAME on Cloudflare (bunny issues the certificate over HTTP itself, so
 * the record must not be proxied). Auth: token, or Global API Key + email. A record that exists with
 * another value is not touched: the error says what is there.
 */
export async function cloudflareCname({ zoneName, host, target, token, key, email, log = console.log }) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  else Object.assign(headers, { 'X-Auth-Key': key, 'X-Auth-Email': email });
  const cf = async (method, route, body) => {
    const res = await fetch(`https://api.cloudflare.com/client/v4${route}`, {
      method,
      headers,
      body: body && JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!json.success) throw new Error(`${method} ${route}: ${res.status} ${JSON.stringify(json.errors ?? json)}`);
    return json.result;
  };
  const [zone] = await cf('GET', `/zones?name=${encodeURIComponent(zoneName)}`);
  if (!zone) throw new Error(`zone ${zoneName} is not in this Cloudflare account`);
  const [record] = await cf('GET', `/zones/${zone.id}/dns_records?name=${encodeURIComponent(host)}`);
  if (!record) {
    await cf('POST', `/zones/${zone.id}/dns_records`, {
      type: 'CNAME',
      name: host,
      content: target,
      proxied: false,
      ttl: 300,
    });
    log(`DNS: CNAME ${host} → ${target} (DNS only) created`);
  } else if (record.type !== 'CNAME' || record.content !== target || record.proxied) {
    throw new Error(`DNS: ${host} is ${record.type} → ${record.content}, proxied=${record.proxied}; fix it by hand`);
  }
}

/**
 * Deploy files (rel → bytes, see readSite) to bunny.
 * - zone: storage and pull zone name (pull zone names are global across bunny; storage names stay
 *   taken for days after deletion).
 * - region: storage region code (DE, UK, SE, NY, LA, SG, SYD, BR, JH…); only used on creation.
 * - host: custom hostname; omit to serve only <zone>.b-cdn.net.
 * - dns(target): makes host point at target (<zone>.b-cdn.net); omit and the record is printed for a
 *   human to add, and the certificate step waits for it.
 * - rules: response headers as Edge Rules, [{description, name, value, url}]; url is matched against
 *   the whole URL, host included ('*', '*\/SKILL.md', 'https://<zone>.b-cdn.net/*'). Each is found by
 *   its Description and updated in place; a rule whose Description starts with 'header: ' and is no
 *   longer listed is deleted, so name yours 'header: …'.
 * - browserMaxAge: the pull zone's CacheControlPublicMaxAgeOverride (0 = keep the origin's; without
 *   it browsers were told to keep pages for 30 days).
 */
export async function deploySite({
  apiKey,
  zone: name,
  region,
  files,
  host,
  dns,
  rules = [],
  browserMaxAge = 0,
  log = console.log,
}) {
  const bunny = bunnyApi(apiKey);
  const find = async (kind) =>
    items(await bunny('GET', `/${kind}?page=0&perPage=1000&search=${encodeURIComponent(name)}`)).find(
      (z) => z.Name === name,
    ) ?? null;

  // Storage zone; its Password (the write key of this zone only) is refused for a while after creation.
  if (!(await find('storagezone'))) {
    if (!region) throw new Error('region is required to create a storage zone');
    await bunny('POST', '/storagezone', { Name: name, Region: region, ZoneTier: 0 });
    log(`storage zone ${name} created (${region})`);
  }
  let store;
  for (let i = 0; ; i++) {
    store = await find('storagezone');
    if (store?.Password) {
      const probe = await fetch(`https://${store.StorageHostname}/${name}/`, {
        headers: { AccessKey: store.Password },
      });
      if (probe.ok) break;
    }
    if (i >= 20) throw new Error(`storage zone ${name}: its write key is still refused`);
    await sleep(3000);
  }

  // Pull zone over the storage zone. Search is fuzzy and names with hyphens are ambiguous: check that
  // the zone found is really ours.
  let pz = await find('pullzone');
  if (pz && pz.StorageZoneId !== store.Id)
    throw new Error(`pull zone ${name} exists but serves storage zone ${pz.StorageZoneId}, not ${store.Id}`);
  if (!pz) {
    pz = await bunny('POST', '/pullzone', { Name: name, OriginType: 2, StorageZoneId: store.Id, Type: 0 });
    log(`pull zone ${name} created`);
  }
  await bunny('POST', `/pullzone/${pz.Id}`, { CacheControlPublicMaxAgeOverride: browserMaxAge });
  pz = await bunny('GET', `/pullzone/${pz.Id}`);

  // Edge Rules: without the Guid, addOrUpdate adds a duplicate.
  const have = pz.EdgeRules ?? [];
  for (const { description, name: header, value, url } of rules) {
    const existing = have.find((r) => r.Description === description);
    await bunny('POST', `/pullzone/${pz.Id}/edgerules/addOrUpdate`, {
      ...(existing ? { Guid: existing.Guid } : {}),
      ActionType: 5, // set response header
      ActionParameter1: header,
      ActionParameter2: value,
      Description: description,
      Enabled: true,
      TriggerMatchingType: 0,
      Triggers: [{ Type: 0, PatternMatchingType: 0, PatternMatches: [url], Parameter1: '' }],
    });
  }
  const owned = new Set(rules.map((r) => r.description));
  for (const r of have.filter((x) => x.Description?.startsWith('header: ') && !owned.has(x.Description))) {
    await bunny('DELETE', `/pullzone/${pz.Id}/edgerules/${r.Guid}`);
    log(`edge rule deleted: ${r.Description}`);
  }
  log(`edge rules: ${rules.length}`);

  // Upload: compare SHA-256 with the listing, assets before HTML, stale files deleted last.
  const object = async (method, rel, body) => {
    const res = await fetch(`https://${store.StorageHostname}/${name}/${storagePath(rel)}`, {
      method,
      headers: { AccessKey: store.Password, 'Content-Type': 'application/octet-stream' },
      body,
    });
    if (!res.ok && !(method === 'DELETE' && res.status === 404))
      throw new Error(`${method} /${rel}: HTTP ${res.status}`);
  };
  const listing = async (prefix = '') => {
    const res = await fetch(
      `https://${store.StorageHostname}/${name}/${prefix && `${storagePath(prefix.slice(0, -1))}/`}`,
      {
        headers: { AccessKey: store.Password, Accept: 'application/json' },
      },
    );
    if (res.status === 404) return new Map();
    if (!res.ok) throw new Error(`LIST /${prefix}: HTTP ${res.status}`);
    // Not seen yet, but the header exists: a cut listing would make files look stale and get deleted.
    if (res.headers.get('x-bunny-list-truncated') === 'true') throw new Error(`LIST /${prefix}: listing truncated`);
    const out = new Map();
    for (const e of await res.json()) {
      const rel = `${prefix}${e.ObjectName}`;
      if (e.IsDirectory) for (const [k, v] of await listing(`${rel}/`)) out.set(k, v);
      else out.set(rel, String(e.Checksum ?? '').toLowerCase());
    }
    return out;
  };
  const stored = await listing();
  const changed = [...files.keys()]
    .filter((rel) => stored.get(rel) !== sha256(files.get(rel)))
    .sort((a, b) => Number(a.endsWith('.html')) - Number(b.endsWith('.html')));
  const queue = [...changed];
  await Promise.all(
    Array.from({ length: 8 }, async () => {
      while (queue.length) {
        const rel = queue.shift();
        await object('PUT', rel, files.get(rel));
      }
    }),
  );
  const stale = [...stored.keys()].filter((rel) => !files.has(rel));
  for (const rel of stale) await object('DELETE', rel);
  log(`uploaded ${changed.length}, deleted ${stale.length}, unchanged ${files.size - changed.length}`);

  // Hostname and certificate: DNS first, then addHostname, the free certificate (Let's Encrypt over
  // HTTP, fails until the record has spread), then Force SSL.
  const target = `${pz.Name}.b-cdn.net`;
  if (host) {
    if (dns) await dns(target);
    else log(`DNS: make ${host} a CNAME to ${target} (DNS only); the certificate waits for it`);
    if (!(pz.Hostnames ?? []).some((h) => h.Value === host)) {
      await bunny('POST', `/pullzone/${pz.Id}/addHostname`, { Hostname: host });
      log(`hostname ${host} added`);
    }
    const current = (await bunny('GET', `/pullzone/${pz.Id}`)).Hostnames?.find((h) => h.Value === host);
    if (!current?.HasCertificate) {
      for (let i = 0; ; i++) {
        try {
          await bunny('GET', `/pullzone/loadFreeCertificate?hostname=${encodeURIComponent(host)}`);
          log(`certificate for ${host} issued`);
          break;
        } catch (e) {
          if (i >= 15) throw e;
          await sleep(20_000);
        }
      }
    }
    if (!current?.ForceSSL) await bunny('POST', `/pullzone/${pz.Id}/setForceSSL`, { Hostname: host, ForceSSL: true });
  }

  await verify({ bunny, pz, base: `https://${host ?? target}`, files, object, log });
  return { pullZoneId: pz.Id, storageZoneId: store.Id, target };
}

/**
 * Purge, then read every file back through the CDN and compare bytes: a 200 proves nothing (an edge
 * may serve the old copy for up to a minute after a purge), and storage can list a file with the right
 * checksum that it cannot serve (502). A file still wrong after a few tries is uploaded again once.
 */
async function verify({ bunny, pz, base, files, object, log }) {
  await bunny('POST', `/pullzone/${pz.Id}/purgeCache`);
  // A new certificate reaches the edges a minute or two after it is issued; until then TLS fails.
  for (let i = 0; ; i++) {
    try {
      const res = await fetch(`${base}/`);
      const servedBy = res.headers.get('cdn-pullzone');
      if (servedBy && servedBy !== String(pz.Id))
        throw new Error(`${base} is served by pull zone ${servedBy}, not ${pz.Id}`);
      break;
    } catch (e) {
      if (String(e.message).includes('served by pull zone') || i >= 20) throw e;
      await sleep(15_000);
    }
  }
  const matches = async (rel, tries) => {
    for (let i = 0; ; i++) {
      const res = await fetch(`${base}/${storagePath(rel)}`);
      const got = Buffer.from(await res.arrayBuffer());
      if (res.ok && got.equals(files.get(rel))) return true;
      if (i >= tries) {
        log(`read-back: /${rel} → ${res.status}, ${got.length} of ${files.get(rel).length} bytes`);
        return false;
      }
      await sleep(10_000);
    }
  };
  const rels = [...files.keys()].filter((rel) => !rel.startsWith('bunnycdn_errors/'));
  const bad = [];
  for (const rel of rels) if (!(await matches(rel, 5))) bad.push(rel);
  if (bad.length) {
    for (const rel of bad) await object('PUT', rel, files.get(rel));
    await bunny('POST', `/pullzone/${pz.Id}/purgeCache`);
    const still = [];
    for (const rel of bad) if (!(await matches(rel, 5))) still.push(rel);
    if (still.length) throw new Error(`read-back: ${still.length} files differ after a re-upload`);
    log(`read-back: ${bad.length} files fixed by a re-upload`);
  }
  log(`read-back: ${rels.length} files match at ${base}`);
}
