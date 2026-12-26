"""HTTP API for gaja.db, mounted under /api/v1 by gaja.server (see :func:`install`).

    GET  /api/v1/documents                     list: ?q=&status=&review=&dir=&type=&tag=&view=&limit=&offset= -> {…}
    GET  /api/v1/documents/{id}                read a document
    PATCH /api/v1/documents/{id}               change the edited fields: title, date, notes, type, tags, review
                                              status and the type's metadata properties; a new document becomes
                                              'checked' unless the review status is sent
    POST /api/v1/documents/bulk                bulk change of the listed documents: type, tags added / removed,
                                              review status, metadata properties (all or nothing) -> {"updated"}
    POST /api/v1/documents/delete              remove the listed documents from the index (and the cache of a
                                              content hash no other document has); the files stay -> {"deleted"}
    GET  /api/v1/documents/{id}/content        the file (inline; ?download=1 forces "save as")
    GET  /api/v1/documents/{id}/texts          the extracted texts: [{"method", "text"}, …]
    GET  /api/v1/documents/{id}/thumbnail      the first-page thumbnail (webp / png, found in the cache by content hash)
    GET  /api/v1/documents/{id}/duplicates     the other documents with the same content hash, by path
    GET  /api/v1/duplicates                    the documents sharing their content: [{"content_hash", "documents"}, …]
    GET  /api/v1/stats                         the last saved data quality stats (gaja.dmsstats; computed if none)
    POST /api/v1/stats                         compute and save them: ?verify_hashes=1 also reads every file
    GET  /api/v1/search                        full-text + file name search: ?q=&status=&review=&dir=&type=&tag=&view=
                                              &limit=
    GET  /api/v1/ingest                        the status of the ingest started from the UI (gaja.ingest_job)
    POST /api/v1/ingest                        index the configured folders in the background (409 while one runs
                                              or without a configured folder) -> the status (202)
    POST /api/v1/ingest/cancel                 stop the running ingest after the current file -> the status
    GET  /api/v1/meta                          enum values (statuses, review statuses, text methods)
    GET  /api/v1/tags                          the tags in use: [{"tag", "count"}, …]
    GET  /api/v1/folders                       the folders with documents: [{"dir", "count"}, …] (count without
                                              subfolders), by path
    GET  /api/v1/views                         the document views (gaja.views, from the views file) with their number
                                              of documents
    GET  /api/v1/types                         the document types (with their number of documents)
    POST /api/v1/types                         create a document type
    GET|PUT|DELETE /api/v1/types/{id}          read / replace / delete one (delete: 409 while documents have it)
    GET|PUT /api/v1/settings/views             the views file: {"file", "views"}; PUT replaces all views (validated)
    GET|PUT /api/v1/settings/tag-rules         the tag rules file of gaja-tag: {"file", "rules"}; PUT replaces all rules
                                              (validated; their types must exist)

``q``: every word must occur in the document's path (incl. the file name), case-insensitive (ASCII); a word with ``*``
(any text) or ``?`` (one character) is a glob pattern that must match the whole file name (``*.csv``).
``dir`` matches the directory and its subdirectories.

Search: the documents whose extracted texts contain all words of ``q`` (FTS5, diacritics folded) and whose file name
matches its glob patterns, best first, each
with the snippet of its best matching text; after them the documents whose path matches ``q`` (as in the list)
without a text hit. In the snippets, matched words are enclosed in ``MARK_START`` / ``MARK_END`` (\\x02 / \\x03).

The database file is ``app.state.dms_db_file`` (set by :func:`install`, changed by the server's ``--db``
option); it is written by the ``gaja-ingest`` CLI; here only the edited fields (``metadata``) are written, which the
ingest keeps. A missing database answers 503.
The documents are indexed in place: ``documents.path`` is the file's absolute path, and the API never changes or
deletes a file. The thumbnails are found in the cache directory of the content hash (see ``gaja.storage``):
``app.state.dms_cache_dir`` (set by :func:`install`), by default from ``GAJA_DMS_CACHE``, else relative to the
working directory (the project root). The views are read from ``app.state.dms_views_file`` on every request
(``GAJA_DMS_VIEWS``, see ``gaja.views``): a changed file needs no restart; an invalid one answers 500,
an unknown ``view`` 404.
The settings endpoints write the views file and the tag rules file (``app.state.dms_rules_file``, ``GAJA_DMS_RULES``,
see ``gaja.tag``) as a whole, atomically (a temporary file renamed over it); a missing file reads as empty.
"""

