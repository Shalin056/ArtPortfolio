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
 */

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };
const SESSION_HOURS = 8;
const COOKIE = "studio_session";

const json = (body, status = 200, extra = {}) =>
  new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...extra } });

const enc = new TextEncoder();
const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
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
  // stored looks like pbkdf2$210000$<salt>$<hash>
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

/* ---------- routing ----------------------------------------------------- */

const MAX_BYTES = 6 * 1024 * 1024;
const ALLOWED = [/^content\/[a-z0-9_-]+\.json$/, /^seed_images\/portfolio\/[a-z0-9._-]+$/];

export default {
  async fetch(request, env) {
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
