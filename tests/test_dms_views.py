"""Tests for gaja.views: the view rules, the views file and the view filter of gaja.dmsdb."""

from pathlib import Path
from typing import Any

import pydantic
import pytest

from gaja import dmsdb, views
from gaja.documents import Document

EXAMPLE = Path(__file__).parent.parent / 'src' / 'gaja' / 'views.example.json'


def rule(**conditions: Any) -> views.ViewRule:
    return views.ViewRule.model_validate(conditions)


def matches(r: views.ViewRule, path: str = '/a/Hetzner_2026.pdf', **doc: Any) -> bool:
    return r.matches(
        path, doc.get('dir', path.rsplit('/', 1)[0]), doc.get('type'), doc.get('tags', []), doc.get('metadata', {})
    )


def test_path_dir_type_tags() -> None:
    assert matches(rule(path='*hetzner*'))  # case-insensitive
    assert not matches(rule(path='*hetzner*', dir='/b'))  # and
    assert matches(rule(dir=['/b', '/A']))  # one of
    assert matches(rule(type='invoice'), type='invoice')
    assert matches(rule(type=['offer', '-']))  # '-': without a type
    assert not matches(rule(type='-'), type='invoice')
    assert matches(rule(tags=['a', 'b']), tags=['b', 'a', 'c'])
    assert not matches(rule(tags=['a', 'b']), tags=['a'])


def test_metadata() -> None:
    meta = {'vendor': 'Hetzner Online', 'date': '2026-03-01', 'amount': 12.5, 'paid': True, 'count': 1}
    assert matches(rule(metadata={'vendor': 'hetzner*', 'date': '2026-*'}), metadata=meta)
    assert not matches(rule(metadata={'date': '2025-*'}), metadata=meta)
    assert matches(rule(metadata={'date': ['2025-*', '2026-*']}), metadata=meta)
    assert matches(rule(metadata={'amount': 12.5, 'paid': True}), metadata=meta)
    assert not matches(rule(metadata={'count': True}), metadata=meta)  # 1 is no true
    assert not matches(rule(metadata={'paid': 1}), metadata=meta)
    assert matches(rule(metadata={'amount': '12*'}), metadata=meta)  # a pattern on the text
    assert matches(rule(metadata={'notes': None}), metadata=meta)  # no value
    assert not matches(rule(metadata={'vendor': None}), metadata=meta)


def test_invalid() -> None:
    with pytest.raises(pydantic.ValidationError, match='needs a condition'):
        rule()
    with pytest.raises(pydantic.ValidationError, match='duplicate view keys: a'):
        views.Views.model_validate({'views': [{'key': 'a', 'name': 'A', 'rules': [{'type': 'x'}]}] * 2})


def test_load_views(tmp_path: Path) -> None:
    assert views.load_views(tmp_path / 'none.json') == []
    assert [v.key for v in views.load_views(EXAMPLE)] == ['hetzner', 'kontoauszuege-2026', 'ohne-typ']


def test_db_filter() -> None:
    conn = dmsdb.connect(Path(':memory:'), seed=False)
    for name, meta in (
        ('Hetzner_1.pdf', {'date': '2026-01-05'}),
        ('hetzner_2.pdf', {'date': '2025-12-01'}),
        ('x.pdf', None),
    ):
        dmsdb.upsert_document(conn, Document(name=name, path=f'r/{name}', dir='r', metadata=meta))
    view = views.View(key='v', name='V', rules=[rule(path='*hetzner*', metadata={'date': '2026-*'}), rule(path='x*')])
    assert [d.name for d in dmsdb.list_documents(conn, view=view)] == ['Hetzner_1.pdf']
    assert dmsdb.count_documents(conn, view=view.model_copy(update={'rules': [rule(path='*.pdf')]})) == 3
