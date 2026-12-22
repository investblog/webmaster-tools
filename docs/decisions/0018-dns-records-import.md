---
type: decision
status: active
tags: [cloudflare, namecheap, dns, nameservers, domains]
project: webmaster-tools
---

# ADR-0018: Copy a domain's DNS records to Cloudflare before switching its nameservers

**Status:** accepted 2026-12-22.

Maintainer decisions of 2026-12-22:
- The records import goes into the next version, together with Namecheap, the Find tab and the vault.
- The nameservers are switched only when the records were copied exactly, or there was nothing to copy.
  When they could not be copied in full, the nameservers stay as they are: the log says why, and the
  domain waits for the switch by hand.
- The "Site address" of the job (FR-DOM-10) wins over the old records for `@` and `www`.

This ADR amends:
- ADR-0007 p. 7 ("no record import"): records are now copied, but only on the Namecheap path below;
- ADR-0016 p. 4–6: `ns_switch` copies the records first and may now hold the switch.

Facts: [research/registrars.md](../research/registrars.md) (host records) and
[research/cloudflare-dns-api.md](../research/cloudflare-dns-api.md#records-import-adr-0018-read-2026-12-22).

## Context
- With "Switch nameservers at Namecheap" ticked (FR-DOM-12), the job moves a domain's DNS to a new
  Cloudflare zone that holds only our TXT record (and the site records, if any). A working site or mail
  on that domain stops at the switch. Today only the start dialog warns about it.
- Namecheap gives a domain's records (`domains.dns.getHosts`) only while the domain is on Namecheap's
  own DNS. On other nameservers it answers `2030288`. This was checked live on the maintainer's
  domains, which are all on other (Cloudflare) nameservers.
- For a domain on other nameservers, only Cloudflare's quick scan can collect records. It runs
  asynchronously with no completion signal, and it misses custom names and DKIM by design. A copy made
  by the scan is never known to be complete.
- Some Namecheap records have no DNS equivalent: URL redirects (`URL`, `URL301`, `FRAME`) and
  Namecheap's mail settings (`MXE`, e-mail forwarding, Private Email). Namecheap says forwarding stops on
  custom nameservers.
- Cloudflare's batch call writes up to 200 records in one transaction. If one record is refused,
  nothing is written. A new Free zone holds 200 records.

## Decision
1. **Where.** In the `ns_switch` step, after reading the domain's current nameservers and before
   `setCustom`. Nothing changes when the nameservers already are the zone's pair (`already`).
2. **Source: Namecheap's own DNS only.** When `getList` reports `IsUsingOurDNS="true"`, `getHosts`
   gives the records. Any other case holds the switch (p. 6) and copies nothing. That includes a domain
   on other nameservers, a `getHosts` refusal (`2030288` → `dns_elsewhere`, any other → `import_failed`),
   and an OK answer without its result element or with `IsUsingOurDNS` not `true`. Such an answer is
   never read as "no records".
3. **Mapping.** Names are relative: `@` is the domain, any other host is `<host>.<domain>` (a wildcard `*`
   too). A name ending in a dot is absolute, as in a zone file, and is kept only under the domain. An
   empty name, or an absolute one elsewhere, is not portable (p. 4). Targets lose a trailing dot. TTL is
   kept when it is 60–86400, otherwise automatic. Every record is DNS-only, as it was before the move:
   `proxied` is left out, and it defaults to false.
   - `A`, `AAAA`, `CNAME`, `TXT` → the same type with `content`;
   - `ALIAS` → `CNAME` (Cloudflare flattens a CNAME at the apex on every plan);
   - `MX` → `content` plus `priority` from `MXPref`;
   - `CAA` (`0 issue "ca.example"`) → `data: {flags, tag, value}`;
   - `NS` on a subdomain → `NS` (a delegation). `NS` on `@` is skipped: Cloudflare serves the apex.
4. **What holds the switch.** The switch is held when any of these is in the answer, and each is named
   in the log:
   - a record type outside p. 3, such as `MXE` or one we do not know, or a name p. 3 cannot place;
   - an `EmailType` other than none, `MX` or `NONE`, in any case. `FWD`, `OX` and `MXE` are mail that
     Namecheap sets up, which may not be in the rows, and an undocumented value is treated the same;
   - URL redirects (`URL`, `URL301`, `FRAME`), unless the domain is parked (below).

   **Parked** means all of these hold:
   - every redirect points to the domain itself (its apex or a subdomain, any scheme);
   - every `CNAME`/`ALIAS` targets `parkingpage.namecheap.com` itself. The host comes from the
     dashboard, not the docs. Another Namecheap host is a product with a site, not the parking page;
   - there is no `A`, `AAAA`, `MX` or `NS`.

   Such a domain shows Namecheap's own page and nothing else, so losing the redirect loses nothing. The
   parking rows are not documented (U-29). The rule errs toward holding: a pattern it does not know is
   held, not switched.
5. **Writing.** The step reads the zone's records first (every page) and leaves out:
   - an imported record identical to one already there (type, name and content, case ignored; TXT
     compared unquoted; an MX also by its priority);
   - an imported `A`/`AAAA`/`CNAME`/`ALIAS` on a name that already has an `A`, `AAAA` or `CNAME` in
     the zone. The zone wins, so the job's site records win (maintainer, 2026-12-22).

   The rest goes in one `batch` call (`posts`). A retry after a lost answer finds those records and
   adds nothing. The switch is held when there are more than 200 records to add, or more than 200 with
   the records the zone already has, since a new Free zone holds 200. A refused batch holds the switch
   with Cloudflare's answer as it gives it, and nothing is written. After the last of the retries for a
   lost answer, the records may be in the zone while the switch is held; a later job finds them and adds
   nothing twice.
6. **Holding.** A held switch is the `ns_held` outcome. Its detail is the reason:
   - `dns_elsewhere` (with the current nameservers);
   - `not_portable` (with the names and types);
   - `mail`;
   - `import_failed` (with Cloudflare's answer);
   - `too_many`;
   - `no_connection` (the zone's Cloudflare connection is gone).

   The item then goes to the same `ns_pending` wait as without Namecheap. The user moves what is
   missing and switches by hand, and the zone poll sees it. `import_failed` is logged as an error; the
   other reasons are not, because the step did what it was asked.
7. **Log.** A successful copy names how many records were copied and their names and types, never
   their contents. Then `switched` follows as today.
8. **Dialog.** The FR-DOM-12 dialog says that records on Namecheap's DNS are copied first, and that a
   domain whose DNS is elsewhere, or whose records cannot be copied in full, is not switched.

## Rejected
- **Switching after a partial copy, with a warning.** The maintainer chose not to: a partial copy is the
  outage this feature exists to prevent.
- **Cloudflare's quick scan as a source for the switch.** It is never known to be complete. Pre-filling
  a held domain's zone from the scan, for the user to review, can come later.
- **A record-by-record write.** A failure halfway would leave a partial zone. The batch writes all or
  nothing, and one call costs less of the limit.
- **Copying into the zone without a switch** (jobs without the Namecheap tick). That is not the risk
  this decision closes. The FR-DOM-9 dialog keeps its warning.

## Consequences
- A domain on Namecheap's DNS with a working site keeps working after the switch. A domain on other
  nameservers is no longer switched by the job. This changes ADR-0016 for those domains: they wait for
  the switch by hand, with the reason in the log.
- One more Namecheap call per domain (`getHosts`) and up to three Cloudflare calls (the records list
  and the batch). NFR-LIM is unchanged in kind.
- U-29 (the real shape of host rows, and the parking rows) is closed by the first live run on a domain
  on Namecheap's DNS.
- The zone wins on its names in any pending zone, including one that was there before the job. A stale
  `A @` left in such a zone beats Namecheap's live record, and the switch goes ahead. The user set that
  zone up; the log names what was left out.
