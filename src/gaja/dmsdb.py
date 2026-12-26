"""Database access for gaja.db (SQLite): documents and their extracted texts, with full-text search.

Plain functions on a ``sqlite3.Connection`` in the style of gaja.hq_db.

A document is one file, indexed where it is and keyed by its absolute path (``documents.path``); Gaja never copies,
moves or deletes the files. ``content_hash`` (sha256) finds
duplicates and changed files. Each text extraction method (pdfplumber, pypdf, ocr, tika) stores its result in
``document_texts`` (one row per document and method); these texts are indexed in the FTS5 table
``document_texts_fts``, kept in sync by triggers.

A document can have a type (``documents.type`` → ``document_types.key``) and tags (a JSON array of text). The type's
JSON schema (``document_types.metadata_schema``) describes the document's metadata properties; they are validated
when a document's metadata or type is changed (:func:`update_document`, in bulk :func:`update_documents`).

Conventions: ``id INTEGER PRIMARY KEY``; timestamps are ISO-8601 UTC text (``2026-12-09T09:30:00Z``);
``metadata`` holds a JSON object. The schema version is kept in ``PRAGMA user_version``; an older database is
upgraded in place by ``MIGRATIONS`` (on connect), a database of an unknown version is refused (rebuild it: re-ingest).
"""

import itertools
import json
import os
import sqlite3
from collections.abc import Sequence
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, cast, get_args

import jsonschema

from gaja import views
from gaja.documents import Document, DocumentStatus, DocumentType, ReviewStatus, SearchHit, TextMethod

DB_FILE = Path(os.environ.get("GAJA_DMS_DB", "./data/gaja.db"))

SCHEMA_VERSION = 6

# The metadata fields every document has (edited on the detail page), and the document columns edited with them:
# a type's schema can't define properties of these names.
BASE_FIELDS = ("title", "date", "notes")
# the record of gaja-tag in the metadata: which value was set by which rule or LLM (written by gaja.tag only)
TAGGING = "tagging"
# the ``type`` filter value for documents without a type (a type key starts with a letter or digit)
NO_TYPE = "-"
RESERVED_PROPERTIES = (*BASE_FIELDS, "type", "tags", "review", TAGGING)

STATUSES: tuple[str, ...] = get_args(DocumentStatus)
REVIEW_STATUSES: tuple[str, ...] = get_args(ReviewStatus)
TEXT_METHODS: tuple[str, ...] = get_args(TextMethod)


class DbError(Exception):
    """Base class for database errors."""


class DatabaseNotFound(DbError):
    pass


class NotFound(DbError):
    pass


class InUse(DbError):
    """The record is still referenced (e.g. a document type that documents have)."""


class Invalid(DbError):
    """Invalid values; ``errors``: message by field (a metadata property, or ``type`` / ``metadata_schema`` …)."""

    def __init__(self, errors: dict[str, str]) -> None:
        super().__init__("; ".join(f"{k}: {v}" for k, v in errors.items()))
        self.errors = errors


def _one_of(values: tuple[str, ...]) -> str:
    return ", ".join(f"'{v}'" for v in values)


_REVIEW_COLUMN = f"review TEXT NOT NULL DEFAULT 'new' CHECK (review IN ({_one_of(REVIEW_STATUSES)}))"

# The extracted texts (the method's CHECK lists TEXT_METHODS) and the triggers that keep their FTS index in sync
_TEXTS_TABLE = f"""CREATE TABLE document_texts (
        id INTEGER PRIMARY KEY,
        document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
        method TEXT NOT NULL CHECK (method IN ({_one_of(TEXT_METHODS)})),
        text TEXT NOT NULL,
        created_at TEXT NOT NULL,
        UNIQUE (document_id, method)
    )"""
_TEXTS_TRIGGERS = (
    """CREATE TRIGGER document_texts_ai AFTER INSERT ON document_texts BEGIN
        INSERT INTO document_texts_fts (rowid, text) VALUES (new.id, new.text);
    END""",
    """CREATE TRIGGER document_texts_ad AFTER DELETE ON document_texts BEGIN
        INSERT INTO document_texts_fts (document_texts_fts, rowid, text) VALUES ('delete', old.id, old.text);
    END""",
    """CREATE TRIGGER document_texts_au AFTER UPDATE ON document_texts BEGIN
        INSERT INTO document_texts_fts (document_texts_fts, rowid, text) VALUES ('delete', old.id, old.text);
        INSERT INTO document_texts_fts (rowid, text) VALUES (new.id, new.text);
    END""",
)
_TEXTS_TRIGGERS_SQL = ";\n    ".join(_TEXTS_TRIGGERS)

