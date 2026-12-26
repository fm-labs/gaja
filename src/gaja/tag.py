"""Enhance the metadata of documents automatically: type, tags and metadata values proposed by a chain of handlers.

The handlers work like middleware: :class:`Pipeline` passes a :class:`TagContext` (the stored document and the
values proposed so far) from one handler to the next; each handler can add values, then calls ``next``. A handler
only fills what is missing (:meth:`TagContext.set_type`, :meth:`TagContext.set_value`, :meth:`TagContext.add_tags`):
a value the document has, or that an earlier handler set, is kept, so running it again changes nothing.

    RuleHandler   rules from a JSON file, matching glob patterns on the document's path or dir (case-insensitive):

        {"rules": [
            {"name": "Hetzner", "path": "*hetzner*", "type": "invoice", "metadata": {"vendor": "Hetzner"},
             "tags": ["hosting"]},
            {"name": "Bank", "dir": ["*/bank/*", "*/bank"], "type": "bank_statement"}
        ]}

        ``path`` / ``dir``: a pattern or a list of them (one must match); with both, both must match. Every matching
        rule applies, in order (an earlier rule's value wins).

    LlmClassifyHandler  asks a local LLM (Ollama, see below) for the type of a document without one: one of the
        types in the db by their name and description, or none if none fits. A separate step (``--llm-classify``),
        after the rules (a rule's type wins), before the metadata.

    LlmHandler    asks a local LLM (Ollama, ``/api/chat`` with the type's JSON schema as ``format``) for the metadata;
        fills the values still missing, from the document's extracted text. It needs a type with a schema (set by
        the document or an earlier handler) and a text, otherwise it does nothing; values that don't pass the schema
        are dropped.

:func:`tag_documents` runs the pipeline over the documents (by default those with review status 'new': the ones the
user hasn't checked) and stores the proposed values; the metadata values are checked against the type's schema as in
a bulk change (only the given values, not the required properties). With them it stores the tagging record in the
metadata (``metadata.tagging``, :func:`tagging_record`): which value was set by which source, the LLM steps that ran
and the notes of the last run:

    {"at": "2026-12-10T09:30:00Z",
     "fields": {"type": {"by": "llm gemma4:latest", "value": "invoice"}, "vendor": {"by": "rule Hetzner", ...}},
     "tags": {"hosting": "rule Hetzner"},
     "steps": {"classify": "llm gemma4:latest", "metadata": "llm gemma4:latest"},
     "notes": ["[llm gemma4:latest] dropped currency='XYZ': ..."]}

The CLI:

    uv run gaja-tag --dry-run         # show what would change
    uv run gaja-tag                   # store it (review status 'new' only)
    uv run gaja-tag --all             # also the checked and done documents
    uv run gaja-tag --llm --dry-run   # rules, then the LLM (Ollama at localhost:11434, model gemma4:latest)
    uv run gaja-tag --llm-classify --llm --dry-run   # rules, the LLM's type if still none, then the LLM's metadata
"""

import argparse
import fnmatch
import json
import logging
import os
import sqlite3
import sys
import time
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol

import pydantic
import requests
from tqdm import tqdm
from tqdm.contrib.logging import logging_redirect_tqdm

from gaja import dmsdb
from gaja.documents import Document, DocumentType, ReviewStatus

RULES_FILE = Path(os.environ.get("GAJA_DMS_RULES", "./data/gaja/tag-rules.json"))
OLLAMA_URL = os.environ.get("GAJA_DMS_OLLAMA_URL", "http://localhost:11434")
LLM_MODEL = os.environ.get("GAJA_DMS_LLM_MODEL", "gemma4:latest")
# who the archive belongs to (names, company), for the LLM to tell received from issued documents
OWNER = os.environ.get("GAJA_DMS_OWNER", "")
# every LLM request and response, one JSON object per line (appended)
LLM_LOG = Path(os.environ.get("GAJA_DMS_LLM_LOG", "./data/gaja/llm-log.jsonl"))

logger = logging.getLogger(__name__)