import datetime as dt
import json
import mimetypes
import os
import sqlite3
import tempfile
from collections.abc import Iterator
from pathlib import Path
from typing import Annotated, Any, get_args

from fastapi import APIRouter, Depends, FastAPI, Query, Request, status
from fastapi.responses import FileResponse, JSONResponse
from pydantic import BaseModel, ConfigDict, Field, model_validator

from gaja import dmsdb, dmsstats, ingest_job, storage, tag, views
from gaja.documents import Document, DocumentStatus, DocumentType, ReviewStatus, TextMethod

router = APIRouter(prefix="/api/v1", tags=["documents"])


class FileMissing(dmsdb.DbError):
    """The document's file (or thumbnail) is not on disk (anymore)."""


class ViewsInvalid(dmsdb.DbError):
    """The views file isn't valid."""


class RulesInvalid(dmsdb.DbError):
    """The tag rules file isn't valid."""


ERROR_STATUS: dict[type[Exception], int] = {
    dmsdb.NotFound: status.HTTP_404_NOT_FOUND,
    dmsdb.InUse: status.HTTP_409_CONFLICT,
    ingest_job.AlreadyRunning: status.HTTP_409_CONFLICT,
    ingest_job.NotConfigured: status.HTTP_409_CONFLICT,
    FileMissing: status.HTTP_410_GONE,
    dmsdb.DatabaseNotFound: status.HTTP_503_SERVICE_UNAVAILABLE,
}


def error_handler(request: Request, exc: Exception) -> JSONResponse:
    if isinstance(exc, dmsdb.Invalid):
        # as FastAPI's validation errors: the UI shows them at their field
        detail = [{"loc": ["body", field], "msg": msg, "type": "value_error"} for field, msg in exc.errors.items()]
        return JSONResponse({"detail": detail}, status_code=status.HTTP_422_UNPROCESSABLE_CONTENT)
    code = next((c for t, c in ERROR_STATUS.items() if isinstance(exc, t)), status.HTTP_500_INTERNAL_SERVER_ERROR)
    return JSONResponse({"detail": str(exc)}, status_code=code)


def install(
    app: FastAPI,
    db_file: Path = dmsdb.DB_FILE,
    cache_dir: Path = storage.CACHE_DIR,
    views_file: Path = views.VIEWS_FILE,
    ingest_dirs: list[Path] | None = None,
    rules_file: Path = tag.RULES_FILE,
) -> None:
    """Mount the router on the app and register the error handler and the database / file settings."""
    app.state.dms_db_file = db_file
    app.state.dms_cache_dir = cache_dir
    app.state.dms_views_file = views_file
    app.state.dms_rules_file = rules_file
    app.state.ingest_dirs = ingest_job.INGEST_DIRS if ingest_dirs is None else ingest_dirs
    app.state.ingest_job = ingest_job.IngestJob()
    app.include_router(router)
    app.add_exception_handler(dmsdb.DbError, error_handler)


def get_conn(request: Request) -> Iterator[sqlite3.Connection]:
    conn = dmsdb.connect(Path(request.app.state.dms_db_file), create=False)
    try:
        yield conn
    finally:
        conn.close()


Conn = Annotated[sqlite3.Connection, Depends(get_conn)]


def load_views(request: Request) -> list[views.View]:
    path = Path(request.app.state.dms_views_file)
    try:
        return views.load_views(path)
    except ValueError as exc:
        raise ViewsInvalid(f"invalid views file {path}: {exc}") from exc


def get_view(
    request: Request, view: Annotated[str | None, Query(description="documents in this view (key)")] = None
) -> views.View | None:
    if view is None:
        return None
    found = next((v for v in load_views(request) if v.key == view), None)
    if found is None:
        raise dmsdb.NotFound(f"view not found: {view}")
    return found


ViewParam = Annotated[views.View | None, Depends(get_view)]
Q = Annotated[
    str | None,
    Query(description="search text (all words must occur in the path; words with * or ? must match the file name)"),
]
Dir = Annotated[str | None, Query(description="directory (incl. subdirectories)")]
Limit = Annotated[int | None, Query(ge=0, le=10_000, description="max. number of documents (default: all)")]
Offset = Annotated[int, Query(ge=0)]
Type = Annotated[str | None, Query(description="document type (key); '-': documents without a type")]
Tag = Annotated[str | None, Query(description="documents with this tag")]


