"""Tests for gaja.server: CORS, the web UI mount, the OpenAPI listing (temporary gaja.db, never touches data/)."""

from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from gaja import dmsdb, server
from gaja.documents import Document


@pytest.fixture
def client(tmp_path: Path) -> Iterator[TestClient]:
    db_file = tmp_path / 'gaja.db'
    conn = dmsdb.connect(db_file, seed=False)
    dmsdb.upsert_document(conn, Document(name='a.pdf', path='/in/a.pdf', dir='/in', status='ok'))
    conn.close()
    state = server.app.state
    old = state.dms_db_file, state.dms_cache_dir, state.dms_views_file
    state.dms_db_file, state.dms_cache_dir = db_file, tmp_path / 'cache'
    state.dms_views_file = tmp_path / 'views.json'
    with TestClient(server.app) as c:
        yield c
    state.dms_db_file, state.dms_cache_dir, state.dms_views_file = old


# ------------------------------------------------------------------ CORS

ORIGIN = 'https://example.org'


@pytest.mark.parametrize('url', ['/api/v1/documents', '/api/v1/documents/1', '/api/v1/documents/99'])
def test_cors_simple_request(client: TestClient, url: str) -> None:
    res = client.get(url, headers={'Origin': ORIGIN})
    assert res.headers['access-control-allow-origin'] == '*'
    assert 'access-control-allow-credentials' not in res.headers
    exposed = {h.strip().lower() for h in res.headers['access-control-expose-headers'].split(',')}
    assert {'location', 'content-disposition'} <= exposed


@pytest.mark.parametrize('method', ['POST', 'PUT', 'PATCH', 'DELETE'])
def test_cors_preflight(client: TestClient, method: str) -> None:
    res = client.options(
        '/api/v1/documents/1',
        headers={
            'Origin': ORIGIN,
            'Access-Control-Request-Method': method,
            'Access-Control-Request-Headers': 'content-type',
        },
    )
    assert res.status_code == 200
    assert res.headers['access-control-allow-origin'] == '*'
    assert method in res.headers['access-control-allow-methods']
    assert 'content-type' in res.headers['access-control-allow-headers'].lower()


def test_no_cors_headers_without_origin(client: TestClient) -> None:
    assert not any(h.startswith('access-control-') for h in client.get('/api/v1/documents/1').headers)


# ------------------------------------------------------------------ web app


@pytest.fixture
def ui_dir(tmp_path: Path, client: TestClient) -> Iterator[Path]:
    """A fake built UI (index.html, a hashed asset, a public file) served at /."""
    path = tmp_path / 'dist'
    (path / 'assets').mkdir(parents=True)
    (path / 'index.html').write_text('<!doctype html><div id="root"></div>')
    (path / 'assets' / 'index-abc123.js').write_text('console.log(1)')
    (path / 'logo.jpeg').write_bytes(b'\xff\xd8')
    old = server.app.state.ui_dir
    server.app.state.ui_dir = path
    yield path
    server.app.state.ui_dir = old


def test_ui_index_at_root(client: TestClient, ui_dir: Path) -> None:
    res = client.get('/', follow_redirects=False)
    assert res.status_code == 200
    assert '<div id="root">' in res.text
    assert res.headers['cache-control'] == 'no-cache'


def test_ui_assets_are_immutable(client: TestClient, ui_dir: Path) -> None:
    res = client.get('/assets/index-abc123.js')
    assert res.status_code == 200
    assert res.headers['cache-control'] == 'public, max-age=31536000, immutable'
    assert client.get('/logo.jpeg').headers['cache-control'] == 'no-cache'


def test_ui_does_not_shadow_api(client: TestClient, ui_dir: Path) -> None:
    assert client.get('/api/v1/documents/1').json()['id'] == 1
    assert client.get('/openapi.json').status_code == 200
    assert client.get('/api/nope').status_code == 404
    assert client.get('/nope.js').status_code == 404


def test_ui_not_built(client: TestClient, tmp_path: Path) -> None:
    old = server.app.state.ui_dir
    server.app.state.ui_dir = tmp_path / 'missing'
    try:
        res = client.get('/')
    finally:
        server.app.state.ui_dir = old
    assert res.status_code == 404
    assert 'pnpm --dir ui build' in res.text


def test_openapi_lists_endpoints(client: TestClient) -> None:
    paths = client.get('/openapi.json').json()['paths']
    assert set(paths['/api/v1/documents']) == {'get'}
    assert set(paths['/api/v1/documents/{document_id}']) == {'get', 'patch'}
    assert all(p.startswith('/api/v1/') for p in paths)
