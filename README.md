# Shalin Bhavsar — Portfolio (Django, exported to a static site)

Django builds the page; what gets deployed is a folder of plain files
on Cloudflare Pages, with no database and no server at request time.
Visitors can only read: the published site has no form, no write
endpoint and nothing to log in to.

Editing happens in two places. `/studio` is a private editor on the
live site, gated by a passphrase, that commits its changes back to this
repository. Django's `/admin/` still exists when you run the project
locally, but it is not part of the deployed site.

## How it's put together

- **`gallery/models.py`** — the `Artwork` model: title, medium,
  portrait flag, date label, image, description, display order, and a
  publish toggle so you can hide a piece without deleting it. The media
  are graphite, ink, col-erase, coloured pencil, acrylic, alcohol
  marker, alcohol marker with digital colour, and mixed. The last two
  are kept apart on purpose: "mixed media" would hide which part of a
  page was drawn by hand, which is the thing a studio is looking for.
- **`gallery/admin.py`** — the admin interface where you'll actually
  add new work: upload an image, fill in the fields, save. Includes a
  live thumbnail preview.
- **`gallery/views.py` + `gallery/urls.py`** — the public homepage
  (server-rendered from the database) and a read-only REST API at
  `/api/artworks/` (built with Django REST Framework), which supports
  `?medium=ink` filtering if you ever want to build another frontend
  against it.
- **`content/pieces.json` + `content/site.json`** — every piece and
  every editable string on the page. These were pulled out of the Python
  and the template so the studio can rewrite them safely: a bad edit can
  only produce bad JSON, never broken code. `load_portfolio` reads
  `pieces.json`; the module-level `WORKS` list is empty and filled at
  run time. `site.json` also holds a `meta` block — title, description
  and base URL — which feeds the Open Graph and Twitter tags, so the
  card that appears when someone pastes the link into a message is
  editable from the studio like everything else.
- **`deploy/_worker.js` + `deploy/studio.html`** — the passphrase gate
  and the editor. The worker handles `/api/*` only; everything else
  falls through to the static files.
- **`static/gallery/`** — the site's CSS/JS (same graphite-and-paper
  visual design as before, now driven by the database instead of a
  hardcoded list), plus `og-card.jpg`, the 1200×630 image a pasted link
  shows. That card is a built file rather than a piece pulled from the
  gallery, so reordering or replacing artwork can never quietly change
  what a shared link looks like.
- **`gallery/management/commands/export_static.py`** — renders the
  public page to `dist/` as plain files (HTML, CSS, JS, images) so it
  can be hosted anywhere static, with no server at request time. It
  renders with `DEBUG` forced off, which is load-bearing rather than
  tidy: Django's hashed-filename storage returns the plain name while
  `DEBUG` is on, and the generated `_headers` marks `/static/*`
  immutable for a year. Plain names plus a year-long cache means a CSS
  change never reaches anyone who has visited before. It also writes the
  Content-Security-Policy, with the hashes of the inline scripts
  computed from the HTML it just built.

  It then refuses to publish a page containing `{{`, `}}`, `{%`, `%}`,
  `{#` or `#}`. Django's `{# #}` comment is single-line only; written
  across several lines it is not a comment at all, and the text prints
  itself at the top of every page. That shipped once. The check skips
  `<script>` contents, because the gallery is embedded there as JSON and
  nested objects legitimately end in `}}`.
- **`gallery/mediastamp.py`** — appends `?v=<hash of the file's bytes>`
  to every `/media/` URL. Artwork files keep their name when the drawing
  behind them changes, and `/media/*` is served immutable for a year, so
  without this a returning visitor keeps the old picture and a swap is
  invisible to exactly the people who have been here before. A changed
  file gets a new URL; an unchanged one keeps its URL and stays cached.
- **`portfolio_site/settings.py`** — reads all environment-specific
  config (secret key, database, media storage) from environment
  variables, so the same code runs locally on SQLite and in
  production on PostgreSQL without edits.

## Run it locally

