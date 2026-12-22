/** i18n — interface catalogs in public/_locales/{en,ru} (the other locales carry the store name and description only); a missing key shows itself, so it is noticed (NFR-I18N). */

type MessageKey = Parameters<typeof browser.i18n.getMessage>[0];

/** Keys are also built at runtime (`jobState_${state}`); test/locales.test.ts checks the literal ones. */
export function t(key: string, ...substitutions: string[]): string {
  return browser.i18n.getMessage(key as MessageKey, substitutions.length > 0 ? substitutions : undefined) || key;
}
