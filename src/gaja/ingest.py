"""The ``gaja-ingest`` CLI: index the PDF and office files of a folder (recursive).

The files are indexed where they are, never copied, moved or changed: a document's ``path`` is the file's absolute
path. What is extracted (texts, thumbnails) goes to the cache directory of the file's content hash (``gaja.storage``).

    uv run gaja-ingest ./path/to/files [--db data/gaja.db] [--cache data/gaja/.cache]

Indexing a folder again is cheap: a file whose size and modification time are the recorded ones keeps its recorded
content hash (it isn't read again), and the passes whose cache file exists are skipped.
"""

import argparse
import hashlib
import json
import os
import sqlite3
import sys
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path

from gaja import dmsdb, storage, tika
from gaja.documents import Document, TextMethod
from gaja.pdfextract1 import extract_text
from gaja.pdfextract2 import extract_text_with_pdfreader
from gaja.pdfthumb import (
    generate_pdf_thumbnail_with_mupdf,
    generate_pdf_thumbnail_with_pdfium,
    generate_pdf_thumbnails_with_mupdf,
)

error_log: list[tuple[Path, str]] = []

DMS_CACHE_DIR = str(storage.CACHE_DIR)

DMS_FORCE_OCR = bool(os.environ.get("DMS_FORCE_OCR", "false").lower() == "true")

# office documents (extracted with Tika)
DMS_OFFICE_FILE_EXTS = (
    ".doc",
    ".docx",
    ".odt",
    ".rtf",
    ".xls",
    ".xlsx",
    ".ods",
    ".csv",
    ".ppt",
    ".pptx",
    ".odp",
)
DMS_SUPPORTED_FILE_EXTS = (".pdf", *DMS_OFFICE_FILE_EXTS)


@dataclass
class IngestProgress:
    """The progress of an ingest, read by the server's ingest job (gaja.ingest_job) while it runs."""

    files: int = 0  # supported files found
    done: int = 0  # of them processed
    current: str | None = None  # the file being processed
    errors: list[tuple[Path, str]] = field(default_factory=list)  # (file, error) of this ingest
    cancelled: bool = False  # set to stop after the current file


def find_files(ingest_path: Path) -> list[Path]:
    """The supported files of the folder (recursive), sorted; without hidden files and folders (.git, .DS_Store, …)
    and the lock files of Office (~$name.docx)."""
    found = []
    for file_path in sorted(ingest_path.rglob("*")):
        parts = file_path.relative_to(ingest_path).parts
        if any(part.startswith(".") for part in parts) or file_path.name.startswith("~$"):
            continue
        if file_path.suffix.lower() in DMS_SUPPORTED_FILE_EXTS and file_path.is_file():
            found.append(file_path)
    return found


def ingest(ingest_dir: str, conn: sqlite3.Connection, progress: IngestProgress | None = None) -> IngestProgress:
    """
    Index all supported files (PDF and office documents) in ingest_dir (recursive), in place.
    :param ingest_dir: Path of the folder to index
    :param progress: updated while it runs (files found, processed, errors); a new one if None
    """
    progress = progress or IngestProgress()
    ingest_path = Path(ingest_dir)
    if not ingest_path.is_dir():
        print(f"[error] Directory not found: {ingest_dir}")
        progress.errors.append((ingest_path, f"Directory not found: {ingest_dir}"))
        return progress

    files = find_files(ingest_path)
    progress.files += len(files)
    for file_path in files:
        if progress.cancelled:
            break
        progress.current = str(file_path.absolute())
        errors_before = len(error_log)
        _ingest_file(file_path, conn)
        progress.errors.extend(error_log[errors_before:])
        progress.done += 1
    progress.current = None
    return progress


def _ingest_file(file_path: Path, conn: sqlite3.Connection) -> None:
    ext = file_path.suffix.lower()

    # indexed in place, by the absolute path (also for a relative ingest_dir)
    if ext == ".pdf":
        _process_pdf_document(file_path.absolute(), conn)
    elif ext in DMS_OFFICE_FILE_EXTS:
        _process_office_document(file_path.absolute(), conn)
    else:
        print(f"[warn] Unsupported file extension: {file_path}")