# Upgrades of an older schema in place, by the version they start from (a statement, or several in order): the edited
# data is kept.
MIGRATIONS: dict[int, str | tuple[str, ...]] = {
    3: f"ALTER TABLE documents ADD COLUMN {_REVIEW_COLUMN};",  # 4: the review status
    # 5: the text method 'tika': rebuild document_texts with the new CHECK (same ids, so the FTS index stays valid)
    4: (
        _TEXTS_TABLE.replace("CREATE TABLE document_texts", "CREATE TABLE document_texts_new", 1),
        "INSERT INTO document_texts_new (id, document_id, method, text, created_at) "
        "SELECT id, document_id, method, text, created_at FROM document_texts",
        "DROP TABLE document_texts",
        "ALTER TABLE document_texts_new RENAME TO document_texts",
        *_TEXTS_TRIGGERS,
    ),
    # 6: documents are indexed in place, no longer copied into a storage directory: the storage copy's path
    # '_unsorted/<absolute source path>' becomes the absolute source path again (the storage mirrored it)
    5: "UPDATE documents SET path = substr(path, 10), dir = substr(dir, 10) WHERE substr(path, 1, 10) = '_unsorted/'",
}

SCHEMA = f"""
    CREATE TABLE document_types (
        id INTEGER PRIMARY KEY,
        key TEXT NOT NULL UNIQUE CHECK (trim(key) <> ''),
        name TEXT NOT NULL CHECK (trim(name) <> ''),
        description TEXT,
        metadata_schema TEXT CHECK (metadata_schema IS NULL OR json_valid(metadata_schema)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
    );

    CREATE TABLE documents (
        id INTEGER PRIMARY KEY,
        path TEXT NOT NULL UNIQUE CHECK (trim(path) <> ''),
        name TEXT NOT NULL,
        dir TEXT NOT NULL,
        size INTEGER,
        mtime TEXT,
        content_hash TEXT,
        page_count INTEGER,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ({_one_of(STATUSES)})),
        error TEXT,
        type TEXT REFERENCES document_types(key) ON UPDATE CASCADE ON DELETE RESTRICT,
        tags TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags) AND json_type(tags) = 'array'),
        metadata TEXT CHECK (metadata IS NULL OR json_valid(metadata)),
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        {_REVIEW_COLUMN}
    );
    CREATE INDEX documents_dir ON documents (dir);
    CREATE INDEX documents_content_hash ON documents (content_hash);
    CREATE INDEX documents_type ON documents (type);

    {_TEXTS_TABLE};

    CREATE VIRTUAL TABLE document_texts_fts USING fts5(
        text, content='document_texts', content_rowid='id', tokenize='unicode61 remove_diacritics 2'
    );
    {_TEXTS_TRIGGERS_SQL};
"""

# Columns written by upsert_document (all but id and the timestamps).
_DOCUMENT_COLUMNS = (
    "path",
    "name",
    "dir",
    "size",
    "mtime",
    "content_hash",
    "page_count",
    "status",
    "error",
    "type",
    "tags",
    "metadata",
)

# Columns the ingest doesn't fill: an upsert without a value keeps the stored one. ``review`` is no column of the
# upsert at all: a new document is 'new', the ingest never changes it.
_EDITED_COLUMNS = ("type", "tags", "metadata")


# ------------------------------------------------------------------ connection / schema


def connect(db_file: Path = DB_FILE, *, create: bool = True, seed: bool = True) -> sqlite3.Connection:
    """Open (and by default create) gaja.db; an empty database gets the schema and, with ``seed``, the seed document
    types (``gaja.seed``)."""
    if not create and not db_file.exists():
        raise DatabaseNotFound(f"database not found: {db_file}")
    if str(db_file) != ":memory:":
        db_file.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_file, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    views.register(conn)  # dms_view_match: the view filter
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 5000")
    if str(db_file) != ":memory:":
        conn.execute("PRAGMA journal_mode = WAL")
    create_schema(conn, seed=seed)
    return conn


