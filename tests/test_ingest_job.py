"""Tests for the ingest started from the UI (gaja.ingest_job, /api/v1/ingest): temporary folders, the extractors
replaced (conftest.fake_extractors), never touches data/."""

import threading
from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from gaja import dmsdb, ingest, ingest_job, server


@pytest.fixture
def source(tmp_path: Path) -> Path:
    folder = tmp_path / "scans"
    (folder / "sub").mkdir(parents=True)
    (folder / "a.pdf").write_bytes(b"%PDF-1.4 a")
    (folder / "sub" / "b.pdf").write_bytes(b"%PDF-1.4 b")
    (folder / "notes.txt").write_text("not indexed")
    return folder


@pytest.fixture
def client(tmp_path: Path, source: Path) -> Iterator[TestClient]:
    state = server.app.state
    old = state.dms_db_file, state.dms_cache_dir, state.ingest_dirs, state.ingest_job
    state.dms_db_file, state.dms_cache_dir = tmp_path / "gaja.db", tmp_path / "cache"
    state.ingest_dirs, state.ingest_job = [source], ingest_job.IngestJob()
    with TestClient(server.app) as c:
        yield c
    state.dms_db_file, state.dms_cache_dir, state.ingest_dirs, state.ingest_job = old


def _wait(client: TestClient) -> dict[str, object]:
    server.app.state.ingest_job.wait(10)
    status: dict[str, object] = client.get("/api/v1/ingest").json()
    return status


@pytest.mark.usefixtures("fake_extractors")
def test_ingest_from_ui(client: TestClient, tmp_path: Path, source: Path) -> None:
    status = client.get("/api/v1/ingest").json()
    assert (status["dirs"], status["running"], status["started_at"]) == ([str(source)], False, None)

    res = client.post("/api/v1/ingest")
    assert res.status_code == 202
    status = _wait(client)
    assert status["running"] is False
    assert (status["files"], status["done"], status["error_count"], status["failure"]) == (2, 2, 0, None)
    assert status["started_at"] and status["finished_at"]

    conn = dmsdb.connect(tmp_path / "gaja.db", create=False)
    paths = sorted(d.path for d in dmsdb.list_documents(conn))
    conn.close()
    assert paths == [str(source / "a.pdf"), str(source / "sub" / "b.pdf")]
    # the cache of the server, not the CLI's default
    assert (tmp_path / "cache").is_dir()


def test_one_at_a_time_and_cancel(
    client: TestClient, source: Path, monkeypatch: pytest.MonkeyPatch, fake_extractors: list[Path]
) -> None:
    started, release = threading.Event(), threading.Event()
    process = ingest._ingest_file

    def blocking(file_path: Path, conn: object) -> None:
        started.set()
        release.wait(10)
        process(file_path, conn)  # type: ignore[arg-type]

    monkeypatch.setattr(ingest, "_ingest_file", blocking)
    assert client.post("/api/v1/ingest").status_code == 202
    assert started.wait(10)
    status = client.get("/api/v1/ingest").json()
    assert status["running"] is True
    assert status["current"] == str(source / "a.pdf")

    res = client.post("/api/v1/ingest")
    assert res.status_code == 409
    assert res.json()["detail"] == "an ingest is running"

    assert client.post("/api/v1/ingest/cancel").json()["cancelled"] is True
    release.set()
    status = _wait(client)
    # stopped after the current file
    assert (status["running"], status["files"], status["done"]) == (False, 2, 1)


def test_errors_are_reported(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    def failing(path: str, pages: object = None, force_ocr: bool = False) -> str:
        raise RuntimeError("broken pdf")

    monkeypatch.setattr(ingest, "extract_text", failing)
    monkeypatch.setattr(ingest, "extract_text_with_pdfreader", lambda path: "pypdf text")
    for name in ("generate_pdf_thumbnail_with_pdfium", "generate_pdf_thumbnail_with_mupdf"):
        monkeypatch.setattr(ingest, name, lambda path, output_path: None)
    monkeypatch.setattr(ingest, "generate_pdf_thumbnails_with_mupdf", lambda path, output_path: None)
    monkeypatch.setattr(ingest, "_page_count", lambda path: 1)

    client.post("/api/v1/ingest")
    status = _wait(client)
    assert status["error_count"] == 2
    assert {e["error"] for e in status["errors"]} == {"broken pdf"}  # type: ignore[attr-defined]


def test_not_configured(client: TestClient) -> None:
    server.app.state.ingest_dirs = []
    res = client.post("/api/v1/ingest")
    assert res.status_code == 409
    assert res.json()["detail"].startswith("no ingest folder configured")
    assert client.get("/api/v1/ingest").json()["dirs"] == []
