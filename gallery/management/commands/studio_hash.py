"""Turn a passphrase into the value the worker stores.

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

ITERATIONS = 210_000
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

        self.stdout.write("\nPaste these into Cloudflare Pages, Settings, Environment variables.")
        self.stdout.write("Mark both as encrypted.\n")
        self.stdout.write(self.style.SUCCESS("\nSTUDIO_PASS_HASH"))
        self.stdout.write(stored)
        self.stdout.write(self.style.SUCCESS("\nSTUDIO_COOKIE_SECRET"))
        self.stdout.write(secrets.token_urlsafe(48))
        self.stdout.write(
            "\nThe hash cannot be turned back into your passphrase, so this output "
            "is safe to copy and paste. The passphrase itself should go in a password "
            "manager and nowhere else.\n"
        )
