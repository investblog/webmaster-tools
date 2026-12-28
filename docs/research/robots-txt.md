---
type: research
status: active
tags: [robots-txt, googlebot, check-urls, indexing]
project: webmaster-tools
---

# How Googlebot reads robots.txt (2026-12-28)

Facts behind the `robots_blocked` verdict of "Check URLs" (FR-IDX-2b). Sources, read 2026-12-28:
[Google, "How Google interprets the robots.txt specification"](https://developers.google.com/search/docs/crawling-indexing/robots/robots_txt),
[RFC 9309](https://www.rfc-editor.org/rfc/rfc9309.html) and Google's open-source parser
[`google/robotstxt` `robots.cc`](https://github.com/google/robotstxt/blob/master/robots.cc). Points marked
*(parser)* come from `robots.cc` only, not from the page.

The check's rule for everything below: **a wrong "blocked" drops a good URL from a job; a missed one is
what happens without the check.** Every doubt resolves to "no mark".

## Which file

- A file applies "only to the host, protocol, and port number where the robots.txt file is hosted": the
  URL's own origin. `www.` and the bare host, http and https, every subdomain — each has its own file.
- Fetched by a plain `GET` of `/robots.txt`.

## Status of the answer

| Answer | Google | The check |
|---|---|---|
| 2xx | the rules apply | the rules apply (200 only) |
| 3xx | follows at least five hops, then as 404 | the browser follows; a target it may not read → as an error |
| 4xx except 429 | "as if a valid robots.txt file didn't exist": no limits | no limits |
| 429, 5xx | stops crawling 12 h, then the cached copy up to 30 days | unknown → no mark |
| network error, timeout | "generally stops crawling the site" | unknown → no mark |

A 5xx is Google stopping the whole site for a while, not a verdict on the URL: the check says nothing.

## The file

- 500 KiB; "content which is after the maximum file size is ignored".
- UTF-8 text; lines end with CR, LF or CR LF; a leading BOM is ignored; `#` starts a comment; invalid
  lines are ignored (an HTML page in place of the file gives no rules — a parked domain).
- Fields: `user-agent`, `allow`, `disallow`, `sitemap`; others (`crawl-delay`) are ignored. Field names are
  case-insensitive. *(parser)* Misspellings are taken: `useragent`, `user agent`; `dissallow`, `dissalow`,
  `disalow`, `diasllow`, `disallaw`; whitespace instead of the colon.

## The group

- Googlebot follows "the group with the most specific user agent that matches"; others are ignored. A
  `googlebot-news` or `googlebot-image` group is not Googlebot's (a related entry "is only valid if it's
  specifically matching"). With no `googlebot` group the `*` group applies; with neither, nothing does.
- Several groups for the same agent are combined; the `*` group is not combined with a specific one.
- Consecutive `user-agent` lines share one group; a `sitemap` line does not end a group.
- *(parser)* The token is the leading run of letters, `-` and `_`: `googlebot/2.1` and `googlebot*` are
  `googlebot`; matched case-insensitively.
- The order of groups in the file does not matter.

## Matching a URL

- Against the path and the query (Google's examples: `/fish` matches `/fish.php?id=anything`; `/*.php$`
  does not match `/filename.php?parameters`), case-sensitive, from the first character.
- `*` is any run of characters, `$` the end of the URL; a trailing `*` changes nothing.
- An empty `disallow:` or `allow:` value is ignored.
- Raw UTF-8 in a rule equals its percent-encoded form (`/foo/bar/ツ` = `/foo/bar/%E3%83%84`).
- **Precedence:** the longest rule path wins; on a tie — "including those with wildcards" — the least
  restrictive (allow). *(parser)* The length is the rule as written (after escape normalisation), `*` and
  `$` included: `disallow: /*.htm` (8) beats `allow: /page` (5) for `/page.htm`, as in Google's table.
- *(parser)* `allow: /dir/index.html` (or `.htm`) also allows `/dir/$`.

Google's precedence table, the test vectors of `test/robots.test.ts`:

| URL | Rules | Applies |
|---|---|---|
| `/page` | `allow: /p`, `disallow: /` | allow |
| `/folder/page` | `allow: /folder`, `disallow: /folder` | allow |
| `/page.htm` | `allow: /page`, `disallow: /*.htm` | disallow |
| `/page.php5` | `allow: /page`, `disallow: /*.ph` | allow |
| `/` | `allow: /$`, `disallow: /` | allow |
| `/page.htm` | `allow: /$`, `disallow: /` | disallow |
