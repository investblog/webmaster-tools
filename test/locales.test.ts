import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TAB_CODES } from '@/panel/gsc-tab';
import { REASON_KEYS } from '@/shared/indexing';
import { INTERRUPT_CAUSES } from '@/shared/jobs/types';
import { URL_VERDICTS } from '@/shared/url-check';

const dir = resolve(import.meta.dirname, '../public/_locales');
const load = (locale: string): Record<string, { message: string; placeholders?: Record<string, unknown> }> =>
  JSON.parse(readFileSync(resolve(dir, locale, 'messages.json'), 'utf8'));

describe('locales — NFR-I18N', () => {
  // en and ru are the interface; the other catalogs carry only the store name and description
  // (test/store-listing.test.ts), and the browser falls back to en for every other key.
  const locales = ['en', 'ru'];
  const en = load('en');

  it('ships en and ru in full', () => {
    expect(readdirSync(dir)).toEqual(expect.arrayContaining(locales));
  });

  it.each(locales)('%s has exactly the keys of en, with the same placeholders', (locale) => {
    const messages = load(locale);
    expect(Object.keys(messages).sort()).toEqual(Object.keys(en).sort());
    for (const [key, value] of Object.entries(en)) {
      expect(Object.keys(messages[key]?.placeholders ?? {}), key).toEqual(Object.keys(value.placeholders ?? {}));
    }
  });

  it('every item status has a label (itemStatus_<status>)', () => {
    const types = readFileSync(resolve(import.meta.dirname, '../src/shared/jobs/types.ts'), 'utf8');
    const union = types.match(/export type ItemStatus =([^;]+);/)?.[1] ?? '';
    const statuses = [...union.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
    expect(statuses.length).toBeGreaterThan(10);
    for (const s of statuses) expect(en, s).toHaveProperty(`itemStatus_${s}`);
  });

  it('every code of the GSC tab has a label (tabErr_<code>, ADR-0009 p. 8)', () => {
    expect(TAB_CODES.size).toBeGreaterThan(5);
    for (const code of [...TAB_CODES, 'ui_changed', 'other_resource'])
      expect(en, code).toHaveProperty(`tabErr_${code}`);
  });

  it('every URL check verdict has a note (idxCheck_<verdict>, FR-IDX-2b)', () => {
    for (const v of URL_VERDICTS) expect(en, v).toHaveProperty(`idxCheck_${v}`);
  });

  it('every known indexing reason has a name (reason_<key>, FR-IDX-2a)', () => {
    for (const key of Object.values(REASON_KEYS)) expect(en, key).toHaveProperty(`reason_${key}`);
  });

  it('every zone preview and wait reason has a label (domZone_<zone>, domReason_<reason>)', () => {
    const read = (f: string) => readFileSync(resolve(import.meta.dirname, '..', f), 'utf8');
    const values = (src: string, name: string) =>
      [...(src.match(new RegExp(`export type ${name} =([^;]+);`))?.[1] ?? '').matchAll(/'([a-z_]+)'/g)].map(
        (m) => m[1],
      );
    const zones = values(read('src/shared/messaging.ts'), 'ZonePreview');
    const reasons = values(read('src/shared/jobs/domain-result.ts'), 'WaitReason');
    expect(zones).toHaveLength(6);
    expect(reasons).toHaveLength(5);
    for (const z of zones) expect(en, z).toHaveProperty(`domZone_${z}`);
    for (const r of reasons) expect(en, r).toHaveProperty(`domReason_${r}`);
  });

  it('every interruption cause has a phrase (interruptCause_<cause>, FR-IDX-9), and one for none', () => {
    expect(INTERRUPT_CAUSES).toHaveLength(8);
    for (const c of [...INTERRUPT_CAUSES, 'other']) expect(en, c).toHaveProperty(`interruptCause_${c}`);
  });

  it('every t() key used in the source exists in en', () => {
    const panel = readdirSync(resolve(import.meta.dirname, '../src/panel')).map((f) => `src/panel/${f}`);
    const sources = [...panel, 'src/entrypoints/sidepanel/main.ts'].map((f) =>
      readFileSync(resolve(import.meta.dirname, '..', f), 'utf8'),
    );
    const keys = sources.flatMap((s) => [
      ...s.matchAll(/\bt\('([A-Za-z_]+)'/g),
      // Keys are camelCase; a capitalised label is a brand name shown as is ('Google').
      ...s.matchAll(/label: '([a-z][A-Za-z_]*)'/g),
    ]);
    expect(keys.length).toBeGreaterThan(10);
    for (const [, key = ''] of keys) expect(en, key).toHaveProperty(key);
  });
});
