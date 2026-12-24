/**
 * Cloudflare Pages worker.
 *
 * Everything except /api/* is served straight from the uploaded files, so
 * the public site stays what it was: static assets on a CDN with no write
 * path. The API is the single exception, and it is the only thing here
 * that can change anything.
 *
 * Auth is a passphrase, deliberately not a third-party identity provider:
 * Cloudflare Access requires a card on file with standing authorisation to
 * charge for overage, and this project is meant to have nothing attached
 * to it that can bill.
 *
 * What that costs in strength is handled where it can be:
 *   - the passphrase is never stored, only a PBKDF2 hash of it, so the
 *     stored value is useless even to someone reading the dashboard;
 *   - comparison is constant time, so timing says nothing about how much
 *     of a guess was right;
 *   - a wrong answer is slowed down, which makes online guessing hopeless
 *     against a long passphrase;
 *   - success issues a short-lived signed cookie, so the passphrase is
 *     sent once rather than on every save.
 *
 * Environment variables:
 *   STUDIO_PASS_HASH       pbkdf2$<iterations>$<salt b64>$<hash b64>
 *   STUDIO_COOKIE_SECRET   long random string, used to sign the session
 *   GITHUB_TOKEN           fine-grained PAT, Contents read+write, this repo
 *   GITHUB_REPO            Shalin056/ArtPortfolio
 *   GITHUB_BRANCH          main
 *   AI                     Workers AI binding, for translating comments (optional)
 */

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };
const SESSION_HOURS = 8;
const COOKIE = "studio_session";

const json = (body, status = 200, extra = {}) =>
  new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...extra } });

