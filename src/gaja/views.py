"""Document views: named document lists defined by filter rules, from a JSON file (the UI lists them).

    {"views": [
        {"key": "hetzner", "name": "Hetzner", "description": "Rechnungen von Hetzner",
         "rules": [{"path": "*hetzner*", "type": "invoice"}]},
        {"key": "bank-2026", "name": "Kontoauszüge 2026",
         "rules": [{"dir": ["*/bank/*", "*/kontoauszug*"], "metadata": {"date": "2026-*"}}]}
    ]}

A document is in a view if one of its rules matches (or); a rule matches if all of its conditions do (and):

    ``path`` / ``dir``  a glob pattern or a list of them (one must match) on the document's path / dir,
                        case-insensitive, ``*`` also matches ``/`` (as the tag rules, see ``gaja.tag``)
    ``type``            a type key or a list of them (one must match); ``'-'``: documents without a type
    ``tags``            tags the document must all have
    ``metadata``        by property: the value, or a list of values (one must match); a string is a glob pattern
                        (case-insensitive) on the value as text, ``null``: the document has no value

A rule needs at least one condition. The views are matched in SQL by the function ``dms_view_match``, which
``dmsdb.connect`` registers (:func:`register`); ``dmsdb.list_documents`` / ``search`` filter by a view.
"""

import fnmatch
import functools
import json
import os
import sqlite3
from pathlib import Path
from typing import Any

import pydantic

VIEWS_FILE = Path(os.environ.get('GAJA_DMS_VIEWS', './data/gaja/views.json'))
NO_TYPE = '-'  # as dmsdb.NO_TYPE: documents without a type

Scalar = str | int | float | bool | None


class ViewRule(pydantic.BaseModel):
    model_config = pydantic.ConfigDict(extra='forbid')

    path: str | list[str] | None = None  # glob pattern(s) on documents.path
    dir: str | list[str] | None = None  # glob pattern(s) on documents.dir
    type: str | list[str] | None = None  # type key(s); '-': without a type
    tags: list[str] = pydantic.Field(default_factory=list)  # all of them
    metadata: dict[str, Scalar | list[Scalar]] = pydantic.Field(default_factory=dict)

    @pydantic.model_validator(mode='after')
    def _has_condition(self) -> ViewRule:
        if self.path is None and self.dir is None and self.type is None and not self.tags and not self.metadata:
            raise ValueError('a rule needs a condition (path, dir, type, tags or metadata)')
        return self

    def matches(self, path: str, dir: str, type: str | None, tags: list[str], metadata: dict[str, Any]) -> bool:
        if self.path is not None and not _glob(path, self.path):
            return False
        if self.dir is not None and not _glob(dir, self.dir):
            return False
        if self.type is not None and (type or NO_TYPE) not in _listed(self.type):
            return False
        if not set(self.tags) <= set(tags):
            return False
        return all(any(_value_matches(metadata.get(k), e) for e in _listed(v)) for k, v in self.metadata.items())


class View(pydantic.BaseModel):
    model_config = pydantic.ConfigDict(extra='forbid')

    key: str = pydantic.Field(pattern=r'^[a-z0-9][a-z0-9_-]*$')  # in the URL (?view=)
    name: str = pydantic.Field(min_length=1)
    description: str | None = None
    rules: list[ViewRule] = pydantic.Field(min_length=1)

    def matches(self, path: str, dir: str, type: str | None, tags: list[str], metadata: dict[str, Any]) -> bool:
        return any(rule.matches(path, dir, type, tags, metadata) for rule in self.rules)


class Views(pydantic.BaseModel):
    model_config = pydantic.ConfigDict(extra='forbid')

    views: list[View]

    @pydantic.model_validator(mode='after')
    def _unique_keys(self) -> Views:
        keys = [v.key for v in self.views]
        if dupes := sorted({k for k in keys if keys.count(k) > 1}):
            raise ValueError(f'duplicate view keys: {", ".join(dupes)}')
        return self


def load_views(path: Path = VIEWS_FILE) -> list[View]:
    """The views of a JSON file, none if there is no file; raises ``ValueError`` (``pydantic.ValidationError``) if it
    isn't valid."""
    if not path.is_file():
        return []
    return Views.model_validate_json(path.read_text()).views


def _listed[T](value: T | list[T]) -> list[T]:
    return value if isinstance(value, list) else [value]


def _glob(value: str, patterns: str | list[str]) -> bool:
    """Case-insensitive glob match; ``*`` also matches ``/``."""
    return any(fnmatch.fnmatchcase(value.lower(), p.lower()) for p in _listed(patterns))


def _value_matches(value: Any, expected: Scalar) -> bool:
    if expected is None:
        return value is None or value == ''
    if value is None:
        return False
    if isinstance(expected, str):
        text = json.dumps(value) if isinstance(value, (bool, dict, list)) else str(value)
        return _glob(text, expected)
    if isinstance(expected, bool) or isinstance(value, bool):
        return value is expected  # not 1 == True
    return isinstance(value, (int, float)) and value == expected


# ------------------------------------------------------------------ sql


@functools.lru_cache(maxsize=64)
def _parse(view_json: str) -> View:
    return View.model_validate_json(view_json)


def _sql_match(view_json: str, path: str, dir: str, type: str | None, tags: str | None, metadata: str | None) -> bool:
    return _parse(view_json).matches(
        path, dir, type, json.loads(tags) if tags else [], json.loads(metadata) if metadata else {}
    )


def sql_match(table: str = '') -> str:
    """The SQL condition of a view on the documents (``table``: their alias); its parameter: the view's JSON."""
    t = f'{table}.' if table else ''
    return f'dms_view_match(?, {t}path, {t}dir, {t}type, {t}tags, {t}metadata)'


def register(conn: sqlite3.Connection) -> None:
    """Register ``dms_view_match(view_json, path, dir, type, tags, metadata)`` on a sqlite3 connection."""
    conn.create_function('dms_view_match', 6, _sql_match, deterministic=True)
