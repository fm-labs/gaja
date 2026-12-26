from typing import Any, Literal

import pydantic

DocumentStatus = Literal['pending', 'ok', 'error']  # the import result (text extraction, thumbnail)
ReviewStatus = Literal['new', 'checked', 'done']  # set by the user: new, checked (metadata reviewed), done (filed)
TextMethod = Literal['pdfplumber', 'pypdf', 'ocr', 'tika']


class Document(pydantic.BaseModel):
    id: int | None = None  # set by the db
    name: str  # the file name
    path: str  # the file's absolute path (indexed in place)
    dir: str  # the directory of path (absolute), without trailing slash
    size: int | None = None  # file size in bytes
    mtime: str | None = None  # file modification time, ISO-8601 UTC
    content_hash: str | None = None  # sha256 of the file content (hex)
    page_count: int | None = None
    status: DocumentStatus = 'pending'
    error: str | None = None  # errors of the last indexing run
    type: str | None = None  # key of the DocumentType, whose schema describes the metadata properties
    tags: list[str] = pydantic.Field(default_factory=list)
    metadata: dict[str, Any] | None = None  # the edited fields (title, date, notes) and the type's properties
    review: ReviewStatus = 'new'  # set by the user; the ingest never changes it
    created_at: str | None = None  # set by the db
    updated_at: str | None = None  # set by the db


class SearchHit(pydantic.BaseModel):
    document: Document
    method: TextMethod  # which extracted text matched
    snippet: str
    rank: float  # bm25, lower is better


class DocumentType(pydantic.BaseModel):
    """A kind of document (invoice, offer, plan …); its JSON schema defines the metadata properties of its documents."""

    id: int | None = None  # set by the db
    key: str  # stored in documents.type, e.g. 'rechnung'
    name: str  # shown in the UI, e.g. 'Rechnung'
    description: str | None = None
    metadata_schema: dict[str, Any] | None = None  # JSON schema of an object: the metadata properties
    created_at: str | None = None  # set by the db
    updated_at: str | None = None  # set by the db
