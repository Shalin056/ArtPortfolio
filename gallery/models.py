import re

from django.db import models
from django.utils.text import slugify


class Artwork(models.Model):
    class Medium(models.TextChoices):
        GRAPHITE = "graphite", "Graphite"
        INK = "ink", "Ink"
        COL_ERASE = "col-erase", "Col-erase pencil"
        COLOURED_PENCIL = "coloured-pencil", "Coloured pencil"
        ACRYLIC = "acrylic", "Acrylic"
        MARKER = "marker", "Alcohol marker"
        # Kept distinct from MARKER rather than folded into MIXED: the
        # figure is drawn and rendered by hand in marker, and only the
        # background and glow are digital. A studio hiring for traditional
        # work should be able to tell which part of the page was drawn.
        MARKER_DIGITAL = "marker-digital", "Alcohol marker, digital colour"
        DIGITAL = "digital", "Digital"
        MIXED = "mixed", "Mixed media"

    class Section(models.TextChoices):
        DESIGN = "design", "Character & costume design"
        STUDIES = "studies", "Studies & process"
        RENDERED = "rendered", "Rendered character work"

    title = models.CharField(max_length=200)
    slug = models.SlugField(max_length=220, unique=True, blank=True)
    medium = models.CharField(max_length=20, choices=Medium.choices, default=Medium.GRAPHITE)
    section = models.CharField(
        max_length=20,
        choices=Section.choices,
        default=Section.RENDERED,
        help_text="Which part of the portfolio this piece belongs in.",
    )
    is_portrait = models.BooleanField(
        default=True,
        help_text="Tag this piece as a portrait so it shows under the 'Portrait' filter.",
    )
    date_display = models.CharField(
        max_length=40,
        blank=True,
        help_text="How the date should be shown, e.g. '2026' or '18 June 2025'.",
    )
    # date_display is written for reading ("November 2025"), so it cannot
    # be sorted. This is the same date as something a computer can order.
    made_on = models.DateField(null=True, blank=True)

    image = models.ImageField(upload_to="artwork/")
    alt_text = models.CharField(
        max_length=300,
        blank=True,
        help_text="Short description of the image for accessibility. Falls back to the title if left blank.",
    )
    description = models.TextField(blank=True, help_text="Optional longer note about the piece.")

    # Who the drawing is of, and which comics it comes from. Kept as plain
    # text rather than a foreign key: the set changes whenever a new
    # character is drawn, and nothing else hangs off it.
    character = models.CharField(max_length=60, blank=True, default="")
    universe = models.CharField(max_length=20, blank=True, default="original")

    # Width divided by height, measured from the file when it is loaded.
    # The grid groups drawings of a similar shape together, and a boolean
    # "is this portrait" is too coarse for that: a 2:3 sheet and a square
    # are both portrait, and putting them in one row is what made the
    # grid look uneven.
    aspect = models.FloatField(default=1.0)
    order = models.PositiveIntegerField(
        default=0,
        help_text="Lower numbers show first. Pieces with the same order fall back to newest first.",
    )
    is_published = models.BooleanField(
        default=True,
        help_text="Uncheck to hide this piece from the public site without deleting it.",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["order", "-created_at"]

    def __str__(self):
        return self.title

    def save(self, *args, **kwargs):
        if not self.slug:
            base_slug = slugify(self.title) or "artwork"
            slug = base_slug
            counter = 1
            while Artwork.objects.filter(slug=slug).exclude(pk=self.pk).exists():
                counter += 1
                slug = f"{base_slug}-{counter}"
            self.slug = slug
        super().save(*args, **kwargs)

    @property
    def display_alt(self):
        return self.alt_text or self.title

    @property
    def tags(self):
        tags = [self.medium, self.section]
        if self.is_portrait:
            tags.append("portrait")
        # Everything that is not graphite or ink files under colour, so no
        # piece is reachable only from "All".
        if self.medium in {self.Medium.COL_ERASE, self.Medium.COLOURED_PENCIL,
                           self.Medium.ACRYLIC, self.Medium.MARKER,
                           self.Medium.MARKER_DIGITAL, self.Medium.DIGITAL,
                           self.Medium.MIXED}:
            tags.append("colour")
        # Browse by who it is, not only by how it was made.
        if self.universe:
            tags.append("universe:" + self.universe)
        if self.character:
            tags.append("char:" + slugify(self.character))
        return tags

    @property
    def short_title(self):
        """The title without the artist's name or the medium.

        "Shalin Bhavsar Batman #02 Ink" -> "Batman #02". The full title
        is what a search engine and a shared link should see, but on a
        page holding 83 cards it is 83 repetitions of the same two words
        before the part that tells them apart.
        """
        m = re.match(r"^Shalin Bhavsar\s+(.+?#\d+)\b", self.title)
        if m:
            return m.group(1)
        return re.sub(r"^Shalin Bhavsar\s+", "", self.title)

    @property
    def shape(self):
        """Which of three shape groups this drawing falls in.

        Three rather than more: at four the design section split into
        groups of ten, two, three and two, and a group of two leaves a
        half-empty row, which is the raggedness this is meant to remove.
        """
        if self.aspect < 0.85:
            return "tall"
        if self.aspect < 1.15:
            return "square"
        return "wide"

    @property
    def medium_label(self):
        return self.get_medium_display()


SECTION_RANK = {"design": 0, "studies": 1, "rendered": 2}
SHAPE_RANK = {"tall": 0, "square": 1, "wide": 2}


def gallery_order(works):
    """The order the gallery shows drawings in.

    Sections first, because the order of the sections is the argument the
    page makes: design, then the studies behind it, then finished work.
    Within a section, drawings of a similar shape sit together, so a row
    is not one tall sheet beside three squat ones with gaps under them.
    Within a shape, the existing order stands, which is newest-first by
    date.

    Done here rather than by renumbering the pieces, so that adding a
    drawing later lands it among its own shape without anything being
    reordered by hand.
    """
    return sorted(
        works,
        key=lambda w: (
            SECTION_RANK.get(w.section, 99),
            SHAPE_RANK.get(w.shape, 99),
            w.order,
            w.pk or 0,
        ),
    )
