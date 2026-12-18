"""
Load the curated 2023-2026 portfolio selection.

Thirty-one pieces in three sections, ordered the way a character art director
reads a portfolio: original design work first, studies and process second,
finished rendering last.

    python manage.py load_portfolio            # add/update the pieces
    python manage.py load_portfolio --retire   # ...and unpublish everything else

Re-running is safe: pieces are matched on slug and updated in place rather
than duplicated.
"""

import shutil
from pathlib import Path

from django.conf import settings
from django.core.files import File
from PIL import Image

MONTHS = {m: i + 1 for i, m in enumerate([
    "january", "february", "march", "april", "may", "june",
    "july", "august", "september", "october", "november", "december",
])}


def parse_made_on(text):
    """"November 2025" -> a real date, for sorting by newest.

    The written date is free text and always will be: it is there to be
    read. This reads what it can and gives up quietly on the rest, since
    a piece with an unreadable date should still load.
    """
    import datetime
    import re

    if not text:
        return None
    s = str(text).strip().lower().replace(",", "")
    m = re.match(r"^(\d{1,2})\s+([a-z]+)\s+(\d{4})$", s)       # 18 June 2025
    if m and m.group(2) in MONTHS:
        try:
            return datetime.date(int(m.group(3)), MONTHS[m.group(2)], int(m.group(1)))
        except ValueError:
            return None
    m = re.match(r"^([a-z]+)\s+(\d{4})$", s)                    # June 2025
    if m and m.group(1) in MONTHS:
        return datetime.date(int(m.group(2)), MONTHS[m.group(1)], 1)
    m = re.match(r"^(\d{4})$", s)                                # 2025
    if m:
        return datetime.date(int(m.group(1)), 1, 1)
    return None

from gallery import thumbs
from django.core.management.base import BaseCommand

from gallery.models import Artwork

SEED_DIR = Path(__file__).resolve().parents[3] / "seed_images" / "portfolio"

WORKS = []  # filled from content/pieces.json at run time


def _works():
    """The curated list, read from content/pieces.json.

    It used to be a literal in this file. It moved so the studio can
    rewrite it: a web form editing JSON is safe, a web form editing
    Python source is not.
    """
    from gallery import content
    out = []
    for p in content.pieces():
        if not p.get("published", True):
            continue
        out.append(dict(
            slug=p["slug"], file=p["file"], section=p["section"], title=p["title"],
            medium=p["medium"], date=p["date"], alt=p["alt"], desc=p["desc"],
            portrait=bool(p.get("portrait", False)),
            character=p.get("character", ""),
            universe=p.get("universe", "original"),
        ))
    return out


class Command(BaseCommand):
    help = "Load the curated portfolio selection."

    def add_arguments(self, parser):
        parser.add_argument(
            "--retire",
            action="store_true",
            help="Unpublish any other pieces so only this selection is public. Nothing is deleted.",
        )

    def handle(self, *args, **options):
        feat_src = SEED_DIR.parent / "feature"
        feat_dst = Path(settings.MEDIA_ROOT) / "feature"
        if feat_src.is_dir():
            feat_dst.mkdir(parents=True, exist_ok=True)
            for f in feat_src.iterdir():
                if f.is_file():
                    shutil.copy2(f, feat_dst / f.name)
            self.stdout.write(f"  feature images: {len(list(feat_dst.iterdir()))}")

        if not SEED_DIR.is_dir():
            self.stderr.write(self.style.ERROR(f"Image folder not found: {SEED_DIR}"))
            return

        works = _works()
        created = updated = 0
        for i, w in enumerate(works, start=1):
            path = SEED_DIR / w["file"]
            if not path.exists():
                self.stdout.write(self.style.WARNING(f"Missing file, skipped: {path}"))
                continue

            art, is_new = Artwork.objects.get_or_create(
                slug=w["slug"], defaults={"title": w["title"], "image": ""}
            )
            art.title = w["title"]
            art.section = w["section"]
            art.medium = w["medium"]
            art.date_display = w["date"]
            art.alt_text = w["alt"]
            art.description = w["desc"]
            # Measured from the file, so the grid can group drawings of a
            # similar shape. Done here rather than in the template: the
            # static export must not open 83 images per page render.
            try:
                with Image.open(path) as im:
                    art.aspect = round(im.width / im.height, 4)
            except Exception:
                art.aspect = 1.0
            art.character = w.get("character", "")
            art.universe = w.get("universe", "original")
            art.made_on = parse_made_on(w.get("date"))
            art.is_portrait = w.get("portrait", False)
            art.order = i
            art.is_published = True

            # Only (re)write the image file when it isn't already in place,
            # so re-running doesn't pile up "name_a1b2c3.jpg" duplicates.
            # The name matching the expectation isn't enough - the file itself
            # has to be on disk, or an emptied media folder is never refilled.
            expected = f"artwork/{w['file']}"
            on_disk = Path(settings.MEDIA_ROOT) / expected
            # Content, not just presence. Replacing a seed image while keeping
            # its filename used to leave the old picture in media/ forever:
            # the name matched and the file existed, so nothing was copied and
            # the site kept serving the previous version with no sign anything
            # was wrong. Compare the bytes.
            stale = on_disk.exists() and on_disk.read_bytes() != path.read_bytes()
            if is_new or art.image.name != expected or not on_disk.exists() or stale:
                art.image.delete(save=False)
                with open(path, "rb") as fh:
                    art.image.save(w["file"], File(fh), save=False)
            art.save()
            # Small copies for the grid, so a tile shown at 400px does not
            # pull down a 1800px file. See gallery/thumbs.py.
            thumbs.build(art.image.name)

            created += is_new
            updated += not is_new
            self.stdout.write(("  + " if is_new else "  ~ ") + w["title"])

        msg = f"{created} created, {updated} updated."

        if options["retire"]:
            slugs = [w["slug"] for w in works]
            n = Artwork.objects.exclude(slug__in=slugs).filter(is_published=True).update(
                is_published=False
            )
            msg += f" {n} older piece(s) unpublished (still in the database)."

        self.stdout.write(self.style.SUCCESS("Done. " + msg))
