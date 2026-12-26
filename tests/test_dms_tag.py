"""Tests for gaja.tag (temporary gaja.db, never touches data/)."""

import json
import logging
import sqlite3
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pydantic
import pytest
import requests

from gaja import dmsdb, tag
from gaja.documents import Document
from gaja.tag import Pipeline, Rule, RuleHandler, TagContext

RULES = [
    Rule(name='Hetzner', path='*hetzner*', type='invoice', metadata={'vendor': 'Hetzner'}, tags=['hosting']),
    Rule(name='Bank', dir=['*/bank', '*/bank/*'], type='bank_statement', tags=['bank']),
    Rule(name='Archiv', path='archiv/*', tags=['archiv', 'hosting']),
]


@pytest.fixture
def conn(tmp_path: Path) -> Iterator[sqlite3.Connection]:
    conn = dmsdb.connect(tmp_path / 'gaja.db')
    for path in ('in/Hetzner-2026-01.pdf', 'archiv/HETZNER/r.pdf', 'in/bank/2026.pdf', 'in/other.pdf'):
        dir, _, name = path.rpartition('/')
        dmsdb.upsert_document(conn, Document(name=name, path=path, dir=dir))
    yield conn
    conn.close()


def _values(d: Document | TagContext) -> dict[str, Any]:
    """The metadata without the tagging record."""
    return {k: v for k, v in (d.metadata or {}).items() if k != 'tagging'}


def _doc(path: str, **kw: object) -> Document:
    dir, _, name = path.rpartition('/')
    return Document(name=name, path=path, dir=dir, **kw)  # type: ignore[arg-type]


def test_rule_matches() -> None:
    hetzner, bank, archiv = RULES
    assert hetzner.matches(_doc('in/Hetzner-2026-01.pdf'))
    assert hetzner.matches(_doc('HETZNER/x.pdf'))  # the dir is part of the path, case ignored
    assert not hetzner.matches(_doc('in/other.pdf'))
    assert bank.matches(_doc('in/bank/a.pdf')) and bank.matches(_doc('in/bank/2026/a.pdf'))
    assert not bank.matches(_doc('in/banking/a.pdf'))
    both = Rule(name='both', path='*.pdf', dir='in')  # both patterns must match
    assert both.matches(_doc('in/a.pdf')) and not both.matches(_doc('out/a.pdf'))
    with pytest.raises(pydantic.ValidationError):
        Rule(name='none', type='invoice')
    with pytest.raises(pydantic.ValidationError):
        Rule.model_validate({'name': 'typo', 'paht': '*'})


def test_pipeline_fills_only_missing() -> None:
    ctx = Pipeline([RuleHandler(RULES)]).enhance(_doc('archiv/hetzner/r.pdf'))
    assert (ctx.type, ctx.metadata, ctx.tags) == ('invoice', {'vendor': 'Hetzner'}, ['hosting', 'archiv'])
    assert ctx.log == [
        'type=invoice (rule Hetzner)',
        "vendor='Hetzner' (rule Hetzner)",
        '+hosting (rule Hetzner)',
        '+archiv (rule Archiv)',
    ]
    # the document's own values are kept
    doc = _doc('in/hetzner.pdf', type='letter', metadata={'vendor': 'H. GmbH'}, tags=['hosting'])
    ctx = Pipeline([RuleHandler(RULES)]).enhance(doc)
    assert (ctx.type, ctx.metadata, ctx.tags, ctx.changes()) == ('letter', {'vendor': 'H. GmbH'}, ['hosting'], {})


def test_pipeline_order() -> None:
    calls: list[str] = []

    def first(ctx: TagContext, next: tag.Next) -> TagContext:
        calls.append('first')
        ctx.set_type('letter', 'first')
        ctx = next(ctx)
        calls.append('first done')
        return ctx

    def stop(ctx: TagContext, next: tag.Next) -> TagContext:
        calls.append('stop')
        return ctx  # the chain ends here

    ctx = Pipeline([first, RuleHandler(RULES), stop, first]).enhance(_doc('in/hetzner.pdf'))
    assert calls == ['first', 'stop', 'first done']
    assert ctx.type == 'letter'  # set first, the rule keeps it
    assert ctx.changes() == {'type': 'letter', 'metadata': {'vendor': 'Hetzner'}, 'add_tags': ['hosting']}
    assert Pipeline([]).enhance(_doc('a.pdf')).changes() == {}


