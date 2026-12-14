"""Turn a passphrase into the values the worker stores.

Two values come out and they are not alike: one is a one-way hash, the
other is a live signing key. They print with different warnings for that
reason, because describing them as one thing once led to the key being
pasted where it should not have been.

    python manage.py studio_hash

It asks for the passphrase without echoing it and prints two environment
variables to paste into Cloudflare. The passphrase itself is never written
anywhere: only a PBKDF2 hash of it leaves this machine, which is useless
for signing in.
"""

import base64
import getpass
import hashlib
import secrets

from django.core.management.base import BaseCommand

# A Cloudflare Worker gets a small CPU budget per request, and PBKDF2 is
# deliberately expensive. 210,000 iterations is the right number on a
# server and far too many here: the worker is killed mid-derivation and
# the browser sees an opaque 500. This is the compromise, and it is why
# the command insists on a long passphrase: against 32 random characters
# the iteration count stops mattering, because there is nothing to guess.
ITERATIONS = 50_000
MIN_LENGTH = 16


class Command(BaseCommand):
    help = "Make STUDIO_PASS_HASH and STUDIO_COOKIE_SECRET for the studio."

    def add_arguments(self, parser):
        parser.add_argument(
            "--suggest", action="store_true",
            help="Print a strong random passphrase instead of asking for one.",
        )

    def handle(self, *args, **options):
        if options["suggest"]:
            words = secrets.token_urlsafe(24)
            self.stdout.write("\nA passphrase you could use:\n\n    " + words + "\n")
            self.stdout.write(
                "\nStore it in a password manager now. Then run this command again "
                "without --suggest and paste it in.\n"
            )
            return

        first = getpass.getpass("Passphrase: ")
        if len(first) < MIN_LENGTH:
            self.stderr.write(self.style.ERROR(
                f"Too short: {len(first)} characters, needs at least {MIN_LENGTH}. "
                "A slow hash protects a weak passphrase only so far; length is what "
                "actually makes guessing hopeless. Try --suggest."
            ))
            return
        if first != getpass.getpass("Again: "):
            self.stderr.write(self.style.ERROR("They did not match; nothing was generated."))
            return

        salt = secrets.token_bytes(16)
        digest = hashlib.pbkdf2_hmac("sha256", first.encode("utf-8"), salt, ITERATIONS, dklen=32)
        stored = "pbkdf2${}${}${}".format(
            ITERATIONS,
            base64.b64encode(salt).decode(),
            base64.b64encode(digest).decode(),
        )

        self.stdout.write("\nAdd both to Cloudflare Pages: Settings, Variables and secrets,")
        self.stdout.write("Production. Set the type of each to Secret, not Text.\n")

        self.stdout.write(self.style.SUCCESS("\nSTUDIO_PASS_HASH"))
        self.stdout.write(stored)
        self.stdout.write(
            "  A one-way hash. It cannot be turned back into your passphrase, so\n"
            "  showing it to someone costs you little."
        )

        self.stdout.write(self.style.WARNING("\nSTUDIO_COOKIE_SECRET"))
        self.stdout.write(secrets.token_urlsafe(48))
        self.stdout.write(self.style.WARNING(
            "  THIS ONE IS A LIVE KEY, NOT A HASH. It signs the session cookie.\n"
            "  Anyone who sees it can forge a signed session and get into the\n"
            "  studio WITHOUT your passphrase. Treat it exactly like a password:\n"
            "  paste it into Cloudflare and nowhere else, ever. If it is seen by\n"
            "  anyone, or pasted into a chat or an issue, run this command again\n"
            "  and replace both values."
        ))

        self.stdout.write(
            "\nThe passphrase itself goes in a password manager and nowhere else.\n"
        )