class DocumentPage(BaseModel):
    total: int  # all matching documents
    items: list[Document]  # the requested page of them


class SearchResult(BaseModel):
    document: Document
    method: TextMethod | None = None  # the extracted text that matched; None: only the path matched
    snippet: str | None = None  # text around the match, matched words in MARK_START … MARK_END
    rank: float | None = None  # bm25, lower is better


class SearchPage(BaseModel):
    total: int
    items: list[SearchResult]


class MetadataUpdate(BaseModel):
    """Metadata changes: title, date and notes of every document, any other field is a metadata property of the type
    (checked against its schema); null removes one."""

    model_config = ConfigDict(extra="allow")

    title: Annotated[str | None, Field(max_length=500)] = None
    date: dt.date | None = None  # date of the document (e.g. invoice date), not the file's
    notes: Annotated[str | None, Field(max_length=10_000)] = None

    @model_validator(mode="after")
    def _no_tagging(self) -> MetadataUpdate:
        if dmsdb.TAGGING in (self.model_extra or {}):
            raise ValueError(f"{dmsdb.TAGGING} is written by gaja-tag only")
        return self


class DocumentUpdate(MetadataUpdate):
    """The fields edited in the UI; only the sent ones change. title, date and notes are stored in the document's
    metadata (null removes one), type and tags in their columns; any other field is a metadata property of the type
    (checked against its schema, null removes it)."""

    type: str | None = None  # key of a document type; null: none
    tags: list[Annotated[str, Field(max_length=100)]] | None = None  # null: no tags
    review: ReviewStatus = "new"  # only if sent


class BulkUpdate(BaseModel):
    """A change of several documents (from the list): only the sent fields change; only the sent values are checked
    against the type's schema, not the required properties (see ``dmsdb.update_documents``), written only if every
    document passes."""

    ids: Annotated[list[int], Field(min_length=1, max_length=10_000)]
    type: str | None = None  # key of a document type; null: none
    add_tags: list[Annotated[str, Field(max_length=100)]] = []
    remove_tags: list[Annotated[str, Field(max_length=100)]] = []
    review: ReviewStatus = "new"  # only if sent
    metadata: MetadataUpdate = MetadataUpdate()  # only the sent properties change


class BulkResult(BaseModel):
    updated: int


class DocumentIds(BaseModel):
    ids: Annotated[list[int], Field(min_length=1, max_length=10_000)]


class DeleteResult(BaseModel):
    deleted: int  # documents removed from the index (their files stay)


class TypeInput(BaseModel):
    """A document type as created / replaced"""

    key: Annotated[str, Field(min_length=1, max_length=50, pattern=r"^[a-z0-9][a-z0-9_-]*$")]
    name: Annotated[str, Field(min_length=1, max_length=100)]
    description: Annotated[str | None, Field(max_length=2000)] = None
    metadata_schema: dict[str, Any] | None = None


class TypeOut(DocumentType):
    document_count: int = 0


class DuplicateGroup(BaseModel):
    content_hash: str
    documents: list[Document]


class TagCount(BaseModel):
    tag: str
    count: int


class FolderCount(BaseModel):
    dir: str
    count: int


class DocumentText(BaseModel):
    method: TextMethod
    text: str


MARK_START, MARK_END = "\x02", "\x03"


def _existing(path: Path | None, what: str) -> Path:
    if not path or not path.is_file():
        raise FileMissing(f"{what} not found: {path}")
    return path


@router.get("/meta", summary="Enum values of the DMS")
def meta() -> dict[str, Any]:
    return {"statuses": dmsdb.STATUSES, "review_statuses": dmsdb.REVIEW_STATUSES, "text_methods": dmsdb.TEXT_METHODS}


@router.get("/documents", summary="List documents, ordered by path")
def list_documents(
    conn: Conn,
    q: Q = None,
    status: DocumentStatus | None = None,
    review: ReviewStatus | None = None,
    dir: Dir = None,
    type: Type = None,
    tag: Tag = None,
    view: ViewParam = None,
    limit: Limit = None,
    offset: Offset = 0,
) -> DocumentPage:
    filters: dict[str, Any] = {
        "dir": dir,
        "status": status,
        "review": review,
        "q": q,
        "type": type,
        "tag": tag,
        "view": view,
    }
    total = dmsdb.count_documents(conn, **filters)
    items = dmsdb.list_documents(conn, **filters, limit=limit, offset=offset)
    return DocumentPage(total=total, items=items)


