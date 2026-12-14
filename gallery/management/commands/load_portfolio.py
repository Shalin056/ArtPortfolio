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
from django.core.management.base import BaseCommand

from gallery.models import Artwork

SEED_DIR = Path(__file__).resolve().parents[3] / "seed_images" / "portfolio"

D, S, R = "design", "studies", "rendered"

WORKS = [
    # ---- Character & costume design -------------------------------------
    dict(slug="character-concepts", file="character-concepts.jpg", section=D,
         title="Shalin Bhavsar Character Concepts #01 Ink", medium="ink", date="April 2026",
         alt="Ink sheet of original armoured figures with a bald head study worked out alongside",
         desc="Original designs: armour plating, harness and belt rig worked out on the page."),
    dict(slug="creature-concepts", file="creature-concepts.jpg", section=D,
         title="Shalin Bhavsar Creature Concepts #02 Pencil", medium="graphite", date="October 2026",
         alt="Graphite design sheet: two head variants of a stitched-together creature above a "
             "full figure in torn trousers, boots and an armoured gauntlet",
         desc="Two heads explored before the figure: one closer to human, one further from it."),
    dict(slug="gl-suit-design", file="gl-ink.jpg", section=D,
         title="Shalin Bhavsar Green Lantern #03 Ink", medium="ink", date="July 2026",
         alt="Inked full-figure costume design with panelled armour and a lantern emblem on the chest",
         desc="Costume resolved in ink: panel breaks, forearm armour, boot build."),
    dict(slug="gl-figure-design", file="gl-figure.jpg", section=D,
         title="Shalin Bhavsar Green Lantern #04 Ink", medium="ink", date="July 2026",
         alt="Inked full-figure costume design walking forward, lighter line than the finished pass",
         desc="The same suit two days earlier, still finding the walk and the panel seams."),
    dict(slug="gl-colour-design", file="gl-colour.jpg", section=D,
         title="Shalin Bhavsar Green Lantern #05 Coloured pencil", medium="coloured-pencil", date="September 2026",
         alt="Coloured pencil full figure of a green and black costumed flier, ring hand forward",
         desc="The design taken to colour, flying, with the ring as the light source."),
    dict(slug="captain-marvel", file="captain-marvel.jpg", section=D,
         title="Shalin Bhavsar Captain Marvel #06 Coloured pencil", medium="coloured-pencil", date="October 2026",
         alt="Coloured pencil full figure of an armoured woman in red, gold and blue, energy flaring from both fists",
         desc="Hard-surface armour over a female figure, with the light sourced from her hands."),
    dict(slug="jay-garrick", file="jay-garrick.jpg", section=D,
         title="Shalin Bhavsar Jay Garrick #07 Coloured pencil", medium="coloured-pencil", date="October 2026",
         alt="Coloured pencil figure of a man in a red shirt, denim and a winged tin helmet, arms folded",
         desc="Period costume: tin helmet, rolled denim, boots, built as clothing rather than a suit."),
    dict(slug="incredibles-sheet", file="incredibles.jpg", section=D,
         title="Shalin Bhavsar The Incredibles #08 Coloured pencil", medium="coloured-pencil", date="August 2026",
         alt="Coloured pencil sheet of three costumed figures in red and blue on one page",
         desc="Three related costumes on one sheet, sharing a palette and a mask shape."),


    dict(slug="hero-concept", file="hero-concept.jpg", section=D,
         title="Shalin Bhavsar Hero Concept #09 Ink", medium="ink", date="March 2026",
         alt="Inked original figure in a dark bodysuit with a chevron chest break, hand raised to the face",
         desc="An original: the costume built from one chevron repeated down the body."),
    dict(slug="hero-concept-caped", file="hero-concept-caped.jpg", section=D,
         title="Shalin Bhavsar Caped Concept #10 Ink", medium="ink", date="March 2026",
         alt="Inked original caped figure in a high collar, hovering, cape falling straight",
         desc="The same language with a cape added, to see what the silhouette gains."),
    dict(slug="hero-uniform", file="hero-uniform.jpg", section=D,
         title="Shalin Bhavsar Uniform Design #11 Pencil", medium="graphite", date="November 2025",
         alt="Blue pencil sheet showing an officer and a helmeted variant of one uniform side by side",
         desc="Two ranks of one uniform worked out together, so the parts stay shared."),
    dict(slug="cyclops-model-sheet", file="cyclops-model-sheet.jpg", section=D,
         title="Shalin Bhavsar Cyclops #12 Coloured pencil", medium="coloured-pencil", date="July 2026",
         alt="Model sheet: one visored character in front, side and back views with head studies and colour swatches",
         desc="A turnaround: front, side and back, which is what a build department actually needs."),
    dict(slug="superman-concept-sheet", file="superman-concept-sheet.jpg", section=D,
         title="Shalin Bhavsar Suit Concept #13 Pencil", medium="graphite", date="April 2025",
         alt="Graphite concept sheet of a caped suit with separate helmet and shoulder studies around it",
         desc="Helmet and shoulder options drawn around the figure they belong to."),

    # ---- Studies & process ----------------------------------------------
    dict(slug="construction-page", file="sketchbook.jpg", section=S,
         title="Shalin Bhavsar Construction Page #14 Sketch", medium="col-erase", date="August 2026",
         alt="Sketchbook page of blue pencil figure construction with graphite head studies alongside",
         desc="Blue underdrawing before the graphite pass goes down."),
    dict(slug="hulk-construction", file="hulk-construction.jpg", section=S,
         title="Shalin Bhavsar Hulk #15 Sketch", medium="col-erase", date="August 2026",
         alt="Red col-erase pencil study of a heavily muscled figure standing, drawn as masses",
         desc="A heavy build blocked in red pencil: mass first, contour last."),
    dict(slug="inking-exercises", file="inking-exercises.jpg", section=S,
         title="Shalin Bhavsar Inking Exercises #16 Ink", medium="ink", date="December 2025",
         alt="Page of inked drills: spheres, cubes, cylinders, barrels, books and an eye, each rendered in hatching",
         desc="Form drills in ink. The same hatching logic carries the costume work."),
    dict(slug="animal-studies", file="animal-studies.jpg", section=S,
         title="Shalin Bhavsar Animal Studies #17 Ink", medium="ink", date="December 2025",
         alt="Ink studies of an elephant, a dog, a turtle, a raccoon and a raptor on one page",
         desc="Elephant, dog, turtle, raccoon and raptor, direct in ink."),
    dict(slug="corps-group-shot", file="gl-corps.jpg", section=S,
         title="Shalin Bhavsar Green Lantern Corps #18 Pencil", medium="graphite", date="September 2026",
         alt="Graphite group drawing of eight masked and armoured figures stacked into one mass",
         desc="Eight figures stacked into a single reading silhouette."),
    dict(slug="nightwing", file="nightwing.jpg", section=S,
         title="Shalin Bhavsar Nightwing #19 Pencil", medium="graphite", date="November 2025",
         alt="Loose graphite gesture of an acrobatic figure crouched mid-turn holding a curved sword",
         desc="Kept at gesture stage: the action matters more than the finish."),
    dict(slug="omni-man", file="omni-man.jpg", section=S,
         title="Shalin Bhavsar Omni-Man #20 Pencil", medium="graphite", date="April 2026",
         alt="Graphite full figure of a moustached caped man striding forward, cape falling behind",
         desc="Testing how much weight a cape can carry without stealing the pose."),


    dict(slug="comic-page", file="comic-page.jpg", section=S,
         title="Shalin Bhavsar Sequential Page #21 Pencil", medium="graphite", date="October 2025",
         alt="Pencilled comic page of six panels, a rooftop establishing shot leading into close-ups",
         desc="Six panels: establishing shot, two beats of dialogue, then the turn."),
    dict(slug="construction-study", file="construction-study.jpg", section=S,
         title="Shalin Bhavsar Construction Study #22 Pencil", medium="graphite", date="February 2025",
         alt="Two figures drawn as boxes and cylinders before any contour, arms folded",
         desc="Boxes and cylinders first. The contour is the last thing that happens."),
    dict(slug="anatomy-study", file="anatomy-study.jpg", section=S,
         title="Shalin Bhavsar Anatomy Study #23 Pencil", medium="graphite", date="February 2026",
         alt="Graphite study of a standing male nude built from anatomical structure",
         desc="Drawn from structure, so the costume work later has something underneath it."),
    dict(slug="league-studies", file="league-studies.jpg", section=S,
         title="Shalin Bhavsar Group Staging #24 Pencil", medium="graphite", date="September 2025",
         alt="Graphite page of five costumed figures overlapping in a staged group",
         desc="Staging practice: five figures overlapping without any of them getting lost."),
    dict(slug="dc-character-studies", file="dc-character-studies.jpg", section=S,
         title="Shalin Bhavsar Character Studies #25 Ink", medium="ink", date="December 2025",
         alt="Ink sheet of six quick character studies, winged, caped and masked figures",
         desc="Quick ink passes, kept loose to find a pose rather than finish one."),

    # ---- Rendered character work ----------------------------------------
    dict(slug="red-season", file="samurai.jpg", section=R,
         title="Shalin Bhavsar Samurai #26 Painting", medium="acrylic", date="October 2025",
         alt="Acrylic painting of a lone samurai on a rock before red autumn trees and distant mountains",
         desc="A lone figure held against the landscape rather than set in front of it."),
    dict(slug="batman-knightmare", file="batman-knightmare.jpg", section=R, portrait=True,
         title="Shalin Bhavsar Batman #27 Pencil", medium="graphite", date="January 2023",
         alt="Graphite portrait of a masked figure in a cowl with goggles pushed up on the brow",
         desc="The earliest piece here, kept for the eyes inside the cowl."),
    dict(slug="peacemaker", file="peacemaker.jpg", section=R, portrait=True,
         title="Shalin Bhavsar Peacemaker #28 Pencil", medium="graphite", date="May 2025",
         alt="Graphite drawing of a helmeted figure in a plate carrier aiming a pistol at the viewer",
         desc="Likeness and plate carrier, worked wet-dark in graphite."),
    dict(slug="captain-america-reverse", file="cap-back.jpg", section=R,
         title="Shalin Bhavsar Captain America #29 Pencil", medium="graphite", date="May 2025",
         alt="Graphite drawing of a soldier seen from behind in a star-and-stripe jacket",
         desc="Read entirely from behind: jacket, star field, shield strap."),
    dict(slug="reed-richards", file="mr-fantastic.jpg", section=R, portrait=True,
         title="Shalin Bhavsar Mr. Fantastic #30 Pencil", medium="graphite", date="July 2025",
         alt="Graphite likeness of a man in a white spacesuit with a number four emblem",
         desc="Likeness study built over a construction grid."),
    dict(slug="batman-ink", file="batman-ink.jpg", section=R, portrait=True,
         title="Shalin Bhavsar Batman #31 Ink", medium="ink", date="December 2025",
         alt="Brush-inked bust of a caped figure in a horned cowl, worked in solid blacks",
         desc="Solid blacks, almost no line: the cowl is cut out of the dark."),
    dict(slug="superman-ink", file="superman-ink.jpg", section=R,
         title="Shalin Bhavsar Superman #32 Ink", medium="ink", date="December 2025",
         alt="Inked figure seen from below flying upward, chest emblem catching the light",
         desc="Shot from below with the emblem as the one solid shape."),
    dict(slug="cyclops-ink", file="cyclops-ink.jpg", section=R,
         title="Shalin Bhavsar Cyclops #33 Ink", medium="ink", date="February 2026",
         alt="Inked figure in a visor and tactical harness raising a hand to the visor",
         desc="Hand to the visor: the gesture that makes the costume legible."),
    dict(slug="magneto-ink", file="magneto-ink.jpg", section=R,
         title="Shalin Bhavsar Magneto #34 Ink", medium="ink", date="February 2026",
         alt="Inked figure in a cape and helmet hovering with arms out, cape spread wide",
         desc="Cape spread as a frame around a small, still figure."),
    dict(slug="flash-run", file="flash-run.jpg", section=R,
         title="Shalin Bhavsar Flash #35 Ink", medium="ink", date="February 2026",
         alt="Figure in a lightning-bolt suit running flat out, speed streaks raking the background",
         desc="Everything in the drawing rakes one way, including the background."),
    dict(slug="antman-wasp", file="antman-wasp.jpg", section=R,
         title="Shalin Bhavsar Ant-Man & Wasp #36 Ink", medium="ink", date="March 2026",
         alt="Inked bust of a helmeted figure with a tiny winged figure perched on his shoulder",
         desc="Two characters at wildly different scale, sharing one silhouette."),
    dict(slug="hawkman-ink", file="hawkman-ink.jpg", section=R,
         title="Shalin Bhavsar Hawkman #37 Ink", medium="ink", date="April 2026",
         alt="Inked winged figure in a hawk helm diving with a spiked mace",
         desc="Every feather inked individually so the wings still read as one shape."),
    dict(slug="hawkman-and-hawkgirl", file="hawks.jpg", section=R, portrait=True,
         title="Shalin Bhavsar Hawkman & Hawkgirl #38 Pencil", medium="graphite", date="April 2026",
         alt="Graphite drawing of two winged, helmeted figures shown as paired busts",
         desc="Paired busts; harness, helm and wing detail."),
    dict(slug="cyclops-graphite", file="cyclops-graphite.jpg", section=R, portrait=True,
         title="Shalin Bhavsar Cyclops #39 Pencil", medium="graphite", date="July 2026",
         alt="Graphite portrait of a man in a dark visor and high-collared tactical suit",
         desc="The same character as the ink version, resolved as a likeness."),
    dict(slug="cyclops-colour", file="cyclops-colour.jpg", section=R, portrait=True,
         title="Shalin Bhavsar Cyclops #40 Coloured pencil", medium="coloured-pencil", date="November 2026",
         alt="Coloured pencil half figure in a blue and yellow suit with shoulder armour, "
             "a visored mask and a heavy buckled belt",
         desc="The suit resolved in colour: panel seams, shoulder plates and belt hardware."),
    dict(slug="iron-spider", file="iron-spider.jpg", section=R,
         title="Shalin Bhavsar Iron Spider #41 Mixed media", medium="mixed", date="December 2026",
         alt="Red and gold armoured figure crouched on a low plinth, head down, "
             "lens-eyed mask catching the light",
         desc="Coiled on a plinth: the whole figure folded into a shape that still reads at a glance."),
    dict(slug="magneto", file="magneto.jpg", section=R, portrait=True,
         title="Shalin Bhavsar Magneto #42 Coloured pencil", medium="coloured-pencil", date="August 2026",
         alt="Coloured pencil bust of a bearded older man in a red and blue helmet",
         desc="An older face under a hard-surface helm, with the age carried in coloured pencil."),
    dict(slug="aquaman", file="aquaman.jpg", section=R,
         title="Shalin Bhavsar Aquaman #43 Ink", medium="ink", date="April 2026",
         alt="Inked bearded figure in scale armour standing with a trident",
         desc="Scale armour inked one row at a time, so it still reads as one surface."),
    dict(slug="batman-axe", file="batman-axe.jpg", section=R,
         title="Shalin Bhavsar Batman #44 Ink", medium="ink", date="January 2026",
         alt="Inked armoured caped figure in a horned cowl holding an axe, heavy plated boots",
         desc="Armour over the usual suit, with the weight carried in the boots."),
    dict(slug="batman-portrait", file="batman-portrait.jpg", section=R, portrait=True,
         title="Shalin Bhavsar Batman #45 Mixed media", medium="mixed", date="December 2025",
         alt="Painted bust of a figure in a blue cowl with a yellow chest emblem against a warm brown ground",
         desc="Worked up in colour over a warm ground rather than on white."),
    dict(slug="captain-america-portrait", file="captain-america-portrait.jpg", section=R, portrait=True,
         title="Shalin Bhavsar Captain America #46 Pencil", medium="graphite", date="March 2024",
         alt="Graphite likeness of a masked soldier in a winged helm and scaled suit",
         desc="A likeness under a mask, which is harder than a likeness without one."),
    dict(slug="doctor-doom", file="doctor-doom.jpg", section=R,
         title="Shalin Bhavsar Doctor Doom #47 Ink", medium="ink", date="December 2025",
         alt="Inked masked figure in a hood and cloak, face in heavy shadow, drawn in solid blacks",
         desc="Almost all solid black: the mask is what the white leaves behind."),
    dict(slug="warrior-woman", file="warrior-woman.jpg", section=R,
         title="Shalin Bhavsar Warrior Woman #48 Ink", medium="ink", date="February 2026",
         alt="Inked armoured woman standing braced with a sword point-down, layered skirt and greaves",
         desc="Layered skirt and segmented greaves, braced rather than posed."),
    dict(slug="war-machine", file="war-machine.jpg", section=R, portrait=True,
         title="Shalin Bhavsar War Machine #49 Pencil", medium="graphite", date="October 2020",
         alt="Graphite bust of a figure in heavy grey powered armour, helmet facing the viewer",
         desc="Hard-surface armour in graphite, chasing the way metal takes light."),
    dict(slug="wolverine-sabretooth", file="wolverine-sabretooth.jpg", section=R,
         title="Shalin Bhavsar Wolverine #50 Coloured pencil", medium="coloured-pencil", date="November 2025",
         alt="Full colour panel of two clawed figures fighting in a bombed street, captioned WWII front lines",
         desc="A finished panel with a caption box: the closest thing here to a published page."),
]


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

        created = updated = 0
        for i, w in enumerate(WORKS, start=1):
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
            art.is_portrait = w.get("portrait", False)
            art.order = i
            art.is_published = True

            # Only (re)write the image file when it isn't already in place,
            # so re-running doesn't pile up "name_a1b2c3.jpg" duplicates.
            # The name matching the expectation isn't enough - the file itself
            # has to be on disk, or an emptied media folder is never refilled.
            expected = f"artwork/{w['file']}"
            on_disk = Path(settings.MEDIA_ROOT) / expected
            if is_new or art.image.name != expected or not on_disk.exists():
                art.image.delete(save=False)
                with open(path, "rb") as fh:
                    art.image.save(w["file"], File(fh), save=False)
            art.save()

            created += is_new
            updated += not is_new
            self.stdout.write(("  + " if is_new else "  ~ ") + w["title"])

        msg = f"{created} created, {updated} updated."

        if options["retire"]:
            slugs = [w["slug"] for w in WORKS]
            n = Artwork.objects.exclude(slug__in=slugs).filter(is_published=True).update(
                is_published=False
            )
            msg += f" {n} older piece(s) unpublished (still in the database)."

        self.stdout.write(self.style.SUCCESS("Done. " + msg))