@dataclass
class TagContext:
    """A document passed through the pipeline: the stored ``document`` and the ``type`` / ``metadata`` / ``tags`` it
    will have; ``log`` lists what was set by which source (``'type=invoice (rule Hetzner)'``) and the notes. For the
    tagging record: ``sources`` (the source of each value set, ``type`` too), ``tag_sources``, ``steps`` (the LLM steps
    that asked the model, by step) and ``notes``. ``position``: where the document is in the run (``'3/120'``), for
    the progress log."""

    document: Document
    type: str | None = None
    metadata: dict[str, Any] = field(default_factory=dict)
    tags: list[str] = field(default_factory=list)
    log: list[str] = field(default_factory=list)
    sources: dict[str, str] = field(default_factory=dict)
    tag_sources: dict[str, str] = field(default_factory=dict)
    steps: dict[str, str] = field(default_factory=dict)
    notes: list[str] = field(default_factory=list)
    position: str = ""

    @classmethod
    def of(cls, doc: Document, position: str = "") -> TagContext:
        return cls(doc, doc.type, dict(doc.metadata or {}), list(doc.tags), position=position)

    def set_type(self, type: str, source: str) -> None:
        """Set the type if there is none."""
        if self.type is None:
            self.type = type
            self.sources["type"] = source
            self.log.append(f"type={type} ({source})")

    def set_value(self, key: str, value: Any, source: str) -> None:
        """Set a metadata value if it isn't filled."""
        if self.metadata.get(key) in (None, "", []):
            self.metadata[key] = value
            self.sources[key] = source
            self.log.append(f"{key}={value!r} ({source})")

    def add_tags(self, tags: Sequence[str], source: str) -> None:
        added = [t for t in dmsdb.normalize_tags(list(tags)) if t not in self.tags]
        if added:
            self.tags += added
            self.tag_sources.update(dict.fromkeys(added, source))
            self.log.append(f"+{', '.join(added)} ({source})")

    def note(self, source: str, message: str) -> None:
        """Something a handler didn't set (e.g. a dropped value): logged and kept in the tagging record."""
        line = f"[{source}] {message}"
        self.notes.append(line)
        self.log.append(line)

    def changes(self) -> dict[str, Any]:
        """What differs from the stored document: ``type``, ``metadata`` (the changed values), ``add_tags``."""
        doc = self.document
        changes: dict[str, Any] = {}
        if self.type != doc.type:
            changes["type"] = self.type
        stored = doc.metadata or {}
        metadata = {k: v for k, v in self.metadata.items() if stored.get(k) != v}
        if metadata:
            changes["metadata"] = metadata
        added = [t for t in self.tags if t not in doc.tags]
        if added:
            changes["add_tags"] = added
        return changes


Next = Callable[[TagContext], TagContext]


class Handler(Protocol):
    """Adds values to ``ctx``, then returns ``next(ctx)`` (or ``ctx`` to stop the chain)."""

    def __call__(self, ctx: TagContext, next: Next) -> TagContext: ...


class Pipeline:
    """The handlers in order; calling it passes a context through all of them."""

    def __init__(self, handlers: Sequence[Handler]) -> None:
        self.handlers = list(handlers)

    def __call__(self, ctx: TagContext) -> TagContext:
        def step(i: int) -> Next:
            if i == len(self.handlers):
                return lambda c: c
            return lambda c: self.handlers[i](c, step(i + 1))

        return step(0)(ctx)

    def enhance(self, doc: Document, position: str = "") -> TagContext:
        return self(TagContext.of(doc, position))


# ------------------------------------------------------------------ rules


class Rule(pydantic.BaseModel):
    model_config = pydantic.ConfigDict(extra="forbid")

    name: str
    path: str | list[str] | None = None  # glob pattern(s) on documents.path
    dir: str | list[str] | None = None  # glob pattern(s) on documents.dir
    type: str | None = None
    metadata: dict[str, Any] = pydantic.Field(default_factory=dict)
    tags: list[str] = pydantic.Field(default_factory=list)

    @pydantic.model_validator(mode="after")
    def _has_pattern(self) -> Rule:
        if self.path is None and self.dir is None:
            raise ValueError("a rule needs a path or dir pattern")
        return self

    def matches(self, doc: Document) -> bool:
        return all(
            _glob(value, patterns) for value, patterns in ((doc.path, self.path), (doc.dir, self.dir)) if patterns
        )


def _glob(value: str, patterns: str | list[str]) -> bool:
    """Case-insensitive glob match; ``*`` also matches ``/``."""
    return any(
        fnmatch.fnmatchcase(value.lower(), p.lower()) for p in ([patterns] if isinstance(patterns, str) else patterns)
    )


class Rules(pydantic.BaseModel):
    model_config = pydantic.ConfigDict(extra="forbid")

    rules: list[Rule]


