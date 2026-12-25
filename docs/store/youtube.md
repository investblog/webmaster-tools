---
type: guide
status: draft
tags: [stores, video, youtube]
project: webmaster-tools
---

# YouTube — the promo video

The video: https://youtu.be/A0bOuKL0HC4 — English voice, 2:06, subtitles in the 21 listing languages
(English source; the others are uploaded as `.srt` files with timing). Every claim here traces to
[listing.md](listing.md); change them together. Chapters follow the video's timeline (YouTube: the first
at 0:00, at least three, each ≥ 10 s).

**Before 1.1 is in the stores:** keep the line about version 1.1 — the video shows "Check URLs" and the
recognised "Validation Started", which come with 1.1. Remove it in every language once 1.1 is published.

## Title and description per language

[youtube/<lang>.txt](youtube/): line 1 the title (≤ 100), a blank line, then the description (≤ 5000),
in the 21 listing languages. English is the video's own; the others go to YouTube Studio →
Subtitles → the language → "Title & description", next to that language's subtitles.

- The status name ("Crawled – currently not indexed") is the one the listing in that language uses:
  Search Console's own wording where it was checked, the English one where it was not.
- The buttons seen in the video ("Check URLs", "Validation Started") stay in English, as on screen.
- English and the other languages link webmaster.software; Russian links ru.webmaster.software.

`test/store-listing.test.ts` keeps every language, the limits, the chapters' times of English and the links.

## Tags (one set for every language)

```text
Google Search Console, request indexing, crawled currently not indexed, discovered currently not indexed, validate fix, bulk indexing, submit sitemap, site verification, Cloudflare, browser extension, SEO
```
