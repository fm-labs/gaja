"""Tests for the gaja ingest CLI (gaja.ingest): files are indexed in place, never copied (temporary dirs, the extractors
replaced, never touches data/)."""

import os
from pathlib import Path

import pytest

from gaja import dmsdb, ingest


@pytest.fixture
def fake_extractors(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> list[Path]:
    """The extractors replaced by stubs; returns the list of the files whose content was hashed."""
    monkeypatch.setattr(ingest, "extract_text", lambda path, pages=None, force_ocr=False: f"text of {Path(path).name}")
    monkeypatch.setattr(ingest, "extract_text_with_pdfreader", lambda path: "pypdf text")
    monkeypatch.setattr(
        ingest, "generate_pdf_thumbnail_with_pdfium", lambda path, output_path: Path(output_path).write_bytes(b"webp")
    )
    monkeypatch.setattr(ingest, "generate_pdf_thumbnail_with_mupdf", lambda path, output_path: None)
    monkeypatch.setattr(ingest, "generate_pdf_thumbnails_with_mupdf", lambda path, output_path: None)
    monkeypatch.setattr(ingest, "_page_count", lambda path: 1)
    monkeypatch.setattr(ingest, "DMS_CACHE_DIR", str(tmp_path / "cache"))
    monkeypatch.setattr(ingest, "error_log", [])
    hashed: list[Path] = []
    file_hash = ingest._file_hash

    def counting_hash(path: Path) -> str:
        hashed.append(path)
        return file_hash(path)

    monkeypatch.setattr(ingest, "_file_hash", counting_hash)
    return hashed


def test_indexes_in_place(tmp_path: Path, fake_extractors: list[Path]) -> None:
    source = tmp_path / "scans"
    (source / "sub").mkdir(parents=True)
    pdf = source / "sub" / "Rechnung.pdf"
    pdf.write_bytes(b"%PDF-1.4 a")
    (source / ".hidden.pdf").write_bytes(b"%PDF")
    before = sorted(p for p in tmp_path.rglob("*"))
    conn = dmsdb.connect(tmp_path / "gaja.db", seed=False)

    ingest.ingest(str(source), conn)

    [doc] = dmsdb.list_documents(conn)
    assert (doc.path, doc.dir, doc.status) == (str(pdf.absolute()), str(pdf.parent.absolute()), "ok")
    assert dmsdb.get_texts(conn, doc.id or 0) == {"pdfplumber": "text of Rechnung.pdf", "pypdf": "pypdf text"}
    # nothing was written next to the files: only the database and the cache are new
    after = sorted(p for p in tmp_path.rglob("*"))
    new = {p.relative_to(tmp_path).parts[0] for p in after if p not in before}
    assert new <= {"cache", "gaja.db", "gaja.db-wal", "gaja.db-shm"}
    assert pdf.read_bytes() == b"%PDF-1.4 a"


def test_reindex_reuses_the_hash(tmp_path: Path, fake_extractors: list[Path]) -> None:
    pdf = tmp_path / "in" / "a.pdf"
    pdf.parent.mkdir()
    pdf.write_bytes(b"%PDF one")
    conn = dmsdb.connect(tmp_path / "gaja.db", seed=False)
    ingest.ingest(str(pdf.parent), conn)
    assert len(fake_extractors) == 1

    # unchanged (same size and mtime): the recorded hash is used, the file isn't read again
    ingest.ingest(str(pdf.parent), conn)
    assert len(fake_extractors) == 1

    # changed: hashed again, the record gets the new hash
    first = dmsdb.list_documents(conn)[0].content_hash
    pdf.write_bytes(b"%PDF two!")
    os.utime(pdf, (1_000_000, 1_000_000))
    ingest.ingest(str(pdf.parent), conn)
    assert len(fake_extractors) == 2
    [doc] = dmsdb.list_documents(conn)
    assert doc.content_hash != first and doc.size == len(b"%PDF two!")
