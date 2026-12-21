/** Panel requests about jobs, answered from the store — FR-JOB-1. */

import { cnameOntoJob, normalizeDomain, parseSiteAddress } from '@shared/domains';
import { isReasonKey, RECENT_REQUEST_MS } from '@shared/indexing';
import { jobNeeds } from '@shared/jobs/attention';
import { jobState } from '@shared/jobs/state';
import { type GoogleRef, type Item, type JobKind, jobGoogle, NEEDS_GOOGLE } from '@shared/jobs/types';
import {
  type FindList,
  JOB_NO_GOOGLE,
  type JobSummary,
  type PanelRequest,
  type Responses,
  type ZoneTarget,
} from '@shared/messaging';
import type { JobSettings } from '@shared/settings';
import { decodePair, isHttpUrl, type Site } from '@shared/sitemaps';
import { validResource } from '@/providers/google/automation/selectors';
import type { ZoneMatch } from './cf-zones';
import { previewDomains } from './domain-steps';
import type { NcListing } from './nc-domains';
import type { JobStore } from './store';
import { Validations } from './validation';

/** Per-job item limits (spec: scale, FR-MAP-1, FR-IDX-1). */
export const MAX_ITEMS: Record<JobKind, number> = { domains: 1000, sitemaps: 1000, indexing: 100 };

/** Inputs the panel sends must be well-formed: the background never trusts the panel's preview. */
function checkInputs(kind: JobKind, inputs: unknown): string[] {
  if (!Array.isArray(inputs) || inputs.length === 0 || !inputs.every((i) => typeof i === 'string')) {
    throw new Error('A job needs a non-empty list of inputs');
  }
  if (inputs.length > MAX_ITEMS[kind]) throw new Error(`At most ${MAX_ITEMS[kind]} items per job`);
  if (kind === 'sitemaps' && !inputs.every((i) => isHttpUrl(decodePair(i).feedpath))) {
    throw new Error('Every sitemap must be an http(s) URL');
  }
  // FR-DOM-1: the panel sends normalized hostnames (lowercase, punycode); anything else is refused.
  if (kind === 'domains' && !inputs.every((i) => normalizeDomain(i) === i)) {
    throw new Error('Every domain must be a normalized hostname');
  }
  // FR-DOM-1: one item per domain — a duplicate would spend Google quota twice on the same domain.
  if (kind === 'domains' && new Set(inputs).size !== inputs.length) throw new Error('Duplicate domains');
  // FR-IDX-1: http(s) URLs, each once — a duplicate would be requested twice; kept in the form the page
  // and the property check compare (`new URL(x).href`, without `#fragment`: the same page for Google).
  if (kind === 'indexing') {
    if (!inputs.every(isHttpUrl)) throw new Error('Every URL must be an http(s) URL');
    const urls = inputs.map((i) => {
      const u = new URL(i);
      u.hash = '';
      return u.href;
    });
    if (new Set(urls).size !== urls.length) throw new Error('Duplicate URLs');
    return urls;
  }
  return inputs;
}

export interface JobsApiDeps {
  store: JobStore;
  now: () => number;
  /** Kinds the engine has step handlers for — only these can be created. */
  creatable: ReadonlySet<JobKind>;
  /** FR-MAP-1: the Search Console properties of one Google account. */
  listSites: (account: string) => Promise<Site[]>;
  /** FR-AUTH-7: a signed-in Google account, to bind a job to; undefined if there is none such. */
  googleAccount: (account: string) => Promise<GoogleRef | undefined>;
  /** FR-DOM-2: the Cloudflare zone a domain's TXT would go to (the steps' own resolver). */
  resolveZone: (domain: string) => Promise<ZoneMatch>;
  /** ADR-0007: Cloudflare connections a domain job may add domains to. */
  zoneTargets: () => Promise<ZoneTarget[]>;
  /** FR-DOM-12: the domain lists of the Namecheap connections (the steps' own cache); none — no Namecheap. */
  registrars?: () => Promise<NcListing[]>;
  /** FR-DOM-12: whether any Namecheap connection is saved (no network). */
  hasRegistrar?: () => Promise<boolean>;
  /** FR-FIND-4: where every domain lives; `refresh` forgets the cached lists first. */
  find?: (refresh: boolean) => Promise<FindList>;
  /** FR-SET-4: the job settings a new job copies into its params. */
  settings: () => Promise<JobSettings>;
  /** A job changed: wake the engine, notify panels. */
  changed: () => void;
  /** Storage was freed by deleting a job (FR-JOB-6). */
  freed: () => Promise<void>;
  storageFull: () => boolean;
}

