"""The ingest started from the web UI: the configured folders indexed in a background thread of the server, one
ingest at a time (see ``gaja.ingest``; the same as ``gaja-ingest <folder>`` for each of them).

Only the configured folders are indexed, never a path sent by a client: the server's ``--ingest-dir`` options, by
default from ``GAJA_INGEST_DIRS`` (folders separated by ``:``, on Windows ``;``). Without one the UI can't start an
ingest.

The status (running, files found / processed, the file being processed, the errors) is kept in memory: it is the
last ingest's since the server started.
"""

import os
import sqlite3
import threading
from datetime import UTC, datetime
from pathlib import Path

from pydantic import BaseModel

from gaja import dmsdb, ingest

INGEST_DIRS = [Path(p) for p in os.getenv("GAJA_INGEST_DIRS", "").split(os.pathsep) if p.strip()]

# the errors listed in the status (the first ones; error_count counts all)
MAX_ERRORS = 100


class AlreadyRunning(dmsdb.DbError):
    """An ingest is running."""


class NotConfigured(dmsdb.DbError):
    """No ingest folder is configured."""


class IngestError(BaseModel):
    path: str
    error: str


class IngestStatus(BaseModel):
    dirs: list[str]  # the configured folders
    running: bool
    started_at: datetime | None = None  # of the last ingest; None: none since the server started
    finished_at: datetime | None = None
    cancelled: bool = False  # cancel requested (it stops after the current file)
    files: int = 0  # supported files found (so far: the folders are searched one after the other)
    done: int = 0  # of them processed
    current: str | None = None  # the file being processed
    error_count: int = 0
    errors: list[IngestError] = []  # the first MAX_ERRORS of them
    failure: str | None = None  # the ingest itself failed (e.g. the database), not a single file


class IngestJob:
    """The server's ingest: started by :meth:`start`, one at a time."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._thread: threading.Thread | None = None
        self._progress = ingest.IngestProgress()
        self._started_at: datetime | None = None
        self._finished_at: datetime | None = None
        self._failure: str | None = None

    @property
    def running(self) -> bool:
        return self._thread is not None and self._thread.is_alive()

    def start(self, dirs: list[Path], db_file: Path, cache_dir: Path) -> None:
        """Index the folders in a background thread; AlreadyRunning while one runs."""
        if not dirs:
            raise NotConfigured("no ingest folder configured (GAJA_INGEST_DIRS / --ingest-dir)")
        with self._lock:
            if self.running:
                raise AlreadyRunning("an ingest is running")
            self._progress = ingest.IngestProgress()
            self._started_at, self._finished_at, self._failure = datetime.now(UTC), None, None
            self._thread = threading.Thread(
                target=self._run, args=(dirs, db_file, cache_dir, self._progress), name="gaja-ingest", daemon=True
            )
            self._thread.start()

    def cancel(self) -> None:
        """Stop the running ingest after the current file."""
        if self.running:
            self._progress.cancelled = True

    def wait(self, timeout: float | None = None) -> None:
        """Wait for the running ingest to finish (tests)."""
        if self._thread is not None:
            self._thread.join(timeout)

    def status(self, dirs: list[Path]) -> IngestStatus:
        p = self._progress
        errors = list(p.errors)
        return IngestStatus(
            dirs=[str(d) for d in dirs],
            running=self.running,
            started_at=self._started_at,
            finished_at=self._finished_at,
            cancelled=p.cancelled,
            files=p.files,
            done=p.done,
            current=p.current,
            error_count=len(errors),
            errors=[IngestError(path=str(path), error=err) for path, err in errors[:MAX_ERRORS]],
            failure=self._failure,
        )

    def _run(self, dirs: list[Path], db_file: Path, cache_dir: Path, progress: ingest.IngestProgress) -> None:
        # the ingest module's settings are module globals (set by its CLI); in the server only this thread uses them
        ingest.DMS_CACHE_DIR = str(cache_dir)
        ingest.error_log.clear()
        conn: sqlite3.Connection | None = None
        try:
            conn = dmsdb.connect(db_file)
            for folder in dirs:
                if progress.cancelled:
                    break
                ingest.ingest(str(folder), conn, progress)
        except Exception as exc:
            self._failure = str(exc)
        finally:
            if conn is not None:
                conn.close()
            progress.current = None
            self._finished_at = datetime.now(UTC)
