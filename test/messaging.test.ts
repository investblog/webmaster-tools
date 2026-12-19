import { isAllowedSender } from '@shared/messaging';
import { describe, expect, it } from 'vitest';

const ID = 'ext-id';
const ORIGIN = 'chrome-extension://ext-id/';
const panel = { id: ID, url: `${ORIGIN}sidepanel.html` };
const gscTab = { id: ID, url: 'https://search.google.com/search-console/inspect?resource_id=x', tab: {} };

describe('isAllowedSender — NFR-SEC-3', () => {
  it('accepts any type from our own extension pages', () => {
    expect(isAllowedSender(panel, 'JOBS_LIST', ID, ORIGIN)).toBe(true);
    expect(
      isAllowedSender({ ...panel, url: 'moz-extension://uuid/sidebar.html' }, 'JOBS_LIST', ID, 'moz-extension://uuid/'),
    ).toBe(true);
  });

  it('accepts only indexing types from the GSC content script', () => {
    expect(isAllowedSender(gscTab, 'IDX_HEARTBEAT', ID, ORIGIN)).toBe(true);
    expect(isAllowedSender(gscTab, 'JOBS_LIST', ID, ORIGIN)).toBe(false);
    expect(isAllowedSender(gscTab, 'JOB_DELETE', ID, ORIGIN)).toBe(false);
  });

  it('rejects content scripts on other pages, including look-alike hosts', () => {
    expect(isAllowedSender({ ...gscTab, url: 'https://example.com/' }, 'IDX_HEARTBEAT', ID, ORIGIN)).toBe(false);
    expect(
      isAllowedSender({ ...gscTab, url: 'https://search.google.com.evil.io/search-console' }, 'IDX_X', ID, ORIGIN),
    ).toBe(false);
    expect(isAllowedSender({ ...gscTab, url: 'https://search.google.com/search' }, 'IDX_X', ID, ORIGIN)).toBe(false);
    expect(isAllowedSender({ ...gscTab, url: 'https://search.google.com/search-consolex/' }, 'IDX_X', ID, ORIGIN)).toBe(
      false,
    );
    expect(
      isAllowedSender({ ...gscTab, url: 'https://search.google.com/u/x/search-console' }, 'IDX_X', ID, ORIGIN),
    ).toBe(false);
  });

  it('accepts every GSC page address: Overview without a slash and a second Google account (ADR-0009)', () => {
    for (const url of [
      'https://search.google.com/search-console?resource_id=x',
      'https://search.google.com/search-console',
      'https://search.google.com/u/1/search-console?resource_id=x',
      'https://search.google.com/u/12/search-console/inspect?resource_id=x&id=y',
    ])
      expect(isAllowedSender({ ...gscTab, url }, 'IDX_NEXT', ID, ORIGIN), url).toBe(true);
  });

  it('ADR-0010 p. 4: the validation step sends from the reason page; JOB_VALIDATE* stay panel-only', () => {
    const url = 'https://search.google.com/u/1/search-console/index/drilldown?resource_id=x&item_key=CAMYFyAC';
    for (const type of ['IDX_VAL_ASK', 'IDX_VAL_REQUESTING', 'IDX_VAL_RESULT'])
      expect(isAllowedSender({ ...gscTab, url }, type, ID, ORIGIN), type).toBe(true);
    for (const type of ['JOB_VALIDATE', 'JOB_VALIDATION'])
      expect(isAllowedSender({ ...gscTab, url }, type, ID, ORIGIN), type).toBe(false);
  });

  it('rejects other extensions, missing url and non-string types', () => {
    expect(isAllowedSender({ ...panel, id: 'other' }, 'JOBS_LIST', ID, ORIGIN)).toBe(false);
    expect(isAllowedSender({ id: ID }, 'JOBS_LIST', ID, ORIGIN)).toBe(false);
    expect(isAllowedSender(panel, 42, ID, ORIGIN)).toBe(false);
    expect(isAllowedSender(panel, undefined, ID, ORIGIN)).toBe(false);
  });

  it('our page opened in a tab is still an extension page', () => {
    expect(isAllowedSender({ ...panel, tab: {} }, 'JOBS_LIST', ID, ORIGIN)).toBe(true);
  });

  it('a GSC URL without a tab is not a content script', () => {
    expect(isAllowedSender({ ...gscTab, tab: undefined }, 'IDX_HEARTBEAT', ID, ORIGIN)).toBe(false);
  });
});