@router.get("/duplicates", summary="The documents sharing their content hash with others, grouped by it")
def list_duplicates(conn: Conn) -> list[DuplicateGroup]:
    return [DuplicateGroup(content_hash=g[0].content_hash or "", documents=g) for g in dmsdb.find_duplicates(conn)]


def _compute_stats(request: Request, conn: sqlite3.Connection, verify_hashes: bool) -> dmsstats.DmsStats:
    cache_dir = Path(request.app.state.dms_cache_dir)
    stats = dmsstats.collect(conn, cache_dir, verify_hashes=verify_hashes)
    dmsstats.save(stats, cache_dir)
    return stats


@router.get("/stats", summary="The last saved data quality stats (computed without hashes if there are none)")
def read_stats(request: Request, conn: Conn) -> dmsstats.DmsStats:
    stats = dmsstats.load(Path(request.app.state.dms_cache_dir))
    return stats or _compute_stats(request, conn, verify_hashes=False)


@router.post("/stats", summary="Compute and save the data quality stats")
def compute_stats(request: Request, conn: Conn, verify_hashes: bool = False) -> dmsstats.DmsStats:
    return _compute_stats(request, conn, verify_hashes)


def _ingest_status(request: Request) -> ingest_job.IngestStatus:
    job: ingest_job.IngestJob = request.app.state.ingest_job
    return job.status(list(request.app.state.ingest_dirs))


@router.get("/ingest", summary="The status of the ingest started from the UI")
def read_ingest(request: Request) -> ingest_job.IngestStatus:
    return _ingest_status(request)


@router.post("/ingest", summary="Index the configured folders in the background", status_code=status.HTTP_202_ACCEPTED)
def start_ingest(request: Request) -> ingest_job.IngestStatus:
    state = request.app.state
    job: ingest_job.IngestJob = state.ingest_job
    job.start(list(state.ingest_dirs), Path(state.dms_db_file), Path(state.dms_cache_dir))
    return _ingest_status(request)


@router.post("/ingest/cancel", summary="Stop the running ingest after the current file")
def cancel_ingest(request: Request) -> ingest_job.IngestStatus:
    job: ingest_job.IngestJob = request.app.state.ingest_job
    job.cancel()
    return _ingest_status(request)


@router.get("/search", summary="Search the document texts (full text) and paths, best first")
def search_documents(
    conn: Conn,
    q: Annotated[str, Query(description="search words (all must occur; words with * or ? must match the file name)")],
    status: DocumentStatus | None = None,
    review: ReviewStatus | None = None,
    dir: Dir = None,
    type: Type = None,
    tag: Tag = None,
    view: ViewParam = None,
    limit: Annotated[int, Query(ge=1, le=1000)] = 200,
) -> SearchPage:
    filters: dict[str, Any] = {"status": status, "review": review, "dir": dir, "type": type, "tag": tag, "view": view}
    hits = dmsdb.search(conn, q, **filters, limit=limit, mark=(MARK_START, MARK_END))
    items = [SearchResult(document=h.document, method=h.method, snippet=h.snippet, rank=h.rank) for h in hits]
    found = {h.document.id for h in hits}
    if len(items) < limit:
        for doc in dmsdb.list_documents(conn, **filters, q=q, limit=limit):
            if doc.id not in found and len(items) < limit:
                items.append(SearchResult(document=doc))
    return SearchPage(total=len(items), items=items)


@router.get("/documents/{document_id}", summary="Read a document")
def read_document(conn: Conn, document_id: int) -> Document:
    return dmsdb.get_document(conn, document_id)


@router.get("/documents/{document_id}/content", summary="The file", response_class=FileResponse)
def document_content(request: Request, conn: Conn, document_id: int, download: bool = False) -> FileResponse:
    doc = dmsdb.get_document(conn, document_id)
    return FileResponse(
        _existing(Path(doc.path), "file"),
        # by the extension (application/pdf, …/vnd.openxmlformats-officedocument.wordprocessingml.document, …)
        media_type=mimetypes.guess_type(doc.name)[0] or "application/octet-stream",
        filename=doc.name,
        content_disposition_type="attachment" if download else "inline",
    )


