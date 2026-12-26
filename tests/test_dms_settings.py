"""Tests for the settings endpoints of gaja.dms_routes: the views file and the tag rules file, read and replaced."""

import json
from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from gaja import dmsdb, server, tag, views
from gaja.documents import DocumentType


@pytest.fixture
def client(tmp_path: Path) -> Iterator[TestClient]:
    db_file = tmp_path / "gaja.db"
    conn = dmsdb.connect(db_file, seed=False)
    dmsdb.create_type(conn, DocumentType(key="invoice", name="Invoice"))
    conn.close()
    state = server.app.state
    old = state.dms_db_file, state.dms_views_file, state.dms_rules_file
    state.dms_db_file = db_file
    state.dms_views_file = tmp_path / "conf" / "views.json"  # none yet; its folder too
    state.dms_rules_file = tmp_path / "conf" / "tag-rules.json"
    with TestClient(server.app) as c:
        yield c
    state.dms_db_file, state.dms_views_file, state.dms_rules_file = old


def test_views(client: TestClient, tmp_path: Path) -> None:
    path = tmp_path / "conf" / "views.json"
    assert client.get("/api/v1/settings/views").json() == {"views": [], "file": str(path)}

    body = {
        "views": [
            {"key": "hetzner", "name": "Hetzner", "description": None, "rules": [{"path": "*hetzner*", "tags": []}]},
            {"key": "untyped", "name": "Ohne Typ", "rules": [{"type": "-"}]},
        ],
        "file": "ignored",
    }
    res = client.put("/api/v1/settings/views", json=body)
    assert res.status_code == 200
    assert res.json()["file"] == str(path)
    # written without the defaults, readable by gaja.views, listed with their counts
    assert json.loads(path.read_text(encoding="utf-8"))["views"][0] == {
        "key": "hetzner",
        "name": "Hetzner",
        "rules": [{"path": "*hetzner*"}],
    }
    assert [v.key for v in views.load_views(path)] == ["hetzner", "untyped"]
    assert [v["key"] for v in client.get("/api/v1/views").json()] == ["hetzner", "untyped"]
    assert not list(path.parent.glob(".*.tmp"))  # no temporary file left

    # invalid: nothing written
    before = path.read_text(encoding="utf-8")
    bad = {"views": [{"key": "a", "name": "A", "rules": [{}]}]}
    res = client.put("/api/v1/settings/views", json=bad)
    assert res.status_code == 422 and "a rule needs a condition" in json.dumps(res.json())
    dupes = {"views": [{"key": "a", "name": "A", "rules": [{"type": "-"}]}] * 2}
    assert "duplicate view keys: a" in json.dumps(client.put("/api/v1/settings/views", json=dupes).json())
    assert path.read_text(encoding="utf-8") == before


def test_tag_rules(client: TestClient, tmp_path: Path) -> None:
    path = tmp_path / "conf" / "tag-rules.json"
    assert client.get("/api/v1/settings/tag-rules").json() == {"rules": [], "file": str(path)}

    rules = [
        {
            "name": "Hetzner",
            "path": "*hetzner*",
            "type": "invoice",
            "metadata": {"vendor": "Hetzner"},
            "tags": ["hosting"],
        },
        {"name": "Bank", "dir": ["*/bank/*", "*/bank"]},
    ]
    res = client.put("/api/v1/settings/tag-rules", json={"rules": rules})
    assert res.status_code == 200
    assert [r.name for r in tag.load_rules(path)] == ["Hetzner", "Bank"]  # what gaja-tag reads
    assert client.get("/api/v1/settings/tag-rules").json()["rules"][1] == {
        "name": "Bank",
        "path": None,
        "dir": ["*/bank/*", "*/bank"],
        "type": None,
        "metadata": {},
        "tags": [],
    }

    before = path.read_text(encoding="utf-8")
    res = client.put("/api/v1/settings/tag-rules", json={"rules": [{"name": "X", "path": "*", "type": "nope"}]})
    assert res.status_code == 422 and res.json()["detail"][0]["msg"] == "unknown document type: nope"
    res = client.put("/api/v1/settings/tag-rules", json={"rules": [{"name": "X", "path": "*"}] * 2})
    assert res.status_code == 422 and res.json()["detail"][0] == {
        "loc": ["body", "name"],
        "msg": "duplicate rule names: X",
        "type": "value_error",
    }
    res = client.put("/api/v1/settings/tag-rules", json={"rules": [{"name": "X"}]})
    assert res.status_code == 422 and "a rule needs a path or dir pattern" in json.dumps(res.json())
    assert path.read_text(encoding="utf-8") == before

    path.write_text("{")
    res = client.get("/api/v1/settings/tag-rules")
    assert res.status_code == 500 and "invalid tag rules file" in res.json()["detail"]