def load_rules(path: Path = RULES_FILE) -> list[Rule]:
    """The rules of a JSON file; raises ``ValueError`` (``pydantic.ValidationError``) if it isn't valid."""
    return Rules.model_validate_json(path.read_text()).rules


def check_rules(conn: sqlite3.Connection, rules: Sequence[Rule]) -> None:
    """Every rule's type exists; raises :class:`dmsdb.Invalid` with the message by rule name."""
    known = {t.key for t in dmsdb.list_types(conn)}
    errors = {r.name: f"unknown document type: {r.type}" for r in rules if r.type and r.type not in known}
    if errors:
        raise dmsdb.Invalid(errors)


class RuleHandler:
    """Applies every matching rule."""

    def __init__(self, rules: Sequence[Rule]) -> None:
        self.rules = list(rules)

    def __call__(self, ctx: TagContext, next: Next) -> TagContext:
        for rule in self.rules:
            if rule.matches(ctx.document):
                source = f"rule {rule.name}"
                if rule.type:
                    ctx.set_type(rule.type, source)
                for key, value in rule.metadata.items():
                    ctx.set_value(key, value, source)
                ctx.add_tags(rule.tags, source)
        return next(ctx)


# ------------------------------------------------------------------ llm


class LlmError(Exception):
    """The LLM can't be reached (or answers with an HTTP error): stops the run, every document would fail."""


Complete = Callable[[str, str, dict[str, Any]], Any]  # (system, prompt, JSON schema) -> the answer, parsed


class OllamaClient:
    """Chat completion with a local Ollama: the answer is JSON of the given schema (structured output). With
    ``log_file`` every request is appended to it as a JSON line: ``at``, ``url``, ``seconds``, the ``request`` body
    and Ollama's ``response`` (the answer in ``message.content``, the timings) or the ``error``."""

    def __init__(
        self, url: str = OLLAMA_URL, model: str = LLM_MODEL, *, timeout: float = 300, log_file: Path | None = None
    ) -> None:
        self.url = url.rstrip("/")
        self.model = model
        self.timeout = timeout
        self.log_file = log_file

    def __call__(self, system: str, prompt: str, schema: dict[str, Any]) -> Any:
        body: dict[str, Any] = {
            "model": self.model,
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": prompt}],
            "format": schema,
            "stream": False,
            "think": False,  # no reasoning phase: much faster, and extraction doesn't need it
            "options": {"temperature": 0},
        }
        entry: dict[str, Any] = {"at": dmsdb.now(), "url": f"{self.url}/api/chat", "request": body}
        start = time.monotonic()
        try:
            res = requests.post(f"{self.url}/api/chat", json=body, timeout=self.timeout)
            entry["response"] = _json_or_text(res)
            res.raise_for_status()
            # a malformed answer is the document's problem (ValueError), not the run's
            return json.loads(res.json()["message"]["content"])
        except requests.RequestException as exc:
            entry["error"] = str(exc)
            raise LlmError(f"ollama {self.url} ({self.model}): {exc}") from exc
        except (ValueError, KeyError, TypeError) as exc:
            entry["error"] = str(exc)
            raise
        finally:
            entry["seconds"] = round(time.monotonic() - start, 3)
            self._log(entry)

    def _log(self, entry: dict[str, Any]) -> None:
        if not self.log_file:
            return
        self.log_file.parent.mkdir(parents=True, exist_ok=True)
        with self.log_file.open("a", encoding="utf-8") as f:
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")


def _json_or_text(res: requests.Response) -> Any:
    try:
        return res.json()
    except ValueError:
        return res.text


# JSON schema formats a structured output understands; others (the UI's 'textarea') are left out
LLM_FORMATS = {"date", "date-time", "time"}

# a schema property's hint for the LLM only (the UI shows 'description' as placeholder), e.g.
# "paid_on": {"type": "string", "title": "Bezahlt am", "x-llm-hint": "never on the invoice: always null"}
LLM_HINT = "x-llm-hint"