def schema_version(conn: sqlite3.Connection) -> int:
    version: int = conn.execute("PRAGMA user_version").fetchone()[0]
    return version


def create_schema(conn: sqlite3.Connection, *, seed: bool = True) -> None:
    """Create the schema in an empty database (with ``seed``: and the seed document types), upgrade an older one
    (``MIGRATIONS``), refuse a database of another schema version."""
    version = schema_version(conn)
    if version == SCHEMA_VERSION:
        return
    if version in MIGRATIONS:
        _migrate(conn)
        return
    if version or conn.execute("SELECT 1 FROM sqlite_master WHERE type = 'table'").fetchone():
        raise DbError(f"database schema version {version} is not {SCHEMA_VERSION}: rebuild it (re-ingest)")
    conn.executescript(f"BEGIN;\n{SCHEMA}\nPRAGMA user_version = {SCHEMA_VERSION};\nCOMMIT;")
    if seed:
        from gaja.seed import seed_types  # gaja.seed uses this module

        seed_types(conn)


def _migrate(conn: sqlite3.Connection) -> None:
    """Upgrade the schema to SCHEMA_VERSION, under the write lock: the server's requests connect at the same time, the
    first one upgrades, the others find the new version."""
    conn.execute("BEGIN IMMEDIATE")
    try:
        version = schema_version(conn)
        while version < SCHEMA_VERSION:
            statements = MIGRATIONS[version]
            for statement in (statements,) if isinstance(statements, str) else statements:
                conn.execute(statement)
            version += 1
        conn.execute(f"PRAGMA user_version = {version}")
        conn.execute("COMMIT")
    except BaseException:
        conn.execute("ROLLBACK")
        raise


def now() -> str:
    """Current UTC time as ISO-8601 text."""
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


# ------------------------------------------------------------------ documents


def _json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True)


def _to_document(row: sqlite3.Row | dict[str, Any]) -> Document:
    record = {key: row[key] for key in row.keys()}
    for key in ("metadata", "tags"):
        if isinstance(record.get(key), str):
            record[key] = json.loads(record[key])
    return Document.model_validate(record)


def upsert_document(conn: sqlite3.Connection, doc: Document) -> Document:
    """Insert the document, or update the one with the same path; returns the stored document.
    An update keeps the stored ``type``, ``tags`` and ``metadata`` if the document has none (the ingest)."""
    values: dict[str, Any] = doc.model_dump(include=set(_DOCUMENT_COLUMNS))
    values["metadata"] = _json(doc.metadata) if doc.metadata else None
    values["tags"] = _json(normalize_tags(doc.tags)) if doc.tags else None
    ts = now()
    columns = ", ".join(_DOCUMENT_COLUMNS)
    placeholders = ", ".join(f"coalesce(:{c}, '[]')" if c == "tags" else f":{c}" for c in _DOCUMENT_COLUMNS)
    # type, tags and metadata are edited in the UI: a document without them (the ingest) keeps the stored ones
    keep = "{c} = CASE WHEN :{c} IS NULL THEN {c} ELSE excluded.{c} END"
    updates = ", ".join(
        (keep if c in _EDITED_COLUMNS else "{c} = excluded.{c}").format(c=c) for c in _DOCUMENT_COLUMNS if c != "path"
    )
    with conn:
        row = conn.execute(
            f"INSERT INTO documents ({columns}, created_at, updated_at) VALUES ({placeholders}, :ts, :ts) "
            f"ON CONFLICT (path) DO UPDATE SET {updates}, updated_at = excluded.updated_at RETURNING id",
            {**values, "ts": ts},
        ).fetchone()
    return get_document(conn, int(row["id"]))


def get_document(conn: sqlite3.Connection, document_id: int) -> Document:
    row = conn.execute("SELECT * FROM documents WHERE id = ?", (document_id,)).fetchone()
    if row is None:
        raise NotFound(f"document {document_id} not found")
    return _to_document(row)


def find_document(conn: sqlite3.Connection, path: str | Path) -> Document | None:
    """The document with this (absolute) path, or None."""
    row = conn.execute("SELECT * FROM documents WHERE path = ?", (str(path),)).fetchone()
    return None if row is None else _to_document(row)


