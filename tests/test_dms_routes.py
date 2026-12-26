"""Tests for the /api/v1 endpoints in gaja.dms_routes (FastAPI TestClient, temporary gaja.db, never touches data/)."""

import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any, get_args

import pytest
from fastapi.testclient import TestClient

from gaja import dmsdb, server, storage
from gaja.documents import Document, DocumentStatus

HASH = "abcd" + "0" * 60


@pytest.fixture
def db_file(tmp_path: Path) -> Path:
    pdf = tmp_path / "files" / "scans" / "Rechnung_2026.pdf"  # indexed in place: the path is absolute
    pdf.parent.mkdir(parents=True)
    pdf.write_bytes(b"%PDF-1.4 test")
    # the thumbnail is found by the content hash; angebot.pdf has a hash, but no thumbnail
    thumb = storage.cache_dir(HASH, tmp_path / "cache") / "thumb.webp"
    thumb.parent.mkdir(parents=True)
    thumb.write_bytes(b"RIFF....WEBP")

    path = tmp_path / "gaja.db"
    conn = dmsdb.connect(path, seed=False)
    docs = [
        Document(name=pdf.name, path=str(pdf), dir=str(pdf.parent), size=13, content_hash=HASH, status="ok"),
        Document(
            name="angebot.pdf",
            path="/x/scans/2025/angebot.pdf",
            dir="/x/scans/2025",
            content_hash="f" * 64,
            status="error",
            error="x",
        ),
        Document(name="plan.pdf", path="/x/plaene/plan.pdf", dir="/x/plaene", status="ok"),
    ]
    stored = [dmsdb.upsert_document(conn, doc) for doc in docs]
    assert stored[0].id and stored[1].id
    dmsdb.set_text(conn, stored[0].id, "pdfplumber", "Rechnung für die Dachsanierung, Wohnanlage Süd")
    dmsdb.set_text(conn, stored[1].id, "ocr", "Angebot Dachsanierung und Fassade")
    conn.close()
    return path


@pytest.fixture
def client(db_file: Path, tmp_path: Path) -> Iterator[TestClient]:
    state = server.app.state
    old = state.dms_db_file, state.dms_cache_dir, state.dms_views_file
    state.dms_db_file, state.dms_cache_dir = db_file, tmp_path / "cache"
    state.dms_views_file = tmp_path / "views.json"  # none: no views
    with TestClient(server.app) as c:
        yield c
    state.dms_db_file, state.dms_cache_dir, state.dms_views_file = old


def test_enums_match_database(client: TestClient) -> None:
    assert get_args(DocumentStatus) == dmsdb.STATUSES
    meta = client.get("/api/v1/meta").json()
    assert meta["statuses"] == list(dmsdb.STATUSES)
    assert meta["text_methods"] == list(dmsdb.TEXT_METHODS)


def test_list(client: TestClient) -> None:
    page = client.get("/api/v1/documents").json()
    assert page["total"] == 3
    paths = [d["path"] for d in page["items"]]
    assert paths == sorted(paths)  # ordered by path

    def names(**params: str | int) -> tuple[int, list[str]]:
        res = client.get("/api/v1/documents", params=params)
        assert res.status_code == 200
        page = res.json()
        return page["total"], sorted(d["name"] for d in page["items"])

    assert names(status="error") == (1, ["angebot.pdf"])
    assert names(q="scans") == (2, ["Rechnung_2026.pdf", "angebot.pdf"])
    assert names(q="rechnung 2026") == (1, ["Rechnung_2026.pdf"])  # all words, case-insensitive
    assert names(q="_") == (1, ["Rechnung_2026.pdf"])  # LIKE wildcards are literal
    # glob patterns match the whole file name, case-insensitive
    assert names(q="*.pdf")[0] == 3
    assert names(q="rechnung*.pdf") == (1, ["Rechnung_2026.pdf"])
    assert names(q="*geb*") == (1, ["angebot.pdf"])
    assert names(q="plan.*") == (1, ["plan.pdf"])
    assert names(q="pla?.pdf") == (1, ["plan.pdf"])
    assert names(q="rechnung*") == (1, ["Rechnung_2026.pdf"])
    assert names(q="*.csv") == (0, [])
    assert names(q="scans *.pdf") == (2, ["Rechnung_2026.pdf", "angebot.pdf"])
    assert names(q="scans") == names(q="scans *")
    assert names(q="*scans*") == (0, [])  # the folder is not part of the name
    assert names(q="r%*") == (0, [])  # LIKE wildcards stay literal in patterns
    assert names(dir="/x/scans") == (1, ["angebot.pdf"])  # subdirectories included
    assert names(q="scans", limit=1)[0] == 2  # total ignores the page
    assert len(names(limit=1, offset=1)[1]) == 1
    assert client.get("/api/v1/documents", params={"status": "nope"}).status_code == 422