class _LlmStep:
    """What the LLM handlers share: the document types, the document's text (the longest extracted one, at most
    ``max_chars``), the ``owner`` (names, company: who the archive belongs to) and the request."""

    def __init__(
        self,
        conn: sqlite3.Connection,
        complete: Complete,
        *,
        name: str = "llm",
        max_chars: int = 12000,
        owner: str = OWNER,
    ):
        self.conn = conn
        self.complete = complete
        self.source = name
        self.max_chars = max_chars
        self.owner = owner.strip()
        self._types: dict[str, DocumentType | None] = {}

    def _type(self, key: str) -> DocumentType | None:
        if key not in self._types:
            self._types[key] = dmsdb.find_type(self.conn, key)
        return self._types[key]

    def _text(self, doc: Document) -> str:
        assert doc.id is not None
        texts = [t.strip() for t in dmsdb.get_texts(self.conn, doc.id).values()]
        return max(texts, key=len, default="")[: self.max_chars]

    def _ask(self, ctx: TagContext, step: str, system: str, text: str, schema: dict[str, Any]) -> dict[str, Any] | None:
        """The answer object, or None (noted) if the model's answer isn't one; records the ``step`` as run."""
        prompt = f"File: {ctx.document.path}\n\nText of the document:\n{text}"
        ctx.steps[step] = self.source
        logger.info("[%s] %s %s: %s", ctx.position or "-", self.source, step, ctx.document.path)
        try:
            answer = self.complete(system, prompt, schema)
        except (ValueError, KeyError, TypeError) as exc:
            ctx.note(self.source, f"no answer: {exc}")
            return None
        if not isinstance(answer, dict):
            ctx.note(self.source, "no answer: not an object")
            return None
        return answer


class LlmClassifyHandler(_LlmStep):
    """Asks the LLM for the type of a document without one, from its text: one of the types in the db (key, name,
    description), or none if no type fits. The model also rates its confidence; only a 'high' one is taken (asked for
    a key alone, it picks the nearest type even for a shopping list). ``owner`` (names, company: who the archive
    belongs to) tells received from issued documents, e.g. an Eingangsrechnung from an Ausgangsrechnung."""

    def __init__(
        self,
        conn: sqlite3.Connection,
        complete: Complete,
        *,
        name: str = "llm",
        max_chars: int = 4000,
        owner: str = OWNER,
    ):
        super().__init__(conn, complete, name=name, max_chars=max_chars, owner=owner)
        self._all: list[DocumentType] | None = None

    def __call__(self, ctx: TagContext, next: Next) -> TagContext:
        if ctx.type is not None:
            return next(ctx)
        if self._all is None:
            self._all = dmsdb.list_types(self.conn)
        text = self._text(ctx.document)
        if not (self._all and text):
            return next(ctx)
        keys = [t.key for t in self._all]
        schema = {
            "type": "object",
            "properties": {
                "type": {"type": ["string", "null"], "enum": [*keys, None]},
                "confidence": {"type": "string", "enum": ["high", "low"]},
            },
            "required": ["type", "confidence"],
        }
        answer = self._ask(ctx, "classify", self._system(self._all, self.owner), text, schema) or {}
        key, confidence = answer.get("type"), answer.get("confidence")
        if key is None:
            pass
        elif key not in keys:
            ctx.note(self.source, f"dropped type={key!r}: unknown document type")
        elif confidence != "high":
            ctx.note(self.source, f"dropped type={key!r}: confidence {confidence}")
        else:
            ctx.set_type(key, self.source)
        return next(ctx)

    @staticmethod
    def _system(types: list[DocumentType], owner: str = "") -> str:
        listed = "\n".join(f"- {t.key}: {t.name}" + (f" ({t.description})" if t.description else "") for t in types)
        if owner:
            about = (
                f"The archive belongs to: {owner}. A document issued by the owner (the owner as sender or invoice "
                "issuer) is an outgoing one; a document addressed to the owner or issued by someone else was received."
            )
        else:
            about = (
                "The documents are from a private archive: the owner received most of them (an invoice is usually a "
                "received one); a document the owner issued shows the owner as sender."
            )
        return (
            "You classify a document by its text and file name. The document types (key: name, description; "
            f"German):\n{listed}\n{about}\n"
            'Answer with a JSON object {"type": <key>, "confidence": "high" | "low"}: the key of the type that fits '
            'the document; null if it is none of these types (e.g. notes, a list). "high" only if the text clearly '
            "shows the type."
        )


