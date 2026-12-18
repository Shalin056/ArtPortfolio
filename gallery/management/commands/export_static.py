"""
Render the public gallery to a folder of plain files.

The public site is one page built from the database, and nothing on it
needs a server at request time: filtering and the lightbox are client
side. So it can be served as static files, which is what lets it sit on
free hosting that never sleeps.

    python manage.py export_static            # -> dist/
    python manage.py export_static --out www  # somewhere else

What comes out:

    dist/index.html      the gallery, fully rendered
    dist/404.html        same page, so a bad path still shows the work
    dist/static/...      collectstatic output (hashed, long-cacheable)
    dist/media/...       the artwork images

Admin and the REST API are deliberately not exported. They need a
server; the Render deployment is where they live.
"""

import re
import shutil
from pathlib import Path

from django.conf import settings
from django.core.management import call_command
from django.core.management.base import BaseCommand
from django.test import Client, override_settings


class Command(BaseCommand):
    help = "Render the public gallery to a folder of static files."

    def add_arguments(self, parser):
        parser.add_argument(
            "--out", default="dist",
            help="Output folder, relative to the project root. Default: dist",
        )
        parser.add_argument(
            "--host", default="localhost",
            help="Host used while rendering. Must be in ALLOWED_HOSTS.",
        )

    def handle(self, *args, **options):
        out = Path(settings.BASE_DIR) / options["out"]
        host = options["host"]

        if out.exists():
            shutil.rmtree(out)
        out.mkdir(parents=True)

        # Build the manifest first: with CompressedManifestStaticFilesStorage
        # the {% static %} tag resolves to hashed filenames, and those only
        # exist once collectstatic has run.
        #
        # Django's admin and DRF ship ~600 files of their own CSS and JS.
        # Neither is part of the public page, and neither is reachable on a
        # static host, so they are left out rather than published.
        call_command(
            "collectstatic", interactive=False, verbosity=0, clear=True,
            ignore_patterns=["admin", "rest_framework"],
        )

        html = self._render(host) + self._stamp()
        (out / "index.html").write_text(html, encoding="utf-8")
        (out / "404.html").write_text(html, encoding="utf-8")

        pages = self._render_pieces(out, host)
        self._write_sitemap(out, pages)

        self._write_headers(out, html)
        self._write_routes(out)
        self._copy_studio(out)

        static_files = self._copy(Path(settings.STATIC_ROOT), out / "static")
        media_files = self._copy(Path(settings.MEDIA_ROOT), out / "media")

        size = sum(p.stat().st_size for p in out.rglob("*") if p.is_file())
        self.stdout.write(self.style.SUCCESS(
            f"Exported to {out}: {len(html):,} bytes of HTML, "
            f"{static_files} static file(s), {media_files} media file(s), "
            f"{size / 1e6:.1f} MB total."
        ))

    def _render_pieces(self, out, host):
        """A page per drawing, at /work/<slug>/.

        Without these the site has one URL for 83 drawings: nothing can be
        linked on its own, and every link shows the same preview card. Each
        page carries its own preview image, so sending someone a piece
        shows that piece.
        """
        from gallery.models import Artwork

        client = Client(headers={"host": host})
        slugs = list(
            Artwork.objects.filter(is_published=True).values_list("slug", flat=True)
        )
        written = []
        with override_settings(DEBUG=False):
            for slug in slugs:
                r = client.get(f"/work/{slug}/")
                if r.status_code != 200:
                    raise RuntimeError(f"/work/{slug}/ returned {r.status_code}")
                body = r.content.decode("utf-8")
                self._guard(body, f"/work/{slug}/")
                d = out / "work" / slug
                d.mkdir(parents=True, exist_ok=True)
                (d / "index.html").write_text(body, encoding="utf-8")
                written.append(f"/work/{slug}/")
        self.stdout.write(f"  {len(written)} piece page(s) written")
        return written

    def _write_sitemap(self, out, pages):
        """List every page, so a crawler finds the pieces without scripting.

        robots.txt gets the Sitemap line too; Cloudflare serves a default
        robots.txt otherwise, which does not mention one.
        """
        from gallery import content

        base = ((content.site().get("meta") or {}).get("base_url") or "").rstrip("/")
        urls = ["/"] + list(pages)
        body = ["<?xml version=\"1.0\" encoding=\"UTF-8\"?>",
                "<urlset xmlns=\"http://www.sitemaps.org/schemas/sitemap/0.9\">"]
        for u in urls:
            body.append(f"  <url><loc>{base}{u}</loc></url>")
        body.append("</urlset>")
        (out / "sitemap.xml").write_text("\n".join(body) + "\n", encoding="utf-8")
        (out / "robots.txt").write_text(
            f"User-agent: *\nAllow: /\nSitemap: {base}/sitemap.xml\n", encoding="utf-8"
        )
        self.stdout.write(f"  sitemap.xml with {len(urls)} url(s), robots.txt written")

    def _copy_studio(self, out):
        """Ship the studio, the worker, and the content the studio reads.

        The worker intercepts /api/save only; every other path falls through
        to the static files, so the public site is unchanged by its presence.
        Cloudflare Access is what keeps /studio private, and the worker
        re-checks the token before it writes anything.
        """
        root = Path(settings.BASE_DIR)
        pairs = [
            (root / "deploy" / "studio.html", out / "studio" / "index.html"),
            (root / "deploy" / "_worker.js", out / "_worker.js"),
        ]
        for src, dst in pairs:
            if not src.is_file():
                self.stdout.write(self.style.WARNING(f"  missing, not shipped: {src.name}"))
                continue
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(src, dst)

        content_src = root / "content"
        if content_src.is_dir():
            dst = out / "content"
            dst.mkdir(parents=True, exist_ok=True)
            n = 0
            for f in content_src.glob("*.json"):
                shutil.copy2(f, dst / f.name)
                n += 1
            self.stdout.write(f"  studio shipped, {n} content file(s) published")

    def _write_routes(self, out):
        """Which paths are allowed to wake the worker.

        _worker.js runs in what Cloudflare calls advanced mode, where the
        worker "assumes full control of all incoming HTTP requests". That
        is true of every stylesheet and every drawing, not just the API:
        each one woke the worker, which passed it straight to the static
        files and in doing so spent one of the 100,000 free requests a
        day. A visit costs 13 requests before scrolling and about 30
        after, which put the ceiling somewhere near a few thousand
        visitors a day - and because the worker serves everything, going
        over would have taken the drawings down with the comments.

        Static requests are free and unlimited again as soon as they stop
        invoking a function, so this names the only paths that need one.
        Anything not listed is served straight from the edge.
        """
        import json as _json

        (out / "_routes.json").write_text(
            _json.dumps({"version": 1, "include": ["/api/*"], "exclude": []}, indent=2) + "\n",
            encoding="utf-8",
        )
        self.stdout.write("  _routes.json written (the worker runs on /api/* only)")

    def _write_headers(self, out, html):
        """Security headers for the host to send with every response.

        Cloudflare Pages reads this file from the root of the build. The
        script hash is computed from the page just rendered rather than
        pasted in: hard-coding it means the day someone edits that inline
        script, the browser silently refuses to run it and the theme
        flashes on every load with nothing in the logs to explain why.
        """
        import base64, hashlib, re

        # Every page the build wrote, not just the gallery. The piece pages
        # carry their own inline theme guard; hashing only index.html left
        # that script out of the policy, so the browser would refuse to run
        # it and those pages would flash white for anyone using dark mode.
        docs = [html]
        for f in sorted(out.glob("work/*/index.html")):
            docs.append(f.read_text(encoding="utf-8"))
        blocks = []
        for doc in docs:
            # Only scripts the browser actually runs. A data block - the
            # embedded gallery, or a piece page's schema.org record - is
            # never executed and needs no hash; hashing them put one
            # useless entry per page into the policy header.
            blocks += [
                body for attrs, body in re.findall(
                    r"<script([^>]*)>(.*?)</script>", doc, re.S
                ) if "json" not in attrs.lower()
            ]
        hashes = " ".join(sorted({
            "'sha256-" + base64.b64encode(hashlib.sha256(b.encode()).digest()).decode() + "'"
            for b in blocks if b.strip()
        }))

        csp = (
            "default-src 'self'; "
            "base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'none'; "
            "img-src 'self' data:; "
            "style-src 'self' https://fonts.googleapis.com; "
            "font-src 'self' https://fonts.gstatic.com; "
            f"script-src 'self' {hashes}; "
            "connect-src 'self'; "
            "upgrade-insecure-requests"
        )
        # Cloudflare applies EVERY matching rule, and a page served two
        # content security policies must satisfy both. A /* rule here would
        # therefore also bind /studio, whose own policy needs different
        # hashes, and the stricter intersection blocks the editor outright.
        # So the public policy names the public paths instead of /*.
        lines = [
            "# Generated by manage.py export_static - do not edit by hand.",
            "/",
            f"  Content-Security-Policy: {csp}",
            "  Strict-Transport-Security: max-age=63072000",
            "  X-Frame-Options: DENY",
            "  X-Content-Type-Options: nosniff",
            "  Referrer-Policy: strict-origin-when-cross-origin",
            "  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()",
            "  Cross-Origin-Opener-Policy: same-origin",
            "",
            "# Content is immutable per deploy; the HTML is not.",
            "/static/*",
            f"  Content-Security-Policy: {csp}",
            "  Cache-Control: public, max-age=31536000, immutable",
            "/media/*",
            f"  Content-Security-Policy: {csp}",
            "  Cache-Control: public, max-age=31536000, immutable",
            "/404.html",
            f"  Content-Security-Policy: {csp}",
            # The per-piece pages. Named explicitly for the same reason as
            # the rest: a /* rule would also bind /studio, whose policy
            # needs different hashes, and the browser must satisfy both.
            "/work/*",
            f"  Content-Security-Policy: {csp}",
            "  Strict-Transport-Security: max-age=63072000",
            "  X-Frame-Options: DENY",
            "  X-Content-Type-Options: nosniff",
            "  Referrer-Policy: strict-origin-when-cross-origin",
            "  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=()",
            "  Cross-Origin-Opener-Policy: same-origin",
        ]
        studio = Path(settings.BASE_DIR) / "deploy" / "studio.html"
        if studio.is_file():
            # The studio is a separate document with its own inline script and
            # style. Without a policy of its own the site-wide one blocks both,
            # and the editor loads as an unstyled page that does nothing.
            doc = studio.read_text(encoding="utf-8")
            s_hashes = " ".join(
                "'sha256-" + base64.b64encode(hashlib.sha256(b.encode()).digest()).decode() + "'"
                for b in re.findall(r"<script[^>]*>(.*?)</script>", doc, re.S) if b.strip()
            )
            t_hashes = " ".join(
                "'sha256-" + base64.b64encode(hashlib.sha256(b.encode()).digest()).decode() + "'"
                for b in re.findall(r"<style[^>]*>(.*?)</style>", doc, re.S) if b.strip()
            )
            studio_csp = (
                "default-src 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; "
                "form-action 'none'; img-src 'self' data: blob:; "
                f"style-src 'self' {t_hashes} https://fonts.googleapis.com; "
                "font-src 'self' https://fonts.gstatic.com; "
                f"script-src 'self' {s_hashes}; connect-src 'self'; upgrade-insecure-requests"
            )
            lines += [
                "",
                "# The editor: its own inline script and style, and never cached.",
                "/studio/*",
                f"  Content-Security-Policy: {studio_csp}",
                "  Cache-Control: no-store",
                "  X-Robots-Tag: noindex, nofollow",
                "",
                "# Content the editor reads; must not be served stale.",
                "/content/*",
                "  Cache-Control: no-store",
            ]

        (out / "_headers").write_text("\n".join(lines) + "\n", encoding="utf-8")
        n = sum(1 for b in blocks if b.strip())
        self.stdout.write(f"  _headers written ({n} inline script hash(es))")

    def _stamp(self):
        """A build marker, so you can tell which deploy a page came from.

        Without it, two builds of unchanged content are indistinguishable
        once served, and there is no way to check whether a URL is showing
        the latest deploy or a stale one.
        """
        import datetime, os, subprocess

        sha = os.environ.get("GITHUB_SHA", "")
        if not sha:
            try:
                sha = subprocess.run(
                    ["git", "rev-parse", "HEAD"],
                    capture_output=True, text=True, timeout=5,
                    cwd=settings.BASE_DIR,
                ).stdout.strip()
            except Exception:
                sha = "unknown"
        when = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        return f"\n<!-- build {sha[:12] or 'unknown'} at {when} -->\n"

    def _render(self, host):
        # Render with DEBUG off. This is not a tidiness point: Django's
        # hashed-filename storage deliberately returns the PLAIN name while
        # DEBUG is on, so a build with DEBUG left at its default emitted
        # <link href="static/gallery/site.css"> and then the headers told
        # browsers to keep that URL for a year as immutable. The result was
        # a site whose stylesheet could never be updated for anyone who had
        # already visited. With DEBUG off the tag resolves to the hashed
        # name, which is what makes the long cache safe.
        with override_settings(DEBUG=False):
            response = Client(headers={"host": host}).get("/")
            if response.status_code != 200:
                raise RuntimeError(
                    f"The homepage returned {response.status_code}, not 200. "
                    f"If this is 400, add {host!r} to ALLOWED_HOSTS."
                )
            html = response.content.decode("utf-8")

        # The serializer builds absolute image URLs from the request, which
        # would bake the build machine's hostname into the page. Strip the
        # origin so every reference is root-relative and works on any domain.
        for origin in (f"http://{host}", f"https://{host}"):
            html = html.replace(origin, "")

        if "testserver" in html:
            raise RuntimeError("A build hostname leaked into the page.")

        self._guard(html, "/")
        return html

    def _guard(self, html, where):
        """Refuse to publish a page with template syntax still in it.

        This caught nothing until a four-line {# #} comment shipped and
        printed itself at the top of every page: the hash form is
        single-line only, so Django treated it as ordinary text. A check
        for unresolved {{ }} and {% %} alone would have missed it, which
        is why {# and #} are in this list.

        The page embeds its gallery as JSON, and nested objects there end
        in "}}" perfectly legitimately, so scan the markup only.
        """
        markup = re.sub(r"<script\b.*?</script>", "", html, flags=re.S | re.I)
        for token in ("{{", "}}", "{%", "%}", "{#", "#}"):
            if token in markup:
                i = markup.index(token)
                raise RuntimeError(
                    f"Template syntax {token!r} reached the built page "
                    f"{where} at character {i}: "
                    f"...{markup[max(0, i - 60):i + 60]}..."
                )

    def _copy(self, src, dst):
        if not src.is_dir():
            self.stdout.write(self.style.WARNING(f"Nothing to copy from {src}"))
            return 0
        shutil.copytree(src, dst)
        return sum(1 for p in dst.rglob("*") if p.is_file())
