# Shalin Bhavsar — Portfolio (Django, exported to a static site)

Django builds the page; what gets deployed is a folder of plain files
on Cloudflare Pages, with no database and no server behind the pages.
Visitors have nothing to log in to. What they can do is comment on a
drawing, "ink" it (the like) and turn a comment into English; one small
worker under `/api/` handles those, and nothing else needs it.

Editing happens in two places. `/studio` is a private editor on the
live site, gated by a passphrase, that commits its changes back to this
repository. Django's `/admin/` still exists when you run the project
locally, but it is not part of the deployed site.

## How it's put together

- **`gallery/models.py`** — the `Artwork` model: title, medium,
  portrait flag, date label, image, description, character, universe,
  display order, and a publish toggle so you can hide a piece without
  deleting it. `universe` drives the second row of filters, the one
  that browses by who the drawing is of rather than how it was made. It
  is `dc`, `marvel`, `image` or `original`, and only the three
  publishers get a chip. `character` has no chip; it feeds the search
  box and the related drawings. The media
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
  falls through to the static files. It also serves the endpoints
  behind the comment box on each drawing. `/api/note-ticket` issues a
  signed, timestamped ticket when somebody starts; posting, editing and
  deleting are accepted only with a ticket between three seconds and two
  hours old, and the page waits out the three seconds itself;
  `/api/notes?slug=` reads them back. The same box appears in two places
  — inside the opened drawing on the gallery, and on each
  `/work/<slug>/` page — and `static/gallery/notes.js` drives both,
  reading the slug from a hidden field that the lightbox rewrites each
  time the drawing changes. See "How comments are stored" below.
- **The opened drawing** (the lightbox, in `static/gallery/site.js`) —
  carries the drawing, arrows to the next and previous piece, the
  comment box pointed at whatever is on screen, and a panel of related work. The
  arrows walk the *filtered* list, so searching for Batman and pressing
  next gives the next Batman, and they wrap. Opening pushes one history
  entry; stepping replaces it, so one press of back always closes the
  lightbox however far the visitor has walked. The related panel shows
  other drawings of the same character, falling back to the same section
  for studies and original designs, which have no character.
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

The site is set in three faces, named once at the top of
`static/gallery/site.css` as `--font-display`, `--font-body` and
`--font-mono`. The display face is Caveat, a handwritten one, and it
carries the headings, the logo and the nav; running text stays in Work
Sans, because handwriting is hard to read at paragraph length. Caveat
sits small for its point size, so everything set in it is scaled up
where it is used. Changing the look of the site is a matter of changing
those three variables and the Google Fonts link in the two templates.

### Finding your way around 83 drawings

Three things narrow the gallery and they **combine**: what kind of work
it is (a section or a medium), who it is of (a publisher), and the search
box, which is how to find one character. One filter at a time could not answer "Batman, in
ink", which is the question a studio actually asks.

- Each row of buttons holds one of those dimensions and keeps its own
  active button, so each row has its own sliding pill.
- Every button carries the number of drawings it would leave, counted
  against whatever else is already applied. A button that would leave
  none is dimmed and does nothing, so no click reaches an empty page.
- The state lives in the address: `?kind=ink&who=universe:dc&q=batman`.
  That makes a narrowed gallery shareable and reloadable. It is written
  with `replaceState`, not `pushState`, so typing in the search box does
  not leave one history entry per letter. A value in the address that no
  longer has a button falls back to everything rather than showing a
  blank page.
- `#work` is added to the address only while something is applied, so a
  shared filter lands on the drawings. A plain visit opens at the top.
  It used to be added on every load, and the browser obeyed it by
  scrolling everybody past the opening. Since old links still carry it,
  arriving from outside on a bare `/#work` opens at the top as well;
  "All work" on a drawing's own page still goes to the work.
- Below 760px the rows stop wrapping and scroll sideways instead. They
  used to wrap to eleven lines — 550px, 68% of a phone screen, before a
  single drawing. They are now 98px. The pill accounts for the row's
  `scrollLeft`, and a chip restored from a shared link scrolls itself
  into view.
- The rows are **shut by default**, behind a funnel button beside the
  search box. Even at 98px they were the first thing on a phone, and the
  work is the point of the page; with them shut a drawing is on the first
  screen. The panel opens with `grid-template-rows: 0fr → 1fr` rather
  than a height, so it opens to whatever the rows need — a fourth row, or
  a chip wrapping on a narrow screen, would make a written-down height
  wrong. Opening re-measures the pills, since until then the rows were
  clipped to nothing and no button could be measured.
