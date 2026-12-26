"""Tests for gaja.seed (temporary database)."""

from pathlib import Path

from gaja import dmsdb, seed

# the property schemas the detail page has a form field for (see schemaFields in ui/src/apps/gaja/documents.ts)
FORM_TYPES = {'string', 'number', 'integer', 'boolean'}


def test_types_are_valid() -> None:
    keys = [t.key for t in seed.DOCUMENT_TYPES]
    assert len(keys) == len(set(keys))
    assert {'invoice', 'receipt', 'medical_record'} <= set(keys)
    for t in seed.DOCUMENT_TYPES:
        dmsdb.check_schema(t.metadata_schema)  # valid, no reserved names
        assert t.metadata_schema
        props = t.metadata_schema['properties']
        assert all(p['type'] in FORM_TYPES and p['title'] for p in props.values()), t.key
        assert set(t.metadata_schema.get('required', [])) <= set(props), t.key


def test_seed(tmp_path: Path) -> None:
    conn = dmsdb.connect(tmp_path / 'gaja.db', seed=False)
    created, updated = seed.seed_types(conn)
    assert created == [t.key for t in seed.DOCUMENT_TYPES] and updated == []
    assert len(dmsdb.list_types(conn)) == len(seed.DOCUMENT_TYPES)

    # existing types are kept, unless update
    invoice = dmsdb.find_type(conn, 'invoice')
    assert invoice and invoice.id
    dmsdb.update_type(conn, invoice.id, invoice.model_copy(update={'name': 'Eigene'}))
    assert seed.seed_types(conn) == ([], [])
    assert dmsdb.get_type(conn, invoice.id).name == 'Eigene'
    created, updated = seed.seed_types(conn, update=True)
    assert created == [] and len(updated) == len(seed.DOCUMENT_TYPES)
    assert dmsdb.get_type(conn, invoice.id).name == 'Eingangsrechnung'
    conn.close()


def test_new_database_is_seeded(tmp_path: Path) -> None:
    path = tmp_path / 'gaja.db'
    conn = dmsdb.connect(path)
    keys = [t.key for t in dmsdb.list_types(conn)]
    assert sorted(keys) == sorted(t.key for t in seed.DOCUMENT_TYPES)
    # only when created: a deleted type stays deleted when the database is opened again
    letter = dmsdb.find_type(conn, 'letter')
    assert letter and letter.id
    dmsdb.delete_type(conn, letter.id)
    conn.close()
    conn = dmsdb.connect(path)
    assert dmsdb.find_type(conn, 'letter') is None
    conn.close()
    assert dmsdb.list_types(dmsdb.connect(tmp_path / 'empty.db', seed=False)) == []
