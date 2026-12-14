/**
 * Cloudflare Pages worker.
 *
 * Everything except /api/* is served straight from the uploaded files, so
 * the public site stays what it was: static assets on a CDN with no write
 * path. /api/save is the single exception, and it is guarded twice.
 *
 * First guard: Cloudflare Access sits in front of /studio and /api, so an
 * unauthenticated request never arrives. Second guard: this worker verifies
 * the Access JWT itself, against the signing keys of your team and the
 * audience tag of your application. The second guard matters because the
 * first is a configuration someone could switch off by mistake; without a
 * valid, correctly scoped token this code refuses to write regardless.
 *
 * The GitHub token never reaches the browser. It lives as an encrypted
 * environment variable and is only ever used here, server side.
 *
 * Required environment variables:
 *   CF_ACCESS_TEAM_DOMAIN   yourteam.cloudflareaccess.com
 *   CF_ACCESS_AUD           the Access application's AUD tag
 *   GITHUB_TOKEN            fine-grained PAT, Contents read+write, this repo only
 *   GITHUB_REPO             Shalin056/ArtPortfolio
 *   GITHUB_BRANCH           main
 *   ALLOWED_EMAIL           the one address permitted to write
 */

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

/* ---------- Access token verification ---------------------------------- */

function b64urlToBytes(s) {
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

let keyCache = { at: 0, keys: null };

async function signingKeys(teamDomain) {
  // Cached for five minutes: Access rotates keys, and fetching per request
  // would add a round trip to every save.
  if (keyCache.keys && Date.now() - keyCache.at < 300000) return keyCache.keys;
  const res = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error("could not fetch Access signing keys");
  const { keys } = await res.json();
  keyCache = { at: Date.now(), keys };
  return keys;
}

async function verifyAccessJwt(request, env) {
  const token =
    request.headers.get("Cf-Access-Jwt-Assertion") ||
    (request.headers.get("Cookie") || "").match(/CF_Authorization=([^;]+)/)?.[1];
  if (!token) return { ok: false, why: "no Access token on the request" };

  const [h, p, sig] = token.split(".");
  if (!h || !p || !sig) return { ok: false, why: "malformed token" };

  let header, payload;
  try {
    header = JSON.parse(new TextDecoder().decode(b64urlToBytes(h)));
    payload = JSON.parse(new TextDecoder().decode(b64urlToBytes(p)));
  } catch {
    return { ok: false, why: "token did not parse" };
  }

  const keys = await signingKeys(env.CF_ACCESS_TEAM_DOMAIN);
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) return { ok: false, why: "token signed by an unknown key" };

  const key = await crypto.subtle.importKey(
    "jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]
  );
  const signed = new TextEncoder().encode(`${h}.${p}`);
  const valid = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5", key, b64urlToBytes(sig), signed
  );
  if (!valid) return { ok: false, why: "signature did not verify" };

  const now = Math.floor(Date.now() / 1000);
  if (payload.exp && payload.exp < now) return { ok: false, why: "token expired" };
  if (payload.nbf && payload.nbf > now) return { ok: false, why: "token not yet valid" };

  // The audience tag ties the token to this specific Access application. A
  // valid token for some other app in the same account must not work here.
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.includes(env.CF_ACCESS_AUD)) return { ok: false, why: "token is for another application" };

  const email = (payload.email || "").toLowerCase();
  const allowed = (env.ALLOWED_EMAIL || "").toLowerCase();
  if (!allowed || email !== allowed) return { ok: false, why: "this account may not write" };

  return { ok: true, email };
}

/* ---------- GitHub ------------------------------------------------------ */

async function gh(env, path, init = {}) {
  const res = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "User-Agent": "portfolio-studio",
      ...(init.headers || {}),
    },
  });
  return res;
}

async function currentSha(env, path) {
  const res = await gh(env, `/contents/${encodeURI(path)}?ref=${env.GITHUB_BRANCH}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub read failed for ${path}: ${res.status}`);
  const body = await res.json();
  return body.sha;
}

async function commitFile(env, { path, base64, message }) {
  // Send the blob's current sha so a concurrent change is rejected rather
  // than silently overwritten.
  const sha = await currentSha(env, path);
  const res = await gh(env, `/contents/${encodeURI(path)}`, {
    method: "PUT",
    body: JSON.stringify({
      message,
      content: base64,
      branch: env.GITHUB_BRANCH,
      ...(sha ? { sha } : {}),
    }),
  });
  if (!res.ok) {
    throw new Error(`GitHub write failed for ${path}: ${res.status} ${await res.text()}`);
  }
  const body = await res.json();
  return body.commit?.sha;
}

/* ---------- routing ----------------------------------------------------- */

const MAX_BYTES = 6 * 1024 * 1024;          // one request, all files
const ALLOWED = [/^content\/[a-z0-9_-]+\.json$/, /^seed_images\/portfolio\/[a-z0-9._-]+$/];

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    const guarded = url.pathname === "/api/save" || url.pathname.startsWith("/studio");
    if (!guarded) {
      return env.ASSETS.fetch(request);       // everything else: plain static file
    }

    // Fail closed. If Access is not configured yet, or the token is missing
    // or wrong, the editor does not exist as far as the internet is
    // concerned: a 404, not a login prompt and not a blank form.
    const gate = await verifyAccessJwt(request, env).catch((e) => ({ ok: false, why: e.message }));
    if (!gate.ok) {
      if (url.pathname.startsWith("/studio")) return new Response("Not found", { status: 404 });
      return json({ error: "not allowed", detail: gate.why }, 403);
    }
    if (url.pathname.startsWith("/studio")) return env.ASSETS.fetch(request);

    if (request.method !== "POST") return json({ error: "POST only" }, 405);

    const auth = gate;

    let payload;
    try {
      payload = await request.json();
    } catch {
      return json({ error: "body was not JSON" }, 400);
    }
    const files = Array.isArray(payload.files) ? payload.files : [];
    if (!files.length) return json({ error: "nothing to save" }, 400);

    let total = 0;
    for (const f of files) {
      if (typeof f.path !== "string" || typeof f.base64 !== "string") {
        return json({ error: "each file needs a path and base64" }, 400);
      }
      // Writes are confined to the content files and the image folder, so a
      // bug or a crafted request cannot reach the workflow or the app code.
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
        const sha = await commitFile(env, {
          path: f.path,
          base64: f.base64,
          message: `${message}\n\nEdited by ${auth.email} in the studio.`,
        });
        written.push({ path: f.path, commit: sha });
      }
    } catch (e) {
      // Partial writes are possible; say so rather than reporting success.
      return json({ error: String(e.message || e), written }, 502);
    }

    return json({ ok: true, written, note: "The site rebuilds in about two minutes." });
  },
};
