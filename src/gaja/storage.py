"""Where Gaja keeps what it derives from the files, by convention (nothing of it is stored in gaja.db).

The documents themselves are indexed where they are (``documents.path`` is the file's absolute path); Gaja never
copies, moves or deletes them. What the ingest extracts is cached by content hash:

    data/gaja/.cache/ab/cd/<sha256>/                the cache of a content hash: extracted texts, thumbnails
    data/gaja/.cache/ab/cd/<sha256>/thumb.webp      the first-page thumbnail (pdfium), else thumb.png (muPDF)

The directory can be set with ``GAJA_DMS_CACHE``; the default is relative to the working directory (the project
root).
"""

import os
import re
import shutil
from pathlib import Path

CACHE_DIR = Path(os.environ.get("GAJA_DMS_CACHE", "./data/gaja/.cache"))

# first-page thumbnails in the cache directory, preferred first
THUMBNAILS = ("thumb.webp", "thumb.png")


def chunk_key(key: str, width: int = 2, depth: int | None = None) -> str:
    """abcdefgh -> ab/cd/ef/gh, with depth=2: abcdefgh -> ab/cd/efgh"""
    end = len(key) if depth is None else min(len(key), depth * width)
    chunks = [key[i : i + width] for i in range(0, end, width)]
    if key[end:]:
        chunks.append(key[end:])
    return "/".join(chunks)


def cache_dir(content_hash: str, cache_root: Path = CACHE_DIR) -> Path:
    """Cache directory of a content hash: .cache/ab/cd/<sha256>/ (not created)."""
    return cache_root / chunk_key(content_hash[:4]) / content_hash


def thumbnail(content_hash: str | None, cache_root: Path = CACHE_DIR) -> Path | None:
    """The first-page thumbnail of a content hash (webp, else png), None if there is none on disk."""
    if not content_hash:
        return None
    folder = cache_dir(content_hash, cache_root)
    return next((folder / name for name in THUMBNAILS if (folder / name).is_file()), None)


def remove_cache(content_hash: str, cache_root: Path = CACHE_DIR) -> bool:
    """Delete the cache directory of a content hash (texts, thumbnails); returns whether there was one."""
    if not re.fullmatch(r"[0-9a-f]{64}", content_hash):
        return False
    folder = cache_dir(content_hash, cache_root)
    if not folder.is_dir():
        return False
    shutil.rmtree(folder)
    return True