def test_search(client: TestClient) -> None:
    def search(**params: str | int) -> list[tuple[str, str | None]]:
        res = client.get("/api/v1/search", params=params)
        assert res.status_code == 200
        page = res.json()
        assert page["total"] == len(page["items"])
        return [(h["document"]["name"], h["method"]) for h in page["items"]]

    # content hits (with the text method), diacritics folded
    assert sorted(search(q="dachsanierung")) == [("Rechnung_2026.pdf", "pdfplumber"), ("angebot.pdf", "ocr")]
    assert search(q="wohnanlage sud") == [("Rechnung_2026.pdf", "pdfplumber")]
    assert search(q="dachsanierung", status="error") == [("angebot.pdf", "ocr")]
    # path matches come after the text hits, without a method
    assert search(q="plaene") == [("plan.pdf", None)]
    names = search(q="scans")
    assert sorted(names) == [("Rechnung_2026.pdf", None), ("angebot.pdf", None)]
    assert search(q="nichts da") == []
    # glob patterns filter the content hits by file name, and alone match file names
    assert search(q="dachsanierung angebot.*") == [("angebot.pdf", "ocr")]
    assert search(q="dachsanierung *.csv") == []
    assert search(q="pla?.pdf") == [("plan.pdf", None)]
    # the folder filter applies to the text hits and the path matches
    assert search(q="dachsanierung", dir="/x/scans") == [("angebot.pdf", "ocr")]
    assert search(q="*.pdf", dir="/x/plaene/") == [("plan.pdf", None)]
    assert len(search(q="dachsanierung", limit=1)) == 1

    hit = client.get("/api/v1/search", params={"q": "fassade"}).json()["items"][0]
    assert "\x02Fassade\x03" in hit["snippet"]
    assert hit["rank"] < 0
    assert client.get("/api/v1/search").status_code == 422  # q is required


def test_read_and_files(client: TestClient) -> None:
    items = client.get("/api/v1/documents", params={"q": "rechnung"}).json()["items"]
    doc_id = items[0]["id"]
    doc = client.get(f"/api/v1/documents/{doc_id}").json()
    assert doc["name"] == "Rechnung_2026.pdf" and doc["status"] == "ok"

    res = client.get(f"/api/v1/documents/{doc_id}/content")
    assert res.status_code == 200
    assert res.headers["content-type"] == "application/pdf"
    assert res.headers["content-disposition"].startswith("inline")
    assert res.content == b"%PDF-1.4 test"
    res = client.get(f"/api/v1/documents/{doc_id}/content", params={"download": 1})
    assert res.headers["content-disposition"].startswith("attachment")

    res = client.get(f"/api/v1/documents/{doc_id}/thumbnail")
    assert res.status_code == 200 and res.content == b"RIFF....WEBP"

    assert client.get("/api/v1/documents/999").status_code == 404
    # angebot.pdf: neither file nor thumbnail on disk
    other = client.get("/api/v1/documents", params={"status": "error"}).json()["items"][0]["id"]
    assert client.get(f"/api/v1/documents/{other}/content").status_code == 410
    assert client.get(f"/api/v1/documents/{other}/thumbnail").status_code == 410


def test_content_type_by_extension(client: TestClient, db_file: Path, tmp_path: Path) -> None:
    docx = tmp_path / "files" / "plan.docx"
    docx.write_bytes(b"PK test")
    with dmsdb.connect(db_file, seed=False) as conn:
        doc = dmsdb.upsert_document(
            conn, Document(name=docx.name, path=str(docx), dir=str(docx.parent), size=7, status="ok")
        )
    res = client.get(f"/api/v1/documents/{doc.id}/content")
    assert res.status_code == 200
    assert res.headers["content-type"] == "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


