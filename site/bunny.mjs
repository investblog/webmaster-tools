// The Russian site on bunny.net (ADR-0012, docs/site.md): Cloudflare is throttled in Russia, so
// ru.<domain> is served by a bunny pull zone over a storage zone, DNS-only on Cloudflare.
// Run: pnpm site:bunny [dir] [--probe]. dir: the Russian tree (default site/dist/ru). --probe also puts
// a 256 KiB test file at /probe-256k.bin (larger than the ~16 KB a throttled connection lets through).
// The work is deploySite in ./bunny-deploy.mjs (a copy of a generic deploy script): idempotent, uploads
// changed files, deletes stale ones, purges, reads every file back. This file holds the site's values.
// Credentials: the gitignored .env next to this file (BUNNY_API_KEY; CLOUDFLARE_* for the DNS record).
// Nothing secret is printed.
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { linkHeader, MD_HEADERS, ORIGIN, ORIGINS, PAGES, SECURITY_HEADERS } from './build.mjs';
import { cloudflareCname, deploySite, readSite } from './bunny-deploy.mjs';

const SITE = path.dirname(fileURLToPath(import.meta.url));
const ZONE = 'webmaster-software-ru'; // storage and pull zone name
const REGION = 'SE'; // Stockholm storage; the CDN serves from its own edges

/**
 * Response headers as Edge Rules (bunny matches the whole URL, host included): the same headers as the
 * Pages _headers (build.mjs); bunny's own *.b-cdn.net address stays out of search, as *.pages.dev does.
 */
const RULES = [
  ...Object.entries(SECURITY_HEADERS).map(([name, value]) => ({
    description: `header: ${name}`,
    name,
    value,
    url: '*',
  })),
  ...Object.entries(MD_HEADERS).map(([name, value]) => ({
    description: `header: ${name} of .md`,
    name,
    value,
    url: '*.md',
  })),
  // ADR-0015: each page names its Markdown mirror and the Agent Skills index. A rule with no wildcard
  // matches that one URL. No Markdown negotiation here: Edge Rules cannot pick a file by the Accept header.
  ...PAGES.map((p) => ({
    description: `header: Link of ${p}`,
    name: 'Link',
    value: linkHeader('ru', p),
    url: `${ORIGINS.ru}${p}`,
  })),
  {
    description: 'header: X-Robots-Tag on b-cdn.net',
    name: 'X-Robots-Tag',
    value: 'noindex',
    url: `https://${ZONE}.b-cdn.net/*`,
  },
];

/** 256 KiB that do not compress (a hash chain) and are the same every run, so a redeploy skips them. */
function probeBytes() {
  const blocks = [];
  let block = Buffer.from('webmaster-tools probe');
  for (let i = 0; i < (256 * 1024) / 32; i++) {
    block = crypto.createHash('sha256').update(block).digest();
    blocks.push(block);
  }
  return Buffer.concat(blocks);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.loadEnvFile(path.join(SITE, '.env'));
  const env = process.env;
  const args = process.argv.slice(2);
  const dir = path.resolve(args.find((a) => !a.startsWith('--')) ?? path.join(SITE, 'dist', 'ru'));
  const files = readSite(dir);
  if (args.includes('--probe')) files.set('probe-256k.bin', probeBytes());
  const host = new URL(ORIGINS.ru).hostname;
  await deploySite({
    apiKey: env.BUNNY_API_KEY,
    zone: ZONE,
    region: REGION,
    files,
    host,
    rules: RULES,
    dns: (target) =>
      cloudflareCname({
        zoneName: new URL(ORIGIN).hostname,
        host,
        target,
        token: env.CLOUDFLARE_API_TOKEN,
        key: env.CLOUDFLARE_API_KEY,
        email: env.CLOUDFLARE_EMAIL,
      }),
  });
}
