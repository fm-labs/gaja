"""Gaja server: one FastAPI app that serves the DMS API and the web UI.

    /api/v1/…   the documents of gaja.db, their files, types, views and stats -> gaja.dms_routes
    /…          the web UI: the built React app from ui/dist/ (mounted last)

CORS is open to all origins (Access-Control-Allow-Origin: *), so the API can also be called from pages served
elsewhere. There is no authentication: keep the server on localhost.

Run with:

    uv run gaja-server [--db data/gaja.db] [--cache data/gaja/.cache] [--views data/gaja/views.json]
                       [--rules data/gaja/tag-rules.json]
                       [--ui-dir ui/dist] [--ingest-dir ~/Documents …] [--host 127.0.0.1] [--port 8088]

Defaults can also be set with the environment variables GAJA_DMS_DB (written by the ``gaja-ingest`` CLI),
GAJA_DMS_CACHE, GAJA_DMS_VIEWS, GAJA_DMS_RULES (the tag rules of ``gaja-tag``; views and rules are edited on the
settings page), GAJA_UI_DIR, GAJA_INGEST_DIRS (the folders the UI can index, see ``gaja.ingest_job``), HOST and PORT.
The UI is built with ``pnpm --dir ui build``.
"""

import argparse
import os
from pathlib import Path
from typing import Any

import uvicorn
from fastapi import FastAPI, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import PlainTextResponse
from fastapi.staticfiles import StaticFiles
from starlette.types import Receive, Scope, Send

from gaja import dms_routes, dmsdb, ingest_job, storage, tag, views

ROOT_DIR = Path(__file__).resolve().parents[2]
UI_DIR = Path(os.getenv("GAJA_UI_DIR", ROOT_DIR / "ui" / "dist"))
DEFAULT_HOST = os.getenv("HOST", "127.0.0.1")
DEFAULT_PORT = int(os.getenv("PORT", "8088"))


app = FastAPI(
    title="Gaja",
    description="Gaja document management: documents, texts, types, views and data quality (/api/v1)",
)
dms_routes.install(app)
app.state.ui_dir = UI_DIR

# CORS: allow any origin for now (no cookies/credentials are used). Tighten allow_origins before
# exposing the server beyond localhost.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Location", "Content-Disposition"],
)

# ------------------------------------------------------------------ web UI


class UiStaticFiles(StaticFiles):
    """The built UI: Vite's content-hashed `assets/` are cached for good, everything else (index.html) revalidated."""

    def file_response(self, full_path: Any, stat_result: Any, scope: Scope, status_code: int = 200) -> Response:
        response = super().file_response(full_path, stat_result, scope, status_code)
        immutable = scope["path"].startswith("/assets/")
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable" if immutable else "no-cache"
        return response


class UiApp:
    """Serves the UI from `app.state.ui_dir`, looked up per request so `--ui-dir` (and tests) can change it."""

    def __init__(self) -> None:
        self._files: dict[Path, UiStaticFiles] = {}

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        ui_dir = Path(scope["app"].state.ui_dir)
        if not (ui_dir / "index.html").is_file():
            response = PlainTextResponse(f"UI not built: {ui_dir} (run `pnpm --dir ui build`)", status_code=404)
            await response(scope, receive, send)
            return
        if ui_dir not in self._files:
            self._files[ui_dir] = UiStaticFiles(directory=ui_dir, html=True)
        await self._files[ui_dir](scope, receive, send)


# Last: a mount at / catches every path not matched before (/api, /docs, /openapi.json).
# Hash routes (/#/documents/12) need no index.html fallback for deep links.
app.mount("/", UiApp(), name="ui")


# ------------------------------------------------------------------ CLI


def main() -> None:
    parser = argparse.ArgumentParser(description="Serve the Gaja API and web UI.")
    parser.add_argument("--db", type=Path, default=dmsdb.DB_FILE, help=f"database (default: {dmsdb.DB_FILE})")
    parser.add_argument(
        "--cache", type=Path, default=storage.CACHE_DIR, help=f"texts / thumbnails (default: {storage.CACHE_DIR})"
    )
    parser.add_argument(
        "--views", type=Path, default=views.VIEWS_FILE, help=f"views file (default: {views.VIEWS_FILE})"
    )
    parser.add_argument(
        "--rules", type=Path, default=tag.RULES_FILE, help=f"tag rules file (default: {tag.RULES_FILE})"
    )
    parser.add_argument("--ui-dir", type=Path, default=UI_DIR, help=f"built web UI (default: {UI_DIR})")
    parser.add_argument(
        "--ingest-dir",
        type=Path,
        action="append",
        dest="ingest_dirs",
        help="folder the UI can index (repeatable; default: GAJA_INGEST_DIRS)",
    )
    parser.add_argument("--host", default=DEFAULT_HOST, help=f"(default: {DEFAULT_HOST})")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help=f"(default: {DEFAULT_PORT})")
    args = parser.parse_args()

    app.state.dms_db_file = args.db
    app.state.dms_cache_dir = args.cache
    app.state.dms_views_file = args.views
    app.state.dms_rules_file = args.rules
    app.state.ui_dir = args.ui_dir
    app.state.ingest_dirs = args.ingest_dirs or ingest_job.INGEST_DIRS
    uvicorn.run(app, host=args.host, port=args.port)


if __name__ == "__main__":
    main()