def test_missing_database(client: TestClient, tmp_path: Path) -> None:
    server.app.state.dms_db_file = tmp_path / "nope" / "gaja.db"
    res = client.get("/api/v1/documents")
    assert res.status_code == 503
    assert not (tmp_path / "nope").exists()  # not created by the server


def test_update(client: TestClient, db_file: Path) -> None:
    url = "/api/v1/documents/1"
    body = {"title": " Rechnung Dach ", "date": "2026-03-01", "notes": "x", "tags": [" dach", "süd", "dach", ""]}
    doc = client.patch(url, json=body).json()
    assert doc["metadata"] == {"title": "Rechnung Dach", "date": "2026-03-01", "notes": "x"}
    assert doc["tags"] == ["dach", "süd"]  # trimmed, no blanks or duplicates
    assert client.patch(url, json={"notes": " "}).json()["metadata"] == {  # blank: removed
        "title": "Rechnung Dach",
        "date": "2026-03-01",
    }
    assert client.patch(url, json={"date": "1.3.2026"}).status_code == 422
    assert client.patch(url, json={"tagging": None}).status_code == 422  # written by gaja-tag only
    bulk = {"ids": [1], "metadata": {"tagging": {}}}
    assert client.post("/api/v1/documents/bulk", json=bulk).status_code == 422
    assert client.patch("/api/v1/documents/99", json={}).status_code == 404

    # a re-ingest (a document without metadata) keeps the edited fields
    conn = dmsdb.connect(db_file)
    stored = dmsdb.get_document(conn, 1)
    dmsdb.upsert_document(conn, stored.model_copy(update={"metadata": None, "tags": [], "status": "error"}))
    again = dmsdb.get_document(conn, 1)
    conn.close()
    assert again.status == "error" and again.metadata == {"title": "Rechnung Dach", "date": "2026-03-01"}
    assert again.tags == ["dach", "süd"]


def test_texts(client: TestClient) -> None:
    texts = client.get("/api/v1/documents/1/texts").json()
    assert texts == [{"method": "pdfplumber", "text": "Rechnung für die Dachsanierung, Wohnanlage Süd"}]
    assert client.get("/api/v1/documents/3/texts").json() == []
    assert client.get("/api/v1/documents/99/texts").status_code == 404


INVOICE_SCHEMA = {
    "type": "object",
    "properties": {
        "amount": {"type": "number", "title": "Betrag", "minimum": 0},
        "vendor": {"type": "string", "title": "Lieferant"},
        "paid": {"type": "boolean", "title": "Bezahlt"},
    },
    "required": ["vendor"],
}


