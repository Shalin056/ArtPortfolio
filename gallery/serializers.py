from rest_framework import serializers

from .mediastamp import stamped
from .models import Artwork


class ArtworkSerializer(serializers.ModelSerializer):
    image = serializers.SerializerMethodField()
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

    class Meta:
        model = Artwork
        fields = [
            "id",
            "slug",
            "title",
            "medium",
            "medium_label",
            "section",
            "section_label",
            "tags",
            "date_display",
            "image",
            "alt_text",
            "display_alt",
            "description",
            "order",
            "created_at",
        ]