def find_by_hash(conn: sqlite3.Connection, content_hash: str) -> list[Document]:
    """All documents with this content hash (duplicates)."""
    rows = conn.execute("SELECT * FROM documents WHERE content_hash = ? ORDER BY path", (content_hash,))
    return [_to_document(r) for r in rows]


def find_duplicates(conn: sqlite3.Connection) -> list[list[Document]]:
    """The documents sharing their content hash with another one: a group per hash, each by path, the groups by
    their first path."""
    rows = conn.execute(
        "SELECT * FROM documents WHERE content_hash IN "
        "(SELECT content_hash FROM documents WHERE content_hash IS NOT NULL GROUP BY content_hash HAVING count(*) > 1) "
        "ORDER BY content_hash, path"
    )
    docs = [_to_document(r) for r in rows]
    groups = [list(g) for _, g in itertools.groupby(docs, key=lambda d: d.content_hash)]
    return sorted(groups, key=lambda g: g[0].path)


def _like_escape(text: str) -> str:
    return text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


GLOB_CHARS = "*?"


def split_query(q: str | None) -> tuple[list[str], list[str]]:
    """The words of a search text, and its glob patterns: the words with ``*`` (any text) or ``?`` (one character)."""
    words: list[str] = []
    globs: list[str] = []
    for w in (q or "").split():
        (globs if any(c in w for c in GLOB_CHARS) else words).append(w)
    return words, globs


def _glob_like(pattern: str) -> str:
    """A glob pattern as a LIKE pattern (``ESCAPE '\\'``)."""
    return _like_escape(pattern).replace("*", "%").replace("?", "_")


def _query_filter(q: str | None, table: str = "") -> tuple[list[str], list[Any]]:
    """Conditions for a search text: every word must occur in the path (which contains the file name), every glob
    pattern must match the whole file name; both ignore ASCII case (LIKE)."""
    prefix = f"{table}." if table else ""
    words, globs = split_query(q)
    where = [f"{prefix}path LIKE ? ESCAPE '\\'" for _ in words] + [f"{prefix}name LIKE ? ESCAPE '\\'" for _ in globs]
    return where, [f"%{_like_escape(w)}%" for w in words] + [_glob_like(g) for g in globs]


def _list_filter(
    dir: str | None,
    status: DocumentStatus | None,
    q: str | None,
    type: str | None = None,
    tag: str | None = None,
    review: ReviewStatus | None = None,
    view: views.View | None = None,
) -> tuple[str, list[Any]]:
    """WHERE clause (empty or starting with ' WHERE') and its parameters for list_documents / count_documents."""
    where: list[str] = []
    params: list[Any] = []
    if review is not None:
        where.append("review = ?")
        params.append(review)
    if type == NO_TYPE:
        where.append("type IS NULL")
    elif type is not None:
        where.append("type = ?")
        params.append(type)
    if tag is not None:
        where.append("EXISTS (SELECT 1 FROM json_each(documents.tags) WHERE value = ?)")
        params.append(tag)
    if dir is not None:
        dir = dir.rstrip("/")
        where.append("(dir = ? OR dir LIKE ? ESCAPE '\\')")
        params += [dir, f"{_like_escape(dir)}/%"]
    if status is not None:
        where.append("status = ?")
        params.append(status)
    if view is not None:
        where.append(views.sql_match())
        params.append(view.model_dump_json())
    q_where, q_params = _query_filter(q)
    where += q_where
    params += q_params
    return (" WHERE " + " AND ".join(where) if where else ""), params


def list_documents(
    conn: sqlite3.Connection,
    *,
    dir: str | None = None,
    status: DocumentStatus | None = None,
    q: str | None = None,
    type: str | None = None,
    tag: str | None = None,
    review: ReviewStatus | None = None,
    view: views.View | None = None,
    limit: int | None = 100,
    offset: int = 0,
) -> list[Document]:
    """Documents ordered by path; ``dir`` matches the directory and its subdirectories, every word of ``q`` must
    occur in the path (incl. the file name), ``type`` / ``tag`` / ``review``: documents of that type / with that tag /
    review status, ``view``: the documents in the view (``gaja.views``). ``limit=None``: all."""
    where, params = _list_filter(dir, status, q, type, tag, review, view)
    sql = f"SELECT * FROM documents{where} ORDER BY path LIMIT ? OFFSET ?"
    return [_to_document(r) for r in conn.execute(sql, [*params, -1 if limit is None else limit, offset])]