Nothing external is needed: no database to install, no accounts, no
keys. `DEBUG` defaults to on, the database falls back to a SQLite file
in this folder, and images are served straight off disk.

**Windows (PowerShell)**, from this folder:

```powershell
python -m venv venv
venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env
python manage.py migrate
python manage.py load_portfolio
python manage.py runserver 8042
```

**macOS / Linux**:

```bash
python3 -m venv venv
source venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
python3 manage.py migrate
python3 manage.py load_portfolio
python3 manage.py runserver 8042
```

Then open `http://127.0.0.1:8042/`.

Notes:

- **`.env` is optional locally.** Every setting has a working default,
  so the site runs without one. Copying `.env.example` just gives you
  somewhere to put a real `SECRET_KEY`. It is gitignored, so a fresh
  clone won't have it.
- **`load_portfolio`** loads the 48 curated pieces from
  `seed_images/portfolio/`. It matches on slug and updates in place, so
  running it again is safe and won't duplicate anything. Add `--retire`
  to unpublish anything outside that selection.
- **`seed_artwork`** is the older, smaller seed command, kept only for
  reference. Use `load_portfolio`.
- **The port is deliberate.** 8000 is taken by another project on this
  machine, so pass a port explicitly. Any free one works.
- **Admin:** run `python manage.py createsuperuser` once, then log in at
  `http://127.0.0.1:8042/admin/` to add or edit pieces through the
  browser instead of editing `load_portfolio.py`.

## The studio: editing the site from the site

`/studio` is a private editor. It changes page text, every piece's title,
caption, section, order and visibility, and it can add a drawing. Saving
commits the change to this repository, so an edit is a normal commit you
can read in a diff and revert like anything else, and the live site
rebuilds itself a couple of minutes later.

Nothing about the public site changes. It is still static files with no
write path; `/api/save` is the one exception and it writes only to
`content/*.json` and `seed_images/portfolio/`.

### It is off until you configure it

Until the values below are set, the worker has nothing to check anyone
against, so **signing in is impossible and `/api/save` refuses**. That is
deliberate: a half-configured editor should not be a door standing open.

### 1. Make a passphrase and its hash

```bash
python manage.py studio_hash --suggest
```

Put that passphrase in a password manager. Then:

```bash
python manage.py studio_hash
```

It asks for the passphrase without echoing it and prints
`STUDIO_PASS_HASH` and `STUDIO_COOKIE_SECRET`. **These are not the same
kind of value.**

- `STUDIO_PASS_HASH` is a one-way hash. It cannot be turned back into
  the passphrase, and showing it to someone costs you little.
- `STUDIO_COOKIE_SECRET` is a **live signing key**, not a hash. Anyone
  holding it can forge a valid session cookie and write to this
  repository through the studio without ever knowing the passphrase.
  Treat it exactly like a password: it goes from your terminal into
  Cloudflare and nowhere else. Never paste it into a chat, an issue, or
  a screenshot.

If either value is ever exposed, generate both again and redeploy.

### 2. Make a GitHub token

**Settings → Developer settings → Personal access tokens →
Fine-grained.** Repository access: only `ArtPortfolio`. Permissions:
**Contents → Read and write**, nothing else. Copy it once.

### 3. Give the worker its environment

Pages project → **Settings → Environment variables → Production**. Add
these, marking the first, second and third as encrypted:

```
STUDIO_PASS_HASH        pbkdf2$50000$...    from step 1
STUDIO_COOKIE_SECRET    from step 1
GITHUB_TOKEN            from step 2
GITHUB_REPO             Shalin056/ArtPortfolio
GITHUB_BRANCH           main
```

Redeploy once so the worker picks them up.

### Why a passphrase and not a login provider

Cloudflare Access would be stronger: real identity, one-time codes, the
option of MFA. It also requires a card on file with standing authorisation
to charge for usage beyond the free limits, and nothing else in this
project can bill you at all. That trade was made deliberately.

What the passphrase route does to narrow the gap:

- the passphrase is never stored, only a PBKDF2-SHA256 hash of it at
  50,000 iterations. 210,000 would be the right number on a server and
  does not work here: a Cloudflare Worker gets a few milliseconds of CPU
  per request and is killed part-way through the derivation, which
  surfaces as an opaque `error 1101`. The verifier refuses any stored
  hash asking for more than it can afford, and says so. The lower count
  is why `studio_hash` insists on sixteen characters and offers
  thirty-two random ones: against those, the iteration count stops
  mattering, because there is nothing to guess;
- comparison is constant time, so timing leaks nothing;
- a wrong answer is delayed, which makes online guessing hopeless against
  a long passphrase;
- success sets a signed, HttpOnly, Secure, SameSite=Strict cookie that
  lasts eight hours, so the passphrase travels once rather than on every
  save;
- writes are confined to `content/*.json` and `seed_images/portfolio/`,
  so even a flaw in the editor cannot reach the workflow or the app code;
- every change lands as an ordinary commit, so anything unwanted is
  visible in the history and revertible.

The honest residual risk: there is no second factor. If the passphrase
leaks, someone can edit captions and add images until you rotate it.
Rotating is one run of `studio_hash` and one environment variable.

## Deploying for free

Two pieces, both on permanently free tiers:

| | What it is | Who uses it | Sleeps? |
|---|---|---|---|
| **Public site** | Static export on Cloudflare Pages | Anyone you send the link to | Never |
| **Admin** | Django on Render, database on Neon | Only you | Yes, and that's fine |

The public site is the link you hand to a studio, so it has to be
instant. It is a folder of plain files with no database and no server
behind it, which means nothing to spin up, nothing to expire and no
cold start.

The admin is a tool for one person. It can take a minute to wake up
because the only one waiting is you.

### Part 1: the public site

Everything the build needs is already in this repo, so this part takes
one account.

