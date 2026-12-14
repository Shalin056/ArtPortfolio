"""Editable content, read from JSON in the repo.

Everything the studio can change lives in content/site.json and
content/pieces.json rather than in Python or templates. Two reasons:
a web form can safely rewrite JSON but not source code, and a commit
touching one of these files is readable in a diff, so a bad edit is
obvious and revertible like any other change.

Reads are cached per file mtime: the public site is exported once per
deploy, so this costs nothing in production, but an edit during local
development shows up on the next request without a restart.
"""

import json
import threading
from pathlib import Path

from django.conf import settings

CONTENT_DIR = Path(settings.BASE_DIR) / "content"

_lock = threading.Lock()
_cache: dict[str, tuple[float, object]] = {}


def _load(name, fallback):
    path = CONTENT_DIR / name
    try:
        stamp = path.stat().st_mtime
    except OSError:
        # Missing content must not take the site down; it renders with
        # whatever the caller's fallback is instead.
        return fallback
    with _lock:
        cached = _cache.get(name)
        if cached and cached[0] == stamp:
            return cached[1]
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (ValueError, OSError):
        return fallback
    with _lock:
        _cache[name] = (stamp, data)
    return data


def site():
    """Page copy: hero, section headings, about, contact, feature images."""
    return _load("site.json", {})


def pieces():
    """Every artwork, in order, published or not."""
    data = _load("pieces.json", [])
    return sorted(data, key=lambda p: p.get("order", 0)) if isinstance(data, list) else []


def published_pieces():
    return [p for p in pieces() if p.get("published", True)]