- A shut panel would hide why a gallery is short, so the button carries a
  **count** of what is applied, and a shared link that arrives already
  narrowed **opens the panel itself**. Sorting is left out of that count:
  it is always set to one thing or the other, so counting it would mean
  the badge never read zero.
- The panel ends with **Clear filters**, which resets all three
  dimensions and empties the search box. It is hidden until something is
  applied. The search box counts for that even though it is left out of
  the badge — the badge says what the shut panel is hiding, while this
  clears the typed words too.

### How the grid stays even

Two things, and the second only works because of the first.

Drawings are grouped by shape within each section — see `gallery_order`
and `Artwork.shape` in `gallery/models.py`, which band on the measured
`aspect` of the file. Then each shape gets its own tile frame: 4:5 for
tall, 1:1 for square, 4:3 for wide.

Every tile used to be the same 4:5 box with the drawing fitted inside,
so a wide drawing floated in it with deep empty bands while a tall one
filled it — identical frames, very different-looking drawings. Across
all 83, the share of a tile the drawing actually covers went from 80% to
92%, and tiles less than 70% full went from 15 to 1. Nothing is cropped:
`object-fit` stays `contain`, because cropping someone's drawing to
tidy a grid is not a trade worth making.

A section shows three pieces, and on a wide screen the row has space for
five, so the three used to sit against the left edge with a third of the
row empty beside them. The row is capped at what three columns need and
centred — a cap on the *card* would have held it to 360px at every
width, so on a 600px window a card that fills the row would have shrunk
and floated in the middle. The cap is keyed to the three-card row
(`.gallery-peek`), not to the gallery container: filtering builds one
flat grid of every match, and the container looks the same either way,
so a rule hung off it squeezed all 32 matches into three columns.

### The banner above each section

Each section opens with a wide strip showing one drawing, with a blurred
copy of it filling the sides. It is `clamp(160px, 18vw, 260px)` tall. At
420px it was most of a screen for a single drawing. A portrait sheet
always leaves blur either side, so a wide drawing suits the strip best.

The banners are set in `content/site.json` under `features.banners`, and
the image files live in `seed_images/feature/`. If a banner shows a
drawing that is also in its section, give it that drawing's slug:

```json
"rendered": { "file": "rendered.webp", "alt": "...", "piece": "hulk-portrait" }
```

The three cards underneath then skip it, so it is not shown twice. When
you change a banner image, **change or remove `piece` as well**, or the
row will go on skipping the old drawing. The studio does not edit these,
so it is a change made by hand. Run `load_portfolio` before
`export_static` so a new image is picked up locally.

### The opened drawing

Clicking it swaps the fitted view for the file at its own size and lets
the overlay scroll — on a laptop a drawing otherwise shows at roughly a
third of the detail in the file, and for graphite the line quality is
the work. Zoom resets whenever the drawing changes.

Swiping sideways steps to the next drawing, but not while zoomed (there
a drag is panning), not on a mostly-vertical drag, and not when the
touch starts in the comments or the related panel.

Closing puts the page back exactly where it was. `history.scrollRestoration`
is set to `manual` for this: the browser restores its own remembered
position *after* the back-button handler runs, so setting the position
there was simply overwritten.

Cards show a short title — `Artwork.short_title` strips the artist's
name and the medium, so "Shalin Bhavsar Batman #02 Ink" reads as
"Batman #02", with the medium and date beneath. The full title is still
what a search engine, a shared link and a screen reader see; it is only
the 83 repetitions in a grid that it was hurting.

### Who can change a comment

There are no accounts on this site, so ownership is a secret rather than
an identity. When a comment is saved the worker mints a 256-bit key,
hands it back to that browser once, and stores only its SHA-256 in the
file. Editing or deleting means presenting the key; the worker hashes
what it is given and compares, without an early exit. The comments file
is public, so what it holds has to be useless to a reader, and a hash of
256 random bits is.

The id beside it is public and is only how a browser says which comment
it means. It is no use on its own.

**What this honestly costs.** Clear the browser's storage, or come back
on another device, and that comment is no longer yours to change. There
is nothing to log in to that would bring it back. The alternative is
accounts and an email server, which this site deliberately does not
have.

