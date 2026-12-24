---
type: design
status: active
tags: [ui, theme, palette, contrast, 301-ui]
project: webmaster-tools
---

# Panel palette and patterns (2026-12-11)

**Where things come from.** The control recipe (sizes, pills, radii, spacing), drawers and buttons come
from the 301-ui design system, through its side-panel adaptation in the sibling extension
[cloudflare-tools](https://github.com/investblog/cloudflare-tools). The colours are **not** from the 301
guide: they are derived from the extension's first logo draft (<https://www.svgviewer.dev/s/gNf0PhQE>), which has three colours — orange `#f75622`, navy
`#0a0745` and white; the monkey logo of 2026-12-24 keeps the same three. Tokens: `src/entrypoints/sidepanel/theme.css`; a logo change means editing
`--logo-orange` / `--logo-navy` and recomputing the palette below.

## How the palette is derived

| Role | Dark theme | Light theme | Source |
|---|---|---|---|
| Background / raised / soft | `#0b0a24` / `#131136` / `#1b1946` | `#ffffff` / `#f6f5fb` / `#eeedf7` | logo navy towards black; white with a touch of navy |
| Text / muted | `#eceaf7` / `#a9a7cc` | `#0a0745` / `#55537a` | white tinted blue; logo navy |
| Primary button (fill) | `#f75622`, hover `#ff7448` | same | logo orange |
| Text on the primary button | `#0a0745` | `#0a0745` | navy: 5.6:1; white on this orange is 3.3:1 and fails AA |
| Accent (links, focus) | `#ff7448` | `#bf3a0d` | orange; `#f75622` on white is 3.3:1, so it is darkened for text |
| Field borders | `#6a68a0` | `#8a88ae` | navy, ≥ 3:1 against the field background (WCAG 1.4.11) |

The logo has **no** status colours (error, success, warning): their hues come from 301-ui, with the
lightness tuned for these backgrounds. Destructive actions ("Delete", "Remove") are outlined red buttons
without a fill: a red fill next to the orange primary button would read as the same kind of button.

## Checks

`test/theme-contrast.test.ts` reads `theme.css` and requires, for both themes: 4.5:1 — text, muted
text, accent and status colours on all three surfaces, and the primary button's label on its fill and on
hover; 3:1 — field border, focus ring (solid, accent colour), outline of the selected tab. The test first
makes sure the light block is parsed separately from the dark one. Proven by mutation: orange `#f75622`
as the light theme's accent, or a dark border `#3a3870`, makes the test fail.

## Patterns

- Buttons: `.btn` + `--primary | --ghost | --danger`, `--sm`; one primary per block.
- Drawer (`src/panel/drawer.ts`) — a modal `<dialog>` (background inert, Tab does not leave it), a panel
  on the right at 88 % width; Escape, a click on the strip to its left and "×" close it, and focus
  returns to the button that opened it (if that is gone — to the Jobs tab). A job's items are shown in it
  as a stack of "field: value" records, not as a table: nine columns do not fit in 360 px.
- Tabs — pills with an icon; in a narrow panel (≤ 30rem) unselected tabs show only the icon (the name is
  in `aria-label` and the tooltip) so the bar fits on one line; keyboard follows the ARIA tabs pattern
  (one Tab stop, arrows, Home/End).
- Form sections and records in the drawer — `fieldset.fieldset-group` with the `legend` on the border
  (as in 301-ui): the heading does not take a line of its own. An item record: the legend is the item
  itself (e.g. the sitemap URL), "field: value" pairs below; statuses are shown with labels from
  `_locales` (`itemStatus_*`), not as codes.
- Icons — 301-ui mono glyphs (`currentColor`), copied to `src/assets/icons/`; `pnpm run build:icons`
  builds the sprite `public/icons-sprite.svg`; markup is `<svg><use href="/icons-sprite.svg#i-<name>">`
  via `icon()`/`withIcon()` from `@shared/icons`. `test/icons.test.ts` checks the name list (`ICONS`),
  the sprite and the sources against each other. An icon repeats the meaning of its label and is hidden
  from screen readers (`aria-hidden`).
- 301-ui brand marks — `src/assets/icons/brand/`, in the sprite as `i-brand-<name>`: Google and
  Cloudflare in their own colours (legends of the Connections sections); the 301.st mark is recoloured to
  `currentColor` — blue `#4DA3FF` in the dark theme, ink `#111111` in the light one (301-ui rule: blue on
  white is 2.6:1). The "Powered by 301.st" footer links to the developer, as in cloudflare-tools; the
  manifest's `homepage_url` is 301.st too.
- Logo (since 2026-12-24) — the monkey: the extension takes the "monkey jobs" in the consoles off your
  hands. The owner's drawing as a traced SVG (<https://www.svgviewer.dev/s/gmd9sVxO>), cleaned for the
  icon: crumbs and hairline slivers dropped, the curves refitted (2065 segments → 195; the face edge and
  the brow band, doubled in the trace, more loosely; 0.5 % of the pixels differ, all on the edges). Two
  sources in `src/assets/`, one navy drawing (fur, brow band, nose and mouth) over different under-
  layers: `logo.svg` — an orange face (the fur's face opening) and white eyes (the band's eye openings);
  `logo-dark.svg` — the whole silhouette in white with an 18-unit white rim, as navy fur on a dark
  browser toolbar is 1.2–1.5:1 and disappears. Tests keep the drawing identical in both, each under-layer
  derived from the drawing's own outlines, and the mark inside its square canvas, rim included.
- Which logo where: the extension icon (`icons`, `action.default_icon`, the Firefox sidebar, the
  extensions page, the store) is the white-faced one: Chromium does not know the toolbar colour. Firefox
  picks by itself (`theme_icons`, Firefox only, MDN): white-faced on a dark toolbar, orange-faced on a
  light one (`icon-plain-16/32.png`). The panel header and the site switch the logo with the theme; the
  orange-faced source is for light backgrounds we choose ourselves (site, promo, docs).
- `pnpm run build:icons` renders the PNGs (resvg) from the sources as drawn, at every size. The earlier
  line logo (a hand under a cloud) had a "small master" with thickened lines for 16/32 px; on this
  filled mark thickening shrinks the face and closes the eyes, so it is gone.
- Picking a value — not a native `<select>` (301-ui: "No native `<select>`") but `createSelector`
  (`src/panel/selector.ts`): a chip button with `aria-haspopup="listbox"` + a `role="listbox"` menu.
  ↓/↑ open it, arrows/Home/End move, Enter picks, Escape closes only the menu (inside a drawer a second
  Escape closes the drawer), Tab and a click outside close it.
- A disabled primary button is neutral (background `--bg-soft`, muted text), not a half-transparent
  orange.
- Theme — the `data-theme` attribute on `<html>` (`src/shared/theme.ts`, as in cloudflare-tools): by
  default it follows `prefers-color-scheme`; the header button (`theme-light-dark`) switches it and
  remembers the choice in `localStorage`; switching back to the system theme forgets the choice. Before
  the first paint the theme is set by `public/theme-init.js` in `<head>` (MV3 forbids inline scripts),
  with the same rule — a test keeps the two in step. The button's label names the theme it switches to.
  Clearing site data in Firefox may reset the choice to the system theme — acceptable, as in
  cloudflare-tools. No `light-dark()` and no CSS nesting (a rule set before the minimum Firefox version
  was fixed at 140).
- Sitemaps icon — `target` from the 301-ui set (a node diagram); `directions-fork` stays with the mode
  picker.