class LlmHandler(_LlmStep):
    """Asks the LLM for the missing metadata values of the document's type, from its extracted text. With an
    ``owner``, the model knows which party of the document is the owner (not the vendor of a received invoice)."""

    def __call__(self, ctx: TagContext, next: Next) -> TagContext:
        doc_type = self._type(ctx.type) if ctx.type else None
        properties = ((doc_type.metadata_schema or {}).get("properties") or {}) if doc_type else {}
        missing = {k: p for k, p in properties.items() if ctx.metadata.get(k) in (None, "", [])}
        text = self._text(ctx.document)
        if not (doc_type and missing and text):
            return next(ctx)
        schema = self._schema(properties)  # all of them: asked for one alone, the model makes it up
        answer = self._ask(ctx, "metadata", self._system(doc_type, schema, self.owner), text, schema)
        if answer is None:
            return next(ctx)
        for key, value in answer.items():
            if key not in missing or value in (None, "", [], "null"):  # the model writes "null" as text, too
                continue
            try:
                dmsdb.validate_metadata(doc_type, {key: value}, required=False)
            except dmsdb.Invalid as exc:
                ctx.note(self.source, f"dropped {key}={value!r}: {exc.errors.get(key, exc)}")
                continue
            ctx.set_value(key, value, self.source)
        return next(ctx)

    @staticmethod
    def _schema(properties: dict[str, Any]) -> dict[str, Any]:
        """An object schema of the properties, each one nullable: without a way to say "not stated" the model makes
        up a value (a date, a flag). A property's ``x-llm-hint`` (see :data:`LLM_HINT`) becomes its description."""
        props = {}
        for key, prop in properties.items():
            hint = prop.get(LLM_HINT)
            prop = {k: v for k, v in prop.items() if not k.startswith("x-")}
            if hint:
                prop["description"] = f"{prop['description']}; {hint}" if prop.get("description") else hint
            if prop.get("format") not in LLM_FORMATS:
                prop.pop("format", None)
            if "type" in prop:
                prop["type"] = [prop["type"], "null"]
            if "enum" in prop:
                prop["enum"] = [*prop["enum"], None]
            props[key] = prop
        return {"type": "object", "properties": props, "required": list(props)}

    @staticmethod
    def _system(doc_type: DocumentType, schema: dict[str, Any], owner: str = "") -> str:
        # the format only constrains the output: the model sees the schema (the titles) only in the prompt
        about = f" ({doc_type.description})" if doc_type.description else ""
        whose = (
            f"The document is from the archive of: {owner}. Tell the owner from the other party: a property "
            "naming the other party (e.g. the vendor of a received invoice, the customer of an issued one) is never "
            "the owner.\n"
            if owner
            else ""
        )
        return (
            f'You extract metadata from a document of the type "{doc_type.name}"{about}. '
            "Answer with a JSON object of this schema; the property titles (German) say what each value is:\n"
            f"{json.dumps(schema, ensure_ascii=False)}\n{whose}"
            "Fill every property the document states; null if the document does not state it (never guess). "
            "Dates as YYYY-MM-DD, amounts as numbers without currency symbol, percentages as numbers (19 for 19%)."
        )


# ------------------------------------------------------------------ run

TAGGING = dmsdb.TAGGING


def tagging_record(ctx: TagContext) -> dict[str, Any] | None:
    """The document's tagging record (``metadata.tagging``) updated with this run, or None if it doesn't change: the
    values set (by field, with the source and the value as set: the UI shows whether the user changed it since), the
    tags added, the LLM steps that ran (by step) and the notes of this run (they replace the earlier ones). ``at``:
    when it last changed."""
    old = (ctx.document.metadata or {}).get(TAGGING) or {}
    fields = {
        k: {"by": source, "value": ctx.type if k == "type" else ctx.metadata.get(k)}
        for k, source in ctx.sources.items()
    }
    record = {
        "fields": {**old.get("fields", {}), **fields},
        "tags": {**old.get("tags", {}), **ctx.tag_sources},
        "steps": {**old.get("steps", {}), **ctx.steps},
        "notes": ctx.notes,
    }
    record = {k: v for k, v in record.items() if v}
    if record == {k: v for k, v in old.items() if k != "at"}:
        return None
    return {"at": dmsdb.now(), **record} if record else None


@dataclass
class TagResult:
    context: TagContext
    changes: dict[str, Any]
    error: str | None = None  # the values don't pass the type's schema; nothing stored