1. Sign up at [cloudflare.com](https://cloudflare.com) (no card).
2. Build the folder locally: `python manage.py export_static`.
3. **Workers & Pages → Create → Pages → Upload assets.** Name the
   project `shalin-portfolio` (it must match the name in
   `.github/workflows/deploy-static.yml`), drag in the `dist` folder,
   deploy. This creates a *Direct Upload* project, which is what the
   workflow publishes into. Do not use **Connect to Git**: that makes
   Cloudflare do the building, and the two fight over the same project.
4. **My Profile → API Tokens → Create Token → Custom token.**
   Permission: **Account → Cloudflare Pages → Edit**. Nothing else.
   The Workers templates do not cover Pages.
5. Copy your Account ID from the URL of the Workers & Pages dashboard,
   or from the API section of any zone's overview page.
6. In GitHub, **Settings → Secrets and variables → Actions → New
   repository secret**, add `CLOUDFLARE_API_TOKEN` and
   `CLOUDFLARE_ACCOUNT_ID`.
7. Push to `main`, or run the workflow by hand from the Actions tab.

The site is then live at `https://shalin-portfolio.pages.dev`, and
every push to `main` redeploys it. A custom domain is free under the
project's **Custom domains** tab, HTTPS included.

To see exactly what will be published, build it locally:

```bash
python manage.py export_static
python -m http.server 8055 --directory dist
```

### Part 2: the admin

Only worth doing if you want to add pieces from a browser instead of
editing `load_portfolio.py`. Skip it otherwise; Part 1 stands alone.

1. **Database.** Sign up at [neon.tech](https://neon.tech), create a
   project, copy the connection string
   (`postgres://USER:PASSWORD@HOST/DBNAME?sslmode=require`). The free
   plan does not expire. Render's own free Postgres *does*, after 30
   days, which is why the database lives here instead.
2. **Image storage.** Sign up at
   [cloudinary.com](https://cloudinary.com) and copy the
   **CLOUDINARY_URL** (`cloudinary://API_KEY:API_SECRET@CLOUD_NAME`).
   Render's free disk is wiped on every restart, so without this any
   image you upload through the admin disappears.
3. **Web service.** At [render.com](https://render.com): **New → Web
   Service**, connect the repo.
   - Build: `pip install -r requirements.txt && python manage.py collectstatic --noinput`
   - Start: `gunicorn portfolio_site.wsgi`
   - Instance type: **Free**
   - Environment variables: `SECRET_KEY` (any long random string),
     `DEBUG=False`, `ALLOWED_HOSTS=your-app.onrender.com`,
     `DATABASE_URL`, `CLOUDINARY_URL`
   - Migrations run automatically from the `release` line in `Procfile`.
4. Create your login and load the existing pieces, from Render's shell
   or locally with `DATABASE_URL` pointed at Neon:

   ```bash
   python manage.py createsuperuser
   python manage.py load_portfolio
   ```

### Keeping the two in sync

This is the part that matters. By default the static build reads the
**repo**, so work added through the admin would never appear publicly.

To connect them, add the same two values as GitHub Actions secrets:

- `DATABASE_URL`
- `CLOUDINARY_URL`

The workflow then skips the seed and builds from the live database
instead. After adding a piece in the admin, trigger **Deploy static
site** from the Actions tab and the public site catches up.

Without those secrets the admin is a scratchpad: real, usable, but
invisible to visitors.

### What each free tier actually gives you

Checked November 2026; these change, so confirm before relying on them.

- **Cloudflare Pages:** unlimited bandwidth on static assets, 500
  builds a month, 20,000 files and 25 MiB per file. This site is about
  26 MB across 87 files. Every push to `main` spends one of the 500
  builds, so batch small edits rather than pushing each one.
- **Neon:** no expiry, 1 GB storage per project, 100 compute-hours a
  month, suspends rather than bills when exceeded. Compute sleeps after
  5 minutes idle.
- **Cloudinary:** 25 credits a month, where a credit is roughly 1 GB of
  storage or 1 GB of bandwidth. The whole image set is 12 MB.
- **Render free:** 512 MB RAM, 750 instance-hours a month per
  workspace, spins down after 15 minutes idle and takes 30 to 60
  seconds to wake. No persistent disk. Render's docs say not to use
  free instances for production, which is the other reason the public
  site is not on it.

## Adding new artwork

Nothing reaches the public site until the static build runs. That is
the trade for a site that never sleeps.

**Through the repo** (no accounts beyond GitHub, and the build stays
reproducible):

1. Put the image in `seed_images/portfolio/`, resized to about 1800px
   on the long edge.
2. Add an entry to `content/pieces.json`: `slug`, `file`, `section`,
   `title`, `medium`, `date`, `alt`, `desc`, `portrait`, `published`,
   `order`. (The `WORKS` list in `load_portfolio.py` is empty and filled
   from this file; editing the Python does nothing.)
3. Commit and push. The workflow rebuilds and redeploys.

Replacing an image while keeping its filename works end to end: the
loader compares the bytes rather than the name, so the new file is
picked up, and its URL is stamped with a hash of those bytes, so a
browser holding the old picture actually fetches the new one.

**Or just use `/studio`**, which does all of the above from the live
site and commits it for you.

**Through the admin** (needs Part 2, and the two sync secrets):

1. Go to `https://your-app-name.onrender.com/admin/`, log in.
2. **Artworks → Add artwork**, upload the image, fill in the fields,
   save.
3. Run **Deploy static site** from the repo's Actions tab.

The second route is quicker in the moment, but the piece then exists
only in Neon and Cloudinary, not in this repo. The first keeps
everything in version control.

## Switching to MSSQL later

You mentioned having MSSQL available too. This project uses
PostgreSQL because it has a genuinely free, no-expiry hosted tier
(Neon) that fits a personal portfolio well, whereas free hosted MSSQL
options are far more limited. If you'd rather run this against MSSQL
(e.g. on infrastructure you already have), swap the database backend
to `mssql-django` and point `DATABASE_URL`-equivalent settings at your
SQL Server instance — the models, admin, and API don't need to change.
