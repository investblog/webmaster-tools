import { createHash } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';
import config, { CHROME_ID, CHROME_KEY, EDGE_ID, EDGE_KEY } from '../wxt.config';

// biome-ignore lint/suspicious/noExplicitAny: the WXT manifest function's own types are not needed here
const manifest = (browser: string) => (config.manifest as any)({ browser, manifestVersion: 3, mode: 'production' });

/** The ID Chromium derives from a key: sha256 of the DER key, first 32 hex digits written as a–p. */
const idOf = (key: string) =>
  createHash('sha256')
    .update(Buffer.from(key, 'base64'))
    .digest('hex')
    .slice(0, 32)
    .replace(/[0-9a-f]/g, (c) => String.fromCharCode(97 + Number.parseInt(c, 16)));

afterEach(() => vi.unstubAllEnvs());

it('each Chromium build carries its own store key; Firefox has none (its ID is gecko.id)', () => {
  expect(manifest('chrome').key).toBe(CHROME_KEY);
  expect(manifest('edge').key).toBe(EDGE_KEY);
  expect(manifest('firefox').key).toBeUndefined();
  expect(manifest('firefox').browser_specific_settings.gecko.id).toBe('webmaster-tools@301.st');
  expect(manifest('safari').key).toBeUndefined(); // only the two Chromium targets we build
});

it('Firefox declares authenticationInfo (Google sign-in goes through auth.webmaster.software) and needs 140+', () => {
  const gecko = manifest('firefox').browser_specific_settings.gecko;
  expect(gecko.data_collection_permissions).toEqual({ required: ['authenticationInfo'], optional: [] });
  // Firefox 140 is the first to show the built-in data consent; older ones would need our own screen.
  expect(gecko.strict_min_version).toBe('140.0');
  expect(manifest('firefox').browser_specific_settings.gecko_android.strict_min_version).toBe('142.0');
});

it('notifications is only ever optional: a required one disables the installed extension on update (FR-IDX-8a)', () => {
  for (const b of ['chrome', 'edge', 'firefox']) {
    expect(manifest(b).permissions, b).not.toContain('notifications');
    expect(manifest(b).optional_permissions, b).toContain('notifications');
  }
  expect(manifest('firefox').optional_permissions).toContain('https://*/*'); // the sitemap host stays
  expect(manifest('firefox').optional_permissions).toContain('http://*/*'); // FR-IDX-2b: URLs on http
  expect(manifest('chrome').optional_host_permissions).toEqual(['https://*/*', 'http://*/*']);
  expect(manifest('chrome').host_permissions).not.toContain('http://*/*'); // never required (NFR-PERM)
});

it('store packages (pnpm zip*) carry no key: Edge Add-ons rejects it, each store item has its own', () => {
  for (const script of ['zip', 'zip:edge', 'zip:firefox', 'zip:all']) {
    vi.stubEnv('npm_lifecycle_event', script);
    expect(manifest('chrome').key, script).toBeUndefined();
    expect(manifest('edge').key, script).toBeUndefined();
  }
  for (const script of ['build', 'build:edge', 'dev']) {
    vi.stubEnv('npm_lifecycle_event', script);
    expect(manifest('chrome').key, script).toBe(CHROME_KEY);
    expect(manifest('edge').key, script).toBe(EDGE_KEY);
  }
});

it('each key gives its store item ID (Chrome Web Store, Edge Add-ons CRX ID)', () => {
  expect(idOf(CHROME_KEY)).toBe(CHROME_ID);
  expect(idOf(EDGE_KEY)).toBe(EDGE_ID);
  expect(CHROME_ID).toBe('iddcaknmbnpcnjoabjkpfjngfjghhgao');
  expect(EDGE_ID).toBe('ohafcgkbcdhohnlaolbahlbbemenhblk');
});
