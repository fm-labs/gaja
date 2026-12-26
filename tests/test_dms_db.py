"""Tests for gaja.dmsdb (temporary SQLite database)."""

import sqlite3
from collections.abc import Iterator
from pathlib import Path

import pytest

from gaja import dmsdb
from gaja.documents import Document


@pytest.fixture
def conn(tmp_path: Path) -> Iterator[sqlite3.Connection]:
    c = dmsdb.connect(tmp_path / 'gaja.db')
    yield c
    c.close()


def _doc(path: str, **fields: object) -> Document:
    p = Path(path)
    return Document.model_validate({'name': p.name, 'path': path, 'dir': str(p.parent), **fields})


def test_connect_creates_schema(tmp_path: Path) -> None:
    path = tmp_path / 'sub' / 'gaja.db'
    conn = dmsdb.connect(path)
    assert dmsdb.schema_version(conn) == dmsdb.SCHEMA_VERSION
    conn.close()
    conn = dmsdb.connect(path)  # reopening keeps it
    assert dmsdb.schema_version(conn) == dmsdb.SCHEMA_VERSION
    conn.close()
    with pytest.raises(dmsdb.DatabaseNotFound):
        dmsdb.connect(tmp_path / 'missing.db', create=False)


def test_upsert_by_path(conn: sqlite3.Connection) -> None:
    doc = dmsdb.upsert_document(conn, _doc('/a/x.pdf', size=10, metadata={'k': 'ü'}))
    assert doc.id is not None and doc.created_at and doc.status == 'pending'
    assert doc.metadata == {'k': 'ü'}
    again = dmsdb.upsert_document(conn, _doc('/a/x.pdf', size=20, status='ok'))
    assert again.id == doc.id
    assert again.size == 20 and again.status == 'ok' and again.metadata == {'k': 'ü'}  # no metadata: kept
    assert again.created_at == doc.created_at
    assert dmsdb.find_document(conn, '/a/x.pdf') == again
    assert dmsdb.find_document(conn, '/a/y.pdf') is None


def test_list_and_hash(conn: sqlite3.Connection) -> None:
    dmsdb.upsert_document(conn, _doc('/a/1.pdf', content_hash='h1', status='ok'))
    dmsdb.upsert_document(conn, _doc('/a/b/2.pdf', content_hash='h1', status='error'))
    dmsdb.upsert_document(conn, _doc('/a_b/3.pdf', content_hash='h2', status='ok'))
    assert [d.name for d in dmsdb.list_documents(conn)] == ['1.pdf', '2.pdf', '3.pdf']
    assert [d.name for d in dmsdb.list_documents(conn, dir='/a/')] == ['1.pdf', '2.pdf']
    assert [d.name for d in dmsdb.list_documents(conn, status='ok')] == ['1.pdf', '3.pdf']
    assert [d.name for d in dmsdb.find_by_hash(conn, 'h1')] == ['1.pdf', '2.pdf']


def test_texts_and_search(conn: sqlite3.Connection) -> None:
    a = dmsdb.upsert_document(conn, _doc('/a/rechnung.pdf'))
    b = dmsdb.upsert_document(conn, _doc('/a/angebot.pdf'))
    assert a.id is not None and b.id is not None
    dmsdb.set_text(conn, a.id, 'pdfplumber', 'Rechnung über Dachsanierung, Betrag 1200 EUR')
    dmsdb.set_text(conn, a.id, 'ocr', 'Rechnung uber Dachsanierung')
    dmsdb.set_text(conn, b.id, 'pypdf', 'Angebot Fassade')
    assert set(dmsdb.get_texts(conn, a.id)) == {'pdfplumber', 'ocr'}

    hits = dmsdb.search(conn, 'dachsanierung')
    assert [h.document.id for h in hits] == [a.id]  # one hit per document
    assert '[Dachsanierung]' in hits[0].snippet
    assert [h.document.id for h in dmsdb.search(conn, 'UBER rechnung')] == [a.id]  # diacritics folded
    assert dmsdb.search(conn, 'fassade "AND') == []  # no FTS syntax errors
    assert dmsdb.search(conn, '  ') == []

    dmsdb.set_text(conn, b.id, 'pypdf', 'Angebot Dach')  # replacing updates the index
    assert dmsdb.search(conn, 'fassade') == []
    assert [h.document.id for h in dmsdb.search(conn, 'angebot')] == [b.id]

    dmsdb.delete_document(conn, a.id)  # texts go with it
    assert dmsdb.search(conn, 'rechnung') == []
    with pytest.raises(dmsdb.NotFound):
        dmsdb.get_document(conn, a.id)