Other things worth knowing:

- A refusal reads the same whether the comment does not exist, the key
  is wrong, or it has been taken down. Telling those apart would let
  anyone map out which ids exist.
- A comment with `hidden: true` cannot be edited, so editing can never
  bring back something taken down.
- Shape is checked before the file is read, so a malformed request never
  costs a GitHub call.
- Every write throws away the cached read for that drawing. Without it a
  deleted comment comes back on a reload for up to a minute, still
  wearing its own Delete button.

Checked with test scripts that are not kept in this repository,
including the ones that matter: a stranger cannot edit, one person's key does not work on
another's comment, the key never reaches a reader, and the stored value
is a hash of the key rather than the key.

### Four things a visitor asked for

**Ask about this one.** Writing about a single drawing used to mean
scrolling to the foot of the site and starting an email from nothing.
The link in an opened drawing, and on each drawing's own page, opens a
message already addressed and already naming the piece and its date.

On the gallery that address is read from the footer link rather than
written into the script, so there is one place to change it. On a
drawing's page it is built in the view, because those pages carry no
gallery JavaScript. Note `quote`, not `urlencode`: a form writes a
space as `+`, and a mail client reads a `+` in a mailto as a plus sign,
so the subject arrives full of them.

**Previous and next on a drawing's own page.** These existed but gave
the full title and no picture. They now show the drawing, and they wrap
at both ends - landing on the last piece from a shared link and finding
a dead arrow is a worse answer than going round. The thumbnail is the
smallest copy on disk, since it is shown at 64px.