@router.get("/documents/{document_id}/texts", summary="The extracted texts, in the order of the methods")
def document_texts(conn: Conn, document_id: int) -> list[DocumentText]:
    dmsdb.get_document(conn, document_id)  # 404 for an unknown document
    texts = dmsdb.get_texts(conn, document_id)
    return [DocumentText(method=m, text=texts[m]) for m in get_args(TextMethod) if m in texts]


@router.get("/documents/{document_id}/duplicates", summary="The other documents with the same content hash")
def document_duplicates(conn: Conn, document_id: int) -> list[Document]:
    doc = dmsdb.get_document(conn, document_id)
    if not doc.content_hash:
        return []
    return [d for d in dmsdb.find_by_hash(conn, doc.content_hash) if d.id != doc.id]


@router.get("/documents/{document_id}/thumbnail", summary="The first-page thumbnail", response_class=FileResponse)
def document_thumbnail(request: Request, conn: Conn, document_id: int) -> FileResponse:
    doc = dmsdb.get_document(conn, document_id)
    # the thumbnail lives in the cache directory of the content hash: same hash, same image
    thumb = storage.thumbnail(doc.content_hash, Path(request.app.state.dms_cache_dir))
    return FileResponse(_existing(thumb, "thumbnail"), headers={"Cache-Control": "private, max-age=3600"})


@router.patch("/documents/{document_id}", summary="Change the edited fields of a document")
def update_document(conn: Conn, document_id: int, body: DocumentUpdate) -> Document:
    changes = body.model_dump(mode="json", exclude_unset=True)
    # blank text is no value
    changes = {k: (v.strip() or None) if isinstance(v, str) else v for k, v in changes.items()}
    edits: dict[str, Any] = {}
    if "type" in changes:
        edits["type"] = changes.pop("type")
    if "tags" in changes:
        edits["tags"] = changes.pop("tags") or []
    if "review" in changes:
        edits["review"] = changes.pop("review")
    elif (changes or edits) and dmsdb.get_document(conn, document_id).review == "new":
        edits["review"] = "checked"  # saving the fields marks a new document as checked (a done one stays done)
    return dmsdb.update_document(conn, document_id, changes, **edits)


@router.post("/documents/bulk", summary="Change several documents (all or nothing)")
def update_documents(conn: Conn, body: BulkUpdate) -> BulkResult:
    changes = body.metadata.model_dump(mode="json", exclude_unset=True)
    # blank text is no value
    metadata = {k: (v.strip() or None) if isinstance(v, str) else v for k, v in changes.items()}
    edits: dict[str, Any] = {"type": body.type} if "type" in body.model_fields_set else {}
    if "review" in body.model_fields_set:
        edits["review"] = body.review
    n = dmsdb.update_documents(conn, body.ids, metadata, add_tags=body.add_tags, remove_tags=body.remove_tags, **edits)
    return BulkResult(updated=n)


@router.post("/documents/delete", summary="Remove several documents from the index (all or nothing; the files stay)")
def delete_documents(request: Request, conn: Conn, body: DocumentIds) -> DeleteResult:
    docs = dmsdb.delete_documents(conn, body.ids)
    cache_dir = Path(request.app.state.dms_cache_dir)
    # the cache is shared by the documents of the same content (duplicates)
    for content_hash in {doc.content_hash for doc in docs if doc.content_hash}:
        if not dmsdb.find_by_hash(conn, content_hash):
            storage.remove_cache(content_hash, cache_dir)
    return DeleteResult(deleted=len(docs))


@router.get("/tags", summary="The tags in use, with their number of documents")
def list_tags(conn: Conn) -> list[TagCount]:
    return [TagCount(tag=t, count=n) for t, n in dmsdb.list_tags(conn)]


@router.get("/folders", summary="The folders with documents, with their number of documents (without subfolders)")
def list_folders(conn: Conn) -> list[FolderCount]:
    return [FolderCount(dir=d, count=n) for d, n in dmsdb.list_folders(conn)]


class ViewOut(views.View):
    document_count: int = 0