def test_review(conn: sqlite3.Connection) -> None:
    a = dmsdb.upsert_document(conn, _doc('/a/1.pdf', status='ok'))
    b = dmsdb.upsert_document(conn, _doc('/a/2.pdf', status='ok'))
    assert a.id and b.id and a.review == 'new'
    assert dmsdb.update_document(conn, a.id, review='done').review == 'done'
    assert dmsdb.update_document(conn, a.id, {'title': 'T'}).review == 'done'  # not sent: kept
    # the ingest never changes it
    assert dmsdb.upsert_document(conn, _doc('/a/1.pdf', status='error', review='new')).review == 'done'
    assert dmsdb.update_documents(conn, [b.id], review='checked') == 1
    assert [d.name for d in dmsdb.list_documents(conn, review='checked')] == ['2.pdf']
    assert dmsdb.count_documents(conn, review='new') == 0
    dmsdb.set_text(conn, a.id, 'pdfplumber', 'Rechnung Dach')
    assert [h.document.name for h in dmsdb.search(conn, 'dach', review='done')] == ['1.pdf']
    assert dmsdb.search(conn, 'dach', review='new') == []
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute("UPDATE documents SET review = 'x'")


def test_migrate_from_3(tmp_path: Path) -> None:
    path = tmp_path / 'gaja.db'
    conn = dmsdb.connect(path)
    dmsdb.upsert_document(conn, _doc('/a/1.pdf', metadata={'title': 'T'}))
    # the version 3 schema: without the review column
    conn.executescript('ALTER TABLE documents DROP COLUMN review; PRAGMA user_version = 3;')
    conn.close()
    conn = dmsdb.connect(path)
    assert dmsdb.schema_version(conn) == dmsdb.SCHEMA_VERSION
    [doc] = dmsdb.list_documents(conn)
    assert doc.review == 'new' and doc.metadata == {'title': 'T'}  # the data is kept
    conn.close()
    conn = sqlite3.connect(path)
    conn.execute('PRAGMA user_version = 2')
    conn.close()
    with pytest.raises(dmsdb.DbError):
        dmsdb.connect(path)


def test_migrate_concurrently(tmp_path: Path) -> None:
    # the server's requests connect at the same time: one upgrades, the others wait and find the new version
    from concurrent.futures import ThreadPoolExecutor

    path = tmp_path / 'gaja.db'
    conn = dmsdb.connect(path)
    dmsdb.upsert_document(conn, _doc('/a/1.pdf'))
    conn.executescript('ALTER TABLE documents DROP COLUMN review; PRAGMA user_version = 3;')
    conn.close()

    def open_and_list(_: int) -> int:
        c = dmsdb.connect(path, create=False)
        try:
            return len(dmsdb.list_documents(c))
        finally:
            c.close()

    with ThreadPoolExecutor(8) as pool:
        assert list(pool.map(open_and_list, range(8))) == [1] * 8


def test_migrate_storage_paths_to_source_paths(tmp_path: Path) -> None:
    # up to version 5 the ingest copied the files to <storage>/_unsorted/<absolute source path>; from 6 they are
    # indexed in place: the stored path becomes the source path again
    path = tmp_path / 'gaja.db'
    conn = dmsdb.connect(path)
    dmsdb.upsert_document(conn, _doc('_unsorted/Users/a/scans/1.pdf', metadata={'title': 'T'}))
    dmsdb.upsert_document(conn, _doc('/Users/a/other/2.pdf'))
    conn.execute('PRAGMA user_version = 5')
    conn.close()
    conn = dmsdb.connect(path)
    assert dmsdb.schema_version(conn) == dmsdb.SCHEMA_VERSION
    docs = {d.name: d for d in dmsdb.list_documents(conn)}
    assert (docs['1.pdf'].path, docs['1.pdf'].dir) == ('/Users/a/scans/1.pdf', '/Users/a/scans')
    assert docs['1.pdf'].metadata == {'title': 'T'}  # the edited data is kept
    assert docs['2.pdf'].path == '/Users/a/other/2.pdf'  # not a storage path: unchanged
