# Contributing

Thanks for taking a look. Issues and pull requests are welcome.

## Before you code

- **Read the spec first.** [docs/spec.md](docs/spec.md) says what v1 does. If your change alters
  behaviour, update the spec in the same pull request.
- Larger design choices are recorded in [docs/decisions/](docs/decisions/). If you change one,
  add a new ADR rather than rewriting history.
- Facts about Google, Cloudflare and browser APIs come from official documentation. Cite the
  page in [docs/research/](docs/research/); do not rely on memory.

## Working on the code

```bash
pnpm install
pnpm dev        # Chrome; pnpm dev:firefox for Firefox
pnpm check      # must pass: typecheck + Biome + Vitest
```

- Write the test first and watch it fail, then write the code.
- Keep changes small and in the existing style (`pnpm lint:fix` formats).
- Official API calls go in `src/providers/<console>/api/`. UI automation goes in
  `src/providers/<console>/automation/`, with all selectors in that console's `selectors.ts`.
- User-facing text goes in `public/_locales/en` and `public/_locales/ru` together.

## Testing against real consoles

Search Console, Cloudflare and other consoles are real accounts. Test on properties and zones you
own and can afford to change. The indexing automation uses real daily quota.