**Newest first.** `date_display` is written to be read ("November
2025"), so it cannot be ordered. `made_on` is the same date parsed into
something a computer can sort, filled by `parse_made_on` in the loader,
which reads "D Month YYYY", "Month YYYY" and "YYYY" and gives up
quietly on anything else. Sorting is not filtering, so that row carries
no counts and cannot be switched off; and because the three sections
are an argument about how to read the work, the headings come off
rather than sitting over a reshuffled grid. Ties fall back to the
curated order so the result is stable.

**What is either side.** Two small previews pinned beside an opened
drawing. They walk the same filtered list the arrows do and wrap the
same way, so what is shown is always what the arrow will open. They
come off below 1180px, and while a drawing is open at full size.

### Three of each, and no "all"

The home page shows three drawings from each section rather than all of
them, with the heading still saying how many there are and a way
through to the rest. Eighty-three pieces laid out at once was a wall to
scroll past - the page was some thirty-six thousand pixels tall, and a
first visit fetched every thumbnail in it. It is now about eight
thousand. The three sections are an argument about how the work is
made, and an argument needs an example each, not an inventory.

Neither filter row has an "all" button any more. Showing everything is
what you get when nothing is lit, and clicking a lit chip puts the row
back there, so the button was a second way to say the same thing. The
cost is that `setActive` had to learn that no chip lit is a resting
state rather than a value it failed to find: only the sort row, which
must always be in one state or the other, still falls back to its first
button.

Who is three publishers. The character chips are gone, so a link like
`?who=char:batman` no longer has a button behind it; such a link now
cleans itself and shows the whole gallery rather than breaking. A chip
that would leave the page empty is dimmed and does nothing, and lights
up by itself once there is a drawing behind it.

### What a website can and cannot keep

Right-click over a drawing, dragging one off the page, and the
long-press menu on a phone are all turned off. Ordinary text is left
alone, so the page is not hostile to someone who just wants to copy an
email address.

That is the whole of what is possible, and it is worth being plain
about the size of it. A browser cannot show a picture it has not been
given, so every drawing on the page is already a file on the visitor's
machine; the browser's own tools will hand it over in two clicks, and
no website has ever been able to stop a screenshot or a phone camera.
What travels with the work is the signature in the corner of it.

### Found by using the site rather than reading it

Seven things, all reproduced before being changed and re-checked after:

| What was wrong | Where it bit |
|---|---|
| The gallery kept scrolling behind an open drawing | A scroll inside the overlay ran on into the page behind once it hit the end, so closing landed you somewhere you never chose |
| Focus never entered an opened drawing | 119 things behind it stayed in the tab order; a keyboard user walked a page they could not see, and the comment box was unreachable in order |
| Tab escaped the open drawing | Same |
| The overlay was not announced as a dialog | A screen reader gave no sign the page had changed |
| The close cross sat on top of Next on a phone | Both pinned to the top right; a tap could hit either |
| A white cross on no background | Over a white sheet of paper, which is most drawings, it vanished |
| One long word in a comment pushed the layout sideways | Spam arrives as an unbroken URL, so this was certain, not hypothetical |

The last one is the reason `.note-text` carries `overflow-wrap:anywhere`
and the flex children carry `min-width:0`: a flex child refuses to
shrink below the width of its own content unless told it may.

### The marker pen

Anywhere the site is waiting, a pen writes "Loading..." and the word
appears behind it. The word is real text in the handwriting face rather
than a drawn path, so it follows the theme, scales with the page, and
can be read aloud. Two animations share one clock: one uncovers the
word, one carries the pen. A third, faster one gives the pen a small bob
the way a hand moves. Anyone who has asked their device for less motion
gets the word written out, standing still.

### How comments are stored

One file per drawing, `comments/<slug>.json`, committed to this
repository by the worker. An entry looks like this:

```json
{
  "id": "0f4d35dfd2381ad659",
  "owner": "<SHA-256 of the writer's key>",
  "name": "Dana",
  "message": "The axe reads instantly.",
  "date": "17/12/26",
  "time": "16:26",
  "at": "2026-12-18T00:26:07.379Z",
  "country": "",
  "hidden": false
}
```

`date` and `time` are written out for reading, in `America/Los_Angeles`
rather than UTC, so a comment left on the evening of the 3rd is not
filed under the 4th. `at` keeps the exact instant, so the ordering
survives even if the formatting is changed later. `country` is coarse
and is kept only so a flood of spam can be recognised. `id` and `owner`
are explained under "Who can change a comment", and an edited comment
also carries `edited`, with its own date and time. The site never sends
`owner`, `country` or `hidden` to a visitor.

When several people write to the same drawing at once, `changeList` in
the worker keeps them all. It sends back the version it read along with
the change; if somebody else saved in between, GitHub refuses, and it
starts again from their list. After eight tries it asks the visitor to
try again rather than claim a comment was posted.

Moderation is editing the file: set `"hidden": true` on an entry to take
it off the site, or delete the entry outright.

Comments are read **when a drawing is opened**, not baked into the page
at build time. That is the point: a new comment appears without
rebuilding, so commenting never spends one of the 500 monthly builds,
and `comments/**` sits in the deploy workflow's `paths-ignore`. The read
is held in Cloudflare's edge cache for 60 seconds, so a busy day cannot
exhaust GitHub's hourly API limit; the page shows a visitor their own
comment immediately rather than waiting for that cache to turn over.

### Being told about a new comment

`.github/workflows/notify-comment.yml` runs when a comment lands. It
keeps one GitHub issue, "New comments on the site", adds a line to it
for each new comment and mentions the owner, which GitHub turns into an
email and a notification in its phone app. Edits, removals and likes
stay quiet.

The issue is public, like the repository, so it holds only the drawing's
name and a link. A visitor can delete a comment, and a copy of their
words left in an issue would outlive it.

### Reading a comment in English

A comment that is not in English gets a "Translate to English" button.
The comment turns into English where it stands, and turns back on
"Show original". What is stored never changes.
`/api/translate` does it with Cloudflare's
own model, `@cf/meta/m2m100-1.2b`.

**It needs one setting.** In the Cloudflare dashboard, open the Pages
project, then **Settings > Bindings > Add > Workers AI**, and name it
`AI`. It takes effect on the next deploy. Without it there is no button
and comments work as before.

- The free plan allows 10,000 neurons a day, roughly 3,000 ordinary
  comments, and then refuses instead of billing.
- Only a comment already on the site can be translated, named by its id,
  so this cannot be used as a free translator for other text.
- A translation is held for 30 days in the edge cache. One visitor can ask
  for 20 new ones in ten minutes and 60 in a day.
- The language is worked out in `languageOf`: by script for most, by
  common words for those in the Latin alphabet. When it is unsure it
  offers nothing. Hindi typed in English letters is not recognised, and
  the model does not know Telugu.

### Ink: the like

The button shows a drop and says "Ink to like". Pressed, the drop falls
and bursts into a splash, the splash stays, and the word becomes
"Inked". Taking it back runs the same thing in reverse. Both play only
on the press; a drawing inked earlier opens with its splash already
there.

A visitor can "ink" a drawing, and press again to take it back. Each is
one short hash in `comments/ink/<slug>.json`, so the count is the length
of that list and pressing twice cannot count twice. The browser holds a
random key; the hash covers the key and the drawing together, so the
public file does not show that two drawings were inked by one person.
As with comments, there is no account behind it: another browser is
another person.

Counts are held in the edge cache for ten minutes. A file stops at 5,000.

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
- **`load_portfolio`** loads the 83 curated pieces from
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

### Testing the worker without spending a deploy

`python manage.py runserver` does not run `_worker.js` at all, and a
plain static server does not either, so for a long time the only way to
try a change to comments was to push and watch. That is a build from
the 500 a month for every typo.

Wrangler runs the real worker locally instead:

```powershell
npx wrangler pages dev dist --port 8788 --binding STUDIO_COOKIE_SECRET=local-test-only STUDIO_PASS_HASH=dummy GITHUB_TOKEN=dummy GITHUB_REPO=Shalin056/ArtPortfolio
```

Build `dist` first with `python manage.py export_static`. What runs at
`http://127.0.0.1:8788` is the same worker Cloudflare runs: the same
code, the same `_routes.json`, real HMAC tickets, real signatures.
`/api/nonsense` answers with the worker's own JSON, and static paths are
served without it.

The dummy `GITHUB_TOKEN` is the point, not a shortcut. Every check the
worker makes runs before it reads anything from GitHub, so a note that
is going to be refused is refused locally with the real message, while
a note that passes gets as far as the read and stops there with `could
not read the notes`. That error means **accepted** - it is how you tell
a passing case from a failing one without a token that can write to the
repository. Nothing local can touch the real comments.

The validators can also be called on their own, with no server at all,
by importing everything above `export default` from `_worker.js` as a
module. That is the quickest way to check a regex against a list of
names or messages.

### How often one visitor can write

- 8 comments or edits in ten minutes, 30 in a day. Deleting is never
  limited.
- 40 presses of the ink button in ten minutes, 120 in a day.
- Only drawings listed in `content/pieces.json` are accepted, so a
  made-up name cannot open a file of its own.

The counting is done in Cloudflare's edge cache, under a keyed hash of
the visitor's address that expires within a day. It is per data centre
and can be emptied early, so it slows down one person or one script; it
would not stop an attack from many places at once. The numbers are at
the top of their sections in `deploy/_worker.js`.

### What a note has to look like

The signed ticket and the honeypot stop a script posting blindly.
Neither does anything about a person pasting a wall of links, which is
what comment spam actually is. So the worker also checks, in
`noteTrouble` and `cleanName`:

- **No links.** Schemes, `www.`, bare domains on a known suffix, and
  `example (dot) com`. Bracketed only: a bare " dot " would catch "the
  dot over the i".
- **At most 300 words**, and 2000 characters as before.
- **No word longer than 45 characters**, which is past any real word
  and catches a pasted blob. Chinese, Japanese, Thai and other scripts
  written without spaces are not counted, or a whole sentence would be
  one word.
- **No character held down** fifteen times or more.
- **Some letters somewhere**, so a wall of punctuation is refused.
- Invisible characters are stripped rather than refused: zero-width
  spaces and the direction overrides that let text display as something
  other than what is stored.

A name is optional, so a bad one is emptied instead of refusing the
note - nobody should lose what they wrote over the name box. Names
allow letters, marks, digits, spaces and `. , ' -` in any script, so
`Søren Kjær`, `Jean-Luc O'Brien` and `李雷` are all kept, up to 40
characters and five words.

The browser runs the same rules so the writer finds out while they are
typing, and a word count appears once they are within sixty words of
the limit. None of that decides anything: a note can be posted straight
at the endpoint without the page being involved, so the worker keeps
its own copy and its wording wins. The browser copy does save the
request, though - a refused note never leaves the page.

## The studio: editing the site from the site

`/studio` is a private editor. It changes page text, every piece's title,
caption, section, order and visibility, and it can add a drawing. Saving
commits the change to this repository, so an edit is a normal commit you
can read in a diff and revert like anything else, and the live site
rebuilds itself a couple of minutes later.

The public pages stay plain static files. `/api/save` is the studio's
only way to write, and it reaches only `content/*.json` and
`seed_images/portfolio/`. Comments and likes go through their own
endpoints, which reach only `comments/`.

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
  builds a month, 20,000 files and 25 MiB per file. This site uploads
  about 70 MB across 470 files, most of it the smaller copies of each
  drawing. The grid uses those: all 83 come to 4 MB at the smallest size
  and 9 MB at the middle one. Every push to `main` spends one of
  the 500 builds, so batch small edits rather than pushing each one.
  Notes left by visitors do not, because `comments/**` is ignored by
  the workflow. Static requests are unlimited only while they do not
  invoke a function, which is not automatic here: see below.
- **Neon:** no expiry, 1 GB storage per project, 100 compute-hours a
  month, suspends rather than bills when exceeded. Compute sleeps after
  5 minutes idle.
- **Cloudinary:** 25 credits a month, where a credit is roughly 1 GB of
  storage or 1 GB of bandwidth. The original images are 36 MB.
- **Render free:** 512 MB RAM, 750 instance-hours a month per
  workspace, spins down after 15 minutes idle and takes 30 to 60
  seconds to wake. No persistent disk. Render's docs say not to use
  free instances for production, which is the other reason the public
  site is not on it.

### What happens when the site gets busy

The drawings themselves have no ceiling worth worrying about. They are
static files on Cloudflare's edge: ten million people would be served
by hundreds of machines in different cities, none of which does any
thinking, and bandwidth on static assets is not metered. Nothing in
that path can fall over under load, which is the main reason the site
is exported to flat files instead of run as a Django server.

The worker is the part with a limit, and it had a trap in it.

`_worker.js` runs in what Cloudflare calls advanced mode, where - in
their words - the function "will assume full control of all incoming
HTTP requests to your domain". That means every request, not just the
API: every stylesheet, every thumbnail, every drawing. Each one woke
the worker, which handed it straight back to the static files and spent
one of the 100,000 free requests a day in the process. The pricing page
is explicit that a request is only free when it does **not** invoke a
function, so none of this site's requests qualified.

Arriving at the home page costs 13 requests before you scroll and
around 30 once you do, which put the real ceiling somewhere near a few
thousand visitors a day. Worse, the failure would not have been
confined to comments: because the worker served everything, exhausting
the allowance would have taken the drawings down too.

`dist/_routes.json`, written by `export_static`, fixes it by naming
`/api/*` as the only paths that need a function. Everything else is
served from the edge again, free and unmetered. Every endpoint the
site calls lives under `/api/`, so one rule covers them; the studio's
`content/*.json` are ordinary static files and need nothing.

The comment ticket was the other per-visit cost. Every reader used to
fetch one on page load, almost always paying for a comment that was
never written. It now waits until somebody touches the comment box, or
presses Edit or Delete. Opening a drawing still makes one small request,
to read its comments.

Two things are worth knowing if this ever matters:

- In the Cloudflare dashboard, under **Settings > Runtime**, there is a
  **fail open / closed** choice. Fail open keeps serving static files
  when the function allowance runs out; fail closed returns an error
  page instead. Fail open is the right answer here - comments stopping
  is survivable, the drawings going dark is not.
- Comments write through the GitHub API, which allows 5,000 requests an
  hour. Under a flood, comments would start failing while the drawings
  kept serving, which is the right way round.
  GitHub also limits how fast anything can be written, to roughly 80 a
  minute and 500 an hour, and each comment or like is one write. That
  is the real ceiling here, far above what a portfolio needs.

### A photograph can be stored sideways

A camera that is turned on its side usually writes the pixels the way
the sensor saw them and records how to turn them in an EXIF tag. Every
viewer honours that tag, so the file looks upright everywhere and the
rotation is easy to forget about.

WebP has no such tag. Converting with Pillow reads the stored pixels
and ignores the orientation, so a photograph that was only ever upright
by instruction comes out lying on its side - and `hero2`, the Wolverine,
went to the live site that way. Being square, it even kept its
dimensions, so nothing in the numbers gave it away.

Always `ImageOps.exif_transpose(im)` before saving, which bakes the
rotation into the pixels where WebP can keep it:

```python
from PIL import Image, ImageOps
im = ImageOps.exif_transpose(Image.open(src)).convert("RGB")
```

To find any others, read tag 274 rather than comparing sizes:

```python
Image.open(path).getexif().get(274)   # 1 or None is upright
```

Of the 419 drawings and 12 feature images, `hero2` was the only one
carrying it.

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