def count_documents(
    conn: sqlite3.Connection,
    *,
    dir: str | None = None,
    status: DocumentStatus | None = None,
    q: str | None = None,
    type: str | None = None,
    tag: str | None = None,
    review: ReviewStatus | None = None,
    view: views.View | None = None,
) -> int:
    """Number of documents list_documents would return without limit / offset."""
    where, params = _list_filter(dir, status, q, type, tag, review, view)
    n: int = conn.execute(f"SELECT count(*) FROM documents{where}", params).fetchone()[0]
    return n


_UNSET: Any = object()


def normalize_tags(tags: list[str]) -> list[str]:
    """Tags trimmed, without blanks and duplicates, in order."""
    return list(dict.fromkeys(t.strip() for t in tags if t.strip()))


def validate_metadata(doc_type: DocumentType | None, metadata: dict[str, Any], *, required: bool = True) -> None:
    """Check the metadata properties against the type's schema (only the properties it defines: a document keeps the
    values of an earlier type); raises :class:`Invalid` with the message by property. ``required=False`` checks only
    the given values, missing required properties are no error."""
    schema = doc_type.metadata_schema if doc_type else None
    if not schema:
        return
    defined = schema.get("properties", {})
    values = {k: v for k, v in metadata.items() if k in defined}
    errors: dict[str, str] = {}
    for err in jsonschema.Draft202012Validator(schema).iter_errors(values):
        if err.validator == "required":
            if not required:
                continue
            # 'x' is a required property: at the property, not at the object
            missing = [p for p in cast(list[str], err.validator_value) if p not in values]
            for p in missing:
                errors.setdefault(p, "required")
        else:
            field = str(err.absolute_path[0]) if err.absolute_path else "metadata"
            errors.setdefault(field, err.message)
    if errors:
        raise Invalid(errors)


def _edited(
    conn: sqlite3.Connection,
    doc: Document,
    metadata: dict[str, Any] | None,
    type: str | None,
    tags: list[str],
    *,
    full_check: bool = True,
) -> tuple[str | None, list[str], dict[str, Any] | None]:
    """The new type, tags and metadata of ``doc`` (``type`` may be _UNSET: unchanged), checked; see
    :func:`update_document`. Without ``full_check`` only the given metadata values are checked (bulk changes: the
    values unique to a document, e.g. an invoice number, can't be set for several)."""
    merged = dict(doc.metadata or {})
    for key, value in (metadata or {}).items():
        if value is None:
            merged.pop(key, None)
        else:
            merged[key] = value
    new_type = doc.type if type is _UNSET else type
    doc_type = None
    if new_type is not None:
        doc_type = find_type(conn, new_type)
        if doc_type is None:
            raise Invalid({"type": f"unknown document type: {new_type}"})
    if full_check:
        validate_metadata(doc_type, merged)
    else:
        validate_metadata(doc_type, {k: v for k, v in (metadata or {}).items() if v is not None}, required=False)
    return new_type, normalize_tags(tags), merged or None


def update_document(
    conn: sqlite3.Connection,
    document_id: int,
    metadata: dict[str, Any] | None = None,
    *,
    type: str | None = _UNSET,
    tags: list[str] | None = None,
    review: ReviewStatus | None = None,
) -> Document:
    """Change the edited parts of a document: merge ``metadata`` into its metadata (a value of None removes the key),
    set ``type`` (None: no type), ``tags`` and ``review`` if given. The metadata is checked against the (new) type's
    schema (:func:`validate_metadata`); an unknown type raises :class:`Invalid`. Returns the document."""
    doc = get_document(conn, document_id)
    new_type, new_tags, merged = _edited(conn, doc, metadata, type, doc.tags if tags is None else tags)
    with conn:
        conn.execute(
            "UPDATE documents SET type = ?, tags = ?, metadata = ?, review = ?, updated_at = ? WHERE id = ?",
            (new_type, _json(new_tags), _json(merged) if merged else None, review or doc.review, now(), document_id),
        )
    return get_document(conn, document_id)