def test_tag_documents(conn: sqlite3.Connection) -> None:
    pipeline = Pipeline([RuleHandler(RULES)])
    dry = tag.tag_documents(conn, pipeline, dry_run=True)
    assert [r.context.document.path for r in dry] == [
        'archiv/HETZNER/r.pdf',
        'in/Hetzner-2026-01.pdf',
        'in/bank/2026.pdf',
    ]
    assert all(r.error is None for r in dry)
    assert dmsdb.find_document(conn, 'in/Hetzner-2026-01.pdf').type is None  # type: ignore[union-attr]

    assert len(tag.tag_documents(conn, pipeline)) == 3
    doc = dmsdb.find_document(conn, 'in/Hetzner-2026-01.pdf')
    assert doc and (doc.type, _values(doc), doc.tags, doc.review) == (
        'invoice',
        {'vendor': 'Hetzner'},
        ['hosting'],
        'new',
    )
    bank = dmsdb.find_document(conn, 'in/bank/2026.pdf')
    assert bank and (bank.type, bank.tags) == ('bank_statement', ['bank'])  # required 'bank' missing: no error
    assert tag.tag_documents(conn, pipeline) == []  # nothing left to do


def test_tag_documents_review_and_errors(conn: sqlite3.Connection) -> None:
    doc = dmsdb.find_document(conn, 'in/Hetzner-2026-01.pdf')
    assert doc and doc.id
    dmsdb.update_document(conn, doc.id, review='checked')
    bad = Pipeline([RuleHandler([Rule(name='neg', path='in/*', type='invoice', metadata={'amount_gross': -1})])])
    results = tag.tag_documents(conn, bad)  # 'new' only: not the checked one
    assert [r.context.document.path for r in results] == ['in/bank/2026.pdf', 'in/other.pdf']
    assert all(r.error and 'amount_gross' in r.error for r in results)
    assert dmsdb.find_document(conn, 'in/other.pdf').type is None  # type: ignore[union-attr]
    assert len(tag.tag_documents(conn, bad, review=None, dry_run=True)) == 3


def test_load_and_check_rules(conn: sqlite3.Connection, tmp_path: Path) -> None:
    example = Path(tag.__file__).with_name('tag-rules.example.json')
    rules = tag.load_rules(example)
    assert rules[0].name == 'Hetzner'
    tag.check_rules(conn, rules)
    with pytest.raises(dmsdb.Invalid, match='x: unknown document type: nope'):
        tag.check_rules(conn, [Rule(name='x', path='*', type='nope')])
    bad = tmp_path / 'rules.json'
    bad.write_text(json.dumps({'rules': [{'name': 'x'}]}))
    with pytest.raises(ValueError):
        tag.load_rules(bad)


# ------------------------------------------------------------------ llm


class FakeLlm:
    """Records the calls, answers with ``answer`` (raises it if it's an exception)."""

    def __init__(self, answer: object) -> None:
        self.answer = answer
        self.calls: list[tuple[str, str, dict[str, Any]]] = []

    def __call__(self, system: str, prompt: str, schema: dict[str, Any]) -> object:
        self.calls.append((system, prompt, schema))
        if isinstance(self.answer, Exception):
            raise self.answer
        return self.answer


def _with_text(conn: sqlite3.Connection, path: str, text: str) -> Document:
    doc = dmsdb.find_document(conn, path)
    assert doc and doc.id
    dmsdb.set_text(conn, doc.id, 'pypdf', 'short')
    dmsdb.set_text(conn, doc.id, 'pdfplumber', text)
    return doc


