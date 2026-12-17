import json
import pathlib

from django.conf import settings

from django.core.serializers.json import DjangoJSONEncoder
from django.shortcuts import render
from rest_framework import viewsets, filters
from rest_framework.permissions import AllowAny

from .mediastamp import stamped
from .models import Artwork
from .serializers import ArtworkSerializer


class ArtworkViewSet(viewsets.ReadOnlyModelViewSet):
    """
    Public, read-only API.
    GET /api/artworks/            -> all published pieces
    GET /api/artworks/?medium=ink -> filter by medium
    """

    serializer_class = ArtworkSerializer
    permission_classes = [AllowAny]
    filter_backends = [filters.SearchFilter]
    search_fields = ["title", "description"]

    def get_queryset(self):
        qs = Artwork.objects.filter(is_published=True)
        medium = self.request.query_params.get("medium")
        if medium:
            qs = qs.filter(medium=medium)
        return qs


# Lead images for each view. These are deliberately drawings that appear
# nowhere else on the page: the gallery below never repeats one, so a
# visitor is not shown the same piece twice.
FEATURE_DIR = "/media/feature/"

BANNERS = {
    "design": ("design.jpg",
               "Ink design sheet of a knight with the helmet, shoulder plates, neck piece "
               "and body armour drawn separately and labelled"),
    "studies": ("studies.jpg",
                "Sketchbook page of two dozen graphite head studies, masked and unmasked, "
                "across different ages and builds"),
    "rendered": ("rendered.jpg",
                 "Graphite drawing of a heavily armoured figure seated on a stone throne, "
                 "flanked by guards"),
    "graphite": ("graphite.jpg",
                 "Graphite portrait split down the centre: one half an open face, the other "
                 "the same head inside a cowl"),
    "ink": ("ink.jpg",
            "Ink study of a lion standing in profile, the mane built in dense hatching"),
    "colour": ("colour.jpg",
               "Colour drawing of four costumed figures in blue standing together, one of them "
               "rocky and orange"),
}

HERO_REEL = [
    ("hero1.jpg", "Graphite portrait of a masked soldier in a winged helm, the suit scaled "
                  "and panelled below", "Graphite", "March 2024"),
    ("hero2.jpg", "Graphite drawing of a clawed figure lunging forward, blades catching the light",
                  "Graphite", "June 2024"),
    ("hero3.jpg", "Inked acrobatic figure crouched mid-turn, tail curling behind, holding a "
                  "curved sword", "Ink", "February 2026"),
    ("hero4.jpg", "Painted figure of an armoured woman in red and blue leaning on a stone "
                  "ledge", "Coloured pencil", "November 2025"),
    ("hero5.jpg", "Ink lineup of five creature designs standing together at one scale",
                  "Ink", "March 2026"),
    ("hero6.jpg", "Graphite likeness of a caped figure facing the viewer, chest emblem catching "
                  "the light", "Graphite", "March 2024"),
]


def feature_payload():
    """Lead images, read from content/site.json so the studio can change them.

    Only files that are actually on disk are handed to the page. These get
    curated by hand, and a deleted one used to leave a broken image in a
    banner or an empty hero frame; now that entry simply drops out.
    """
    from gallery import content

    here = pathlib.Path(settings.MEDIA_ROOT) / "feature"
    cfg = (content.site().get("features") or {})
    banners = cfg.get("banners") or {k: {"file": f, "alt": a} for k, (f, a) in BANNERS.items()}
    reel = cfg.get("hero_reel") or [
        {"file": f, "alt": a, "medium": m, "date": d} for f, a, m, d in HERO_REEL
    ]

    def present(name):
        return bool(name) and (here / name).is_file()

    return {
        "banners": {
            key: {"src": stamped(FEATURE_DIR + b["file"]), "alt": b.get("alt", "")}
            for key, b in banners.items() if present(b.get("file"))
        },
        "hero": [
            {"src": stamped(FEATURE_DIR + h["file"]), "alt": h.get("alt", ""),
             "medium": h.get("medium", ""), "date": h.get("date", "")}
            for h in reel if present(h.get("file"))
        ],
    }


def gallery_index(request):
    from gallery import content

    works = Artwork.objects.filter(is_published=True)
    count = works.count()
    serialized = ArtworkSerializer(works, many=True, context={"request": request}).data
    works_json = json.dumps(list(serialized), cls=DjangoJSONEncoder)

    # The link-preview description quotes how many pieces are on the site.
    # Writing that number by hand meant it went stale the moment the
    # selection changed, so site.json writes "{count}" and it is filled in
    # here from the gallery itself.
    site = content.site()
    meta = dict(site.get("meta") or {})
    for key in ("description", "title"):
        if "{count}" in (meta.get(key) or ""):
            meta[key] = meta[key].replace("{count}", str(count))
    site = {**site, "meta": meta}

    return render(
        request,
        "gallery/index.html",
        {
            "works_json": works_json,
            "work_count": count,
            "medium_count": works.values("medium").distinct().count(),
            "features": feature_payload(),
            "site": site,
        },
    )


def piece_page(request, slug):
    """One page for one drawing.

    The gallery renders its pieces in JavaScript from a blob of JSON, which
    means the whole body of work had a single URL: nothing could be linked,
    bookmarked or shared on its own, and every link pasted anywhere showed
    the same site-wide preview card. These pages exist so a drawing can be
    sent to someone by itself.
    """
    from django.http import Http404
    from django.shortcuts import render as _render

    from gallery import content

    published = list(Artwork.objects.filter(is_published=True))
    try:
        i = next(i for i, a in enumerate(published) if a.slug == slug)
    except StopIteration:
        raise Http404(slug)
    art = published[i]

    data = ArtworkSerializer(art, context={"request": request}).data
    width = height = None
    try:
        width, height = art.image.width, art.image.height
    except Exception:
        pass

    piece = {
        "slug": art.slug, "title": art.title, "alt_text": art.display_alt,
        "description": art.description, "date_display": art.date_display,
        "medium_label": art.medium_label, "section_label": art.get_section_display(),
        "image_url": data["image"], "width": width, "height": height,
    }
    nb = {
        "prev": published[i - 1] if i else None,
        "next": published[i + 1] if i + 1 < len(published) else None,
    }

    site = content.site()
    base = (site.get("meta") or {}).get("base_url", "")
    jsonld = json.dumps({
        "@context": "https://schema.org",
        "@type": "VisualArtwork",
        "name": art.title,
        "artform": art.medium_label,
        "artMedium": art.medium_label,
        "description": art.description or art.display_alt,
        "image": base + data["image"].split("?")[0],
        "url": f"{base}/work/{art.slug}/",
        "creator": {"@type": "Person", "name": "Shalin Bhavsar", "url": base + "/"},
    }, indent=2)

    return _render(request, "gallery/piece.html", {
        "piece": piece, "neighbours": nb, "base_url": base, "jsonld": jsonld,
        "footer_name": (site.get("footer") or {}).get("footer_name"),
    })