def test_types(client: TestClient) -> None:
    res = client.post("/api/v1/types", json={"key": "rechnung", "name": "Rechnung", "metadata_schema": INVOICE_SCHEMA})
    assert res.status_code == 201
    invoice = res.json()
    assert invoice["metadata_schema"] == INVOICE_SCHEMA and invoice["document_count"] == 0
    client.post("/api/v1/types", json={"key": "angebot", "name": "Angebot"})
    assert [t["key"] for t in client.get("/api/v1/types").json()] == ["angebot", "rechnung"]  # by name

    def error(res: Any) -> dict[str, str]:
        assert res.status_code == 422, res.text
        return {d["loc"][1]: d["msg"] for d in res.json()["detail"]}

    assert "key" in error(client.post("/api/v1/types", json={"key": "rechnung", "name": "x"}))  # key in use
    assert "key" in error(client.post("/api/v1/types", json={"key": "Groß", "name": "x"}))
    bad = {"key": "x", "name": "x", "metadata_schema": {"type": "object", "properties": {"a": {"type": "nope"}}}}
    assert "metadata_schema" in error(client.post("/api/v1/types", json=bad))
    reserved = {"key": "x", "name": "x", "metadata_schema": {"properties": {"title": {"type": "string"}}}}
    assert "title" in error(client.post("/api/v1/types", json=reserved))["metadata_schema"]

    # a document of the type: its properties are checked against the schema
    url = "/api/v1/documents/1"
    assert "type" in error(client.patch(url, json={"type": "unbekannt"}))
    assert error(client.patch(url, json={"type": "rechnung"})) == {"vendor": "required"}
    assert "amount" in error(client.patch(url, json={"type": "rechnung", "vendor": "Dach GmbH", "amount": -1}))
    doc = client.patch(url, json={"type": "rechnung", "vendor": "Dach GmbH", "amount": 1200.5, "paid": True}).json()
    assert doc["type"] == "rechnung"
    assert doc["metadata"] == {"vendor": "Dach GmbH", "amount": 1200.5, "paid": True}
    assert error(client.patch(url, json={"vendor": None})) == {"vendor": "required"}
    # another type keeps the values (only its own properties are checked)
    assert client.patch(url, json={"type": "angebot"}).json()["metadata"]["vendor"] == "Dach GmbH"
    client.patch(url, json={"type": "rechnung"})

    names = [d["name"] for d in client.get("/api/v1/documents", params={"type": "rechnung"}).json()["items"]]
    assert names == ["Rechnung_2026.pdf"]

    # renaming the key renames it in the documents; a type in use can't be deleted
    body = {"key": "invoice", "name": "Rechnung", "metadata_schema": INVOICE_SCHEMA}
    assert client.put(f"/api/v1/types/{invoice['id']}", json=body).json()["document_count"] == 1
    assert client.get(url).json()["type"] == "invoice"
    assert client.delete(f"/api/v1/types/{invoice['id']}").status_code == 409
    client.patch(url, json={"type": None})
    assert client.delete(f"/api/v1/types/{invoice['id']}").status_code == 204
    assert client.get(f"/api/v1/types/{invoice['id']}").status_code == 404


def test_folders(client: TestClient, tmp_path: Path) -> None:
    assert client.get("/api/v1/folders").json() == sorted(
        [
            {"dir": str(tmp_path / "files" / "scans"), "count": 1},
            {"dir": "/x/plaene", "count": 1},
            {"dir": "/x/scans/2025", "count": 1},
        ],
        key=lambda f: f["dir"],
    )


def test_tags(client: TestClient) -> None:
    client.patch("/api/v1/documents/1", json={"tags": ["dach", "süd"]})
    client.patch("/api/v1/documents/2", json={"tags": ["dach"]})
    assert client.get("/api/v1/tags").json() == [{"tag": "dach", "count": 2}, {"tag": "süd", "count": 1}]
    page = client.get("/api/v1/documents", params={"tag": "süd"}).json()
    assert [d["name"] for d in page["items"]] == ["Rechnung_2026.pdf"]
    # the search filters both the text hits and the path matches
    client.post("/api/v1/types", json={"key": "angebot", "name": "Angebot"})
    client.patch("/api/v1/documents/2", json={"type": "angebot"})

    def search(**params: str) -> list[str]:
        return [h["document"]["name"] for h in client.get("/api/v1/search", params=params).json()["items"]]

    assert search(q="dachsanierung", tag="süd") == ["Rechnung_2026.pdf"]
    assert search(q="dachsanierung", type="angebot") == ["angebot.pdf"]
    assert search(q="dachsanierung", type="-") == ["Rechnung_2026.pdf"]  # '-': without a type
    page = client.get("/api/v1/documents", params={"type": "-"}).json()
    assert "angebot.pdf" not in [d["name"] for d in page["items"]]
    assert search(q="scans", tag="süd") == ["Rechnung_2026.pdf"]  # path match
    assert search(q="dachsanierung", type="angebot", tag="süd") == []
    assert client.patch("/api/v1/documents/1", json={"tags": None}).json()["tags"] == []


