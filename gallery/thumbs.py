"""Smaller copies of each drawing, for the grid.

The gallery shows every piece at roughly 300-450px wide, but the file
behind each tile is sized for the lightbox, where someone looks closely
at the rendering. Serving the lightbox file to the grid meant a visitor
downloaded 39 MB to scroll past 83 thumbnails, most of it pixels the
screen never used.

So each drawing also gets 450px, 675px and 900px copies, offered
through srcset. The browser takes the smallest one that still covers
the space it has: the 450 on an ordinary screen, the 675 on a 1.5x one
and the 900 on a 2x one. Two sizes left 1.5x screens - a common laptop -
jumping all the way to 900, which is why there is a middle one. The
full file is kept for the lightbox, untouched.

These live in MEDIA_ROOT beside the original and are generated at build
time, so nothing extra is committed: CI rebuilds them from the seed
images on every deploy.
"""

import pathlib

from django.conf import settings
from PIL import Image

WIDTHS = (450, 675, 900)
QUALITY = 82


def _variant(name: str, width: int) -> str:
    """artwork/foo.jpg -> artwork/foo-450.jpg"""
    p = pathlib.PurePosixPath(name)
    return str(p.with_name(f"{p.stem}-{width}{p.suffix}"))


def build(name: str) -> list[str]:
    """Write the small copies of a media file. Returns the ones that exist.

    A variant is rebuilt when it is missing or older than the original, so
    replacing a drawing under the same filename refreshes its thumbnails
    rather than leaving the previous picture in the grid.
    """
    root = pathlib.Path(settings.MEDIA_ROOT)
    src = root / name
    if not src.is_file():
        return []
    made = []
    for w in WIDTHS:
        dst = root / _variant(name, w)
        if dst.exists() and dst.stat().st_mtime >= src.stat().st_mtime:
            made.append(_variant(name, w))
            continue
        with Image.open(src) as im:
            im = im.convert("RGB")
            if im.width <= w:
                # Already smaller than the variant would be: copy it as-is
                # rather than upscaling, so the srcset entry is honest.
                im.save(dst, "JPEG", quality=QUALITY, optimize=True)
            else:
                h = round(im.height * w / im.width)
                im.resize((w, h), Image.LANCZOS).save(
                    dst, "JPEG", quality=QUALITY, optimize=True
                )
        made.append(_variant(name, w))
    return made


def sources(name: str):
    """[(media-relative path, pixel width)] for the variants on disk."""
    root = pathlib.Path(settings.MEDIA_ROOT)
    out = []
    for w in WIDTHS:
        rel = _variant(name, w)
        if (root / rel).is_file():
            out.append((rel, w))
    return out
