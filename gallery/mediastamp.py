"""Content stamps for media URLs.

Media files keep their name when the drawing behind them changes:
``graphite.jpg`` is still ``graphite.jpg`` after a different piece is put
in that band. The export serves everything under /media/ as

    Cache-Control: public, max-age=31536000, immutable

which tells a browser not to revalidate at all. So a visitor who has
already seen the old picture keeps it for a year, and a swap is invisible
to exactly the people who have been to the site before.

Appending a short hash of the file's own bytes gives the new picture a new
URL, so it is fetched, while an unchanged file keeps its URL and stays
cached. The stamp only ever changes when the bytes do.
"""

import hashlib
import pathlib

from django.conf import settings

_cache: dict[tuple[str, int, float], str] = {}


def stamp_path(path: pathlib.Path) -> str:
    """Eight hex characters of the file's content hash, or "" if unreadable."""
    try:
        st = path.stat()
    except OSError:
        return ""
    key = (str(path), st.st_size, st.st_mtime)
    hit = _cache.get(key)
    if hit is None:
        digest = hashlib.md5()
        with path.open("rb") as fh:
            for chunk in iter(lambda: fh.read(1 << 20), b""):
                digest.update(chunk)
        hit = _cache[key] = digest.hexdigest()[:8]
    return hit


def stamped(url: str) -> str:
    """Add ?v=<hash> to a /media/ URL. Anything else is handed back as-is."""
    prefix = settings.MEDIA_URL
    if not url or not url.startswith(prefix) or "?" in url:
        return url
    rel = url[len(prefix):]
    tag = stamp_path(pathlib.Path(settings.MEDIA_ROOT) / rel)
    return f"{url}?v={tag}" if tag else url