def tag_documents(
    conn: sqlite3.Connection,
    pipeline: Pipeline,
    *,
    review: ReviewStatus | None = "new",
    dry_run: bool = False,
    progress: bool = False,
) -> list[TagResult]:
    """Run the pipeline over the documents of that review status (None: all) and store the changes (unless
    ``dry_run``); the review status stays; ``progress``: show a progress bar (stderr). Returns the documents with
    changes, an error or a note of a handler (in ``context.log``, e.g. the LLM's dropped values)."""
    results: list[TagResult] = []
    docs = dmsdb.list_documents(conn, review=review, limit=None)
    for i, doc in enumerate(tqdm(docs, unit="doc", disable=not progress), 1):
        ctx = pipeline.enhance(doc, f"{i}/{len(docs)}")
        record = tagging_record(ctx)
        if record:
            ctx.metadata[TAGGING] = record
        changes = ctx.changes()
        if not changes and not ctx.log:
            continue
        result = TagResult(ctx, changes)
        assert doc.id is not None
        try:
            if changes and dry_run:
                # the same check as the update, without writing
                doc_type = dmsdb.find_type(conn, ctx.type) if ctx.type else None
                dmsdb.validate_metadata(doc_type, changes.get("metadata", {}), required=False)
            elif changes:
                dmsdb.update_documents(
                    conn,
                    [doc.id],
                    changes.get("metadata"),
                    type=ctx.type,
                    add_tags=changes.get("add_tags", ()),
                )
        except dmsdb.Invalid as exc:
            result.error = str(exc)
        results.append(result)
    return results


def main() -> None:
    parser = argparse.ArgumentParser(description="Fill in the type, tags and metadata of documents by rules (and LLM)")
    parser.add_argument("--db", type=Path, default=dmsdb.DB_FILE, help=f"database file (default: {dmsdb.DB_FILE})")
    parser.add_argument("--rules", type=Path, default=RULES_FILE, help=f"rules file (default: {RULES_FILE})")
    parser.add_argument("--all", action="store_true", help="all documents, not only those of review status 'new'")
    parser.add_argument("--dry-run", action="store_true", help="show the changes without storing them")
    parser.add_argument(
        "--llm-classify", action="store_true", help="after the rules, ask the LLM for the type of untyped documents"
    )
    parser.add_argument("--llm", action="store_true", help="after the rules, ask the LLM for missing metadata values")
    parser.add_argument("--llm-model", default=LLM_MODEL, help=f"Ollama model (default: {LLM_MODEL})")
    parser.add_argument("--llm-url", default=OLLAMA_URL, help=f"Ollama URL (default: {OLLAMA_URL})")
    parser.add_argument(
        "--llm-log",
        type=Path,
        default=LLM_LOG,
        help=f"file the LLM requests and responses are appended to, as JSON lines ('': none; default: {LLM_LOG})",
    )
    parser.add_argument(
        "--owner",
        default=OWNER,
        help="who the archive belongs to (names, company), for the LLM (default: env GAJA_DMS_OWNER)",
    )
    args = parser.parse_args()
    # progress of the LLM steps (the document asked about) on stderr
    logging.basicConfig(level=logging.INFO, format="%(message)s", stream=sys.stderr)
    try:
        rules = load_rules(args.rules)
    except (OSError, ValueError) as exc:
        sys.exit(f"error: {args.rules}: {exc}")
    try:
        conn = dmsdb.connect(args.db, create=False)
    except dmsdb.DbError as exc:
        sys.exit(f"error: {exc}")
    handlers: list[Handler] = [RuleHandler(rules)]
    log_file = args.llm_log if str(args.llm_log) not in ("", ".") else None
    client = OllamaClient(args.llm_url, args.llm_model, log_file=log_file)
    source = f"llm {args.llm_model}"
    if args.llm_classify:
        handlers.append(LlmClassifyHandler(conn, client, name=source, owner=args.owner))
    if args.llm:
        handlers.append(LlmHandler(conn, client, name=source, owner=args.owner))
    try:
        check_rules(conn, rules)
        with logging_redirect_tqdm():  # the LLM progress lines above the bar
            results = tag_documents(
                conn, Pipeline(handlers), review=None if args.all else "new", dry_run=args.dry_run, progress=True
            )
    except dmsdb.Invalid as exc:
        sys.exit(f"error: {args.rules}: {exc}")
    except LlmError as exc:
        sys.exit(f"error: {exc}")
    finally:
        conn.close()
    for r in results:
        print(r.context.document.path)
        for line in r.context.log:
            print(f"    {line}")
        if r.error:
            print(f"    [error] not stored: {r.error}")
    failed = sum(1 for r in results if r.error)
    changed = sum(1 for r in results if r.changes and not r.error)
    verb = "would change" if args.dry_run else "changed"
    print(f"{verb} {changed} document(s), {failed} error(s)", file=sys.stderr)
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