def update_documents(
    conn: sqlite3.Connection,
    document_ids: list[int],
    metadata: dict[str, Any] | None = None,
    *,
    type: str | None = _UNSET,
    add_tags: Sequence[str] = (),
    remove_tags: Sequence[str] = (),
    review: ReviewStatus | None = None,
) -> int:
    """Bulk change: as :func:`update_document` for each document, the tags added / removed instead of replaced; only
    the given metadata values are checked against the (new) type's schema, not the required properties nor the values
    the documents have (they are filled in per document later; the data quality stats show the gaps).
    All or nothing: every document is checked before any is written; :class:`Invalid` names the documents by field
    (``'-1 is less than the minimum of 0 (a.pdf, b.pdf, +3)'``), an unknown id raises :class:`NotFound`. Returns the
    number of documents."""
    removed = set(normalize_tags(list(remove_tags)))
    updates: list[tuple[Any, ...]] = []
    failed: dict[str, dict[str, list[str]]] = {}  # field -> message -> document names
    for document_id in dict.fromkeys(document_ids):
        doc = get_document(conn, document_id)
        tags = [t for t in [*doc.tags, *add_tags] if t.strip() not in removed]
        try:
            new_type, new_tags, merged = _edited(conn, doc, metadata, type, tags, full_check=False)
        except Invalid as exc:
            for field, msg in exc.errors.items():
                failed.setdefault(field, {}).setdefault(msg, []).append(doc.name)
            continue
        updates.append(
            (new_type, _json(new_tags), _json(merged) if merged else None, review or doc.review, now(), document_id)
        )
    if failed:
        raise Invalid(
            {
                field: "; ".join(f"{msg} ({_names(names)})" for msg, names in by_msg.items())
                for field, by_msg in failed.items()
            }
        )
    with conn:
        conn.executemany(
            "UPDATE documents SET type = ?, tags = ?, metadata = ?, review = ?, updated_at = ? WHERE id = ?", updates
        )
    return len(updates)


def _names(names: list[str], shown: int = 3) -> str:
    return ", ".join(names[:shown]) + (f", +{len(names) - shown}" if len(names) > shown else "")


def update_metadata(conn: sqlite3.Connection, document_id: int, changes: dict[str, Any]) -> Document:
    """Merge ``changes`` into the document's metadata (a value of None removes the key); returns the document."""
    return update_document(conn, document_id, changes)


def list_tags(conn: sqlite3.Connection) -> list[tuple[str, int]]:
    """All tags in use with their number of documents, by name."""
    rows = conn.execute(
        "SELECT j.value AS tag, count(*) AS n FROM documents, json_each(documents.tags) j "
        "GROUP BY j.value ORDER BY j.value"
    )
    return [(r["tag"], r["n"]) for r in rows]


def list_folders(conn: sqlite3.Connection) -> list[tuple[str, int]]:
    """The folders that hold documents, with their number of documents (without subfolders), by path."""
    rows = conn.execute("SELECT dir, count(*) AS n FROM documents GROUP BY dir ORDER BY dir")
    return [(r["dir"], r["n"]) for r in rows]


def delete_document(conn: sqlite3.Connection, document_id: int) -> None:
    """Remove the document and its texts (e.g. when the file is gone)."""
    with conn:
        cur = conn.execute("DELETE FROM documents WHERE id = ?", (document_id,))
    if cur.rowcount == 0:
        raise NotFound(f"document {document_id} not found")


def delete_documents(conn: sqlite3.Connection, document_ids: list[int]) -> list[Document]:
    """Remove the documents and their texts, all or nothing (an unknown id raises :class:`NotFound` before any is
    removed); returns the removed documents (their files are left to the caller)."""
    docs = [get_document(conn, document_id) for document_id in dict.fromkeys(document_ids)]
    with conn:
        conn.executemany("DELETE FROM documents WHERE id = ?", [(doc.id,) for doc in docs])
    return docs


# ------------------------------------------------------------------ document types


def _to_type(row: sqlite3.Row) -> DocumentType:
    record = {key: row[key] for key in row.keys()}
    if isinstance(record.get("metadata_schema"), str):
        record["metadata_schema"] = json.loads(record["metadata_schema"])
    return DocumentType.model_validate(record)


