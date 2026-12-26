"""Data quality stats of the DMS: are the files there and unchanged, and how complete is the metadata.

    files      every document's file exists (at its indexed path), has the recorded size and (``verify_hashes``)
               content hash
    counts     documents by status and by type (with their size), documents without extracted text / thumbnail
    metadata   per type: how many of the schema's properties are filled (all / required), the documents with every
               required property, the documents whose values don't pass the schema, the fill count of each property
               and the metadata keys the schema doesn't define (e.g. left from an earlier type); the base fields
               (title, date, notes), typed and tagged documents

:func:`collect` gathers them (reading every file when verifying the hashes), :func:`save` / :func:`load` keep the
last result as JSON in the cache directory (``.cache/stats.json``), which the API serves
(``GET /api/v1/stats``, recomputed by ``POST``). The CLI runs the checks and prints a report:

    uv run gaja-stats                 # all checks incl. the content hashes, saves .cache/stats.json
    uv run gaja-stats --no-hash       # existence and size only (fast)
    uv run gaja-stats --json          # print the stats as JSON instead of the report

It exits with 1 if a file is missing or changed (size or hash), so it can run as a check.
"""

import argparse
import hashlib
import json
import sqlite3
import sys
from collections import Counter
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel

from gaja import dmsdb, storage
from gaja.documents import Document, DocumentType

STATS_FILE = "stats.json"  # in the cache directory

FileProblemKind = Literal["missing", "size_mismatch", "hash_mismatch", "no_hash"]

# problems that mean the stored file is not the recorded one (the CLI fails on them)
FILE_ERRORS: tuple[FileProblemKind, ...] = ("missing", "size_mismatch", "hash_mismatch")


# ------------------------------------------------------------------ models


class FileProblem(BaseModel):
    id: int
    path: str
    problem: FileProblemKind
    detail: str | None = None  # e.g. the size / hash on disk


class FileStats(BaseModel):
    checked: int  # documents
    ok: int  # documents without a problem
    missing: int  # the file is not at its path (anymore)
    size_mismatch: int  # the file's size is not the recorded one
    hash_mismatch: int  # the file's sha256 is not the recorded one (only with hashes_verified)
    no_hash: int  # no content hash recorded
    hashes_verified: bool  # whether the content hashes were computed (reads every file)
    problems: list[FileProblem]  # by path


class TypeCount(BaseModel):
    type: str | None  # key; None: documents without a type
    name: str | None
    count: int
    size: int  # bytes


class PropertyFill(BaseModel):
    key: str
    title: str  # the schema's title, else the key
    required: bool
    filled: int  # documents of the type with a value


class TypeQuality(BaseModel):
    type: str  # key
    name: str
    documents: int
    properties: int  # in the schema
    required: int  # required properties in the schema
    filled: int  # property values filled, over all documents of the type
    required_filled: int  # required property values filled, over all documents
    fill_rate: float | None  # filled / (properties × documents); None without properties or documents
    required_rate: float | None  # required_filled / (required × documents)
    complete: int  # documents with every required property
    invalid: int  # documents with a value the schema rejects (other than a missing required one)
    by_property: list[PropertyFill]  # in schema order
    unknown: dict[str, int]  # metadata keys the schema doesn't define -> number of documents


class MetadataStats(BaseModel):
    documents: int
    typed: int
    untyped: int
    tagged: int
    untagged: int
    base_fields: dict[str, int]  # title / date / notes -> documents with a value
    filled: int  # over the typed documents, as in TypeQuality
    required_filled: int
    fill_rate: float | None
    required_rate: float | None
    complete: int  # typed documents with every required property
    invalid: int
    by_type: list[TypeQuality]  # the types with documents, by name


