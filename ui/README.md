# Gaja UI

The web UI of Gaja (German): browse, search and review the indexed documents, manage document types and views,
find duplicates and check data quality. React 19, Vite, Tailwind 4 and shadcn (Base UI); PDFs are shown with
pdf.js. It uses hash routes (`#/dokumente/12`) and talks only to the Gaja API under `/api/v1`.

## Development

```bash
pnpm install
uv run gaja-server     # in the project root: the API on :8088
pnpm dev               # Vite dev server; proxies /api to the API (override with GAJA_API=http://host:port)
```

| Script | Purpose |
|---|---|
| `pnpm build` | Type-check and build to `dist/`, which `gaja-server` serves at `/` |
| `pnpm test` | Unit tests (vitest) |
| `pnpm lint` | ESLint |
| `pnpm gen:api` | Regenerate `src/lib/api-types.ts` from the running server's OpenAPI schema (`GAJA_API`) |

## Layout

| Path | Content |
|---|---|
| `src/app-router.tsx` | Routes |
| `src/apps/dms/` | The pages: documents, document detail, types, duplicates, data quality |
| `src/components/` | Layout, sidebar, viewers (PDF, office), tables, forms; `ui/` holds the shadcn components |
| `src/lib/` | API client and generated types, error messages, labels, helpers |