def check_schema(schema: dict[str, Any] | None) -> None:
    """A type's metadata schema must be a valid JSON schema of an object whose properties don't use a reserved name
    (:data:`RESERVED_PROPERTIES`); raises :class:`Invalid` (field ``metadata_schema``)."""
    if not schema:
        return
    try:
        jsonschema.Draft202012Validator.check_schema(schema)
    except jsonschema.SchemaError as err:
        raise Invalid({"metadata_schema": f"invalid JSON schema: {err.message}"}) from err
    if schema.get("type", "object") != "object":
        raise Invalid({"metadata_schema": "the schema must describe an object ('type': 'object')"})
    properties = schema.get("properties", {})
    reserved = [p for p in properties if p in RESERVED_PROPERTIES]
    if reserved:
        raise Invalid({"metadata_schema": f"reserved property names: {', '.join(reserved)}"})


def list_types(conn: sqlite3.Connection) -> list[DocumentType]:
    """All document types, by name."""
    return [_to_type(r) for r in conn.execute("SELECT * FROM document_types ORDER BY name COLLATE NOCASE, key")]


def get_type(conn: sqlite3.Connection, type_id: int) -> DocumentType:
    row = conn.execute("SELECT * FROM document_types WHERE id = ?", (type_id,)).fetchone()
    if row is None:
        raise NotFound(f"document type {type_id} not found")
    return _to_type(row)


def find_type(conn: sqlite3.Connection, key: str) -> DocumentType | None:
    """The document type with this key, or None."""
    row = conn.execute("SELECT * FROM document_types WHERE key = ?", (key,)).fetchone()
    return None if row is None else _to_type(row)


def _type_values(doc_type: DocumentType) -> dict[str, Any]:
    check_schema(doc_type.metadata_schema)
    values = doc_type.model_dump(include={"key", "name", "description"})
    values["metadata_schema"] = _json(doc_type.metadata_schema) if doc_type.metadata_schema else None
    return values


def create_type(conn: sqlite3.Connection, doc_type: DocumentType) -> DocumentType:
    """Store a new document type; a key in use raises :class:`Invalid`."""
    values = _type_values(doc_type)
    if find_type(conn, doc_type.key):
        raise Invalid({"key": f"key in use: {doc_type.key}"})
    ts = now()
    with conn:
        row = conn.execute(
            "INSERT INTO document_types (key, name, description, metadata_schema, created_at, updated_at) "
            "VALUES (:key, :name, :description, :metadata_schema, :ts, :ts) RETURNING id",
            {**values, "ts": ts},
        ).fetchone()
    return get_type(conn, int(row["id"]))


def update_type(conn: sqlite3.Connection, type_id: int, doc_type: DocumentType) -> DocumentType:
    """Replace a document type's fields; a changed key is changed in its documents too. The documents' metadata is
    not checked against a changed schema."""
    get_type(conn, type_id)
    values = _type_values(doc_type)
    other = find_type(conn, doc_type.key)
    if other and other.id != type_id:
        raise Invalid({"key": f"key in use: {doc_type.key}"})
    with conn:
        conn.execute(
            "UPDATE document_types SET key = :key, name = :name, description = :description, "
            "metadata_schema = :metadata_schema, updated_at = :ts WHERE id = :id",
            {**values, "ts": now(), "id": type_id},
        )
    return get_type(conn, type_id)


def count_type_documents(conn: sqlite3.Connection) -> dict[str, int]:
    """Number of documents by type key (types without documents are missing)."""
    rows = conn.execute("SELECT type, count(*) AS n FROM documents WHERE type IS NOT NULL GROUP BY type")
    return {r["type"]: r["n"] for r in rows}


def delete_type(conn: sqlite3.Connection, type_id: int) -> None:
    """Remove a document type; raises :class:`InUse` while documents have it."""
    doc_type = get_type(conn, type_id)
    n = conn.execute("SELECT count(*) FROM documents WHERE type = ?", (doc_type.key,)).fetchone()[0]
    if n:
        raise InUse(f"document type {doc_type.key} is used by {n} document(s)")
    with conn:
        conn.execute("DELETE FROM document_types WHERE id = ?", (type_id,))