class DmsStats(BaseModel):
    generated_at: str  # ISO-8601 UTC
    documents: int
    size: int  # bytes, as recorded
    by_status: dict[str, int]  # every import status, also 0
    by_review: dict[str, int]  # every review status, also 0
    by_type: list[TypeCount]  # every type (also without documents) by name, then the untyped ones
    without_text: int  # documents without an extracted text
    without_thumbnail: int  # documents without a thumbnail in the cache
    files: FileStats
    metadata: MetadataStats
    metadata_by_review: dict[str, MetadataStats]  # the same for the documents of each review status


# ------------------------------------------------------------------ helpers


def file_hash(path: Path) -> str:
    """sha256 of the file content (hex), as the ingest records it."""
    with open(path, "rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def is_filled(value: Any) -> bool:
    """A metadata value counts as filled unless None, blank text or an empty list / object (False is a value)."""
    if value is None:
        return False
    if isinstance(value, str):
        return bool(value.strip())
    if isinstance(value, (list, dict)):
        return bool(value)
    return True


def _rate(part: int, whole: int) -> float | None:
    return round(part / whole, 4) if whole else None


# ------------------------------------------------------------------ files


def check_files(docs: list[Document], *, verify_hashes: bool = True) -> FileStats:
    """Check each document's file at its indexed path (exists, size, with ``verify_hashes`` the content hash)."""
    problems: list[FileProblem] = []
    counts: Counter[str] = Counter()
    for doc in sorted(docs, key=lambda d: d.path):
        assert doc.id is not None
        found: list[tuple[FileProblemKind, str | None]] = []
        file = Path(doc.path)
        if not doc.content_hash:
            found.append(("no_hash", None))
        if not file.is_file():
            found.append(("missing", None))
        elif doc.size is not None and (size := file.stat().st_size) != doc.size:
            found.append(("size_mismatch", f"{size} bytes on disk, {doc.size} recorded"))
        elif verify_hashes and doc.content_hash and (sha := file_hash(file)) != doc.content_hash:
            found.append(("hash_mismatch", f"sha256 on disk {sha}"))
        for kind, detail in found:
            counts[kind] += 1
            problems.append(FileProblem(id=doc.id, path=doc.path, problem=kind, detail=detail))
        counts["ok"] += not found
    return FileStats(
        checked=len(docs),
        ok=counts["ok"],
        missing=counts["missing"],
        size_mismatch=counts["size_mismatch"],
        hash_mismatch=counts["hash_mismatch"],
        no_hash=counts["no_hash"],
        hashes_verified=verify_hashes,
        problems=problems,
    )


# ------------------------------------------------------------------ metadata


def _schema_errors(doc_type: DocumentType, metadata: dict[str, Any]) -> dict[str, str]:
    try:
        dmsdb.validate_metadata(doc_type, metadata)
    except dmsdb.Invalid as exc:
        return exc.errors
    return {}


def type_quality(doc_type: DocumentType, docs: list[Document]) -> TypeQuality:
    """How complete the metadata of the documents of one type is, measured against its schema."""
    schema = doc_type.metadata_schema or {}
    properties: dict[str, Any] = schema.get("properties", {})
    required = [p for p in schema.get("required", []) if p in properties]
    fills: Counter[str] = Counter()
    unknown: Counter[str] = Counter()
    complete = invalid = 0
    for doc in docs:
        metadata = doc.metadata or {}
        filled = {k for k in properties if is_filled(metadata.get(k))}
        fills.update(filled)
        complete += all(p in filled for p in required)
        unknown.update(k for k in metadata if k not in properties and k not in dmsdb.BASE_FIELDS and k != dmsdb.TAGGING)
        errors = _schema_errors(doc_type, metadata)
        invalid += any(msg != "required" for msg in errors.values())
    filled_total = sum(fills.values())
    required_filled = sum(fills[p] for p in required)
    return TypeQuality(
        type=doc_type.key,
        name=doc_type.name,
        documents=len(docs),
        properties=len(properties),
        required=len(required),
        filled=filled_total,
        required_filled=required_filled,
        fill_rate=_rate(filled_total, len(properties) * len(docs)),
        required_rate=_rate(required_filled, len(required) * len(docs)),
        complete=complete,
        invalid=invalid,
        by_property=[
            PropertyFill(key=k, title=str(p.get("title") or k), required=k in required, filled=fills[k])
            for k, p in properties.items()
        ],
        unknown=dict(sorted(unknown.items())),
    )


def metadata_stats(docs: list[Document], types: list[DocumentType]) -> MetadataStats:
    by_key: dict[str, list[Document]] = {}
    for doc in docs:
        if doc.type:
            by_key.setdefault(doc.type, []).append(doc)
    quality = [type_quality(t, by_key[t.key]) for t in types if t.key in by_key]
    typed = sum(q.documents for q in quality)
    tagged = sum(bool(doc.tags) for doc in docs)
    slots = sum(q.properties * q.documents for q in quality)
    required_slots = sum(q.required * q.documents for q in quality)
    filled = sum(q.filled for q in quality)
    required_filled = sum(q.required_filled for q in quality)
    return MetadataStats(
        documents=len(docs),
        typed=typed,
        untyped=len(docs) - typed,
        tagged=tagged,
        untagged=len(docs) - tagged,
        base_fields={f: sum(is_filled((doc.metadata or {}).get(f)) for doc in docs) for f in dmsdb.BASE_FIELDS},
        filled=filled,
        required_filled=required_filled,
        fill_rate=_rate(filled, slots),
        required_rate=_rate(required_filled, required_slots),
        complete=sum(q.complete for q in quality),
        invalid=sum(q.invalid for q in quality),
        by_type=quality,
    )


# ------------------------------------------------------------------ all


def collect(
    conn: sqlite3.Connection,
    cache_dir: Path = storage.CACHE_DIR,
    *,
    verify_hashes: bool = True,
) -> DmsStats:
    """Gather all stats; ``verify_hashes`` reads every file to compare its sha256 with the recorded one."""
    docs = dmsdb.list_documents(conn, limit=None)
    types = dmsdb.list_types(conn)
    statuses: Counter[str] = Counter(doc.status for doc in docs)
    reviews: Counter[str] = Counter(doc.review for doc in docs)
    type_docs: dict[str | None, list[Document]] = {}
    for doc in docs:
        type_docs.setdefault(doc.type, []).append(doc)
    by_type = [
        TypeCount(type=t.key, name=t.name, count=len(ds), size=sum(d.size or 0 for d in ds))
        for t in types
        for ds in [type_docs.get(t.key, [])]
    ]
    if None in type_docs:
        untyped = type_docs[None]
        by_type.append(TypeCount(type=None, name=None, count=len(untyped), size=sum(d.size or 0 for d in untyped)))
    with_text = {r[0] for r in conn.execute("SELECT DISTINCT document_id FROM document_texts")}
    return DmsStats(
        generated_at=dmsdb.now(),
        documents=len(docs),
        size=sum(doc.size or 0 for doc in docs),
        by_status={s: statuses[s] for s in dmsdb.STATUSES},
        by_review={s: reviews[s] for s in dmsdb.REVIEW_STATUSES},
        by_type=by_type,
        without_text=sum(doc.id not in with_text for doc in docs),
        without_thumbnail=sum(storage.thumbnail(doc.content_hash, cache_dir) is None for doc in docs),
        files=check_files(docs, verify_hashes=verify_hashes),
        metadata=metadata_stats(docs, types),
        metadata_by_review={
            s: metadata_stats([d for d in docs if d.review == s], types) for s in dmsdb.REVIEW_STATUSES
        },
    )


def stats_file(cache_dir: Path = storage.CACHE_DIR) -> Path:
    return cache_dir / STATS_FILE


def save(stats: DmsStats, cache_dir: Path = storage.CACHE_DIR) -> Path:
    """Write the stats as JSON to the cache directory (replacing the last ones); returns the file."""
    path = stats_file(cache_dir)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(stats.model_dump_json(indent=2))
    tmp.replace(path)
    return path


def load(cache_dir: Path = storage.CACHE_DIR) -> DmsStats | None:
    """The last saved stats, None if there are none (or they don't fit the current model)."""
    path = stats_file(cache_dir)
    try:
        return DmsStats.model_validate_json(path.read_text())
    except OSError, ValueError:
        return None


# ------------------------------------------------------------------ CLI


def _pct(rate: float | None) -> str:
    return "–" if rate is None else f"{rate:.0%}"


def report(stats: DmsStats) -> str:
    """The stats as a text report."""
    f, m = stats.files, stats.metadata
    lines = [
        f"DMS stats {stats.generated_at}: {stats.documents} documents, {stats.size / 1e6:.1f} MB",
        "",
        "Files" + ("" if f.hashes_verified else " (content hashes not verified)"),
        f"  ok {f.ok}/{f.checked}, missing {f.missing}, size changed {f.size_mismatch}, "
        f"hash changed {f.hash_mismatch}, no hash {f.no_hash}",
        *(f"  ! {p.problem:<14} {p.path}" + (f" ({p.detail})" if p.detail else "") for p in f.problems),
        f"  without text {stats.without_text}, without thumbnail {stats.without_thumbnail}",
        "",
        "By import status",
        *(f"  {s:<10} {n:>6}" for s, n in stats.by_status.items()),
        "",
        "By review status",
        *(f"  {s:<10} {n:>6}" for s, n in stats.by_review.items()),
        "",
        "By type",
        *(f"  {t.name or '(none)':<28} {t.count:>6} {t.size / 1e6:>9.1f} MB" for t in stats.by_type),
        "",
        f"Metadata: {m.typed} typed, {m.untyped} untyped, {m.tagged} tagged; "
        + ", ".join(f"{k} {n}" for k, n in m.base_fields.items()),
        f"  required filled {_pct(m.required_rate)}, all filled {_pct(m.fill_rate)}, "
        f"complete {m.complete}/{m.typed}, invalid {m.invalid}",
    ]
    for q in m.by_type:
        lines += [
            "",
            f"  {q.name} ({q.documents}): required {_pct(q.required_rate)}, all {_pct(q.fill_rate)}, "
            f"complete {q.complete}, invalid {q.invalid}",
            *(f"    {p.title + (' *' if p.required else ''):<28} {p.filled:>6}/{q.documents}" for p in q.by_property),
            *(f"    ? {k} (not in schema){'':<10} {n:>6}" for k, n in q.unknown.items()),
        ]
    return "\n".join(lines)


def has_file_errors(stats: DmsStats) -> bool:
    return any(p.problem in FILE_ERRORS for p in stats.files.problems)


def main() -> None:
    parser = argparse.ArgumentParser(description="Check the data quality of the DMS and save the stats as JSON")
    parser.add_argument("--db", type=Path, default=dmsdb.DB_FILE, help=f"database file (default: {dmsdb.DB_FILE})")
    parser.add_argument(
        "--cache",
        type=Path,
        default=storage.CACHE_DIR,
        help=f"cache, the stats go there (default: {storage.CACHE_DIR})",
    )
    parser.add_argument("--no-hash", action="store_true", help="don't read the files to verify the content hashes")
    parser.add_argument("--json", action="store_true", help="print the stats as JSON instead of the report")
    parser.add_argument("--no-save", action="store_true", help=f"don't write {STATS_FILE} to the cache directory")
    args = parser.parse_args()
    try:
        conn = dmsdb.connect(args.db, create=False)
    except dmsdb.DbError as exc:
        sys.exit(f"error: {exc}")
    try:
        stats = collect(conn, args.cache, verify_hashes=not args.no_hash)
    finally:
        conn.close()
    print(json.dumps(stats.model_dump(), indent=2, ensure_ascii=False) if args.json else report(stats))
    if not args.no_save:
        path = save(stats, args.cache)
        print(f"saved {path}", file=sys.stderr)
    sys.exit(1 if has_file_errors(stats) else 0)


if __name__ == "__main__":
    main()
