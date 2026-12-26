"""Tests for gaja.dmsstats (temporary gaja.db, storage and cache, never touches data/)."""

import hashlib
import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from gaja import dmsdb, dmsstats, server
from gaja.documents import Document


def _sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


@pytest.fixture
def env(tmp_path: Path) -> tuple[Path, Path, Path]:
    """gaja.db with the seed types and 3 documents indexed in place (absolute paths), 2 of their files on disk."""
    files_dir, cache_dir = tmp_path / "files", tmp_path / "cache"
    folder = files_dir / "in"
    folder.mkdir(parents=True)
    a, b = b"%PDF a", b"%PDF bb"
    (folder / "a.pdf").write_bytes(a)
    (folder / "b.pdf").write_bytes(b)
    (files_dir / "stray.pdf").write_bytes(b"%PDF")  # not indexed: not looked at
    db = tmp_path / "gaja.db"
    conn = dmsdb.connect(db)
    docs = [
        # invoice: vendor (required) and amount_gross filled
        Document(
            name="a.pdf",
            path=str(folder / "a.pdf"),
            dir=str(folder),
            size=len(a),
            content_hash=_sha(a),
            status="ok",
            type="invoice",
            metadata={"vendor": "ACME", "amount_gross": 12.5, "title": "A", "date": "2026-01-02"},
        ),
        # invoice: no vendor, a negative amount (invalid), a key of no property; recorded hash is wrong
        Document(
            name="b.pdf",
            path=str(folder / "b.pdf"),
            dir=str(folder),
            size=len(b),
            content_hash="0" * 64,
            status="error",
            type="invoice",
            metadata={"amount_net": -5, "vendor": " ", "old": "x"},
        ),
        # untyped, tagged, file missing, no hash
        Document(
            name="c.pdf", path=str(folder / "c.pdf"), dir=str(folder), size=3, tags=["x"], metadata={"title": "C"}
        ),
    ]
    stored = [dmsdb.upsert_document(conn, d) for d in docs]
    assert stored[0].id
    dmsdb.set_text(conn, stored[0].id, "pypdf", "text")
    conn.close()
    return db, files_dir, cache_dir


def _collect(env: tuple[Path, Path, Path], verify_hashes: bool = True) -> dmsstats.DmsStats:
    db, _, cache_dir = env
    conn = dmsdb.connect(db, create=False)
    try:
        return dmsstats.collect(conn, cache_dir, verify_hashes=verify_hashes)
    finally:
        conn.close()


def test_is_filled() -> None:
    values: list[object] = [None, "", "  ", [], {}, "x", 0, False, ["a"]]
    assert [dmsstats.is_filled(v) for v in values] == [*[False] * 5, *[True] * 4]


def test_files(env: tuple[Path, Path, Path]) -> None:
    files = _collect(env).files
    assert (files.checked, files.ok, files.missing, files.hash_mismatch, files.no_hash) == (3, 1, 1, 1, 1)
    assert files.hashes_verified
    folder = env[1] / "in"
    assert [(p.path, p.problem) for p in files.problems] == [
        (str(folder / "b.pdf"), "hash_mismatch"),
        (str(folder / "c.pdf"), "no_hash"),
        (str(folder / "c.pdf"), "missing"),
    ]

    quick = _collect(env, verify_hashes=False).files
    assert (quick.ok, quick.hash_mismatch, quick.hashes_verified) == (2, 0, False)


def test_size_mismatch(env: tuple[Path, Path, Path]) -> None:
    (env[1] / "in" / "a.pdf").write_bytes(b"changed!")
    problems = _collect(env).files.problems
    assert [(p.path, p.problem) for p in problems][0] == (str(env[1] / "in" / "a.pdf"), "size_mismatch")


def test_counts(env: tuple[Path, Path, Path]) -> None:
    stats = _collect(env)
    assert stats.documents == 3
    assert stats.by_status == {"pending": 1, "ok": 1, "error": 1}
    assert stats.by_review == {"new": 3, "checked": 0, "done": 0}
    assert stats.metadata_by_review["new"] == stats.metadata
    assert stats.metadata_by_review["done"].documents == 0 and stats.metadata_by_review["done"].by_type == []
    counts = {t.type: (t.count, t.size) for t in stats.by_type}
    assert counts["invoice"] == (2, 13)
    assert counts["receipt"] == (0, 0)  # every type, also without documents
    assert stats.by_type[-1].type is None and counts[None] == (1, 3)
    assert (stats.without_text, stats.without_thumbnail) == (2, 3)


def test_metadata(env: tuple[Path, Path, Path]) -> None:
    m = _collect(env).metadata
    assert (m.typed, m.untyped, m.tagged, m.untagged) == (2, 1, 1, 2)
    assert m.base_fields == {"title": 2, "date": 1, "notes": 0}
    [q] = m.by_type
    assert (q.type, q.documents, q.required) == ("invoice", 2, 1)
    assert (q.filled, q.required_filled, q.complete, q.invalid) == (3, 1, 1, 1)  # vendor ' ' is blank
    assert q.required_rate == 0.5
    assert q.fill_rate == round(3 / (2 * q.properties), 4)
    fills = {p.key: (p.filled, p.required) for p in q.by_property}
    assert fills["vendor"] == (1, True) and fills["amount_net"] == (1, False) and fills["paid"] == (0, False)
    assert q.unknown == {"old": 1}
    assert (m.required_rate, m.complete, m.invalid) == (0.5, 1, 1)


def test_save_load(env: tuple[Path, Path, Path]) -> None:
    cache_dir = env[2]
    assert dmsstats.load(cache_dir) is None
    stats = _collect(env)
    path = dmsstats.save(stats, cache_dir)
    assert path == cache_dir / "stats.json" and json.loads(path.read_text())["documents"] == 3
    assert dmsstats.load(cache_dir) == stats
    path.write_text('{"documents": "x"}')  # an older format: recomputed
    assert dmsstats.load(cache_dir) is None


def test_report(env: tuple[Path, Path, Path]) -> None:
    stats = _collect(env)
    text = dmsstats.report(stats)
    assert "hash_mismatch" in text and "stray.pdf" not in text and "Eingangsrechnung (2)" in text
    assert dmsstats.has_file_errors(stats)


def test_api(env: tuple[Path, Path, Path]) -> None:
    db, _, cache_dir = env
    state = server.app.state
    old = state.dms_db_file, state.dms_cache_dir
    state.dms_db_file, state.dms_cache_dir = db, cache_dir
    try:
        with TestClient(server.app) as client:
            # no saved stats: computed without hashes and saved
            first = client.get("/api/v1/stats").json()
            assert first["files"]["hashes_verified"] is False and first["documents"] == 3
            assert (cache_dir / "stats.json").is_file()
            assert client.get("/api/v1/stats").json() == first  # served from the file
            computed = client.post("/api/v1/stats", params={"verify_hashes": True}).json()
            assert computed["files"]["hash_mismatch"] == 1
            assert client.get("/api/v1/stats").json() == computed
    finally:
        state.dms_db_file, state.dms_cache_dir = old