def test_llm_fills_missing_values(conn: sqlite3.Connection) -> None:
    doc = _with_text(conn, 'in/Hetzner-2026-01.pdf', 'Rechnung R-1 Hetzner Online GmbH 119,00 EUR')
    llm = FakeLlm(
        {'vendor': 'Other', 'invoice_number': 'R-1', 'amount_gross': 119, 'currency': 'EUR', 'due_date': None}
    )
    ctx = Pipeline([RuleHandler(RULES), tag.LlmHandler(conn, llm)]).enhance(doc)
    assert ctx.metadata == {'vendor': 'Hetzner', 'invoice_number': 'R-1', 'amount_gross': 119, 'currency': 'EUR'}
    assert "invoice_number='R-1' (llm)" in ctx.log
    system, prompt, schema = llm.calls[0]
    assert 'Eingangsrechnung' in system and '"Fällig am"' in system  # the schema is in the prompt
    assert prompt.endswith('Hetzner Online GmbH 119,00 EUR')  # the longest text
    props = schema['properties']
    assert 'vendor' in props and schema['required'] == list(props)  # all asked (vendor's answer is ignored)
    assert props['due_date'] == {'type': ['string', 'null'], 'title': 'Fällig am', 'format': 'date'}
    assert props['currency']['enum'][-1] is None
    hint = 'never stated on the invoice (the payment is recorded later): always null'
    assert props['paid_on']['description'] == hint and 'x-llm-hint' not in props['paid_on']  # the seed's hint


def test_llm_drops_invalid_and_skips(conn: sqlite3.Connection) -> None:
    doc = _with_text(conn, 'in/Hetzner-2026-01.pdf', 'text')
    llm = FakeLlm({'amount_gross': -5, 'currency': 'XYZ', 'invoice_number': 'R-2', 'unknown': 1})
    ctx = tag.LlmHandler(conn, llm)(TagContext.of(doc.model_copy(update={'type': 'invoice'})), lambda c: c)
    assert ctx.metadata == {'invoice_number': 'R-2'}
    assert [line.split(':')[0] for line in ctx.log if line.startswith('[llm]')] == [
        '[llm] dropped amount_gross=-5',
        "[llm] dropped currency='XYZ'",
    ]
    # no type, no text: not asked
    skip = FakeLlm({})
    handler = tag.LlmHandler(conn, skip)
    handler(TagContext.of(doc), lambda c: c)
    other = dmsdb.find_document(conn, 'in/other.pdf')
    assert other
    handler(TagContext.of(other.model_copy(update={'type': 'invoice'})), lambda c: c)
    assert skip.calls == []
    # a bad answer is noted, the chain goes on
    ctx = tag.LlmHandler(conn, FakeLlm(ValueError('bad json')))(
        TagContext.of(doc.model_copy(update={'type': 'invoice'})), lambda c: c
    )
    assert ctx.log == ['[llm] no answer: bad json']


def test_tag_documents_with_llm(conn: sqlite3.Connection, caplog: pytest.LogCaptureFixture) -> None:
    _with_text(conn, 'in/Hetzner-2026-01.pdf', 'text')
    _with_text(conn, 'in/other.pdf', 'text')
    pipeline = Pipeline([RuleHandler(RULES[:1]), tag.LlmHandler(conn, FakeLlm({'invoice_number': 'R-3'}))])
    with caplog.at_level(logging.INFO, logger='gaja.tag'):
        results = tag.tag_documents(conn, pipeline)
    # progress: one line per LLM request, with the position in the run
    total = len(dmsdb.list_documents(conn, review='new', limit=None))
    assert [m for m in caplog.messages if 'Hetzner-2026-01' in m] == [
        f'[{i}/{total}] llm metadata: in/Hetzner-2026-01.pdf'
        for i, d in enumerate(dmsdb.list_documents(conn, review='new', limit=None), 1)
        if d.path == 'in/Hetzner-2026-01.pdf'
    ]
    assert [r.context.document.path for r in results] == ['archiv/HETZNER/r.pdf', 'in/Hetzner-2026-01.pdf']
    doc = dmsdb.find_document(conn, 'in/Hetzner-2026-01.pdf')
    assert doc and _values(doc) == {'vendor': 'Hetzner', 'invoice_number': 'R-3'}