export async function summarize(store: JobStore): Promise<JobSummary[]> {
  const [jobs, session] = await Promise.all([store.listJobs(), store.sessionItem()]);
  return Promise.all(
    jobs.map(async (job) => {
      const items = await store.getItems(job.id);
      const counts: JobSummary['counts'] = {};
      for (const i of items) counts[i.status] = (counts[i.status] ?? 0) + 1;
      // FR-IDX-10: the URL being clicked, else the one the session handed out, still queued (not cancelled).
      const offered = items.find((i) => i.id === session?.itemId && i.status === 'queued');
      const current = (items.find((i) => i.status === 'requesting') ?? offered)?.input;
      return {
        ...job,
        ...(current !== undefined && { current }),
        // ADR-0009 p. 8: the record as it is — an abandoned one is the sweep's to end, not the list's.
        ...(session?.jobId === job.id && { live: true as const }),
        state: jobState(
          job.control,
          items.map((i: Item) => i.status),
          job.validation,
        ),
        counts,
        needs: jobNeeds(job, items),
        activeAt: items.reduce((at, i) => Math.max(at, i.updatedAt), job.updatedAt),
      };
    }),
  );
}

/**
 * The items a panel action names and their `updatedAt` as shown. `required`: both must be there (a
 * selection is never widened to "all" by a missing list).
 */
function checkSelection(ids: unknown, seen: unknown, required: boolean): void {
  if ((ids !== undefined || required) && !(Array.isArray(ids) && ids.every((id) => typeof id === 'string')))
    throw new Error('Bad itemIds');
  if (
    (seen !== undefined || required) &&
    !(typeof seen === 'object' && seen !== null && Object.values(seen).every((v) => typeof v === 'number'))
  )
    throw new Error('Bad seen');
}

/** FR-IDX-12: the validation step over the same store (it keeps nothing between messages). */
const validations = (deps: JobsApiDeps) => new Validations(deps.store, deps.now, deps.changed, deps.storageFull);

