"""Tests for gaja.storage (the file path conventions)."""

from pathlib import Path

from gaja import storage


def test_chunk_key() -> None:
    assert storage.chunk_key('abcdefgh') == 'ab/cd/ef/gh'
    assert storage.chunk_key('abcdefgh', depth=2) == 'ab/cd/efgh'
    assert storage.chunk_key('abc') == 'ab/c'


def test_thumbnail(tmp_path: Path) -> None:
    content_hash = 'abcd' + '0' * 60
    folder = storage.cache_dir(content_hash, tmp_path)
    assert folder == tmp_path / 'ab' / 'cd' / content_hash
    assert storage.thumbnail(content_hash, tmp_path) is None
    assert storage.thumbnail(None, tmp_path) is None
    folder.mkdir(parents=True)
    (folder / 'thumb.png').write_bytes(b'png')
    assert storage.thumbnail(content_hash, tmp_path) == folder / 'thumb.png'
    (folder / 'thumb.webp').write_bytes(b'webp')  # preferred
    assert storage.thumbnail(content_hash, tmp_path) == folder / 'thumb.webp'


def test_remove_cache(tmp_path: Path) -> None:
    folder = storage.cache_dir('ab' * 32, tmp_path)
    folder.mkdir(parents=True)
    (folder / 'thumb.png').write_bytes(b'x')
    assert not storage.remove_cache('../..', tmp_path)
    assert storage.remove_cache('ab' * 32, tmp_path) and not folder.exists()
    assert not storage.remove_cache('ab' * 32, tmp_path)
