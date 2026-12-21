// Types for site/build.mjs, for test/site.test.ts.
export const ORIGIN: string;
export const ORIGINS: { readonly en: string; readonly ru: string };
export const LOCALES: readonly ('en' | 'ru')[];
export const SKILLS: Record<string, string>;
export const ABOUT_GUIDES: readonly string[];
export const ARTICLE_GUIDES: readonly string[];
export const GUIDES: readonly string[];
export const PAGES: readonly string[];
export const SECURITY_HEADERS: Readonly<Record<string, string>>;
export const MD_HEADERS: Readonly<Record<string, string>>;
export function mirrorPath(page: string): string;
export function linkHeader(locale: 'en' | 'ru', page: string): string;
export function policySection(text: string, locale: string): string;
export function scriptJson(value: unknown): string;
export interface SiteSettings {
  telegram?: string;
  github?: string;
  video?: string;
  stores?: { chrome?: string; edge?: string; firefox?: string };
}
export function build(out?: string, settings?: SiteSettings): { out: string; telegram: boolean };