# ------------------------------------------------------------------ texts


def set_text(conn: sqlite3.Connection, document_id: int, method: TextMethod, text: str) -> None:
    """Store (or replace) the text a method extracted from the document."""
    with conn:
        conn.execute(
            "INSERT INTO document_texts (document_id, method, text, created_at) VALUES (?, ?, ?, ?) "
            "ON CONFLICT (document_id, method) DO UPDATE SET text = excluded.text, created_at = excluded.created_at",
            (document_id, method, text, now()),
        )


def get_texts(conn: sqlite3.Connection, document_id: int) -> dict[str, str]:
    """The document's extracted texts as {method: text}."""
    rows = conn.execute("SELECT method, text FROM document_texts WHERE document_id = ?", (document_id,))
    return {r["method"]: r["text"] for r in rows}


# ------------------------------------------------------------------ search


def _fts_query(query: str) -> str:
    """User input as an FTS5 query: every word must occur (quoted, so no FTS syntax errors); glob patterns are left
    out (they filter by the file name)."""
    words, _ = split_query(query)
    return " ".join('"' + w.replace('"', '""') + '"' for w in words)


def search(
    conn: sqlite3.Connection,
    query: str,
    *,
    dir: str | None = None,
    status: DocumentStatus | None = None,
    type: str | None = None,
    tag: str | None = None,
    review: ReviewStatus | None = None,
    view: views.View | None = None,
    limit: int = 20,
    mark: tuple[str, str] = ("[", "]"),
) -> list[SearchHit]:
    """Full-text search over the extracted texts; one hit (the best matching text) per document, best first.
    ``dir``: only documents in this folder and its subfolders.
    ``status`` / ``type`` / ``tag`` / ``review``: only documents with that status, of that type, with that tag, with
    that review status, ``view``: only the documents in the view (``gaja.views``). The glob patterns in ``query``
    (``*``, ``?``) must match the file name.
    ``mark``: what the snippet puts around the matched words."""
    fts = _fts_query(query)
    if not fts:
        return []
    filters: list[str] = []
    params: list[Any] = []
    if dir is not None:
        dir = dir.rstrip("/")
        filters.append("AND (d.dir = ? OR d.dir LIKE ? ESCAPE '\\')")
        params += [dir, f"{_like_escape(dir)}/%"]
    if status is not None:
        filters.append("AND d.status = ?")
        params.append(status)
    if type == NO_TYPE:
        filters.append("AND d.type IS NULL")
    elif type is not None:
        filters.append("AND d.type = ?")
        params.append(type)
    if tag is not None:
        filters.append("AND EXISTS (SELECT 1 FROM json_each(d.tags) WHERE value = ?)")
        params.append(tag)
    if review is not None:
        filters.append("AND d.review = ?")
        params.append(review)
    if view is not None:
        filters.append("AND " + views.sql_match("d"))
        params.append(view.model_dump_json())
    _, globs = split_query(query)
    q_where, q_params = _query_filter(" ".join(globs), "d")
    filters += [f"AND {w}" for w in q_where]
    params += q_params
    doc_filter = " ".join(filters)
    rows = conn.execute(
        f"""
        SELECT d.*, t.method AS hit_method, bm25(document_texts_fts) AS hit_rank,
               snippet(document_texts_fts, 0, ?, ?, '…', 12) AS hit_snippet
        FROM document_texts_fts
        JOIN document_texts t ON t.id = document_texts_fts.rowid
        JOIN documents d ON d.id = t.document_id
        WHERE document_texts_fts MATCH ? {doc_filter}
        ORDER BY hit_rank
        LIMIT ?
        """,
        [*mark, fts, *params, limit * len(TEXT_METHODS)],
    ).fetchall()
    hits: dict[int, SearchHit] = {}
    for row in rows:
        if row["id"] in hits:
            continue
        doc_row = {k: row[k] for k in row.keys() if not k.startswith("hit_")}
        hits[row["id"]] = SearchHit(
            document=_to_document(doc_row),
            method=row["hit_method"],
            snippet=row["hit_snippet"],
            rank=row["hit_rank"],
        )
        if len(hits) == limit:
            break
    return list(hits.values())