def test_ollama_client(monkeypatch: pytest.MonkeyPatch) -> None:
    sent: dict[str, Any] = {}

    class Response:
        def raise_for_status(self) -> None: ...

        def json(self) -> dict[str, Any]:
            return {'message': {'content': '{"vendor": "X"}'}}

    def post(url: str, json: dict[str, Any], timeout: float) -> Response:
        sent.update(url=url, body=json)
        return Response()

    monkeypatch.setattr(requests, 'post', post)
    client = tag.OllamaClient('http://ollama:11434/', 'gemma4:latest')
    assert client('sys', 'prompt', {'type': 'object'}) == {'vendor': 'X'}
    assert sent['url'] == 'http://ollama:11434/api/chat'
    assert sent['body']['model'] == 'gemma4:latest' and sent['body']['format'] == {'type': 'object'}
    assert sent['body']['stream'] is False

    def down(*args: object, **kw: object) -> None:
        raise requests.ConnectionError('refused')

    monkeypatch.setattr(requests, 'post', down)
    with pytest.raises(tag.LlmError, match='refused'):
        client('sys', 'prompt', {})


def test_ollama_client_log(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    class Response:
        def raise_for_status(self) -> None: ...

        def json(self) -> dict[str, Any]:
            return {'message': {'content': '{"vendor": "X"}'}, 'total_duration': 1}

    monkeypatch.setattr(requests, 'post', lambda *args, **kw: Response())
    log = tmp_path / 'llm' / 'log.jsonl'
    client = tag.OllamaClient('http://ollama:11434', 'gemma4:latest', log_file=log)
    client('sys', 'prompt', {'type': 'object'})

    def down(*args: object, **kw: object) -> None:
        raise requests.ConnectionError('refused')

    monkeypatch.setattr(requests, 'post', down)
    with pytest.raises(tag.LlmError):
        client('sys', 'prompt', {})
    ok, failed = [json.loads(line) for line in log.read_text().splitlines()]
    assert ok['url'] == 'http://ollama:11434/api/chat' and ok['request']['messages'][1]['content'] == 'prompt'
    assert ok['response']['message']['content'] == '{"vendor": "X"}' and 'error' not in ok
    assert ok['seconds'] >= 0 and ok['at']
    assert failed['error'] == 'refused' and 'response' not in failed


def test_llm_classify(conn: sqlite3.Connection) -> None:
    doc = _with_text(conn, 'in/other.pdf', 'Kontoauszug 11/2026')

    def classify(answer: object) -> tuple[TagContext, FakeLlm]:
        llm = FakeLlm(answer)
        return tag.LlmClassifyHandler(conn, llm)(TagContext.of(doc), lambda c: c), llm

    ctx, llm = classify({'type': 'bank_statement', 'confidence': 'high'})
    assert ctx.type == 'bank_statement' and ctx.log == ['type=bank_statement (llm)']
    system, prompt, schema = llm.calls[0]
    assert '- invoice: Eingangsrechnung (Erhaltene Rechnung' in system and prompt.endswith('Kontoauszug 11/2026')
    assert schema['properties']['type']['enum'][-1] is None and 'bank_statement' in schema['properties']['type']['enum']
    ctx, _ = classify({'type': 'letter', 'confidence': 'low'})
    assert ctx.type is None and ctx.log == ["[llm] dropped type='letter': confidence low"]
    ctx, _ = classify({'type': 'nope', 'confidence': 'high'})
    assert ctx.type is None and ctx.log == ["[llm] dropped type='nope': unknown document type"]
    ctx, _ = classify({'type': None, 'confidence': 'high'})
    assert ctx.type is None and ctx.log == []
    ctx, _ = classify(ValueError('bad json'))
    assert ctx.type is None and ctx.log == ['[llm] no answer: bad json']


def test_llm_classify_skips_and_chain(conn: sqlite3.Connection) -> None:
    _with_text(conn, 'in/Hetzner-2026-01.pdf', 'Rechnung')
    _with_text(conn, 'in/other.pdf', 'Rechnung R-9')
    classify = FakeLlm({'type': 'invoice', 'confidence': 'high'})
    metadata = FakeLlm({'vendor': 'Acme', 'invoice_number': 'null'})  # "null" as text is no value
    pipeline = Pipeline(
        [RuleHandler(RULES[:1]), tag.LlmClassifyHandler(conn, classify), tag.LlmHandler(conn, metadata)]
    )
    results = {r.context.document.path: r for r in tag.tag_documents(conn, pipeline, dry_run=True)}
    # the rule's type wins (not asked); no text: not asked; the classified type gets its metadata
    assert len(classify.calls) == 1 and classify.calls[0][1].startswith('File: in/other.pdf')
    other = results['in/other.pdf'].context
    assert (other.type, _values(other)) == ('invoice', {'vendor': 'Acme'})
    assert results['in/Hetzner-2026-01.pdf'].context.log[0] == 'type=invoice (rule Hetzner)'


def test_llm_classify_owner(conn: sqlite3.Connection) -> None:
    doc = _with_text(conn, 'in/other.pdf', 'Rechnung')
    for owner, expected in (('', 'from a private archive'), ('  Muster GmbH ', 'belongs to: Muster GmbH. ')):
        llm = FakeLlm({'type': None, 'confidence': 'low'})
        tag.LlmClassifyHandler(conn, llm, owner=owner)(TagContext.of(doc), lambda c: c)
        assert expected in llm.calls[0][0]


def test_llm_metadata_owner(conn: sqlite3.Connection) -> None:
    doc = _with_text(conn, 'in/other.pdf', 'Rechnung')
    typed = doc.model_copy(update={'type': 'invoice'})
    for owner, expected in (('', False), ('Muster GmbH', True)):
        llm = FakeLlm({})
        tag.LlmHandler(conn, llm, owner=owner)(TagContext.of(typed), lambda c: c)
        assert ('from the archive of: Muster GmbH.' in llm.calls[0][0]) is expected


def test_tagging_record(conn: sqlite3.Connection) -> None:
    _with_text(conn, 'in/other.pdf', 'Rechnung')
    classify = FakeLlm({'type': 'invoice', 'confidence': 'high'})
    metadata = FakeLlm({'vendor': 'Acme', 'currency': 'XYZ'})
    rules = [Rule(name='Inbox', path='in/other.pdf', tags=['inbox'])]
    pipeline = Pipeline(
        [
            RuleHandler(rules),
            tag.LlmClassifyHandler(conn, classify, name='llm m'),
            tag.LlmHandler(conn, metadata, name='llm m'),
        ]
    )
    assert len(tag.tag_documents(conn, pipeline, dry_run=True)) == 1
    doc = dmsdb.find_document(conn, 'in/other.pdf')
    assert doc and 'tagging' not in (doc.metadata or {})  # dry run: nothing stored

    tag.tag_documents(conn, pipeline)
    doc = dmsdb.find_document(conn, 'in/other.pdf')
    assert doc and doc.metadata
    record = doc.metadata['tagging']
    assert record.pop('at')
    assert record == {
        'fields': {'type': {'by': 'llm m', 'value': 'invoice'}, 'vendor': {'by': 'llm m', 'value': 'Acme'}},
        'tags': {'inbox': 'rule Inbox'},
        'steps': {'classify': 'llm m', 'metadata': 'llm m'},
        'notes': ["[llm m] dropped currency='XYZ': 'XYZ' is not one of ['EUR', 'CHF', 'USD']"],
    }
    # the same answers again: nothing new, the record stays (not even its time)
    assert [r.context.document.path for r in tag.tag_documents(conn, pipeline)] == ['in/other.pdf']
    assert dmsdb.find_document(conn, 'in/other.pdf').updated_at == doc.updated_at  # type: ignore[union-attr]
    # a later value adds to the record, the notes are the last run's
    metadata.answer = {'invoice_number': 'R-1'}
    tag.tag_documents(conn, pipeline)
    doc = dmsdb.find_document(conn, 'in/other.pdf')
    assert doc and doc.metadata
    record = doc.metadata['tagging']
    assert set(record['fields']) == {'type', 'vendor', 'invoice_number'} and 'notes' not in record
    # the key is reserved: a type can't define it
    with pytest.raises(dmsdb.Invalid, match='reserved'):
        dmsdb.check_schema({'type': 'object', 'properties': {'tagging': {'type': 'string'}}})
