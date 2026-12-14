import json

from django.core.serializers.json import DjangoJSONEncoder
from django.shortcuts import render
from rest_framework import viewsets, filters
from rest_framework.permissions import AllowAny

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
                 "Graphite drawing of a seated figure in meditation before a mountain range "
                 "and a large moon"),
    "graphite": ("graphite.jpg",
                 "Graphite portrait split down the centre: one half an open face, the other "
                 "the same head inside a cowl"),
    "ink": ("ink.jpg",
            "Ink study of a lion standing in profile, the mane built in dense hatching"),
    "colour": ("colour.jpg",
               "Coloured drawing of a heavily muscled green figure against orange flame"),
}

HERO_REEL = [
    ("hero1.jpg", "Masked figure in armour and a hooded cloak seated on a throne in a hall of "
                  "stained glass", "Coloured pencil", "November 2025"),
    ("hero2.jpg", "Graphite drawing of a clawed figure lunging forward, blades catching the light",
                  "Graphite", "June 2024"),
    ("hero3.jpg", "Inked acrobatic figure crouched mid-turn, tail curling behind, holding a "
                  "curved sword", "Ink", "February 2026"),
    ("hero4.jpg", "Two caped figures standing together before a ruined city skyline",
                  "Coloured pencil", "December 2025"),
    ("hero5.jpg", "Ink lineup of five creature designs standing together at one scale",
                  "Ink", "March 2026"),
    ("hero6.jpg", "Graphite portrait of an older man in heavy-framed glasses and a patterned shirt",
                  "Graphite", "November 2020"),
]


def feature_payload():
    return {
        "banners": {
            key: {"src": FEATURE_DIR + f, "alt": alt}
            for key, (f, alt) in BANNERS.items()
        },
        "hero": [
            {"src": FEATURE_DIR + f, "alt": alt, "medium": med, "date": date}
            for f, alt, med, date in HERO_REEL
        ],
    }


def gallery_index(request):
    works = Artwork.objects.filter(is_published=True)
    serialized = ArtworkSerializer(works, many=True, context={"request": request}).data
    works_json = json.dumps(list(serialized), cls=DjangoJSONEncoder)
    return render(
        request,
        "gallery/index.html",
        {
            "works_json": works_json,
            "work_count": works.count(),
            "medium_count": works.values("medium").distinct().count(),
            "features": feature_payload(),
        },
    )