def test_bulk(client: TestClient) -> None:
    client.post("/api/v1/types", json={"key": "rechnung", "name": "Rechnung", "metadata_schema": INVOICE_SCHEMA})
    client.patch("/api/v1/documents/1", json={"tags": ["dach", "alt"], "notes": "n"})
    url = "/api/v1/documents/bulk"

    def docs() -> dict[str, dict[str, Any]]:
        return {d["name"]: d for d in client.get("/api/v1/documents").json()["items"]}

    # tags added / removed, the others kept
    res = client.post(url, json={"ids": [1, 2, 2], "add_tags": [" süd", "dach"], "remove_tags": ["alt"]})
    assert res.json() == {"updated": 2}
    assert docs()["Rechnung_2026.pdf"]["tags"] == ["dach", "süd"]
    assert docs()["angebot.pdf"]["tags"] == ["süd", "dach"]

    # all or nothing: an invalid value changes none; the error names the documents
    res = client.post(url, json={"ids": [1, 2, 3], "type": "rechnung", "metadata": {"amount": -1}})
    assert res.status_code == 422
    assert res.json()["detail"][0]["loc"] == ["body", "amount"]
    assert res.json()["detail"][0]["msg"].endswith("(Rechnung_2026.pdf, angebot.pdf, plan.pdf)")
    assert all(d["type"] is None for d in docs().values())

    # the required properties are no error: they are unique to a document, filled in later
    assert client.post(url, json={"ids": [2], "type": "rechnung"}).json() == {"updated": 1}
    assert docs()["angebot.pdf"]["type"] == "rechnung"
    assert client.post(url, json={"ids": [2], "add_tags": ["x"]}).json() == {"updated": 1}
    # a single document is still checked in full
    assert client.patch("/api/v1/documents/2", json={"notes": "n"}).status_code == 422

    # type and metadata together; blank text removes a property, other metadata is kept
    body = {"ids": [1, 3], "type": "rechnung", "metadata": {"vendor": "Dach GmbH", "date": "2026-03-01"}}
    assert client.post(url, json=body).json() == {"updated": 2}
    first = docs()["Rechnung_2026.pdf"]
    assert first["type"] == "rechnung"
    assert first["metadata"] == {"notes": "n", "vendor": "Dach GmbH", "date": "2026-03-01"}
    client.post(url, json={"ids": [1], "metadata": {"notes": " "}})
    assert "notes" not in docs()["Rechnung_2026.pdf"]["metadata"]
    # type null: none (the values are kept)
    client.post(url, json={"ids": [1, 3], "type": None})
    assert docs()["plan.pdf"]["type"] is None and docs()["plan.pdf"]["metadata"]["vendor"] == "Dach GmbH"

    assert client.post(url, json={"ids": [1, 99], "add_tags": ["x"]}).status_code == 404
    assert docs()["Rechnung_2026.pdf"]["tags"] == ["dach", "süd"]
    assert client.post(url, json={"ids": []}).status_code == 422
    assert client.post(url, json={"ids": [1], "metadata": {"date": "1.3.2026"}}).status_code == 422


def test_duplicates(client: TestClient, db_file: Path) -> None:
    url = "/api/v1/documents/{}/duplicates"
    assert client.get(url.format(1)).json() == []
    assert client.get(url.format(99)).status_code == 404
    assert client.get("/api/v1/duplicates").json() == []
    conn = dmsdb.connect(db_file)
    doc = dmsdb.get_document(conn, 1)
    copy = dmsdb.upsert_document(conn, doc.model_copy(update={"id": None, "path": "/a/c.pdf"}))
    other = dmsdb.upsert_document(conn, doc.model_copy(update={"id": None, "path": "b/d.pdf", "content_hash": None}))
    conn.close()
    assert [d["id"] for d in client.get(url.format(1)).json()] == [copy.id]
    assert [d["id"] for d in client.get(url.format(copy.id)).json()] == [1]
    assert client.get(url.format(other.id)).json() == []  # no hash: no duplicates
    groups = client.get("/api/v1/duplicates").json()
    assert [(g["content_hash"], [d["id"] for d in g["documents"]]) for g in groups] == [(HASH, [copy.id, 1])]