def _process_office_document(file_path: Path, conn: sqlite3.Connection) -> None:
    print(f"Processing {file_path}")
    errors_before = len(error_log)
    try:
        content_hash = _content_hash(conn, file_path)
    except Exception as e:
        print(f"[error] {e}")
        error_log.append((file_path, str(e)))
        return
    cache_dir = _cache_dir(content_hash)

    # Tika: plain text and metadata (all records of the recursive extraction)
    page_count = None
    try:
        cache_file = cache_dir / "tika.md"
        meta_file = cache_dir / "tika.json"
        if not cache_file.exists() or not meta_file.exists():
            text, _, records = tika.extract_text(file_path)
            _write_cache(cache_file, text)
            _write_cache(meta_file, json.dumps(records, indent=2, ensure_ascii=False))
        main_meta = json.loads(meta_file.read_text())[0]
        # page count of text documents (Word, Writer), from the document statistics
        page_count = _int_or_none(main_meta.get("xmpTPg:NPages"))
    except Exception as e:
        print(f"[error] {e}")
        error_log.append((file_path, str(e)))

    _store_document(conn, file_path, content_hash, cache_dir, errors=error_log[errors_before:], page_count=page_count)


def _process_pdf_document(pdf_path: Path, conn: sqlite3.Connection) -> None:
    print(f"Processing {pdf_path}")
    errors_before = len(error_log)
    try:
        content_hash = _content_hash(conn, pdf_path)
    except Exception as e:
        print(f"[error] {e}")
        error_log.append((pdf_path, str(e)))
        return
    # all cached files of this document: .cache/ab/cd/<sha256>/
    cache_dir = _cache_dir(content_hash)

    # Pass 1 - PDFPlumber (fallback to OCR)
    text_1, text_2, text_3 = None, None, None
    img_1, img_2 = None, None
    # print(f"Processing {pdf_path} #1")
    try:
        cache_file = cache_dir / "1.txt"
        if not cache_file.exists():
            text_1 = extract_text(str(pdf_path.absolute()), pages=None, force_ocr=False)
            _write_cache(cache_file, text_1)
    except Exception as e:
        print(f"[error] {e}.")
        error_log.append((pdf_path, str(e)))

    # Pass 2 - PDFReader
    # print(f"Processing {pdf_path} #2")
    try:
        cache_file = cache_dir / "2.txt"
        if not cache_file.exists():
            text_2 = extract_text_with_pdfreader(pdf_path)
            _write_cache(cache_file, text_2)
    except Exception as e:
        print(f"[error] {e}")
        error_log.append((pdf_path, str(e)))

    # Pass 3 - OCR
    # print(f"Processing {pdf_path} #3")
    if DMS_FORCE_OCR:
        try:
            cache_file = cache_dir / "3.txt"
            if not cache_file.exists():
                text_3 = extract_text(str(pdf_path.absolute()), pages=None, force_ocr=True)
                _write_cache(cache_file, text_3)
        except Exception as e:
            print(f"[error] {e}")
            error_log.append((pdf_path, str(e)))

    # Pass 4 - Thumbnail (pdfium (webp), muPDF (png))
    # print(f"Processing {pdf_path} #4")
    try:
        img_1 = cache_dir / "thumb.webp"
        if not img_1.exists():
            generate_pdf_thumbnail_with_pdfium(str(pdf_path.absolute()), output_path=str(img_1))
    except Exception as e:
        img_1 = None
        print(f"[error] {e}")
        error_log.append((pdf_path, str(e)))

    # muPDF
    try:
        img_2 = cache_dir / "thumb.png"
        if not img_2.exists():
            generate_pdf_thumbnail_with_mupdf(str(pdf_path.absolute()), output_path=str(img_2))
            generate_pdf_thumbnails_with_mupdf(str(pdf_path.absolute()), output_path=str(img_2))
    except Exception as e:
        img_2 = None
        print(f"[error] {e}")
        error_log.append((pdf_path, str(e)))

    # Store Document record in DB (the thumbnail is found by its path in the cache, see storage.thumbnail)
    _store_document(
        conn, pdf_path, content_hash, cache_dir, errors=error_log[errors_before:], page_count=_page_count(pdf_path)
    )


