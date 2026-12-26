"""Shared fixtures of the tests."""

from pathlib import Path

import pytest

from gaja import ingest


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