export async function handleJobs(msg: PanelRequest, deps: JobsApiDeps): Promise<Responses[PanelRequest['type']]> {
  const { store, now, changed } = deps;
  switch (msg.type) {
    case 'JOBS_LIST':
      return { jobs: await summarize(store) };
    case 'JOB_ITEMS':
      return { items: await store.getItems(msg.jobId) };
    case 'JOB_CONTROL':
      // The panel pauses and continues (a paused or interrupted job); anything else is refused here.
      if (msg.control !== 'active' && msg.control !== 'paused') throw new Error('Unknown control');
      if (msg.seenAt !== undefined && typeof msg.seenAt !== 'number') throw new Error('Bad seenAt');
      await store.setControl(msg.jobId, msg.control, now(), msg.seenAt);
      changed();
      return { ok: true };
    case 'JOB_CANCEL':
      await store.cancelJob(msg.jobId, now());
      changed();
      return { ok: true };
    case 'JOB_DELETE':
      await store.deleteJob(msg.jobId);
      await deps.freed();
      changed();
      return { ok: true };
    case 'JOBS_DELETE_FINISHED': {
      const ids: unknown = msg.jobIds;
      if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string')) throw new Error('Bad jobIds');
      let deleted = 0;
      for (const id of new Set(ids)) if (await store.deleteFinished(id, now())) deleted++;
      if (deleted) {
        await deps.freed();
        changed();
      }
      return { deleted };
    }
    case 'ENGINE_STATUS':
      return { storageFull: deps.storageFull() };
    case 'JOB_UNKNOWN': {
      // A wrong list is refused, never widened to "all" (ADR-0008 p. 6): retry asks Google again.
      if (!(['requested', 'retry', 'skip'] as const).includes(msg.action)) throw new Error('Unknown action');
      if (typeof msg.jobId !== 'string' || !msg.jobId) throw new Error('Bad jobId');
      checkSelection(msg.itemIds, msg.seen, false);
      const n = await store.resolveUnknown(msg.jobId, msg.action, now(), msg.itemIds, msg.seen);
      changed();
      return { changed: n };
    }
    case 'JOB_VALIDATE': {
      if (typeof msg.jobId !== 'string' || !msg.jobId) throw new Error('Bad jobId');
      if (!Number.isInteger(msg.tabId) || msg.tabId < 0) throw new Error('Bad tabId');
      if (typeof msg.seenAt !== 'number') throw new Error('Bad seenAt');
      return validations(deps).start(msg.jobId, msg.tabId, msg.seenAt);
    }
    case 'JOB_VALIDATION': {
      if (msg.action !== 'requested' && msg.action !== 'skip') throw new Error('Unknown action');
      if (typeof msg.jobId !== 'string' || !msg.jobId) throw new Error('Bad jobId');
      if (typeof msg.seenAt !== 'number') throw new Error('Bad seenAt');
      await validations(deps).decide(msg.jobId, msg.action, msg.seenAt);
      return { ok: true };
    }
    case 'JOB_RETRY': {
      // A selection with its versions, or none at all (every error): never a list without `seen`.
      if (msg.itemIds !== undefined || msg.seen !== undefined) checkSelection(msg.itemIds, msg.seen, true);
      // FR-AUTH-5: a signed-out account's failed steps go back as blocked_google, not as runnable work.
      const job = await store.getJob(msg.jobId);
      const needsGoogle = !!job && NEEDS_GOOGLE.has(job.kind);
      const google = job && needsGoogle ? jobGoogle(job) : undefined;
      // FR-AUTH-7: a job made before its account was recorded would run its dns/zone/site steps with none.
      if (needsGoogle && !google) throw new Error(JOB_NO_GOOGLE);
      const signedIn = !google || (await deps.googleAccount(google.sub)) !== undefined;
      const retried = await store.retryFailed(msg.jobId, now(), signedIn, msg.itemIds, msg.seen);
      changed();
      return { retried };
    }
    case 'JOB_ITEMS_CANCEL': {
      if (typeof msg.jobId !== 'string' || !msg.jobId) throw new Error('Bad jobId');
      checkSelection(msg.itemIds, msg.seen, true);
      const cancelled = await store.cancelItems(msg.jobId, msg.itemIds, now(), msg.seen);
      if (cancelled) changed();
      return { cancelled };
    }
    case 'SITES_LIST':
      return { sites: await deps.listSites(msg.account) };
    case 'DOMAINS_PREVIEW': {
      const domains = checkInputs('domains', msg.domains);
      return previewDomains(
        domains,
        await deps.listSites(msg.account),
        deps.resolveZone,
        deps.zoneTargets,
        deps.registrars,
      );
    }
    case 'JOB_CHECK_NOW': {
      const checked = await store.checkNow(msg.jobId, now());
      if (checked) changed();
      return { checked };
    }
    case 'FIND_LIST':
      if (!deps.find) throw new Error('Find is not available');
      return deps.find(msg.refresh === true);
    case 'IDX_RECENT':
      return { urls: await store.indexingRecent(now() - RECENT_REQUEST_MS) };
    case 'JOB_CREATE': {
      if (!deps.creatable.has(msg.kind)) throw new Error(`Jobs of kind ${msg.kind} are not available yet`);
      const inputs = checkInputs(msg.kind, msg.inputs);
      if (msg.kind !== 'indexing' && msg.reason !== undefined) throw new Error('Only an indexing job has a reason');
      const params: Record<string, unknown> = {};
      if (NEEDS_GOOGLE.has(msg.kind)) {
        // The job runs under this account to the end (FR-AUTH-7); a signed-out one cannot start it.
        const google = typeof msg.account === 'string' ? await deps.googleAccount(msg.account) : undefined;
        if (!google) throw new Error('blocked_google');
        params.google = google;
      }
      // FR-IDX-3 / ADR-0009 p. 3: the property of the GSC tab the job was made in; Continue needs the same.
      if (msg.kind === 'indexing') {
        const resource = typeof msg.resource === 'string' ? validResource(msg.resource) : null;
        if (!resource) throw new Error('An indexing job needs the Search Console property of the tab');
        params.resource = resource;
        // FR-IDX-2a / ADR-0010: a known reason only — its fix is validated at the end of the job.
        if (msg.reason !== undefined) {
          if (!isReasonKey(msg.reason)) throw new Error('Unknown indexing reason');
          params.reason = msg.reason;
        }
      }
      // FR-DOM-4: the limit is fixed for this job; a later settings change applies to new jobs only.
      if (msg.kind === 'domains') params.dnsWaitMs = (await deps.settings()).dnsWaitHours * 3_600_000;
      // ADR-0007 p. 1: adding domains to Cloudflare is chosen per job; the account comes from here, not the panel.
      if (msg.kind === 'domains' && msg.createZone !== undefined) {
        const { connectionId, accountId } = msg.createZone;
        const target = (await deps.zoneTargets()).find(
          (t) => t.connectionId === connectionId && t.accountId === accountId,
        );
        if (!target) throw new Error('This Cloudflare connection cannot add domains to this account');
        params.createZone = { connectionId: target.connectionId, accountId: target.accountId };
      }
      // FR-DOM-10: site records only with zones the job adds; the address is checked here, not trusted.
      if (msg.siteRecord !== undefined) {
        if (msg.kind !== 'domains' || !params.createZone)
          throw new Error('Site records need domains added to Cloudflare');
        const site = parseSiteAddress(String(msg.siteRecord.address));
        if (!site) throw new Error('The site address is neither an IPv4 address nor a host name');
        if (cnameOntoJob(site, inputs)) {
          throw new Error('The site address is one of the domains of the job');
        }
        params.siteRecord = { ...site, proxied: msg.siteRecord.proxied === true };
      }
      // FR-DOM-12: only a domain job, and only while there is a Namecheap connection to switch with.
      if (msg.switchNs === true) {
        if (msg.kind !== 'domains') throw new Error('Only a domain job switches nameservers');
        if (!(await deps.hasRegistrar?.())) throw new Error('There is no Namecheap connection');
        params.switchNs = true;
      }
      const job = await store.createJob(msg.kind, inputs, params, now());
      changed();
      return { jobId: job.id };
    }
    default:
      throw new Error(`Unknown message type: ${(msg as { type?: unknown }).type}`);
  }
}
