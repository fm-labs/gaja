# DMS (document management)

The `gaja` package (`../src/gaja`) indexes a folder of PDFs and office files **in place**: the files are never
copied, moved or changed. It extracts their text (two or three ways), renders thumbnails into a cache, and records
every document (by its absolute path) with its texts in `data/gaja.db`, where the texts can be searched (SQLite FTS5).

It has its own package, database and ingest CLI. The server (`uv run gaja-server`) serves the documents under `/api/v1`
([HTTP API](#http-api)), and the web UI lists them under `#/documents` with a detail page per document
([Web UI](#web-ui)). Nothing links `dms.db`
to `hq.db` yet.

```mermaid
flowchart LR
    files["folder of files<br/>(indexed in place)"] --> index["gaja &lt;dir&gt;"]
    index --> cache["data/gaja/.cache/<br/>texts + thumbnails"]
    index --> db[("data/gaja.db<br/>documents, texts, FTS")]
    cache -- texts --> db
```

| Module | Content |
|---|---|
| `gaja/ingest.py` | CLI entry point `gaja-ingest` (`gaja.ingest:main`): walks the folder, indexes each file in place, runs the passes, stores the record |
| `gaja/ingest_job.py` | The ingest started from the UI: the configured folders in a background thread, one at a time; its status |
| `dms/dmsdb.py` | `dms.db`: schema, document CRUD, texts, full-text search |
| `dms/seed.py` | CLI `dms-seed`: the seed document types (`DOCUMENT_TYPES`: incoming and outgoing invoices, receipt, medical record …) |
| `dms/dmsstats.py` | CLI `dms-stats`: data quality checks and stats (files on disk, counts, metadata completeness), cached as JSON |
| `dms/tag.py` | CLI `dms-tag`: fills in type, tags and metadata by a chain of handlers (rules on path / dir from a JSON file; with `--llm-classify` / `--llm` a local LLM for the type / the metadata) |
| `dms/dms_routes.py` | HTTP API `/api/v1/…` (FastAPI router, installed by `gaja.server`) |
| `dms/storage.py` | The cache conventions: cache directory of a hash, thumbnail lookup, removing a cache directory |
| `dms/documents.py` | Pydantic models `Document`, `DocumentType`, `SearchHit`; the `DocumentStatus` / `TextMethod` literals |
| `dms/pdfextract1.py` | Text via pdfplumber (falls back to OCR for scanned PDFs); OCR via pdf2image + tesseract |
| `dms/pdfextract2.py` | Text via pypdf (plus experimental OCR / image extraction helpers) |
| `dms/pdfthumb.py` | Thumbnails via pdfium (webp) and muPDF (png, first page or all pages) |
| `dms/rag.py` | Experimental RAG prototype (LlamaIndex + Chroma + Ollama); separate, does not use `dms.db` yet |

---

## Usage

```bash
uv run gaja-ingest ./path/to/files [--db data/gaja.db] [--cache data/gaja/.cache]
```

- Finds all `**/*.pdf` below the folder (recursive) and processes them one after another.
- Default paths are relative to the working directory: cache `./data/gaja/.cache`, database `./data/gaja.db`.
  They can be set with `GAJA_DMS_CACHE` and `GAJA_DMS_DB`, or `--cache` / `--db` (the server has the same options;
  the ingest and the server must use the same ones).
- Re-running is cheap for known files: a file whose size and modification time are the recorded ones keeps its
  recorded hash (it isn't read again), passes whose cache file exists are skipped, the record is updated. A changed
  file is hashed again and gets a new cache directory.
- From the UI: "Ordner importieren" on the document list runs the same ingest in the server, in a background thread
  (`gaja/ingest_job.py`; `GET` / `POST /api/v1/ingest`, `POST /api/v1/ingest/cancel`), over the folders configured
  with `gaja-server --ingest-dir` or `GAJA_INGEST_DIRS`, never a path sent by the client. One ingest at a time; the
  status (files found / processed, the current file, the errors) is polled by the UI and kept in memory only.
- `DMS_FORCE_OCR=true` turns on pass 3 (OCR of every page, also for text PDFs); it is off by default.
- Errors don't stop the run: they are printed, stored on the document, and listed again at the end (stderr).

A new database gets the seed document types when it is created (see [Seed types](#seed-types)); `uv run gaja-seed`
adds the missing ones to an existing database.

System requirements besides the Python packages: `tesseract` (OCR) and `poppler` (`pdftoppm`, used by pdf2image):

```bash
brew install tesseract poppler
```

### Data quality (`dms-stats`)

```bash
uv run gaja-stats [--db data/gaja.db] [--cache data/gaja/.cache] [--no-hash] [--json] [--no-save]
```

`dms.dmsstats.collect` gathers the stats, `dms-stats` prints them as a report (`--json`: as JSON) and saves them to
`<cache>/stats.json` (`--no-save`: not), where the API serves them. It exits with 1 if a file is missing or changed,
so it can run as a check.

- **Files**: every document's file exists at its indexed path and has the recorded size and content hash (sha256;
  `--no-hash` skips reading the files); documents without a hash. Each problem is listed with the document's path.
- **Counts**: documents by import status and by review status, documents and size by type (every type, also without documents, then the untyped ones);
  documents without an extracted text / thumbnail.
- **Metadata**, per type, measured against its schema: the filled property values of all / of the required
  properties (also as a rate of properties × documents), the documents with every required property (`complete`),
  the documents with a value the schema rejects (`invalid`, a missing required one aside), the fill count of each
  property, and the metadata keys the schema doesn't define (e.g. left from an earlier type). Over all documents:
  typed / untyped, tagged / untagged, the filled base fields (title, date, notes). A value is filled unless it is
  `null`, blank text or an empty list / object (`false` is a value). The same once more for the documents of each
  review status (`metadata_by_review`).

### Automatic metadata (`dms-tag`)

```bash
uv run gaja-tag [--db data/gaja.db] [--rules data/gaja/tag-rules.json] [--all] [--dry-run]
               [--llm-classify] [--llm] [--llm-model gemma4:latest] [--llm-url http://localhost:11434]
               [--llm-log data/gaja/llm-log.jsonl]
               [--owner 'Name, Firma']
```

`dms.tag` proposes the type, tags and metadata values of documents through a chain of handlers, like middleware:
`Pipeline([...])` passes a `TagContext` (the stored document and the values proposed so far) to the first handler,
which adds values and calls `next(ctx)` for the next one (or returns `ctx` to end the chain). A handler is any
callable `(ctx, next) -> ctx`. Values are set through `ctx.set_type` / `ctx.set_value` / `ctx.add_tags`, which only
fill what's missing: the document's own values and those of an earlier handler win, so a second run changes
nothing. `ctx.log` records what was set and by which source.

The first handler, `RuleHandler`, applies rules from a JSON file (default `data/gaja/tag-rules.json`, env
`GAJA_DMS_RULES`, server option `--rules`; an example is `../src/gaja/tag-rules.example.json`). The settings page
of the UI edits it (`GET` / `PUT /api/v1/settings/tag-rules`):

```json
{"rules": [
  {"name": "Hetzner", "path": "*hetzner*", "type": "invoice", "metadata": {"vendor": "Hetzner"}, "tags": ["hosting"]},
  {"name": "Kontoauszüge", "dir": ["*/kontoauszug*", "*/bank/*"], "type": "bank_statement"}
]}
```

`path` / `dir` are glob patterns (or lists of them, one must match) on `documents.path` / `documents.dir`, case
ignored, `*` also matches `/`; with both, both must match. Every matching rule applies, in file order. Unknown keys
and a rule without a pattern are errors, and so is an unknown type (checked before the run).

With `--llm-classify`, `LlmClassifyHandler` runs after the rules and asks the LLM for the type of a document that
still has none (a rule's type wins, a typed document isn't asked; no extracted text: skipped). The request lists the
types of the db (key, name, description) and the first 4000 characters of the text; the answer is
`{"type": <key> | null, "confidence": "high" | "low"}`. Only a key with confidence `high` is taken; a `low` one or an
unknown key is noted (`[llm …] dropped type=…`). Without the confidence the model picks the nearest type even for a
shopping list. `--owner` (env `GAJA_DMS_OWNER`): who the archive belongs to (names, company; for the metadata step too); the prompt
says a document the owner issued is outgoing, one addressed to the owner or issued by someone else received. Without
it the model can't tell an Ausgangsrechnung whose customer address is on top from an Eingangsrechnung; then the
prompt only says the documents are from a private archive (most received), else it takes a supplier's invoice for
an Ausgangsrechnung. The step only sets the type; with `--llm` too, the metadata step fills it in the
same run.

With `--llm` the handler `LlmHandler` asks a local Ollama (`/api/chat`, model `gemma4:latest`, URL
`http://localhost:11434`; env `GAJA_DMS_LLM_MODEL` / `GAJA_DMS_OLLAMA_URL`) for the metadata values. It runs
after the rules, so it sees the type a rule set; a document without a type, a type without schema properties, no
missing value or no extracted text is skipped (the handler doesn't choose the type). The request sends the longest
extracted text (at most 12000 characters) and the path, and the type's schema twice: as `format` (structured output,
the answer is JSON of that schema) and in the system prompt, since `format` only constrains the output and the model
needs the property titles. In that schema every property is nullable and required, `format` is kept only for
date / time: the model answers null for what the document doesn't state instead of making a value up. It always
asks for every property (asked for one alone, the model invents it) and takes only the missing ones; a value that
fails the type's schema is dropped and noted (`[llm …] dropped …`). A property's `x-llm-hint` (a schema keyword only
the LLM sees; `description` is the UI's placeholder) becomes its description in the request: the seed marks `paid`
/ `paid_on` of the invoices as never stated on the invoice, so they aren't guessed. With `--owner` the prompt names the owner and says a property naming the other party (the vendor
of a received invoice, the customer of an issued one) is never the owner: without it the model put the owner as
customer of an issued invoice, and both sides as contract party. Thinking is off (`think: false`), temperature 0.
Ollama not reachable (or an HTTP error) stops the run; a malformed answer is noted for that document.
Each request is logged to stderr before it is sent (`[3/120] llm gemma4:latest metadata: <path>`: the document's
position in the run, the source, the step `classify` / `metadata`), as progress for the slow LLM runs. Every request
and its response are appended to `data/dms/llm-log.jsonl` (`--llm-log`, env `GAJA_DMS_LLM_LOG`; `--llm-log ''`:
none), one JSON object per line: `at`, `url`, `seconds`, the `request` body (prompts, schema, options) and Ollama's
`response` (the answer in `message.content`, the token counts and timings) or the `error`. The file is never
rotated or trimmed.

`tag_documents` runs the pipeline over the documents of review status `new` (`--all`: every document) and stores
the changes like a bulk change: only the given metadata values are checked against the type's schema, not the
required properties; a document whose values fail is reported and left unchanged (exit code 1). The review status
stays `new`, so the user still checks the proposals. `--dry-run` prints the changes without storing them.

With the values, `tag_documents` stores the tagging record in the document's metadata, `metadata.tagging`
(`dmsdb.TAGGING`, a reserved property name; the API refuses to write it, `PATCH` and bulk give 422):

```json
{"at": "2026-12-10T09:30:00Z",
 "fields": {"type": {"by": "llm gemma4:latest", "value": "invoice"}, "vendor": {"by": "rule Hetzner", "value": "Hetzner"}},
 "tags": {"hosting": "rule Hetzner"},
 "steps": {"classify": "llm gemma4:latest", "metadata": "llm gemma4:latest"},
 "notes": ["[llm gemma4:latest] dropped currency='XYZ': 'XYZ' is not one of ['EUR', 'CHF', 'USD']"]}
```

`fields`: every value a handler set, by field (`type` too), with its source (`rule <name>` / `llm <model>`) and the
value as set, so the UI shows whether the user changed it since; later runs add to `fields`, `tags` and `steps`
(the LLM steps that asked the model, also when it found nothing); `notes` are the last run's (dropped values, bad
answers). `at` is when the record last changed: a run that adds nothing and has the same notes leaves it (and the
document) as it is, so a second run still changes nothing. The data quality stats don't count it as an unknown key.

## Indexing in place

The files are indexed where they are: a document's `path` is the file's absolute path (`dir` its folder), and every
pass reads the file there. Gaja never copies, moves, changes or deletes a file; only the cache and the database are
written. Moving or renaming a file makes it a new document at the next run (its cache is reused, being keyed by
content); the old record then reports the file as missing in the data quality stats.

Up to schema version 5 the ingest copied every file to `data/gaja/storage/_unsorted/<absolute source path>`. The
upgrade to version 6 turns those stored paths back into the source paths (`_unsorted/Users/phil/scans/a.pdf` ->
`/Users/phil/scans/a.pdf`), keeping the edited data; the old storage directory is no longer used and can be deleted.

## Ingest pipeline

Every PDF goes through these passes (`_process_document`). Each pass is independent: a failing pass is logged and the
next one runs.

| Pass | Tool | Output (cache) | Text method in db |
|---|---|---|---|
| 1 | pdfplumber; OCR if the first 3 pages have no text layer | `1.txt` | `pdfplumber` |
| 2 | pypdf | `2.txt` | `pypdf` |
| 3 | OCR (pdf2image at 200 dpi + tesseract), also for text PDFs; only with `DMS_FORCE_OCR=true` | `3.txt` | `ocr` |
| 4a | pdfium, first page, 400 px wide | `thumb.webp` | – |
| 4b | muPDF, first page + every page, 400 px wide | `thumb.png`, `thumb.0001.png` … | – |
| 5 | store the record (`_store_document`) | – | – |

With `DMS_FORCE_OCR=true`, pass 3 runs OCR on every document, so there is an OCR text even for PDFs with a (possibly
poor) text layer.

The sha256 hash is computed once before pass 1 (it names the cache directory). Pass 5 adds the other file facts
(size, mtime, page count via pypdf), upserts the `documents` row and
stores every cached text file that exists (also texts from earlier runs) into `document_texts`. The document's
`status` is `error` if any pass failed in this run (the messages go into `error`), otherwise `ok`. It is the import
result only, not whether the document was dealt with; the UI shows it as **Importiert** / **Importfehler** / **Import
ausstehend**.

### Cache layout

Every document has one cache directory, named after the sha256 of its content and fanned out by the first two
byte pairs of the hash (`storage.cache_dir`, using `storage.chunk_key`):

```
data/dms/.cache/
└── 73/71/737156f63852a725d0dd1623d7635ae6a061e7c2f9102d0c017649279aee4873/
    ├── 1.txt            pass 1 text (pdfplumber / OCR fallback)
    ├── 2.txt            pass 2 text (pypdf)
    ├── 3.txt            pass 3 text (OCR, only with DMS_FORCE_OCR)
    ├── thumb.webp       first page (pdfium)
    ├── thumb.png        first page (muPDF)
    ├── thumb.0001.png   page 1 (muPDF)
    └── thumb.0002.png   page 2 …
```

The cache is keyed by content: a moved or renamed file reuses its cache, identical files share one, and a changed
file gets a new cache directory (the old one stays until deleted). Delete a document's cache directory to force a
re-extraction. The directory for a file can be found from the command line:

```bash
h=$(shasum -a 256 invoice.pdf | cut -c1-64); ls data/gaja/.cache/${h:0:2}/${h:2:2}/$h
```

Page texts from pdfplumber and OCR contain page separators (`====` lines with `Page n of m` / `Page n (OCR)`);
pypdf texts are the pages joined by newlines.

---

## dms.db

### Conventions

- Plain `sqlite3`, no ORM, in the style of `hq_db.py`: functions on a `sqlite3.Connection`, rows as `sqlite3.Row`,
  returned as pydantic models.
- `id INTEGER PRIMARY KEY`; timestamps are ISO-8601 UTC text (`2026-12-09T09:30:00Z`).
- `PRAGMA foreign_keys = ON`, `busy_timeout = 5000`, WAL journal.
- The schema version is kept in `PRAGMA user_version` (currently `6`). An older database is upgraded in place on
  connect by `dmsdb.MIGRATIONS` (from version 3: the `review` column; 4: the `tika` text method; 5: storage paths
  back to the source paths), so the edited data is kept; the upgrade
  holds the write lock (`BEGIN IMMEDIATE`), so of the server's concurrent requests only the first one runs it. A
  database of another version is refused (`DbError`); delete it and re-ingest.
- A document is identified by the file's absolute path; `dir` is absolute too. The content hash (sha256, hex) finds duplicates and changed
  files; it is recalculated on every ingest.
- Documents are hard-deleted (`delete_document`); their texts go with them (`ON DELETE CASCADE`).

### Schema

```mermaid
erDiagram
    document_types |o--o{ documents : "key = type"
    documents ||--o{ document_texts : "document_id"
    document_texts ||--|| document_texts_fts : "rowid = id"

    documents {
        INTEGER id PK
        TEXT path UK "absolute path of the file"
        TEXT name "file name"
        TEXT dir "directory, no trailing slash"
        INTEGER size "bytes"
        TEXT mtime "file mtime, UTC"
        TEXT content_hash "sha256 hex"
        INTEGER page_count
        TEXT status "pending | ok | error"
        TEXT error "errors of the last run"
        TEXT type FK "document_types.key"
        TEXT tags "JSON array of text"
        TEXT review "new | checked | done"
        TEXT metadata "JSON object"
        TEXT created_at
        TEXT updated_at
    }
    document_types {
        INTEGER id PK
        TEXT key UK "stored in documents.type"
        TEXT name
        TEXT description
        TEXT metadata_schema "JSON schema"
        TEXT created_at
        TEXT updated_at
    }
    document_texts {
        INTEGER id PK
        INTEGER document_id FK
        TEXT method "pdfplumber | pypdf | ocr"
        TEXT text
        TEXT created_at
    }
    document_texts_fts {
        TEXT text "FTS5, external content"
    }
```

#### Table `documents`

One row per file.

| Column | Type | Notes |
|---|---|---|
| `id` | `INTEGER PRIMARY KEY` | |
| `path` | `TEXT NOT NULL UNIQUE` | The file's absolute path (indexed in place); the upsert key |
| `name` | `TEXT NOT NULL` | File name (`invoice.pdf`) |
| `dir` | `TEXT NOT NULL` | Directory of `path` (relative, without trailing slash); indexed (`documents_dir`) |
| `size` | `INTEGER` | File size in bytes |
| `mtime` | `TEXT` | File modification time (UTC) |
| `content_hash` | `TEXT` | sha256 of the file content, hex (same as `shasum -a 256 <file>`); indexed (`documents_content_hash`) |
| `page_count` | `INTEGER` | `NULL` if pypdf can't read the file |
| `status` | `TEXT NOT NULL` | `pending` (default) · `ok` · `error` |
| `error` | `TEXT` | Error messages of the last run, one per line |
| `type` | `TEXT` | Key of the document type (→ `document_types(key)`, `ON UPDATE CASCADE`, `ON DELETE RESTRICT`); indexed (`documents_type`); `NULL`: none |
| `tags` | `TEXT NOT NULL` | JSON array of text (default `[]`): the document's tags, trimmed, without blanks and duplicates |
| `metadata` | `TEXT` | JSON object (checked with `json_valid`): the fields every document has (`title`, `date` as `YYYY-MM-DD`, `notes`) and the metadata properties of its type ([Document types](#document-types)) |
| `review` | `TEXT NOT NULL` | The review status, set by the user: `new` (default) · `checked` (metadata reviewed) · `done` (dealt with); unlike `status` (the import result) |

`type`, `tags`, `metadata` and `review` are edited in the UI: the ingest doesn't fill them, and an update by the ingest
keeps them (`review` isn't even a column of `upsert_document`).
| `created_at`, `updated_at` | `TEXT NOT NULL` | Set by the db functions; `created_at` survives upserts |

#### Table `document_types`

The kinds of documents (invoice, offer, plan …), managed in the UI.

| Column | Type | Notes |
|---|---|---|
| `id` | `INTEGER PRIMARY KEY` | |
| `key` | `TEXT NOT NULL UNIQUE` | Stored in `documents.type`, e.g. `rechnung` (the API allows `a-z`, `0-9`, `-`, `_`); changing it changes it in the documents |
| `name` | `TEXT NOT NULL` | Shown in the UI, e.g. `Rechnung` |
| `description` | `TEXT` | |
| `metadata_schema` | `TEXT` | JSON schema (an object schema) of the metadata properties of its documents; `NULL`: none |
| `created_at`, `updated_at` | `TEXT NOT NULL` | |

#### Table `document_texts`

The extracted texts, one row per document and method (`UNIQUE (document_id, method)`); storing a method again replaces
its text.

| Column | Type | Notes |
|---|---|---|
| `id` | `INTEGER PRIMARY KEY` | Also the rowid in the FTS index |
| `document_id` | `INTEGER NOT NULL` | → `documents(id)`, `ON DELETE CASCADE` |
| `method` | `TEXT NOT NULL` | `pdfplumber` · `pypdf` · `ocr` (the ingest pass that produced it) |
| `text` | `TEXT NOT NULL` | The full text of the document |
| `created_at` | `TEXT NOT NULL` | When the text was (last) stored |

#### Full-text index `document_texts_fts`

An FTS5 table with external content (`content='document_texts'`, `content_rowid='id'`), so the text is stored only
once. Tokenizer `unicode61 remove_diacritics 2`: case-insensitive, and accents/umlauts are folded (`uber` finds `über`).
Three triggers (`document_texts_ai`, `_ad`, `_au`) keep it in sync on insert, delete and update; never write to it
directly.

### Module `dms.dmsdb`

| Function | Use |
|---|---|
| `connect(db_file=DB_FILE, create=True, seed=True)` | Opens the db (creating folder, file and schema, with `seed` the seed document types); `create=False` raises `DatabaseNotFound` if missing |
| `schema_version(conn)`, `create_schema(conn, seed=True)` | Schema version / creation (called by `connect`) |
| `upsert_document(conn, doc)` | Insert, or update the row with the same `path`; returns the stored `Document` (with `id`, timestamps). An update keeps the stored `metadata` if `doc.metadata` is empty |
| `update_document(conn, id, metadata=, type=, tags=)` | Merge `metadata` into the metadata (`None` removes a key), set `type` (`None`: none) / `tags` if given; checks the metadata against the type's schema (`validate_metadata`); sets `updated_at`; returns the `Document` |
| `update_metadata(conn, id, changes)` | `update_document` with metadata changes only |
| `update_documents(conn, ids, metadata=, type=, add_tags=, remove_tags=)` | Bulk `update_document`, the tags added / removed; checks all documents first, then writes them in one transaction; `Invalid` names the failing documents per field; returns their number |
| `delete_documents(conn, ids)` | Remove the documents and their texts in one transaction (an unknown id raises `NotFound` first); returns the removed `Document`s, their files are left to the caller |
| `list_tags(conn)` | `[(tag, number of documents), …]`, by tag |
| `list_types`, `get_type(id)`, `find_type(key)`, `create_type`, `update_type(id, …)`, `delete_type(id)` | Document types (`DocumentType`); `delete_type` raises `InUse` while documents have the type |
| `count_type_documents(conn)` | `{type key: number of documents}` |
| `check_schema(schema)`, `validate_metadata(doc_type, metadata)` | See [Document types](#document-types); raise `Invalid` |
| `get_document(conn, id)` | By id; raises `NotFound` |
| `find_document(conn, path)` | By path, or `None` |
| `find_by_hash(conn, content_hash)` | All documents with this hash (duplicates), ordered by path |
| `find_duplicates(conn)` | The documents sharing their hash with another one: a group per hash, each by path, the groups by their first path |
| `list_documents(conn, dir=, status=, q=, type=, tag=, limit=100, offset=0)` | Ordered by path; `dir` includes subdirectories; every word of `q` must occur in the path (ASCII case-insensitive, `%`/`_` literal), a word with `*` (any text) or `?` (one character) is a glob pattern for the whole file name (`rechnung*.pdf`, `*foo*.csv`, `myfile.*`); `type`: by type key, `tag`: documents with this tag; `limit=None`: all |
| `count_documents(conn, dir=, status=, q=, type=, tag=)` | Number of documents `list_documents` would return without limit / offset |
| `delete_document(conn, id)` | Removes the document and its texts; raises `NotFound` |
| `set_text(conn, document_id, method, text)` | Store / replace one method's text |
| `get_texts(conn, document_id)` | `{method: text}` |
| `search(conn, query, dir=, status=, type=, tag=, limit=20, mark=('[', ']'))` | Full-text search, see below; `dir` as in `list_documents` |
| `list_folders(conn)` | The folders that hold documents with their number of documents (without subfolders): `[(dir, n), …]`, by path |

Exceptions: `DbError` → `DatabaseNotFound`, `NotFound`, `InUse`, `Invalid` (with `errors`: message by field). Write functions commit themselves (`with conn:`).

### Search

`search(conn, 'rechnung dach')` returns `SearchHit` objects, best first:

- every word of the query must occur in the text (words are quoted, so FTS syntax like `AND`, `*` or stray quotes
  is taken literally and can't cause errors);
- ranked by `bm25` (`rank`, lower is better);
- one hit per document: the best matching of its texts (`method` tells which);
- `snippet`: the matching passage, matched words between the two strings of `mark` (default `[brackets]`);
- `status`, `type`, `tag` limit the hits to documents with that status, of that type, with that tag.

```python
from gaja import dmsdb

conn = dmsdb.connect()
for hit in dmsdb.search(conn, 'dachsanierung'):
  print(hit.document.name, hit.method, hit.snippet)
```

### Document types

A document type's `metadata_schema` is a JSON schema (draft 2020-12, checked with `jsonschema`) of an object: its
`properties` are the metadata properties of the documents of that type, stored next to `title`, `date` and `notes`
in `documents.metadata`. Those three, `type`, `tags`, `review` and `tagging` (the record of `dms-tag`) are reserved
property names (`RESERVED_PROPERTIES`).

```json
{
  "type": "object",
  "properties": {
    "lieferant": { "type": "string", "title": "Lieferant" },
    "betrag": { "type": "number", "title": "Betrag", "minimum": 0 },
    "faellig": { "type": "string", "format": "date", "title": "Fällig am" },
    "art": { "type": "string", "enum": ["Material", "Leistung"] },
    "bezahlt": { "type": "boolean", "title": "Bezahlt" }
  },
  "required": ["lieferant"]
}
```

- Changing a document's metadata or type validates the metadata against the (new) type's schema: only the properties
  the schema defines are checked, so values of an earlier type stay in the metadata (and are shown again when the
  type is set back). `required` properties must be set.
- Changing a type's schema doesn't re-check its documents.
- The detail page shows a form field per property: `string` (text; `format` `date`, `email`, or `textarea` / a
  `maxLength` over 200 for a text area), string `enum` (a choice), `number` / `integer`, `boolean` (a switch). `title`
  is the label, `description` the placeholder. Other properties (objects, arrays) have no field yet.

#### Seed types

`dmsdb.connect` (by `create_schema`) creates the types of `dms.seed.DOCUMENT_TYPES` in a new database, only then: a
type deleted or changed later stays so (`connect(..., seed=False)` creates an empty one, e.g. for tests). The
server never creates the database, so the first `dms` ingest seeds it.

`gaja-seed` (`gaja.seed:main`, options `--db PATH`, `--update`) creates the types of `dms.seed.DOCUMENT_TYPES` whose
key is missing; existing types (also changed in the UI) are kept, with `--update` they are replaced by the seed
(name, description, schema; the documents keep their type). Keys and property names are English identifiers, names
and labels German:

| Key | Name | Properties (required first) |
|---|---|---|
| `invoice` | Eingangsrechnung | vendor, invoice_number, customer_number, amount_net, amount_gross, vat_rate, currency, due_date, paid, paid_on |
| `invoice_out` | Ausgangsrechnung | customer, invoice_number, customer_number, amount_net, amount_gross, vat_rate, currency, due_date, paid, paid_on |
| `receipt` | Beleg | merchant, amount, currency, payment_method, purpose, deductible |
| `medical_record` | Medizinischer Befund | patient, record_kind, physician, facility, specialty, diagnosis, follow_up |
| `offer` | Angebot | vendor, offer_number, amount_net, amount_gross, currency, valid_until, accepted |
| `contract` | Vertrag | party, contract_number, subject, start_date, end_date, notice_period, auto_renewal, amount, payment_interval |
| `insurance_policy` | Versicherungspolizze | insurer, policy_number, insurance_kind, insured, premium, payment_interval, start_date, end_date |
| `tax_document` | Steuerbescheid | tax_office, tax_number, tax_kind, tax_year, amount, due_date, appeal_until |
| `payslip` | Lohnzettel | employer, employee, period (`YYYY-MM`), gross, net |
| `bank_statement` | Kontoauszug | bank, iban, statement_number, period_from, period_to, balance |
| `delivery_note` | Lieferschein | supplier, delivery_note_number, order_number, delivery_address, complete |
| `plan` | Plan | project, plan_number, revision, plan_kind, scale, author |
| `warranty` | Garantie | product, vendor, serial_number, warranty_until |
| `letter` | Schreiben | sender, recipient, subject, reference, reply_until |
| `certificate` | Urkunde / Nachweis | holder, issuer, certificate_kind, number, valid_until |

The document date (invoice date, date of the letter …) is the `date` every document has, so no type repeats it.

### Models (`dms.documents`)

`Document` mirrors a `documents` row (`metadata` and `tags` decoded; `id`, `created_at`, `updated_at` are `None`
until stored). `DocumentType` mirrors a `document_types` row (`metadata_schema` decoded). `SearchHit` has `document`,
`method`, `snippet` and `rank`.

---

## HTTP API

`gaja.dms_routes` is installed by the server (`gaja.server`, `uv run gaja-server`). The database is
written by the `dms` CLI; the API only writes the edited fields (`type`, `tags`, `metadata`, see `PATCH`) and the
document types. The file is `--dms-db` / `GAJA_DMS_DB` (default
`./data/dms.db`); the server does not create it, a missing database answers 503.

| Endpoint | Answer |
|---|---|
| `GET /api/v1/documents?q=&status=&review=&dir=&type=&tag=&limit=&offset=` | `{"total": n, "items": [Document, …]}`, ordered by path; filters as `list_documents`; default: all |
| `GET /api/v1/documents/{id}` | `Document` |
| `PATCH /api/v1/documents/{id}` | Change the edited fields: body `{title, date, notes, type, tags, review, <property>: value, …}`, only the sent ones change, `null` or blank text removes one (`type: null`: no type, `tags: null`: none; `review` can't be null); a document whose review status is `new` becomes `checked` when other fields are saved without `review` (a `done` one stays done; `dmsdb.update_document` itself never changes it); any other field is a metadata property, checked against the type's schema; answers the `Document` |
| `POST /api/v1/documents/bulk` | Change several documents: body `{ids, type?, add_tags?, remove_tags?, metadata?: {title, date, notes, <property>: value, …}}`, only the sent fields change (`type: null`: none, a `null` or blank property is removed); only the sent property values are checked against the (new) type's schema, not its required properties nor the values the documents have (unique values like an invoice number are filled in per document later); every document is checked before any is written (all or nothing; a 422 names the failing documents per field: `-1 is less than the minimum of 0 (a.pdf, b.pdf, +3)`); unknown id 404; answers `{"updated"}` |
| `POST /api/v1/documents/delete` | Remove several documents from the index: body `{ids}`; removes the records and their texts (all or nothing; unknown id 404) and the cache directory of a content hash no remaining document has; the files themselves are never touched (indexing their folder again adds them back); answers `{"deleted"}` |
| `GET /api/v1/documents/{id}/content[?download=1]` | The file, read at its indexed path, `inline` or as `attachment` (410 if it is gone) |
| `GET /api/v1/documents/{id}/texts` | The extracted texts, `[{"method", "text"}, …]` in method order (pdfplumber, pypdf, ocr); only the ones stored |
| `GET /api/v1/documents/{id}/thumbnail` | The first-page thumbnail, found by convention in the cache directory of the content hash (`thumb.webp`, else `thumb.png`; `storage.thumbnail`) |
| `GET /api/v1/documents/{id}/duplicates` | The other documents with the same content hash, by path (`find_by_hash`; `[]` without a hash) |
| `GET /api/v1/duplicates` | `[{"content_hash", "documents": [Document, …]}, …]`: the documents sharing their content (`find_duplicates`) |
| `GET /api/v1/stats` | The saved data quality stats (`<cache>/stats.json`, see [Data quality](#data-quality-dms-stats)); if there are none (or of an older format) they are computed without the hashes and saved |
| `POST /api/v1/stats[?verify_hashes=1]` | Compute and save the stats (with `verify_hashes` every file is read: slow for many large files) |
| `GET /api/v1/search?q=&status=&review=&type=&tag=&limit=200` | `{"total": n, "items": [SearchResult, …]}`, see below |
| `GET /api/v1/meta` | `{"statuses": [...], "review_statuses": [...], "text_methods": [...]}` |
| `GET /api/v1/tags` | The tags in use: `[{"tag", "count"}, …]`, by tag |
| `GET /api/v1/folders` | The folders that hold documents: `[{"dir", "count"}, …]` (count without subfolders), by path |
| `GET /api/v1/types` | The document types by name: `[{id, key, name, description, metadata_schema, document_count, …}, …]` |
| `POST /api/v1/types` | Create one: `{key, name, description, metadata_schema}`; answers it (201) |
| `GET` / `PUT` / `DELETE /api/v1/types/{id}` | Read / replace (a changed key changes in the documents) / delete one (204; 409 while documents have it) |

Errors are `{"detail": "..."}`: unknown id 404, file or thumbnail not on disk 410, type in use 409, database missing
503, invalid `status`, missing `q` or an invalid body 422. Invalid values the database checks (a property against the
schema, an unknown type, a key in use, an invalid schema) answer 422 in FastAPI's format,
`{"detail": [{"loc": ["body", field], "msg": …}]}`, so the UI shows them at their field.

**Search** (`GET /api/v1/search`, `q` required) returns first the documents whose extracted texts contain every word
of `q` and whose file name matches its glob patterns (`dmsdb.search`: FTS5, diacritics folded, best `rank` first, one hit per document; glob patterns alone give no text hits), then the documents whose
path matches `q` (as in the list) without a text hit. A `SearchResult` is `{document, method, snippet, rank}`; for a
path-only match `method`, `snippet` and `rank` are `null`. In `snippet` the matched words are enclosed in the control
characters `\x02` … `\x03` (they can't occur in the texts, unlike brackets), the UI turns them into highlights.
`status`, `type` and `tag` filter both parts, `limit` (default 200, max. 1000) caps the whole answer.

The stored paths are absolute (the files are read where they are), and the thumbnail is looked up in the cache
directory (`app.state.dms_cache_dir`, set by `dms_routes.install` and the server option `--cache`, from
`GAJA_DMS_CACHE`, default `data/gaja/.cache` relative to the working directory).

## Web UI

The UI speaks English and German (`../ui/src/i18n`): the globe button in the header switches the language (kept in
localStorage; the page reloads), else the browser's language is used, else English. Numbers and dates follow the
browser's region of that language (`de-AT`, `en-GB` by default). The API's error messages are English; the UI shows the
known ones in its language (`lib/api-messages.ts`). Labels below are the German ones.

`#/documents` (sidebar group **DMS** → **Dokumente**, code in `../ui/src/apps/dms`) lists the documents: thumbnail
(else the file type icon), file type icon (`components/file-type-icon.tsx`, colored by extension) and name, folder (absolute), pages, size, modification date, the review status (**Bearbeitung**: Neu / Geprüft / Erledigt) and the import status (**Import**). A failed document shows its
error text as a tooltip on the import status; a document with a title shows it instead of the name (the name below it). The
column **Typ** shows the type and the tags; a click on a tag filters the list by it, a click on the filtered (highlighted)
tag removes the filter.
A click on a row or the name opens the document page; the button on the right downloads the PDF. The filters by review status,
import status, document type and tag (the tag filter shows the tags in use with their number of documents) and the
search are kept in the URL (`#/documents?q=rechnung&review=new&status=error&type=invoice&tag=dach&view=hetzner&dir=/scans`), like the other list pages; they apply to
the list and to the search.
The select **Suchbereich** chooses what the search looks at: **Nur Dateipfad** (default) only matches the file path
(`GET /api/v1/documents?q=`, all words in the path, glob patterns such as `*.pdf` against the file name), to look up a known file name; **Inhalt & Pfad** (`scope=content`
in the URL) is the full-text search (`GET /api/v1/search`, best text hits first, then path matches).

**Folder tree** (`folder-pane.tsx`, `folder-tree.ts`; from the `md` breakpoint up): a pane left of the list shows the
folders that hold documents (`GET /api/v1/folders`) as a tree, each with the number of documents in it and its
subfolders, one level per path part (`/home/me/docs` → home › me › docs). A click on a folder filters the list and the
search by it, subfolders included (`dir=` in the URL); **All folders** removes the filter. At first the top folders and
the ones down to the selected folder are open, and an open folder with a single subfolder opens it too, so a chain like
`/home/me/docs` opens down to where it branches; the caret opens or closes one. The button left of the filters hides or shows the pane
(kept in localStorage).

**Bulk actions** (`documents-bulk.tsx`): a checkbox per row selects it (the header's selects all rows); while some are
selected a bar above the list shows their number and the actions, each a dialog sending `POST /api/v1/documents/bulk`
for the selected (and shown) documents:
- **Typ zuweisen**: a type (or none) and, below it, the type's properties (empty: unchanged; yes/no as a select);
- **Schlagwörter**: tags to add and to remove (the other tags are kept);
- **Eigenschaft setzen**: one property (title, date, notes and those of the selected documents' types) and its value
  (empty removes it);
- **Bearbeitung**: the review status (Neu / Geprüft / Erledigt).

- **Aus Index entfernen**: after a confirmation, `POST /api/v1/documents/delete` removes the documents with their
  texts from the index; the files stay (the selection is cleared).

Only the entered values are checked, not the type's required properties: those are often unique to a document (an
invoice number) and are filled in on the document page; **Datenqualität** shows the gaps. All or nothing: an error
(e.g. a negative amount) is shown at the field, naming the documents; then none is changed. The selection stays after an action and is cleared with **Auswahl aufheben**.

Without a search text the page lists all documents by path (`/api/v1/documents`). With one it uses
`/api/v1/search`: the content hits come first, best first, each with its snippet under the name (the source text,
*Text* / *Text (pypdf)* / *OCR*, and the matched words highlighted); then the documents whose file name or folder
matches. Clicking a column header sorts the results by that column instead.

`#/documents/{id}` is the document page, split in two (stacked on narrow screens): on the left the form **Angaben**
(title, date, document type, review status **Bearbeitung**, tags, notes and, below them under the type's name, a field per metadata property of
the chosen type, changing with it; tags are typed and added with Enter or a comma, the tags in use are suggested;
saved with **Speichern** or Ctrl/Cmd+S via `PATCH`, which marks a new document as **Geprüft** (the toast says so),
leaving with unsaved changes asks first), if `dms-tag` left a record **Automatische Erkennung** (when it last
changed, the LLM steps with their model; each value set with its source badge *Regel …* / *LLM …*, struck
through with *geändert* if the current value differs; the tags added; the notes of the last run) and the file's facts (**Datei**: name, pages, size, dates, error, SHA-256), and, if any, the **Duplikate** (the other documents with the same content hash, each linking to its page); on the right, as tabs, the
PDF preview (the browser's PDF viewer in an iframe, kept loaded while another tab shows) and one tab per extracted
text (*Text* / *Text (pypdf)* / *OCR*, as stored; "Kein Text erkannt." for an empty one). The right side stays in
view while the left side scrolls. The header shows the
file type icon, the title (else the file name), the status and the folder, with **Öffnen** (new tab), **Herunterladen** and **Aus Index entfernen**
(after a confirmation, as in the list: the document and its texts leave the index, the file stays; then the list opens).

`#/duplicates` (sidebar **DMS** → **Duplikate**) lists the documents sharing their content hash, a group per content
(number of copies, size, start of the hash), each document with its file type icon, title / name (opens its page),
folder, size, modification date and status; the header sums up the documents, contents and the space of the extra copies.
Documents are selected by checkbox (a group's checkbox selects all of its documents), **Kopien auswählen** selects all
but the first imported of each content; the selected ones are removed from the index as in the list (the files stay). A warning
shows when every document of a content is selected (none would be left).

`#/data-quality` (sidebar, bottom menu: **Data quality**) shows the saved stats of [Data quality](#data-quality-dms-stats)
(`GET /api/v1/stats`) with their date and whether the hashes were verified:

- tiles: documents and size, files in order (missing / changed ones in red), required fields filled (and all fields),
  complete documents of the typed ones;
- **Dateien**: the file problems (link to the document, kind, details; the first 100), the files without a document,
  the documents without text / thumbnail;
- **Nach Bearbeitung** / **Nach Importstatus** / **Nach Typ**: counts (and size), linked to the filtered document list;
- **Metadaten**: the select **Bearbeitung** limits the card to the documents of one review status (e.g. only the
  **Erledigt** ones); the base fields and tags, then per type the documents, required / all fields filled, complete and
  invalid documents; a click on a type shows the fill of each property (required ones marked `*`) and the keys the
  schema doesn't define.

**Neu berechnen** recomputes the stats (`POST`, without hashes), **Prüfsummen prüfen** also reads every file.

`#/settings` (sidebar **Einstellungen**, at the bottom; code in `../ui/src/apps/settings`) has three tabs, each
its own route (`#/settings/types`, `…/tag-rules`, `…/views`; `#/settings` shows the first):

- **Dokumenttypen** lists the document types: name, key, the labels of their properties and their number of
  documents. **Neuer Dokumenttyp** or a click on a row opens the dialog (name, key, description, the JSON schema as
  text, prefilled with an example for a new type); a type without documents can be deleted.
- **Regeln**: the tag rules of `gaja-tag`, in their order (the upper rule wins; ↑ / ↓ move a rule): name, the path /
  folder patterns, what the rule sets (type, properties, tags). The dialog edits the name, the patterns (as chips),
  the type, the tags and the properties (a JSON object). The rules apply when `gaja-tag` runs.
- **Ansichten**: the views, in the sidebar's order: name and description (a link to the view), key, the conditions of
  their rules and their number of documents. The dialog edits key, name, description and the rules (a JSON list).

Each change saves the whole file (`PUT /api/v1/settings/tag-rules` / `views`): the server validates it (an unknown
type, a duplicate rule name or view key is refused; errors are shown in the dialog) and writes it atomically; a file
that doesn't exist yet reads as empty and is created with its folder. An invalid file (edited by hand) is shown as an
error, not overwritten.

---

## Tests

- `../tests/test_dms_db.py` (temporary database, never touches `data/`): schema creation, upsert by path, list
  filters, duplicates by hash, texts, search (folding, quoting, one hit per document, index updates), cascading
  delete, the review status (kept by a re-ingest, filters, bulk) and the upgrade from version 3 (also by concurrent
  connections).
- `../tests/test_dms_routes.py` (temporary database and files): list with search / status / dir / paging, full-text
  search (diacritics, status filter, path matches after the text hits, snippet markers, limit), read, editing the
  fields (merge, removal, validation, tags, kept by a re-ingest), document types (validation of key and schema,
  metadata checked against the schema, key rename, delete in use 409), tags and the type / tag filters, the review status (edit, bulk, filters), bulk changes (tags added / removed, only the sent values checked, all or nothing, errors naming the documents), bulk delete (files and shared cache), duplicates, the texts, PDF and thumbnail download, 404 / 410 / 422, a missing
  database answers 503 and is not created.
- `../tests/test_dms_stats.py` (temporary database and files): file checks (missing, size / hash changed, no hash,
  without hashes), counts by import / review status and type, metadata fill and required rates,
  complete / invalid documents, unknown keys, base fields; save / load of `stats.json`, the report, the API.
- `../tests/test_dms_storage.py`: cache directory of a hash, thumbnail lookup (webp before png).
- `../tests/test_ingest.py`: files indexed in place (absolute paths, nothing written next to them), the recorded
  hash reused for an unchanged file, a changed one hashed again.
- `../tests/test_ingest_job.py`: the ingest from the UI (`/api/v1/ingest`): the configured folders indexed, one at a
  time (409), cancel after the current file, the errors in the status, no configured folder (409).
- `../tests/test_dms_tag.py` (temporary database): rule matching (path / dir globs, case, both), the pipeline (order,
  ending the chain, only missing values filled), storing (dry run, review filter, schema errors leave the document
  unchanged, second run changes nothing), loading and checking the rules file; the LLM handler with a fake model
  (only missing values taken, the prompt / schema sent, invalid values dropped, skipped without type or text, a
  bad answer noted, "null" as text ignored); the classify handler (only a `high` confidence taken, unknown keys,
  the types and the owner in the prompt, a rule's type not asked, classify then metadata in one run), the tagging
  record (sources, steps, notes; not stored on a dry run; unchanged on a run that adds nothing; later values added,
  the notes replaced; reserved name) and the Ollama client (request body, connection error) with `requests.post`
  replaced. `tests/test_dms_routes.py`: the API refuses to write `tagging`.
- `../tests/test_dms_settings.py`: the views and tag rules files read, replaced (atomically, without defaults,
  readable by `gaja.views` / `gaja.tag`) and refused when invalid (unknown type, duplicate names / keys).
- `../tests/test_dms_seed.py`: the seed schemas are valid and have a form field per property; seeding is idempotent,
  `update` replaces; a new database is seeded once.
- `../ui/src/apps/dms/documents.test.ts` (vitest): snippet highlighting, search rows, folder display, title fallback,
  schema properties → form fields, tagging sources and changed values; `ui/src/apps/dms/stats.test.ts`: percent and file error helpers;
  `ui/src/lib/form.test.ts`: tags fields; `ui/src/apps/settings/settings.test.ts`: patterns, list edits, JSON fields,
  validation errors of a list item at its fields; `ui/src/i18n/i18n.test.ts`: parameters, plurals, the same placeholders in
  every language. The vitest setup (`ui/src/test-setup.ts`) runs the UI tests in German (`de-AT`).

```bash
uv run pytest tests/test_dms_db.py tests/test_dms_routes.py tests/test_dms_seed.py tests/test_dms_stats.py tests/test_dms_storage.py tests/test_dms_tag.py
```

## Open points

- Old cache directories (of changed files) are not cleaned up.
- Files removed or moved stay in the db, reported as missing by the stats (no cleanup run yet; `delete_document`
  exists).
- The ingest fills no `metadata`, `type` or `tags` itself; `dms-tag` runs separately, and its rules only see the
  path; the LLM metadata (`--llm`) needs a type (from the document, a rule or `--llm-classify`). Boolean properties
  without an `x-llm-hint` tend to be filled with a guess. The edited fields are not searchable yet.
- Schema properties of type object or array have no form field; a changed schema doesn't re-check the documents.
- `rag.py` builds its own Chroma index from the PDFs; it could use the texts from `dms.db` instead.
- Path matches search the whole absolute path: a word of a parent folder (e.g. the user name) matches every
  document below it.
- The web UI has no upload / import.
