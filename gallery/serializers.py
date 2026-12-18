from django.conf import settings
from rest_framework import serializers

from . import thumbs
from .mediastamp import stamped
from .models import Artwork


class ArtworkSerializer(serializers.ModelSerializer):
    image = serializers.SerializerMethodField()
    thumb = serializers.SerializerMethodField()
    srcset = serializers.SerializerMethodField()
    tags = serializers.ReadOnlyField()
    medium_label = serializers.ReadOnlyField()
    section_label = serializers.CharField(source="get_section_display", read_only=True)

    def get_image(self, obj):
        """The image URL, stamped with a hash of the file's own bytes.

        Without the stamp a replaced drawing keeps its URL, and /media/ is
        served immutable for a year: returning visitors would go on seeing
        the old picture. See gallery/mediastamp.py.
        """
        if not obj.image:
            return None
        return stamped(obj.image.url)

    def _variants(self, obj):
        base = settings.MEDIA_URL
        return [(stamped(base + rel), w) for rel, w in thumbs.sources(obj.image.name)]

    def get_thumb(self, obj):
        """What the grid loads: the largest small copy, else the original."""
        if not obj.image:
            return None
        v = self._variants(obj)
        return v[-1][0] if v else stamped(obj.image.url)

    def get_srcset(self, obj):
        """Candidates for the grid, widest last. Empty when none were built."""
        if not obj.image:
            return ""
        return ", ".join(f"{url} {w}w" for url, w in self._variants(obj))

    class Meta:
        model = Artwork
        fields = [
            "id",
            "slug",
            "title",
            "short_title",
            "character",
            "shape",
            "medium",
            "medium_label",
            "section",
            "section_label",
            "tags",
            "date_display",
            "made_on",
            "image",
            "thumb",
            "srcset",
            "alt_text",
            "display_alt",
            "description",
            "order",
            "created_at",
        ]
