// Puts the publisher Google client secret into the auth Worker (ADR-0014) without printing it.
// The value comes from GOOGLE_CLIENT_SECRET in the gitignored .env of site/ (moved there by
// secret-handoff); it goes to `wrangler secret put` on stdin, never on the command line.
// Run from anywhere: node site/auth/put-secret.mjs
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const site = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.loadEnvFile(path.join(site, '.env'));
const value = process.env.GOOGLE_CLIENT_SECRET;
if (!value) throw new Error('GOOGLE_CLIENT_SECRET is not in site/.env');
delete process.env.GOOGLE_CLIENT_SECRET;

const r = spawnSync('npx', ['wrangler', 'secret', 'put', 'GOOGLE_CLIENT_SECRET', '--config', 'auth/wrangler.toml'], {
  cwd: site,
  input: value,
  stdio: ['pipe', 'inherit', 'inherit'],
  shell: process.platform === 'win32',
  env: { ...process.env, WRANGLER_HIDE_BANNER: 'true', WRANGLER_SEND_METRICS: 'false' },
});
process.exit(r.status ?? 1);
