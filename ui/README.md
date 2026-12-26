# Gaja UI

The web UI of Gaja (English and German): browse, search and review the indexed documents, find duplicates and check
data quality; the settings page manages the document types, the tag rules and the views. React 19, Vite, Tailwind 4
and shadcn (Base UI); PDFs are shown with pdf.js. It uses hash routes (`#/documents/12`) and talks only to the Gaja
API under `/api/v1`.

## Development

```bash
pnpm install
uv run gaja-server     # in the project root: the API on :8088
pnpm dev               # Vite dev server; proxies /api to the API (override with GAJA_API=http://host:port)
```

| Script         | Purpose                                                                                 |
| -------------- | --------------------------------------------------------------------------------------- |
| `pnpm build`   | Type-check and build to `dist/`, which `gaja-server` serves at `/`                      |
| `pnpm test`    | Unit tests (vitest)                                                                     |
| `pnpm lint`    | ESLint                                                                                  |
| `pnpm format`  | Format with Prettier (`.prettierrc.json`); `pnpm format:check` only checks              |
| `pnpm gen:api` | Regenerate `src/lib/api-types.ts` from the running server's OpenAPI schema (`GAJA_API`) |

## Layout

| Path                 | Content                                                                                  |
| -------------------- | ---------------------------------------------------------------------------------------- |
| `src/app-router.tsx` | Routes                                                                                   |
| `src/apps/dms/`      | The pages: documents, document detail, duplicates, data quality                          |
| `src/apps/settings/` | The settings page: document types, tag rules, views                                      |
| `src/components/`    | Layout, sidebar, viewers (PDF, office), tables, forms; `ui/` holds the shadcn components |
| `src/lib/`           | API client and generated types, error messages, labels, helpers                          |
| `src/i18n/`          | UI texts: `en.ts` (the keys), `de.ts`; `t()` / `tx()`, the locale                        |

## Languages

Texts go through `t('key', { param })` from `@/i18n`; `en.ts` defines the keys, every other language file must have
the same ones (the type checks it, a test checks the placeholders). A message with `{ one, other }` is picked by the
parameter `count`. To add a language: copy `de.ts`, translate it, and add it to `LOCALES` and `MESSAGES` in
`src/i18n/index.ts`. Switching the language reloads the page, so texts built once (columns, labels) may call `t()`
anywhere.