def test_delete(client: TestClient, db_file: Path, tmp_path: Path) -> None:
    pdf = tmp_path / "files" / "scans" / "Rechnung_2026.pdf"
    cache = storage.cache_dir(HASH, tmp_path / "cache")
    url = "/api/v1/documents/delete"
    # an unknown id: nothing is deleted
    assert client.post(url, json={"ids": [1, 99]}).status_code == 404
    assert client.get("/api/v1/documents/1").status_code == 200 and pdf.is_file()
    assert client.post(url, json={"ids": []}).status_code == 422

    # a duplicate (same content hash) keeps the cache until the last document of the hash is deleted
    conn = dmsdb.connect(db_file)
    copy = dmsdb.upsert_document(conn, dmsdb.get_document(conn, 1).model_copy(update={"id": None, "path": "/a/c.pdf"}))
    conn.close()
    # only the index entries are removed, never the files
    assert client.post(url, json={"ids": [1, 2]}).json() == {"deleted": 2}
    assert pdf.is_file() and cache.is_dir()
    assert client.get("/api/v1/documents/1").status_code == 404
    assert client.get("/api/v1/documents/1/texts").status_code == 404
    assert client.post(url, json={"ids": [copy.id]}).json() == {"deleted": 1}
    assert not cache.exists()
    assert [d["name"] for d in client.get("/api/v1/documents").json()["items"]] == ["plan.pdf"]


def test_review(client: TestClient) -> None:
    def reviews(**params: str) -> list[tuple[str, str]]:
        return [(d["name"], d["review"]) for d in client.get("/api/v1/documents", params=params).json()["items"]]

    assert {r for _, r in reviews()} == {"new"}
    # saving the fields marks a new document as checked, unless the review status is sent
    assert client.patch("/api/v1/documents/2", json={"title": "T"}).json()["review"] == "checked"
    assert client.patch("/api/v1/documents/3", json={"tags": ["a"], "review": "new"}).json()["review"] == "new"
    assert client.patch("/api/v1/documents/1", json={"review": "done"}).json()["review"] == "done"
    assert client.patch("/api/v1/documents/1", json={"notes": "n"}).json()["review"] == "done"  # done stays done
    assert client.patch("/api/v1/documents/3", json={}).json()["review"] == "new"  # nothing saved
    assert client.patch("/api/v1/documents/1", json={"review": "x"}).status_code == 422
    assert client.patch("/api/v1/documents/1", json={"review": None}).status_code == 422
    assert client.post("/api/v1/documents/bulk", json={"ids": [2, 3], "review": "checked"}).json() == {"updated": 2}
    assert reviews(review="done") == [("Rechnung_2026.pdf", "done")]
    assert len(reviews(review="checked")) == 2
    assert reviews(review="new") == []
    # a bulk change without review keeps it
    client.post("/api/v1/documents/bulk", json={"ids": [1], "add_tags": ["x"]})
    assert reviews(review="done") == [("Rechnung_2026.pdf", "done")]
    found = client.get("/api/v1/search", params={"q": "dachsanierung", "review": "done"}).json()["items"]
    assert [r["document"]["name"] for r in found] == ["Rechnung_2026.pdf"]
    assert client.get("/api/v1/meta").json()["review_statuses"] == ["new", "checked", "done"]


def test_views(client: TestClient, tmp_path: Path) -> None:
    assert client.get("/api/v1/views").json() == []
    views_file = tmp_path / "views.json"
    views_file.write_text(
        json.dumps(
            {
                "views": [
                    {"key": "scans", "name": "Scans", "rules": [{"dir": "*scans*"}]},
                    {"key": "plaene", "name": "Pläne", "rules": [{"path": "*/plaene/*"}, {"type": "plan"}]},
                ]
            }
        )
    )
    listed = client.get("/api/v1/views").json()
    assert [(v["key"], v["document_count"]) for v in listed] == [("scans", 2), ("plaene", 1)]
    assert listed[1]["rules"][0]["path"] == "*/plaene/*"

    page = client.get("/api/v1/documents", params={"view": "scans", "status": "ok"}).json()
    assert (page["total"], [d["name"] for d in page["items"]]) == (1, ["Rechnung_2026.pdf"])
    found = client.get("/api/v1/search", params={"q": "dachsanierung", "view": "scans"}).json()
    assert {i["document"]["name"] for i in found["items"]} == {"Rechnung_2026.pdf", "angebot.pdf"}
    found = client.get("/api/v1/search", params={"q": "dachsanierung", "view": "plaene"}).json()
    assert found["items"] == []

    assert client.get("/api/v1/documents", params={"view": "nope"}).status_code == 404
    views_file.write_text('{"views": [{"key": "x", "name": "X", "rules": [{}]}]}')
    res = client.get("/api/v1/views")
    assert res.status_code == 500 and "a rule needs a condition" in res.json()["detail"]
