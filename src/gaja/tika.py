"""
Apache Tika client: MIME type detection and text (Markdown)/metadata extraction of office documents.

Used by the ingest (gaja.ingest) for non-PDF files. Run on its own as a batch tool over a folder:

    python -m gaja.tika [root] [--only detect|extract]

Needs a Tika server, 4.x for the Markdown output (``docker run -p 9998:9998 apache/tika``), set ``TIKA_URL`` for
another address.
"""

import argparse
import csv
import json
import os
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import local
from urllib.parse import quote

import requests

TIKA_URL = os.environ.get("TIKA_URL", "http://localhost:9998")
WORKERS = 4

EXTENSIONS = {
    ".doc", ".docx", ".odt", ".rtf",
    ".xls", ".xlsx", ".ods",
    ".ppt", ".pptx", ".odp"
}

SOURCE = Path("./data/gaja/storage")
OUTPUT = Path("./data/.cache/extracted")
DETECTION_RESULTS = Path("./data/gaja/detection.results.csv")

thread_local = local()


def _session() -> requests.Session:
    """One HTTP session (keep-alive connection) per thread."""
    if not hasattr(thread_local, "session"):
        thread_local.session = requests.Session()
    return thread_local.session


def _content_disposition(name: str) -> str:
    """Content-Disposition with the file name: HTTP headers are latin-1, so an ASCII fallback (umlauts without their
    marks, e.g. 'Übersicht.docx' -> 'Ubersicht.docx', the extension is what the detection needs) plus the full name
    as UTF-8 (RFC 5987)."""
    ascii_name = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode("ascii")
    ascii_name = ascii_name.replace("\\", "_").replace('"', "_")
    return f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(name, safe='')}"


def _put(endpoint: str, path: Path, timeout: tuple[int, int], accept: str | None = None) -> requests.Response:
    headers = {
        "Content-Type": "application/octet-stream",
        # the file name helps the detection of text formats (csv, txt, …)
        "Content-Disposition": _content_disposition(path.name),
    }
    if accept:
        headers["Accept"] = accept
    with path.open("rb") as f:
        response = _session().put(f"{TIKA_URL}{endpoint}", data=f, timeout=timeout, headers=headers)
    response.raise_for_status()
    return response


def detect(path: Path) -> str:
    """The MIME type of the file."""
    return _put("/detect/stream", path, timeout=(5, 60)).text.strip()


def rmeta(path: Path) -> list[dict]:
    """Recursive extraction: the document and its embedded documents, each a dict of metadata and its text as Markdown
    (``tk:content``; headings, lists, tables, bold / italic)."""
    records = _put("/rmeta/md", path, timeout=(5, 120), accept="application/json").json()
    if not records:
        raise ValueError(f"Tika returned no content for {path}")
    return records


def extract_text(path: Path) -> tuple[str, dict, list[dict]]:
    """(text as Markdown, metadata of the main document, all records) of the file."""
    records = rmeta(path)
    main = records[0]
    content = main.get("X-TIKA:content") or main.get("tk:content") or ""
    metadata = {k: v for k, v in main.items() if k not in ("X-TIKA:content", "tk:content")}
    return content.strip(), metadata, records


# ------------------------------------------------------------------ batch tool


def _detect_row(path: Path) -> tuple[str, str, str]:
    try:
        return str(path), detect(path), ""
    except Exception as e:
        return str(path), "", str(e)


def _extract_to(path: Path, root: Path, output: Path) -> None:
    try:
        content, metadata, records = extract_text(path)

        target = output / path.relative_to(root)
        target.parent.mkdir(parents=True, exist_ok=True)

        # Extracted text
        Path(str(target) + ".md").write_text(content, encoding="utf-8")

        # Metadata only
        Path(str(target) + ".meta.json").write_text(
            json.dumps(metadata, indent=2, ensure_ascii=False),
            encoding="utf-8"
        )

        # Complete recursive extraction
        Path(str(target) + ".full.json").write_text(
            json.dumps(records, indent=2, ensure_ascii=False),
            encoding="utf-8"
        )

        print(f"OK: {path}")

    except Exception as e:
        print(f"ERROR: {path}: {e}")


def main_extract(root_dir: Path, output: Path = OUTPUT) -> None:
    files = (
        p for p in root_dir.rglob("*")
        if p.is_file() and p.suffix.lower() in EXTENSIONS
    )

    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        for _ in pool.map(lambda p: _extract_to(p, root_dir, output), files):
            pass


def main_detect(root_dir: Path, results: Path = DETECTION_RESULTS) -> None:
    files = (p for p in root_dir.rglob("*") if p.is_file())

    results.parent.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        with results.open("w", newline="", encoding="utf-8") as out:
            writer = csv.writer(out)
            writer.writerow(["path", "mime_type", "error"])

            for result in pool.map(_detect_row, files):
                writer.writerow(result)
                print(*result, sep="\t")


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Detect the MIME types and extract the office documents of a folder with Tika."
    )
    parser.add_argument("root", nargs="?", type=Path, default=SOURCE, help=f"folder to scan (default: {SOURCE})")
    parser.add_argument("--only", choices=["detect", "extract"], help="run only one of the steps")
    args = parser.parse_args()

    if args.only in (None, "detect"):
        main_detect(args.root)
    if args.only in (None, "extract"):
        main_extract(args.root)


if __name__ == "__main__":
    main()
