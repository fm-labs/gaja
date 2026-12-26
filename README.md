# Gaja

A small document management system. Gaja indexes a folder of PDFs and office files **in place**: it never copies,
moves or changes the files. It extracts their text (with OCR for scanned PDFs), renders thumbnails, and stores
everything in SQLite with full-text search. A web UI and an HTTP API (`/api/v1`) let you browse, search, type,
tag and review documents.

## Quick start (Docker)

```bash
GAJA_DOCUMENTS=~/Documents docker compose up -d     # gaja + Apache Tika, UI on http://127.0.0.1:8088
docker compose run --rm gaja gaja-ingest /documents # index the mounted folder (or "Ordner importieren" in the UI)
```

Index from inside the container: the database stores absolute paths, and they must match the paths the server sees.
Data (database, cache, views) lives in the `gaja-data` volume.

## Local setup

Needs Python ≥ 3.14 with [uv](https://docs.astral.sh/uv/), Node with pnpm, and for OCR `tesseract` and `poppler`.
Office files are extracted by [Apache Tika](https://tika.apache.org/) (`docker compose up -d tika`).

```bash
pnpm --dir ui install && pnpm --dir ui build   # build the web UI
uv run gaja-ingest ./path/to/files            # index a folder (again to pick up changes)
uv run gaja-server                            # API + UI on http://127.0.0.1:8088
```

To index from the UI ("Ordner importieren" on the document list), tell the server which folders it may index:
`gaja-server --ingest-dir ./path/to/files` (repeatable) or `GAJA_INGEST_DIRS` (separated by `:`). The UI can only
start an ingest of these folders, one at a time, and shows its progress.

| Command | Purpose |
|---|---|
| `gaja-ingest <dir>` | Index a folder in place |
| `gaja-server` | Serve the API (`/api/v1`, docs at `/docs`) and the web UI |
| `gaja-tag` | Fill in type, tags and metadata by rules, optionally via a local LLM (Ollama) |
| `gaja-seed` | Add the seed document types |
| `gaja-stats` | Data quality checks and statistics |
| `gaja-tika` | Detect / extract office files with Tika |

All commands take `--help`. For UI development, run `pnpm --dir ui dev` next to the server.

## Configuration

| Variable | Default |
|---|---|
| `GAJA_DMS_DB` | `./data/gaja.db` |
| `GAJA_DMS_CACHE` | `./data/gaja/.cache` |
| `GAJA_DMS_VIEWS` | `./data/gaja/views.json` (edited on the settings page) |
| `GAJA_DMS_RULES` | `./data/gaja/tag-rules.json` (the rules of `gaja-tag`; edited on the settings page) |
| `GAJA_UI_DIR` | `ui/dist` |
| `GAJA_INGEST_DIRS` | none (the folders the UI can index) |
| `TIKA_URL` | `http://localhost:9998` |
| `GAJA_DMS_OLLAMA_URL`, `GAJA_DMS_LLM_MODEL` | `http://localhost:11434`, `gemma4:latest` |
| `HOST`, `PORT` | `127.0.0.1`, `8088` |
| `DMS_FORCE_OCR` | `false` (`true`: an extra full OCR pass on every PDF) |

There is no authentication: keep the server on localhost.

## Tests

```bash
uv run pytest            # backend
pnpm --dir ui test       # UI
```

More detail (schema, API, UI, tagging) in [docs/dms.md](docs/dms.md).