@router.get("/views", summary="The document views (from the views file), with their number of documents")
def list_views(request: Request, conn: Conn) -> list[ViewOut]:
    return [ViewOut(**v.model_dump(), document_count=dmsdb.count_documents(conn, view=v)) for v in load_views(request)]


def _type_out(doc_type: DocumentType, counts: dict[str, int]) -> TypeOut:
    return TypeOut(**doc_type.model_dump(), document_count=counts.get(doc_type.key, 0))


def _type_in(body: TypeInput) -> DocumentType:
    return DocumentType(
        key=body.key,
        name=body.name.strip(),
        description=(body.description or "").strip() or None,
        metadata_schema=body.metadata_schema or None,
    )


@router.get("/types", summary="The document types, by name")
def list_types(conn: Conn) -> list[TypeOut]:
    counts = dmsdb.count_type_documents(conn)
    return [_type_out(t, counts) for t in dmsdb.list_types(conn)]


@router.post("/types", summary="Create a document type", status_code=status.HTTP_201_CREATED)
def create_type(conn: Conn, body: TypeInput) -> TypeOut:
    return _type_out(dmsdb.create_type(conn, _type_in(body)), {})


@router.get("/types/{type_id}", summary="Read a document type")
def read_type(conn: Conn, type_id: int) -> TypeOut:
    return _type_out(dmsdb.get_type(conn, type_id), dmsdb.count_type_documents(conn))


@router.put("/types/{type_id}", summary="Replace a document type (a changed key is changed in its documents)")
def update_type(conn: Conn, type_id: int, body: TypeInput) -> TypeOut:
    return _type_out(dmsdb.update_type(conn, type_id, _type_in(body)), dmsdb.count_type_documents(conn))


@router.delete("/types/{type_id}", summary="Delete a document type (409 while documents have it)", status_code=204)
def delete_type(conn: Conn, type_id: int) -> None:
    dmsdb.delete_type(conn, type_id)


# ------------------------------------------------------------------ settings: the views and tag rules files


def write_json(path: Path, data: Any) -> None:
    """Write `data` as JSON (2-space indent, UTF-8) atomically: a temporary file next to it, renamed over it."""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(data, f, indent=2, ensure_ascii=False)
            f.write("\n")
        os.replace(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


class ViewsSettings(views.Views):
    file: str = ""  # where they are kept (answers only; ignored in a PUT)


class RulesSettings(tag.Rules):
    file: str = ""  # where they are kept (answers only; ignored in a PUT)


@router.get("/settings/views", summary="The views of the views file (none without one)", tags=["settings"])
def read_views_settings(request: Request) -> ViewsSettings:
    return ViewsSettings(views=load_views(request), file=str(request.app.state.dms_views_file))


@router.put("/settings/views", summary="Replace the views of the views file", tags=["settings"])
def write_views_settings(request: Request, body: ViewsSettings) -> ViewsSettings:
    path = Path(request.app.state.dms_views_file)
    write_json(path, {"views": [v.model_dump(exclude_defaults=True) for v in body.views]})
    return ViewsSettings(views=body.views, file=str(path))


def load_rules(request: Request) -> list[tag.Rule]:
    path = Path(request.app.state.dms_rules_file)
    if not path.is_file():
        return []
    try:
        return tag.load_rules(path)
    except ValueError as exc:
        raise RulesInvalid(f"invalid tag rules file {path}: {exc}") from exc


@router.get("/settings/tag-rules", summary="The rules of the tag rules file (none without one)", tags=["settings"])
def read_rules_settings(request: Request) -> RulesSettings:
    return RulesSettings(rules=load_rules(request), file=str(request.app.state.dms_rules_file))


@router.put(
    "/settings/tag-rules",
    summary="Replace the rules of the tag rules file (422 for an unknown document type)",
    tags=["settings"],
)
def write_rules_settings(request: Request, conn: Conn, body: RulesSettings) -> RulesSettings:
    names = [r.name for r in body.rules]
    if dupes := sorted({n for n in names if names.count(n) > 1}):
        # the name is the tagging's source (`rule <name>`): it must tell the rules apart
        raise dmsdb.Invalid({"name": f"duplicate rule names: {', '.join(dupes)}"})
    tag.check_rules(conn, body.rules)
    path = Path(request.app.state.dms_rules_file)
    write_json(path, {"rules": [r.model_dump(exclude_defaults=True) for r in body.rules]})
    return RulesSettings(rules=body.rules, file=str(path))