const enc = new TextEncoder();
// One byte at a time: spreading a large file into one call overflows the stack.
const b64 = (bytes) => {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s);
};
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Constant time: never return early on the first differing byte. */
function sameBytes(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/* ---------- passphrase ------------------------------------------------- */

async function passphraseOk(pass, stored) {
  // stored looks like pbkdf2$50000$<salt>$<hash>
  const parts = String(stored || "").split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
  const iterations = parseInt(parts[1], 10);
  if (!Number.isFinite(iterations) || iterations < 1000) return false;
  if (iterations > 60000) {
    throw new Error(
      `stored hash asks for ${iterations} PBKDF2 iterations, which is more ` +
      `CPU than a Worker is allowed per request. Regenerate with studio_hash.`
    );
  }

  const salt = unb64(parts[2]);
  const expected = unb64(parts[3]);
  const key = await crypto.subtle.importKey("raw", enc.encode(pass), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" }, key, expected.length * 8
  );
  return sameBytes(new Uint8Array(bits), expected);
}

/* ---------- session cookie --------------------------------------------- */

async function hmac(secret, data) {
  const key = await crypto.subtle.importKey(
    "raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}

async function mintSession(env) {
  const exp = Date.now() + SESSION_HOURS * 3600 * 1000;
  const body = String(exp);
  const sig = b64(await hmac(env.STUDIO_COOKIE_SECRET, body));
  return `${body}.${sig}`;
}

async function sessionOk(request, env) {
  if (!env.STUDIO_COOKIE_SECRET || !env.STUDIO_PASS_HASH) return false;  // not configured: closed
  const raw = (request.headers.get("Cookie") || "").match(
    new RegExp(`${COOKIE}=([^;]+)`)
  )?.[1];
  if (!raw) return false;
  const [body, sig] = decodeURIComponent(raw).split(".");
  if (!body || !sig) return false;
  const want = await hmac(env.STUDIO_COOKIE_SECRET, body);
  let got;
  try { got = unb64(sig); } catch { return false; }
  if (!sameBytes(got, want)) return false;
  const exp = parseInt(body, 10);
  return Number.isFinite(exp) && exp > Date.now();
}

function cookieHeader(value, maxAgeSeconds) {
  // HttpOnly so script cannot read it, Secure so it never leaves over
  // plain HTTP, SameSite=Strict so another site cannot make the browser
  // use it. Scoped to the API and the editor rather than the whole site.
  return `${COOKIE}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAgeSeconds}`;
}

/* ---------- GitHub ------------------------------------------------------ */

async function gh(env, path, init = {}) {
  return fetch(`https://api.github.com/repos/${env.GITHUB_REPO}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "portfolio-studio",
      ...(init.headers || {}),
    },
  });
}

async function commitFile(env, { path, base64, message }) {
  // Send the blob's current sha so a concurrent change is rejected rather
  // than silently overwritten.
  const head = await gh(env, `/contents/${encodeURI(path)}?ref=${env.GITHUB_BRANCH}`);
  let sha = null;
  if (head.ok) sha = (await head.json()).sha;
  else if (head.status !== 404) throw new Error(`GitHub read failed for ${path}: ${head.status}`);

  const res = await gh(env, `/contents/${encodeURI(path)}`, {
    method: "PUT",
    body: JSON.stringify({ message, content: base64, branch: env.GITHUB_BRANCH, ...(sha ? { sha } : {}) }),
  });
  if (!res.ok) throw new Error(`GitHub write failed for ${path}: ${res.status} ${await res.text()}`);
  return (await res.json()).commit?.sha;
}


/* ---------- comments on a drawing -------------------------------------
 * A short message left on a drawing. These DO appear on the site.
 *
 * They are stored one file per drawing, comments/<slug>.json, in this
 * repository, and read back by /api/notes when a visitor opens that
 * drawing. Read at view time rather than built into the page on purpose:
 * a new comment shows up without rebuilding the site, so commenting
 * never spends one of the 500 monthly builds. comments/ is in the deploy
 * workflow's paths-ignore for the same reason.
 *
 * Each entry keeps the exact instant it arrived (`at`, UTC, so it can be
 * sorted and reformatted later) alongside `date` and `time` already
 * written out for reading. Storing only the formatted date would throw
 * away the ordering; storing only the instant would make the file
 * unreadable at a glance.
 *
 * The endpoint is open - a visitor has nothing to sign in with - so the
 * limits are what keep it sane:
 *   - a signed ticket, issued when the page loads, that must be at least
 *     a few seconds and at most two hours old, so a script cannot post
 *     without first fetching one and waiting;
 *   - a honeypot field that a person never fills and a bot usually does;
 *   - hard caps on length and on how many notes a drawing may hold;
 *   - only drawings that are really on the site can be commented on;
 *   - one visitor can post or edit only so often.
 *
 * Nothing here can cost money: a flood exhausts GitHub's rate limit and
 * is refused, it does not bill.
 */
const NOTE_TICKET_MIN_MS = 3000;
const NOTE_TICKET_MAX_MS = 2 * 3600 * 1000;
const NOTE_MAX_PER_PIECE = 200;
const NOTE_MAX_CHARS = 2000;
const NOTE_MAX_NAME = 40;
const NOTE_MAX_WORDS = 300;
const NOTE_MAX_NAME_WORDS = 5;
const NOTE_MAX_WORD_LEN = 45;

/* ---- keeping notes readable -------------------------------------

   The signed ticket and the honeypot stop a script that posts blindly.
   They do nothing about a person pasting a wall of links, which is what
   comment spam actually is. These checks are the second half of that,
   and they run on the worker because anything in the browser is a
   suggestion: a note can be posted straight at the endpoint.

   The bar is deliberately low. A stranger praising a drawing should
   never trip over it, so the rules only catch things no genuine comment
   does: links, a word longer than any real word, one character held
   down, and text with no letters in it at all. */

// Invisible characters: control codes, zero-width spaces, and the
// direction overrides that let text render as something other than what
// is stored.
const INVISIBLE_RE =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u2028\u2029\u202A-\u202E\u2066-\u2069\uFEFF]/gu;

// A link in any of the shapes spam uses: a scheme, a www, a bare
// domain, or "example (dot) com". Bracketed only - a bare " dot " would
// catch "the dot over the i".
const LINK_RE = new RegExp(
  "(?:[a-z][a-z0-9+.-]*://)" +
  "|(?:\\bwww\\d{0,3}\\.)" +
  "|(?:\\b[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.(?:com|net|org|io|co|uk|de|ru|cn|in|br|info|biz|xyz|top|club|online|site|shop|store|live|icu|vip|cc|tk|ml|ga|cf|gq|pw|link|click|buzz|fit|men|loan|work|date|win|stream|download|bid|trade|party|review|science|space|website|press|host|fun|life|world|today|email|app|dev|me|tv|ly|gl|gd|to)\\b)" +
  "|(?:[\\(\\[\\{]\\s*dot\\s*[\\)\\]\\}])",
  "i"
);

function tidy(text) {
  return String(text)
    .normalize("NFC")
    .replace(INVISIBLE_RE, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[^\S\n]{3,}/g, " ")   // runs of spaces, but not newlines
    .replace(/\n{3,}/g, "\n\n")     // at most one blank line
    .trim();
}

const words = (text) => text.split(/\s+/).filter(Boolean);

// Chinese, Japanese, Thai and a few others put no spaces between words,
// so a whole sentence looked like one impossibly long word and was
// refused. Their letters and punctuation end a "word" for this check.
const UNSPACED_RE =
  /[\s\u3000-\u303F\uFF00-\uFFEF\p{scx=Han}\p{scx=Hira}\p{scx=Kana}\p{scx=Thai}\p{scx=Laoo}\p{scx=Khmr}\p{scx=Mymr}\p{scx=Tibt}]+/u;
const hasBlob = (text) => text.split(UNSPACED_RE).some((one) => one.length > NOTE_MAX_WORD_LEN);

// Returns an error to show the writer, or null when the note is fine.
function noteTrouble(message) {
  if (message.length < 2) return "write something first";
  if (message.length > NOTE_MAX_CHARS) return "that note is too long";
  const w = words(message);
  if (w.length > NOTE_MAX_WORDS) {
    return `that note is ${w.length} words; please keep it under ${NOTE_MAX_WORDS}`;
  }
  if (LINK_RE.test(message)) return "please leave links out of a note";
  if (hasBlob(message)) return "that does not look like writing";
  if (/(.)\1{14,}/u.test(message)) return "that does not look like writing";
  if (!/\p{L}/u.test(message)) return "please write something in words";
  return null;
}

// Names are optional, so an unusable one is emptied rather than refused:
// nobody should lose what they wrote over the name box.
const NAME_OK_RE = /^[\p{L}\p{M}\p{N} .,'\u2019-]+$/u;

function cleanName(raw) {
  const name = tidy(raw).slice(0, NOTE_MAX_NAME);
  if (!name) return "";
  if (LINK_RE.test(name)) return "";
  if (!NAME_OK_RE.test(name)) return "";
  if (!/\p{L}/u.test(name)) return "";
  if (words(name).length > NOTE_MAX_NAME_WORDS) return "";
  if (/(.)\1{9,}/u.test(name)) return "";
  return name;
}
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,59}$/;

async function mintNoteTicket(env) {
  const body = "note:" + Date.now();
  return `${body}.${b64(await hmac(env.STUDIO_COOKIE_SECRET, body))}`;
}

async function noteTicketOk(ticket, env) {
  if (typeof ticket !== "string") return false;
  const dot = ticket.lastIndexOf(".");
  if (dot < 1) return false;
  const body = ticket.slice(0, dot), sig = ticket.slice(dot + 1);
  // The "note:" prefix is checked before anything else, so a session
  // cookie's signature can never be presented here as a ticket.
  if (!body.startsWith("note:")) return false;
  let got;
  try { got = unb64(sig); } catch { return false; }
  if (!sameBytes(got, await hmac(env.STUDIO_COOKIE_SECRET, body))) return false;
  const age = Date.now() - parseInt(body.slice(5), 10);
  return Number.isFinite(age) && age >= NOTE_TICKET_MIN_MS && age <= NOTE_TICKET_MAX_MS;
}

/* dd/mm/yy and HH:MM, written in Shalin's own timezone rather than UTC,
 * because he is the one reading them: a comment left on the evening of
 * the 3rd should not be filed under the 4th. `at` keeps the exact UTC
 * instant, so nothing is lost by formatting here.
 */
const TZ = "America/Los_Angeles";

function stamp(d) {
  const date = new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ, day: "2-digit", month: "2-digit", year: "2-digit",
  }).format(d);
  const time = new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false,
  }).format(d);
  return { date, time };
}

/** What a visitor is allowed to see: not the country, which is kept only
 *  so a flood of spam can be recognised, and not a hidden entry. */
/* Who owns a comment, with no accounts anywhere on the site.
 *
 * On posting, the server mints a 256-bit key, hands it to that browser
 * once, and stores only its SHA-256 in the file. Later, changing or
 * removing the comment means presenting the key; the server hashes what
 * it is given and compares. The comments file is public - it sits in the
 * repository - so what it holds has to be useless to a reader, and a
 * hash of 256 random bits is.
 *
 * The id is separate and public: it is how a browser says which comment
 * it means, and it is no use on its own. */
const hex = (bytes) =>
  [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");

function randomHex(n) {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return hex(b);
}

async function keyHash(key) {
  return hex(await crypto.subtle.digest("SHA-256", enc.encode("note-key:" + key)));
}

// Compared without an early exit, so how long the answer takes says
// nothing about how much of the hash was right.
function sameSecret(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/* The read endpoint is held at the edge for a minute. After a comment is
   written, changed or taken down, that held copy is wrong, so it is
   thrown away and the next reader pays for one fresh read. Without this
   a deleted comment comes back on a reload for up to a minute - and to
   the person who deleted it, still wearing its own Delete button. */
async function dropNotesCache(origin, slug, ctx) {
  try {
    const key = new Request(new URL(`/api/notes?slug=${slug}`, origin), { method: "GET" });
    const done = caches.default.delete(key);
    if (ctx && ctx.waitUntil) ctx.waitUntil(done); else await done;
  } catch (e) { /* a stale minute is not worth failing the write over */ }
}

const NOTE_ID_RE  = /^[a-f0-9]{18}$/;
const NOTE_KEY_RE = /^[a-f0-9]{64}$/;

function publicNotes(notes, env) {
  return notes
    .filter((n) => n && !n.hidden && typeof n.message === "string")
    .map((n) => ({
      id: n.id || "",
      name: n.name || "anonymous",
      message: n.message,
      date: n.date || "",
      time: n.time || "",
      edited: n.edited && n.edited.date
        ? { date: n.edited.date, time: n.edited.time || "" }
        : null,
      // Set only when there is something to translate and a translator.
      lang: (env && env.AI && languageOf(n.message)) || "",
      // owner is never among these fields. Everything a page is shown
      // goes through here, so it cannot leak by being forgotten later.
    }))
    .reverse();  // newest first
}

/* ---- is that drawing really on the site? -----------------------------
   SLUG_RE only says a name is the right shape. Without this, any made-up
   name opened a fresh comments file, which sidestepped the cap of 200
   per drawing and let a script fill the repository with junk.

   The list is the site's own published copy, read as a static file, so
   it costs neither a request nor a call to GitHub. It is kept for the
   life of this worker instance: a new deploy starts new ones. A failed
   read is not kept. */
let knownSlugs = null;

async function drawingExists(env, origin, slug) {
  if (!knownSlugs) {
    const res = await env.ASSETS.fetch(new Request(new URL("/content/pieces.json", origin)));
    if (!res.ok) throw new Error(`could not read the list of drawings: ${res.status}`);
    const data = await res.json();
    const list = Array.isArray(data) ? data : data.pieces;
    knownSlugs = new Set(list.map((p) => p.slug));
  }
  return knownSlugs.has(slug);
}

/* ---- how often one visitor may write ---------------------------------
   Counted in Cloudflare's edge cache, which is free and needs nothing
   set up. What is kept is only a list of times, filed under a keyed hash
   of the address, and it expires after a day. The address itself is
   never stored, and none of this goes near the public repository.

   The cache belongs to one data centre and may be emptied early, so this
   is a brake, not a wall. That suits what it is for: one person or one
   script, which keeps arriving at the same data centre. The copy in
   memory is there because it is updated without waiting, so a burst sent
   all at once cannot slip through before the first count is written. */
const WRITES_PER_10_MIN = 8;
const WRITES_PER_DAY = 30;
const TEN_MIN = 10 * 60 * 1000;
const ONE_DAY = 24 * 3600 * 1000;
const recentWrites = new Map();

function visitorAddress(request) {
  const ip = request.headers.get("CF-Connecting-IP") || "local";
  if (!ip.includes(":") || ip.includes(".")) return ip;
  // One home is handed a whole /64 of IPv6 addresses, so counting single
  // ones would let a script change address for every comment.
  const [head, tail] = ip.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const full = tail === undefined
    ? left
    : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return full.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":");
}

async function tooManyWrites(request, env, origin, kind = "note", per10 = WRITES_PER_10_MIN, perDay = WRITES_PER_DAY) {
  const who = hex(await hmac(env.STUDIO_COOKIE_SECRET, `${kind}-rate:` + visitorAddress(request)));
  const key = new Request(new URL(`/api/_writes/${who}`, origin), { method: "GET" });

  let held = [];
  try {
    const hit = await caches.default.match(key);
    if (hit) held = await hit.json();
  } catch (e) { /* no cache: the copy in memory still counts */ }

  // Nothing between here and the set() waits, so requests that arrive
  // together are counted one after another.
  const now = Date.now();
  const times = [...new Set([...(Array.isArray(held) ? held : []), ...(recentWrites.get(who) || [])])]
    .filter((t) => now - t < ONE_DAY);
  if (times.length >= perDay ||
      times.filter((t) => now - t < TEN_MIN).length >= per10) return true;

  // Times double as identities above, so two in one millisecond must differ.
  let mark = now;
  while (times.includes(mark)) mark -= 1;
  times.push(mark);
  if (recentWrites.size > 2000) recentWrites.clear();
  recentWrites.set(who, times);

  try {
    await caches.default.put(key, json(times, 200, { "Cache-Control": "max-age=86400" }));
  } catch (e) { /* as above */ }
  return false;
}
const TOO_MANY = "that is a lot of comments in a short time, please try again later";

async function readNotes(env, path) {
  const res = await gh(env, `/contents/${encodeURI(path)}?ref=${env.GITHUB_BRANCH}`);
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`GitHub read failed for ${path}: ${res.status}`);
  const body = await res.json();
  try {
    const text = new TextDecoder().decode(unb64(String(body.content).replace(/\n/g, "")));
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/* ---- changing a list that several people may be changing ------------
   Comments and ink are both a JSON list in one file. The sha GitHub gave
   with the list goes back with the write, so if somebody else saved in
   between, GitHub refuses it, and it is done again starting from their
   list. Reading the list and the sha separately loses that: two comments
   close together were both told "posted" and only one was kept.

   `change` is given the list and returns the new one, or null when there
   is nothing to do. It may run several times. A file that cannot be read
   as a list stops the write rather than being replaced by a fresh one. */
class Refused extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

async function readList(env, path) {
  const res = await gh(env, `/contents/${encodeURI(path)}?ref=${env.GITHUB_BRANCH}`);
  if (res.status === 404) return { list: [], sha: null };
  if (!res.ok) throw new Error(`GitHub read failed for ${path}: ${res.status}`);
  const body = await res.json();
  const list = JSON.parse(new TextDecoder().decode(unb64(String(body.content).replace(/\n/g, ""))));
  if (!Array.isArray(list)) throw new Error(`${path} is not a list`);
  return { list, sha: body.sha };
}

const notSaved = (e, otherwise) =>
  e instanceof Refused ? json({ error: e.message }, e.status) : json({ error: otherwise }, 502);

async function changeList(env, path, message, change) {
  for (let attempt = 0; attempt < 8; attempt++) {
    const { list, sha } = await readList(env, path);
    const next = change(list);
    if (!next) return list;
    const res = await gh(env, `/contents/${encodeURI(path)}`, {
      method: "PUT",
      body: JSON.stringify({
        message,
        content: b64(enc.encode(JSON.stringify(next, null, 2) + "\n")),
        branch: env.GITHUB_BRANCH, ...(sha ? { sha } : {}),
      }),
    });
    if (res.ok) return next;
    // 409, or 422 when the file appeared since: somebody else was first.
    if (res.status !== 409 && res.status !== 422) throw new Error(`GitHub write failed: ${res.status}`);
    // A random wait, longer each time, so that a crowd spreads itself out.
    await new Promise((r) => setTimeout(r, 100 + Math.random() * 300 * (attempt + 1)));
  }
  throw new Refused("a lot of people are doing that right now, please try again", 503);
}

/* ---------- ink: the like ----------------------------------------------
   A visitor "inks" a drawing they like. comments/ink/<slug>.json holds one
   short hash per person, so the count is the length of the list, and
   pressing twice, or from a stale page, cannot count twice.

   The browser makes up a random key once and sends it. Only a hash of the
   key and the drawing together is kept, so nobody reading the public
   repository can tell that two drawings were inked by the same person.

   It lives under comments/ because the deploy already ignores that folder:
   a like never spends a build. */
const INK_PER_10_MIN = 40;
const INK_PER_DAY = 120;
const INK_MAX = 5000;
const inkPath = (slug) => `comments/ink/${slug}.json`;

const inkCacheKey = (origin, slug) => new Request(new URL(`/api/_ink/${slug}`, origin), { method: "GET" });

function holdInk(origin, slug, count) {
  return caches.default.put(inkCacheKey(origin, slug), json(count, 200, { "Cache-Control": "max-age=600" }));
}

/* Held ten minutes, against one for the comments, so that showing a count
   adds few calls to GitHub. No answer is null, never 0: the page then
   leaves the number off, and the comments are unaffected. */
async function inkCount(env, origin, slug) {
  try {
    const hit = await caches.default.match(inkCacheKey(origin, slug));
    if (hit) return await hit.json();
    const { list } = await readList(env, inkPath(slug));
    await holdInk(origin, slug, list.length);
    return list.length;
  } catch (e) { return null; }
}

async function setInk(env, slug, mark, on) {
  const list = await changeList(env, inkPath(slug), `Ink on ${slug}`, (marks) => {
    if (marks.includes(mark) === on) return null;
    if (on && marks.length >= INK_MAX) throw new Refused("this drawing has all the ink it can hold", 429);
    return on ? [...marks, mark] : marks.filter((m) => m !== mark);
  });
  return list.length;
}

/* ---------- translating a comment ---------------------------------------
   The comment stays as it was written; English is shown beneath it when a
   reader asks. Done by Cloudflare's own translation model, m2m100, through
   the binding called AI. The free plan allows 10,000 "neurons" a day and
   then refuses rather than bills, and a comment costs about three.

   Only a comment already on the site can be translated, named by its id.
   Taking any text at all would make this a free translator for strangers. */
const TRANSLATE_MODEL = "@cf/meta/m2m100-1.2b";
const TRANSLATE_PER_10_MIN = 20;
const TRANSLATE_PER_DAY = 60;

/* The model has to be told which language it is reading. A script of its
   own settles most of them. Languages the model lacks (Telugu, say) are
   left out, so no button is offered that could not work. */
const SCRIPTS = [
  ["ja", /[\p{sc=Hira}\p{sc=Kana}]/gu], ["zh", /\p{sc=Han}/gu], ["ko", /\p{sc=Hang}/gu],
  ["hi", /\p{sc=Deva}/gu], ["gu", /\p{sc=Gujr}/gu], ["bn", /\p{sc=Beng}/gu], ["pa", /\p{sc=Guru}/gu],
  ["ta", /\p{sc=Taml}/gu], ["kn", /\p{sc=Knda}/gu], ["ml", /\p{sc=Mlym}/gu], ["or", /\p{sc=Orya}/gu],
  ["si", /\p{sc=Sinh}/gu], ["ar", /\p{sc=Arab}/gu], ["he", /\p{sc=Hebr}/gu], ["ru", /\p{sc=Cyrl}/gu],
  ["el", /\p{sc=Grek}/gu], ["th", /\p{sc=Thai}/gu], ["lo", /\p{sc=Laoo}/gu], ["km", /\p{sc=Khmr}/gu],
  ["my", /\p{sc=Mymr}/gu], ["ka", /\p{sc=Geor}/gu], ["hy", /\p{sc=Armn}/gu], ["am", /\p{sc=Ethi}/gu],
];
// Letters or words that tell apart languages sharing one script.
const WITHIN = {
  hi: [["mr", /\u0933|\u0906\u0939\u0947/u], ["ne", /(?:^|\s)\u091B(?=[\s\u0964!.]|$)|\u091B\u0928\u094D/u]],
  ar: [["ur", /[\u0679\u0688\u0691\u06BA\u06BE\u06C1\u06D2]/u], ["fa", /[\u067E\u0686\u0698\u06AF\u06A9\u06CC]/u]],
  ru: [["uk", /[\u0456\u0457\u0454\u0491]/iu], ["sr", /[\u0452\u0458\u0459\u045A\u045B\u045F]/iu]],
};
/* Languages written in the Latin alphabet are told apart by common words,
   with some for praising a drawing, since most comments are a few words of
   that. Words that are also English ("die", "son", "genial") stay out. */
const LATIN = Object.entries({
  en: "the and is are this that you your it of to in for with so very really love great nice work amazing awesome beautiful drawing art how what looks look like good best cool wow my was have an on",
  es: "el los las una qu\u00E9 que muy este esta esto es est\u00E1 con por para pero tu gracias hola incre\u00EDble hermoso hermosa dibujo dibujos bonito precioso trabajo arte encanta gusta mejor felicidades saludos buen bueno",
  pt: "um uma muito n\u00E3o voc\u00EA \u00E9 est\u00E1 com que seu sua isso este esse obrigado incr\u00EDvel lindo linda desenho desenhos trabalho parab\u00E9ns adorei gostei bom melhor ficou",
  fr: "le les des une est et tr\u00E8s c'est ce cette que qui avec dans vous votre merci bonjour magnifique superbe dessin dessins incroyable travail j'adore j'aime beau belle",
  de: "der das und ist sehr nicht ein eine ich du dein deine mit auf danke hallo toll tolle sch\u00F6n sch\u00F6ne wundersch\u00F6n zeichnung zeichnungen arbeit bild wirklich gef\u00E4llt unglaublich",
  it: "il gli uno che \u00E8 molto sei con questo questa tuo grazie ciao bello bella bellissimo bellissima disegno disegni lavoro complimenti incredibile stupendo mi piace",
  nl: "het een ik jij je heel erg mooi mooie prachtig tekening geweldig dank bedankt niet deze",
  pl: "jest bardzo nie si\u0119 na \u015Bwietny \u015Bwietna pi\u0119kny pi\u0119kna rysunek rysunki praca dzi\u0119kuj\u0119 wspania\u0142y \u0142adny",
  tr: "bir bu \u00E7ok ve i\u00E7in harika g\u00FCzel \u00E7izim \u00E7izimler te\u015Fekk\u00FCrler eline sa\u011Fl\u0131k m\u00FCthi\u015F olmu\u015F",
  id: "yang ini itu sangat sekali bagus keren gambar gambarnya karya indah terima kasih saya kamu dengan",
  vi: "l\u00E0 r\u1EA5t \u0111\u1EB9p b\u1EE9c v\u1EBD tranh n\u00E0y c\u1EE7a b\u1EA1n c\u1EA3m \u01A1n tuy\u1EC7t v\u1EDDi qu\u00E1 kh\u00F4ng t\u00F4i m\u1ED9t",
  sv: "och \u00E4r det mycket jag inte som f\u00F6r en ett fin fint snygg vacker teckning tack otroligt",
  ro: "\u0219i este foarte desenul desen frumos frumoas\u0103 mul\u021Bumesc minunat pentru",
  tl: "ang ng mga ito ay sa po salamat ganda maganda galing napakaganda",
}).map(([code, list]) => [code, new Set(list.split(" "))]);

// The language's code, or "" for English or anything it is not sure of.
function languageOf(whole) {
  const text = whole.slice(0, 300);   // plenty to tell, and quick
  const letters = (text.match(/\p{L}/gu) || []).length;
  if (!letters) return "";
  let best = "", most = 0;
  const other = /[\u0370-\u1DFF\u2E80-\uFFFF]/.test(text);
  for (const [code, re] of other ? SCRIPTS : []) {
    const n = (text.match(re) || []).length;
    // Any kana at all means Japanese, however many Chinese characters.
    if (code === "ja" && n) { best = "ja"; most = letters; break; }
    if (n > most) { best = code; most = n; }
  }
  // Counts marks as well as letters, so a third is a low bar on purpose:
  // "Batman" in the middle of a Hindi sentence should not hide the Hindi.
  if (best && most >= letters / 3) {
    for (const [code, re] of WITHIN[best] || []) if (re.test(text)) return code;
    return best;
  }
  const said = text.toLowerCase().replace(/\u2019/g, "'").split(/[^\p{L}\p{M}']+/u).filter(Boolean);
  let top = "", high = 0, tie = false, english = 0;
  for (const [code, known] of LATIN) {
    const n = said.filter((w) => known.has(w)).length;
    if (code === "en") { english = n; continue; }
    if (n > high) { top = code; high = n; tie = false; }
    else if (n && n === high) tie = true;
  }
  // The \u00F1 and the upside-down marks are Spanish whatever the words are.
  if (/[\u00F1\u00BF\u00A1]/iu.test(text) && (!high || tie)) return "es";
  return high > english ? top : "";
}

/* The model is made for sentences and drops the end of long passages, so it
   is given one at a time, or a few once there are many: a request may only
   make so many calls. */
function inPieces(text) {
  const parts = text.match(/[^.!?\u0964\u3002\uFF01\uFF1F\u061F\n]+[.!?\u0964\u3002\uFF01\uFF1F\u061F]*\n*|\n+|[^\n]+/gu) || [text];
  // Many sentences are grouped, so that a long comment is not a call each.
  const room = parts.length > 20 ? Math.ceil(text.length / 16) : 0;
  const out = [];
  for (const part of parts) {
    const last = out.length - 1;
    const scrap = last >= 0 && !out[last].endsWith("\n") && part.trim().length < 4;
    if (last >= 0 && (scrap || out[last].length + part.length <= room)) out[last] += part;
    else out.push(part);
  }
  return out;
}

async function toEnglish(env, text, lang) {
  const done = await Promise.all(inPieces(text).map(async (piece) => {
    const bare = piece.trim();
    if (!/\p{L}/u.test(bare)) return piece;
    const res = await env.AI.run(TRANSLATE_MODEL, { text: bare, source_lang: lang, target_lang: "en" });
    if (!res || typeof res.translated_text !== "string") throw new Error("no translation came back");
    return res.translated_text.trim() + (/\n/.test(piece) ? "\n" : " ");
  }));
  return tidy(done.join(""));
}

/* ---------- routing ----------------------------------------------------- */

const MAX_BYTES = 6 * 1024 * 1024;
const ALLOWED = [/^content\/[a-z0-9_-]+\.json$/, /^seed_images\/portfolio\/[a-z0-9._-]+$/];

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);

    if (url.pathname === "/api/me") {
      return json({ signedIn: await sessionOk(request, env) });
    }

    if (url.pathname === "/api/login") {
      if (request.method !== "POST") return json({ error: "POST only" }, 405);
      if (!env.STUDIO_PASS_HASH || !env.STUDIO_COOKIE_SECRET) {
        return json({ error: "the studio is not set up yet" }, 503);
      }
      const { pass } = await request.json().catch(() => ({}));
      let ok = false;
      try {
        ok = typeof pass === "string" && pass.length > 0 &&
             await passphraseOk(pass, String(env.STUDIO_PASS_HASH).trim());
      } catch (e) {
        // An exception here used to surface as a bare Cloudflare 1101 with
        // nothing to act on. Say what actually failed: a malformed stored
        // value and a blown CPU budget look identical from outside.
        return json({ error: "could not check the passphrase", detail: String(e && e.message || e) }, 500);
      }
      if (!ok) {
        // Slow every wrong answer. Against a long passphrase this makes
        // online guessing pointless, and the message says nothing useful.
        await new Promise((r) => setTimeout(r, 1200));
        return json({ error: "wrong passphrase" }, 401);
      }
      return json({ ok: true }, 200, { "Set-Cookie": cookieHeader(await mintSession(env), SESSION_HOURS * 3600) });
    }

    if (url.pathname === "/api/logout") {
      return json({ ok: true }, 200, { "Set-Cookie": cookieHeader("", 0) });
    }

    if (url.pathname === "/api/notes") {
      // Public: the comments on one drawing, newest first.
      const slug = url.searchParams.get("slug") || "";
      if (!SLUG_RE.test(slug)) return json({ error: "unknown drawing" }, 400);
      if (!env.GITHUB_TOKEN) return json({ notes: [] });

      /* Held at the edge for a minute. Without this every visitor opening
       * a drawing would cost a GitHub API call, and a busy day would run
       * into the hourly limit and start failing. A minute stale is fine:
       * the person who just commented is shown their own comment by the
       * page, so nobody is left wondering where it went. */
      const key = new Request(new URL(`/api/notes?slug=${slug}`, url.origin), { method: "GET" });
      const cache = caches.default;
      const hit = await cache.match(key);
      if (hit) return hit;

      // Each made-up name would otherwise cost a GitHub call of its own.
      try {
        if (!(await drawingExists(env, url.origin, slug))) return json({ error: "unknown drawing" }, 400);
      } catch { return json({ notes: [] }); }

      const counting = inkCount(env, url.origin, slug);
      let notes;
      try { notes = await readNotes(env, `comments/${slug}.json`); }
      catch { return json({ notes: [], ink: await counting }); }

      const res = json({ notes: publicNotes(notes, env), ink: await counting }, 200, {
        "Cache-Control": "public, max-age=60",
      });
      // Store the copy after the answer is already on its way out.
      if (ctx && ctx.waitUntil) ctx.waitUntil(cache.put(key, res.clone()));
      else await cache.put(key, res.clone());
      return res;
    }

    if (url.pathname === "/api/note-ticket") {
      if (!env.STUDIO_COOKIE_SECRET) return json({ error: "notes are not configured" }, 503);
      return json({ ticket: await mintNoteTicket(env) });
    }

    if (url.pathname === "/api/note") {
      if (request.method !== "POST") return json({ error: "POST only" }, 405);
      if (!env.STUDIO_COOKIE_SECRET || !env.GITHUB_TOKEN) {
        return json({ error: "notes are not configured" }, 503);
      }

      let body;
      try { body = await request.json(); }
      catch { return json({ error: "body was not JSON" }, 400); }

      // Honeypot: hidden in the form, so only a script fills it in. Answer
      // as though it worked, rather than teaching the script what failed.
      if (typeof body.website === "string" && body.website.trim()) {
        return json({ ok: true });
      }
      if (!(await noteTicketOk(body.ticket, env))) {
        return json({ error: "that form was stale, please reload and try again" }, 400);
      }

      const slug = typeof body.slug === "string" ? body.slug : "";
      if (!SLUG_RE.test(slug)) return json({ error: "unknown drawing" }, 400);

      const message = tidy(typeof body.message === "string" ? body.message : "");
      const trouble = noteTrouble(message);
      if (trouble) return json({ error: trouble }, trouble === "that note is too long" ? 413 : 400);
      const name = cleanName(typeof body.name === "string" ? body.name : "");

      try {
        if (!(await drawingExists(env, url.origin, slug))) return json({ error: "unknown drawing" }, 400);
      } catch (e) { return json({ error: "could not check that drawing, please try again" }, 502); }

      // Last, so a comment turned away for its wording does not use one up.
      if (await tooManyWrites(request, env, url.origin)) return json({ error: TOO_MANY }, 429);

      const now = new Date();
      const { date, time } = stamp(now);
      const key = randomHex(32);
      const entry = {
        id: randomHex(9),           // public: names this comment
        owner: await keyHash(key),  // public, and useless without the key
        name: name || "anonymous",
        message,
        date,                       // dd/mm/yy, for reading
        time,                       // HH:MM, same timezone
        at: now.toISOString(),      // the exact instant, for sorting
        country: request.headers.get("CF-IPCountry") || "",
        hidden: false,              // set true in the file to take one down
      };

      try {
        await changeList(env, `comments/${slug}.json`, `Note on ${slug}`, (notes) => {
          if (notes.length >= NOTE_MAX_PER_PIECE) {
            throw new Refused("this drawing has all the notes it can hold", 429);
          }
          return [...notes, entry];
        });
      } catch (e) { return notSaved(e, "could not save the note"); }
      await dropNotesCache(url.origin, slug, ctx);

      // Hand the stored entry back, so the page can show it at once
      // rather than waiting for the read cache to turn over. The key
      // goes with it, this once and never again: it is not stored
      // anywhere a second request could ask for it.
      return json({ ok: true, note: publicNotes([entry], env)[0], key });
    }

    /* Changing or removing a comment. Both need the key that was handed
       out when it was written, so the only person who can do either is
       whoever holds it. */
    if (url.pathname === "/api/note-edit" || url.pathname === "/api/note-delete") {
      const removing = url.pathname === "/api/note-delete";
      if (request.method !== "POST") return json({ error: "POST only" }, 405);
      if (!env.STUDIO_COOKIE_SECRET || !env.GITHUB_TOKEN) {
        return json({ error: "notes are not configured" }, 503);
      }

      let body;
      try { body = await request.json(); }
      catch { return json({ error: "body was not JSON" }, 400); }

      if (!(await noteTicketOk(body.ticket, env))) {
        return json({ error: "that form was stale, please reload and try again" }, 400);
      }

      const slug = typeof body.slug === "string" ? body.slug : "";
      if (!SLUG_RE.test(slug)) return json({ error: "unknown drawing" }, 400);

      const id  = typeof body.id === "string" ? body.id : "";
      const key = typeof body.key === "string" ? body.key : "";
      // Shape is checked before anything is read, so a malformed request
      // never costs a call to GitHub.
      if (!NOTE_ID_RE.test(id) || !NOTE_KEY_RE.test(key)) {
        return json({ error: "that comment is not yours to change" }, 403);
      }

      // The new text is checked before the file is read as well, for the
      // same reason.
      let message = "";
      if (!removing) {
        message = tidy(typeof body.message === "string" ? body.message : "");
        const trouble = noteTrouble(message);
        if (trouble) return json({ error: trouble }, trouble === "that note is too long" ? 413 : 400);
        // Every edit is a commit as well, so it counts the same. Taking a
        // comment down never does: nobody should be stuck with one.
        if (await tooManyWrites(request, env, url.origin)) return json({ error: TOO_MANY }, 429);
      }

      const owner = await keyHash(key);
      let reply = null;
      try {
        await changeList(env, `comments/${slug}.json`, `${removing ? "Remove" : "Edit"} note on ${slug}`, (notes) => {
          const i = notes.findIndex((n) => n && n.id === id);
          /* One answer covers "no such comment", "wrong key" and "already
             taken down". Telling them apart would let anyone map out which
             ids exist and which have been hidden. A hidden comment stays
             refused so that editing cannot bring it back. */
          if (i < 0 || !sameSecret(notes[i].owner || "", owner) || notes[i].hidden) {
            throw new Refused("that comment is not yours to change", 403);
          }
          if (removing) return notes.filter((_, at) => at !== i);

          const now = new Date();
          const { date, time } = stamp(now);
          const changed = { ...notes[i], message, edited: { date, time, at: now.toISOString() } };
          reply = publicNotes([changed], env)[0];
          return notes.map((n, at) => (at === i ? changed : n));
        });
      } catch (e) { return notSaved(e, "could not save the change"); }

      await dropNotesCache(url.origin, slug, ctx);
      return json({ ok: true, note: reply });
    }

    if (url.pathname === "/api/translate") {
      if (request.method !== "POST") return json({ error: "POST only" }, 405);
      if (!env.AI || !env.STUDIO_COOKIE_SECRET || !env.GITHUB_TOKEN) {
        return json({ error: "translation is not configured" }, 503);
      }
      const { slug, id } = (await request.json().catch(() => null)) || {};
      if (typeof slug !== "string" || !SLUG_RE.test(slug) || typeof id !== "string" || !NOTE_ID_RE.test(id)) {
        return json({ error: "unknown comment" }, 400);
      }

      // The copy already held for readers will do, and saves a GitHub call.
      let shown;
      try {
        if (!(await drawingExists(env, url.origin, slug))) return json({ error: "unknown comment" }, 400);
        const held = await caches.default.match(new Request(new URL(`/api/notes?slug=${slug}`, url.origin), { method: "GET" }));
        shown = held ? (await held.json()).notes : publicNotes(await readNotes(env, `comments/${slug}.json`), env);
      } catch (e) { return json({ error: "could not read that comment, please try again" }, 502); }
      const note = shown.find((n) => n.id === id);
      if (!note) return json({ error: "that comment is no longer there" }, 404);
      const lang = languageOf(note.message);
      if (!lang) return json({ error: "that comment looks like English already" }, 400);

      // Filed under the words themselves, so an edited comment is translated
      // afresh and a repeated question costs nothing.
      const words = hex(await crypto.subtle.digest("SHA-256", enc.encode(`${lang}:${note.message}`)));
      const key = new Request(new URL(`/api/_english/${words}`, url.origin), { method: "GET" });
      try {
        const hit = await caches.default.match(key);
        if (hit) return json({ ok: true, lang, english: await hit.json() });
      } catch (e) { /* translate it again */ }

      if (await tooManyWrites(request, env, url.origin, "translate", TRANSLATE_PER_10_MIN, TRANSLATE_PER_DAY)) {
        return json({ error: "that is a lot of translating, please try again later" }, 429);
      }
      let english;
      try { english = await toEnglish(env, note.message, lang); }
      catch (e) { english = ""; }
      if (!english) return json({ error: "translation is not working right now, please try again later" }, 503);
      try {
        await caches.default.put(key, json(english, 200, { "Cache-Control": "max-age=2592000" }));
      } catch (e) { /* next time, then */ }
      return json({ ok: true, lang, english });
    }

    if (url.pathname === "/api/ink") {
      if (request.method !== "POST") return json({ error: "POST only" }, 405);
      if (!env.STUDIO_COOKIE_SECRET || !env.GITHUB_TOKEN) {
        return json({ error: "this is not configured" }, 503);
      }
      // Another site cannot spend its visitors' ink here.
      const from = request.headers.get("Origin");
      if (from && from !== url.origin) return json({ error: "not from here" }, 403);

      const body = await request.json().catch(() => null);
      const { slug, key, on } = body || {};
      if (typeof slug !== "string" || !SLUG_RE.test(slug)) return json({ error: "unknown drawing" }, 400);
      if (typeof key !== "string" || !NOTE_KEY_RE.test(key) || typeof on !== "boolean") {
        return json({ error: "that request was not understood" }, 400);
      }
      try {
        if (!(await drawingExists(env, url.origin, slug))) return json({ error: "unknown drawing" }, 400);
      } catch (e) { return json({ error: "that did not save, please try again" }, 502); }
      if (await tooManyWrites(request, env, url.origin, "ink", INK_PER_10_MIN, INK_PER_DAY)) {
        return json({ error: "that is a lot of ink in a short time, please try again later" }, 429);
      }

      let count;
      try { count = await setInk(env, slug, (await keyHash(`ink:${slug}:${key}`)).slice(0, 24), on); }
      catch (e) { return notSaved(e, "that did not save, please try again"); }

      try { await holdInk(url.origin, slug, count); } catch (e) { /* it catches up in ten minutes */ }
      await dropNotesCache(url.origin, slug, ctx);
      return json({ ok: true, ink: count });
    }

    if (url.pathname === "/api/save") {
      if (request.method !== "POST") return json({ error: "POST only" }, 405);
      if (!(await sessionOk(request, env))) return json({ error: "not signed in" }, 401);

      let payload;
      try { payload = await request.json(); }
      catch { return json({ error: "body was not JSON" }, 400); }

      const files = Array.isArray(payload.files) ? payload.files : [];
      if (!files.length) return json({ error: "nothing to save" }, 400);

      let total = 0;
      for (const f of files) {
        if (typeof f.path !== "string" || typeof f.base64 !== "string") {
          return json({ error: "each file needs a path and base64" }, 400);
        }
        // Writes are confined to the content files and the image folder, so
        // neither a bug nor a crafted request can reach the deploy workflow
        // or the application code.
        if (!ALLOWED.some((re) => re.test(f.path))) {
          return json({ error: `path not writable: ${f.path}` }, 400);
        }
        total += f.base64.length * 0.75;
      }
      if (total > MAX_BYTES) return json({ error: "too much in one save" }, 413);

      const message =
        (typeof payload.message === "string" && payload.message.trim().slice(0, 72)) ||
        "Update content from the studio";

      const written = [];
      try {
        for (const f of files) {
          written.push({ path: f.path, commit: await commitFile(env, {
            path: f.path, base64: f.base64, message: `${message}\n\nEdited in the studio.`,
          })});
        }
      } catch (e) {
        // Partial writes are possible; say so rather than reporting success.
        return json({ error: String(e.message || e), written }, 502);
      }
      return json({ ok: true, written, note: "The site rebuilds in about two minutes." });
    }

    return json({ error: "no such endpoint" }, 404);
  },
};