# extracted text cache file name -> text method in the db
_TEXT_PASSES: dict[str, TextMethod] = {"1.txt": "pdfplumber", "2.txt": "pypdf", "3.txt": "ocr", "tika.md": "tika"}


def _store_document(
    conn: sqlite3.Connection,
    pdf_path: Path,
    content_hash: str,
    cache_dir: Path,
    errors: list[tuple[Path, str]],
    page_count: int | None = None,
) -> None:
    try:
        stat = pdf_path.stat()
        doc = dmsdb.upsert_document(
            conn,
            Document(
                name=pdf_path.name,
                type=None,
                path=str(pdf_path),
                dir=str(pdf_path.parent),
                size=stat.st_size,
                mtime=_mtime(stat.st_mtime),
                content_hash=content_hash,
                page_count=page_count,
                status="error" if errors else "ok",
                error="\n".join(err for _, err in errors) or None,
            ),
        )
        assert doc.id is not None  # set by the insert
        # store the texts from the cache (also those extracted in earlier runs)
        for file_name, method in _TEXT_PASSES.items():
            text_file = cache_dir / file_name
            if text_file.exists():
                dmsdb.set_text(conn, doc.id, method, text_file.read_text())
    except Exception as e:
        print(f"[error] {e}")
        error_log.append((pdf_path, str(e)))


def _file_hash(path: Path) -> str:
    """sha256 of the file content (hex), same as `shasum -a 256` / `sha256sum`."""
    with open(path, "rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def _mtime(timestamp: float) -> str:
    return datetime.fromtimestamp(timestamp, UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def _content_hash(conn: sqlite3.Connection, path: Path) -> str:
    """The file's sha256: the recorded one if the file's size and modification time are the recorded ones (indexing
    a folder again doesn't read every file), else computed."""
    stat = path.stat()
    known = dmsdb.find_document(conn, path)
    if known and known.content_hash and known.size == stat.st_size and known.mtime == _mtime(stat.st_mtime):
        return known.content_hash
    return _file_hash(path)


def _int_or_none(value) -> int | None:
    try:
        return int(value[0] if isinstance(value, list) else value)
    except TypeError, ValueError:
        return None


def _page_count(path: Path) -> int | None:
    try:
        from pypdf import PdfReader

        return len(PdfReader(path).pages)
    except Exception:
        return None


def _cache_dir(content_hash: str) -> Path:
    """Cache directory of a document: .cache/ab/cd/<sha256>/ (created if missing)."""
    path = storage.cache_dir(content_hash, Path(DMS_CACHE_DIR))
    path.mkdir(parents=True, exist_ok=True)
    return path


def _write_cache(filepath: Path, content: str) -> None:
    filepath.parent.mkdir(parents=True, exist_ok=True)
    with open(filepath, "w") as f:
        f.write(content)


def main():
    global DMS_CACHE_DIR
    parser = argparse.ArgumentParser(description="Index the PDF and office files of a folder (in place, never copied).")
    parser.add_argument("pdf_dir", help="folder of the files to index")
    parser.add_argument(
        "--cache",
        type=Path,
        default=storage.CACHE_DIR,
        help=f"cache of the texts and thumbnails (default: {storage.CACHE_DIR})",
    )
    parser.add_argument("--db", type=Path, default=dmsdb.DB_FILE, help=f"database (default: {dmsdb.DB_FILE})")
    args = parser.parse_args()
    DMS_CACHE_DIR = str(args.cache)
    ingest_dir = args.pdf_dir
    conn = dmsdb.connect(args.db)
    try:
        ingest(ingest_dir, conn)
    finally:
        conn.close()

    # print error log
    for path, err in error_log:
        print(f"[error] {path}: {err}", file=sys.stderr)


if __name__ == "__main__":
    main()
