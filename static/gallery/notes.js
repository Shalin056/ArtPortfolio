/* Comments on a drawing: showing the ones already there, sending a new
 * one, and changing or removing your own.
 *
 * The same box appears in two places - inside the opened drawing on the
 * gallery, and on each /work/<slug>/ page - so this file drives both. It
 * reads which drawing it is looking at from a hidden field, which the
 * lightbox rewrites every time the drawing changes.
 *
 * Sending needs a ticket, fetched when somebody starts and signed by the
 * server with the time it was issued. A comment is refused if its ticket
 * is younger than a few seconds or older than two hours, which stops a
 * script posting in a loop without first asking for one and waiting.
 *
 * WHO OWNS A COMMENT. There are no accounts on this site, so ownership
 * is a secret rather than an identity. When a comment is saved the
 * server makes a long random key, hands it back once, and keeps only its
 * SHA-256 in the file. The browser that wrote the comment stores the key
 * and sends it to change or remove that comment; the server checks the
 * hash and refuses anything else. So the only person who can edit a
 * comment is whoever holds the key, which is the person who wrote it, in
 * the browser they wrote it in.
 *
 * What that honestly costs: clear this browser's storage, or come back
 * on a different device, and the comment is no longer yours to change.
 * There is nothing to log in to that would bring it back. The trade is
 * deliberate - the alternative is accounts and an email server.
 *
 * Kept in its own file rather than inline: every inline script needs its
 * hash in the Content-Security-Policy, and an external one does not.
 */
(function () {
  /* ---- the marker pen, shared with the gallery ------------------- */

  function penLoader(label) {
    const wrap = document.createElement('div');
    wrap.className = 'penload';
    wrap.setAttribute('role', 'status');
    const ink = document.createElement('span');
    ink.className = 'penload-ink';
    ink.textContent = label || 'Loading...';
    const nib = document.createElement('span');
    nib.className = 'penload-nib';
    nib.appendChild(document.createElement('i'));
    wrap.appendChild(ink);
    wrap.appendChild(nib);
    return wrap;
  }
  window.penLoader = penLoader;

  const form = document.getElementById('noteForm');
  if (!form) return;
  const status = document.getElementById('noteStatus');
  const list = document.getElementById('noteList');
  const button = form.querySelector('.note-send');
  const slugField = form.querySelector('[name=slug]');
  const messageField = form.querySelector('[name=message]');
  let ticket = null;

  function say(text, kind) {
    status.textContent = text;
    status.className = 'note-status' + (kind ? ' is-' + kind : '');
  }

  /* ---- the same rules the worker keeps ---------------------------

     These are here so somebody learns about the limit while they are
     writing rather than after pressing Send. They decide nothing: the
     worker runs its own copy, because a note can be posted straight at
     the endpoint without this page being involved at all. If the two
     ever disagree, the worker wins and the writer sees its wording. */

  const MAX_CHARS = 2000;
  const MAX_WORDS = 300;
  const MAX_WORD_LEN = 45;
  const LINK_RE = new RegExp(
    "(?:[a-z][a-z0-9+.-]*://)" +
    "|(?:\\bwww\\d{0,3}\\.)" +
    "|(?:\\b[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.(?:com|net|org|io|co|uk|de|ru|cn|in|br|info|biz|xyz|top|club|online|site|shop|store|live|icu|vip|cc|tk|ml|ga|cf|gq|pw|link|click|buzz|fit|men|loan|work|date|win|stream|download|bid|trade|party|review|science|space|website|press|host|fun|life|world|today|email|app|dev|me|tv|ly|gl|gd|to)\\b)" +
    "|(?:[\(\[\{]\s*dot\s*[\)\]\}])",
    "i"
  );

  // Chinese, Japanese, Thai and others put no spaces between words.
  const UNSPACED_RE =
    /[\s\u3000-\u303F\uFF00-\uFFEF\p{scx=Han}\p{scx=Hira}\p{scx=Kana}\p{scx=Thai}\p{scx=Laoo}\p{scx=Khmr}\p{scx=Mymr}\p{scx=Tibt}]+/u;

  const wordsIn = (text) => text.trim().split(/\s+/).filter(Boolean);

  function noteTrouble(message) {
    if (message.length < 2) return 'Write something first.';
    if (message.length > MAX_CHARS) return 'That note is too long.';
    const w = wordsIn(message);
    if (w.length > MAX_WORDS) return 'That is ' + w.length + ' words; please keep it under ' + MAX_WORDS + '.';
    if (LINK_RE.test(message)) return 'Please leave links out of a note.';
    if (message.split(UNSPACED_RE).some((one) => one.length > MAX_WORD_LEN)) return 'That does not look like writing.';
    if (/(.)\1{14,}/u.test(message)) return 'That does not look like writing.';
    if (!/\p{L}/u.test(message)) return 'Please write something in words.';
    return null;
  }

  /* The count only speaks up near the limit. A counter sitting at
     "300 words left" from the first keystroke reads as a demand for
     300 words, which is the opposite of what it is for. */
  const counter = document.getElementById('noteCount');
  function showCount(){
    if(!counter) return;
    const n = wordsIn((messageField && messageField.value) || '').length;
    if(n > MAX_WORDS){
      counter.textContent = (n - MAX_WORDS) + ' words over the limit';
      counter.className = 'note-count is-over';
    } else if(n > MAX_WORDS - 60){
      counter.textContent = (MAX_WORDS - n) + ' words left';
      counter.className = 'note-count is-near';
    } else {
      counter.textContent = '';
      counter.className = 'note-count';
    }
  }

  let ticketAt = 0;
  let asking = null;    // one request at a time, shared by whoever wants it
  function getTicket() {
    if (asking) return asking;
    ticket = null;
    asking = fetch('/api/note-ticket')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        ticket = (d && d.ticket) || null;
        ticketAt = Date.now();
      })
      .catch(() => {})
      .then(() => { asking = null; });
    return asking;
  }

  /* A ticket the server will take: not younger than three seconds, not
     older than two hours. Whatever is left of the three seconds is waited
     out here, for posting, editing and deleting alike. Editing and
     deleting used to skip the wait, so pressing Delete on a page just
     opened was refused as "stale", and so was the retry straight after.

     The clock starts when the ticket arrived, a little after the server
     stamped it, so this waits slightly longer than it strictly must. */
  async function readyTicket() {
    if (!ticket || Date.now() - ticketAt > 110 * 60 * 1000) await getTicket();
    const mine = ticket;
    const young = 3200 - (Date.now() - ticketAt);
    if (mine && young > 0) await new Promise((r) => setTimeout(r, young));
    return mine;
  }

  /* Asked for when somebody starts writing, not when the page loads.

     Every visitor used to fetch one, which meant every visitor woke the
     worker and spent a request from the daily free allowance, almost
     always to pay for a comment that was never written. Waiting for the
     first keystroke costs a reader nothing.

     A ticket has to be at least three seconds old to be accepted: that
     is the whole point of it, to make a script wait. Fetching it at the
     first keystroke rather than on load means a fast typist with a
     short comment could now reach Send before those three seconds are
     up, which could not happen when the ticket was already a page-load
     old. Sending waits out the remainder instead of failing. */
  let ticketAsked = false;
  function primeTicket(){
    if(ticketAsked) return;
    ticketAsked = true;
    /* A failed fetch must not latch. Otherwise one blocked or dropped
       request would leave this browser unable to comment for as long as
       the page stayed open. */
    getTicket().then(() => { if(!ticket) ticketAsked = false; });
  }
  document.addEventListener('focusin', (e) => {
    const t = e.target;
    if(t && t.closest && t.closest('#noteForm')) primeTicket();
  });
  if(messageField) messageField.addEventListener('input', showCount);
  /* A tap on a phone does not always land as focus first. */
  document.addEventListener('pointerdown', (e) => {
    const t = e.target;
    if(t && t.closest && t.closest('#noteForm')) primeTicket();
  }, { passive: true });

  /* ---- the keys to your own comments ----------------------------- */

  const STORE = 'noteKeys';

  function allKeys() {
    try { return JSON.parse(localStorage.getItem(STORE) || '{}') || {}; }
    catch (e) { return {}; }
  }
  function saveKeys(k) {
    try { localStorage.setItem(STORE, JSON.stringify(k)); } catch (e) {}
  }
  function remember(id, key) {
    if (!id || !key) return;
    const k = allKeys();
    k[id] = key;
    saveKeys(k);
  }
  function forget(id) {
    const k = allKeys();
    delete k[id];
    saveKeys(k);
  }
  function keyFor(id) {
    return (id && allKeys()[id]) || null;
  }

  /* ---- showing what is already there ----------------------------- */

  function row(n) {
    const el = document.createElement('article');
    el.className = 'note-item';
    if (n.id) el.dataset.id = n.id;

    const head = document.createElement('div');
    head.className = 'note-item-head';
    const who = document.createElement('span');
    who.className = 'note-who';
    who.textContent = n.name || 'anonymous';
    const when = document.createElement('span');
    when.className = 'note-when';
    // Exactly as the server stored it: dd/mm/yy, then the time.
    when.textContent = [n.date, n.time].filter(Boolean).join(' \u00b7 ');
    if (n.edited && n.edited.date) {
      when.textContent += ' \u00b7 edited ' + n.edited.date;
    }
    head.appendChild(who);
    head.appendChild(when);

    const body = document.createElement('p');
    body.className = 'note-text';
    // textContent, never innerHTML: these are a stranger's words.
    body.textContent = n.message;

    el.appendChild(head);
    el.appendChild(body);
    if (n.lang && n.id) el.appendChild(translator(n, body));

    // The buttons appear only on comments this browser holds the key to.
    if (keyFor(n.id)) {
      el.appendChild(ownerTools(el, n));
    }
    return el;
  }

  /* The comment turns into English where it stands, and back again on
     "Show original". That button is the only sign of it, by choice; the
     line beside it speaks up only when something went wrong. */
  function translator(n, body) {
    const box = document.createElement('div');
    box.className = 'note-translate';
    const by = document.createElement('span');
    by.className = 'note-translate-by';
    by.setAttribute('role', 'status');
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'note-tool';
    btn.textContent = 'Translate to English';
    box.appendChild(by);
    box.appendChild(btn);

    let english = '';
    let on = false;
    const show = (want) => {
      on = want;
      body.textContent = on ? english : n.message;
      if (on) body.lang = 'en'; else body.removeAttribute('lang');
      by.textContent = '';
      btn.textContent = on ? 'Show original' : 'Translate to English';
      // Starts the fade again each time the words change.
      body.classList.remove('is-turning');
      void body.offsetWidth;
      body.classList.add('is-turning');
    };
    btn.addEventListener('click', async () => {
      if (english) { show(!on); return; }
      const asked = n.message;
      btn.disabled = true;
      btn.textContent = 'Translating...';
      by.textContent = '';
      let error = 'That did not work. Please try again later.';
      try {
        const res = await fetch('/api/translate', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ slug: slugField.value, id: n.id }),
        });
        const got = await res.json().catch(() => ({}));
        if (res.ok && got.ok) english = got.english;
        else if (got.error) error = got.error;
      } catch (e) { /* the message above says enough */ }
      btn.disabled = false;
      // Edited while this was on its way: the English is for the old words.
      if (n.message !== asked) return;
      if (english) { show(true); return; }
      btn.textContent = 'Translate to English';
      by.textContent = error;
    });
    return box;
  }

  function ownerTools(el, n) {
    const tools = document.createElement('div');
    tools.className = 'note-tools';
    const mine = document.createElement('span');
    mine.className = 'note-mine';
    mine.textContent = 'yours';
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'note-tool';
    edit.textContent = 'Edit';
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'note-tool note-tool-del';
    del.textContent = 'Delete';
    tools.appendChild(mine);
    tools.appendChild(edit);
    tools.appendChild(del);

    edit.addEventListener('click', () => openEditor(el, n));
    del.addEventListener('click', () => removeNote(el, n, del));
    return tools;
  }

  /* ---- changing your own ----------------------------------------- */

  function openEditor(el, n) {
    if (el.querySelector('.note-edit')) return;
    primeTicket();      // old enough by the time they have finished
    const body = el.querySelector('.note-text');
    const tools = el.querySelector('.note-tools');
    body.hidden = true;
    if (tools) tools.hidden = true;

    const box = document.createElement('div');
    box.className = 'note-edit';
    const area = document.createElement('textarea');
    area.className = 'note-edit-text';
    area.rows = 3;
    area.value = n.message;
    const bar = document.createElement('div');
    bar.className = 'note-edit-bar';
    const save = document.createElement('button');
    save.type = 'button';
    save.className = 'note-tool note-tool-save';
    save.textContent = 'Save';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'note-tool';
    cancel.textContent = 'Cancel';
    const note = document.createElement('span');
    note.className = 'note-edit-say';
    bar.appendChild(save);
    bar.appendChild(cancel);
    bar.appendChild(note);
    box.appendChild(area);
    box.appendChild(bar);
    el.appendChild(box);
    area.focus();

    const close = () => {
      box.remove();
      body.hidden = false;
      if (tools) tools.hidden = false;
    };
    cancel.addEventListener('click', close);
    area.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });

    save.addEventListener('click', async () => {
      const message = area.value.trim();
      const bad = noteTrouble(message);
      if (bad) { note.textContent = bad; return; }
      if (message === n.message) { close(); return; }
      save.disabled = true;
      note.textContent = 'Saving...';
      const res = await sendChange('/api/note-edit', { id: n.id, message });
      if (res.ok) {
        n.message = message;
        body.textContent = message;
        body.removeAttribute('lang');
        // New words, so any English shown for the old ones is wrong.
        n.lang = (res.note && res.note.lang) || '';
        const old = el.querySelector('.note-translate');
        if (old) old.remove();
        if (n.lang) body.after(translator(n, body));
        const when = el.querySelector('.note-when');
        if (when && res.note && res.note.edited && res.note.edited.date &&
            when.textContent.indexOf(' \u00b7 edited ') === -1) {
          when.textContent += ' \u00b7 edited ' + res.note.edited.date;
        }
        close();
      } else {
        note.textContent = res.error;
        save.disabled = false;
      }
    });
  }

  async function removeNote(el, n, btn) {
    if (!window.confirm('Delete your comment? This cannot be undone.')) return;
    btn.disabled = true;
    btn.textContent = 'Deleting...';
    const before = el.querySelector('.note-tool-say');
    if (before) before.textContent = '';
    const res = await sendChange('/api/note-delete', { id: n.id });
    if (res.ok) {
      forget(n.id);
      const shown = el.isConnected;
      el.remove();
      if (shown && list && !list.querySelector('.note-item')) render([]);
    } else {
      btn.disabled = false;
      btn.textContent = 'Delete';
      const tools = el.querySelector('.note-tools');
      if (tools) {
        let say = tools.querySelector('.note-tool-say');
        if (!say) {
          say = document.createElement('span');
          say.className = 'note-tool-say';
          tools.appendChild(say);
        }
        say.textContent = res.error;
      }
    }
  }

  /* One path for both changes. The ticket can go stale while a page sits
     open, so a refusal on that count is retried once with a fresh one
     rather than handed to the reader as an error they cannot act on. */
  async function sendChange(endpoint, extra, retried) {
    const key = keyFor(extra.id);
    if (!key) return { ok: false, error: 'That comment is not yours.' };
    // Named now: they may step to another drawing during the wait.
    const slug = extra.slug || slugField.value;
    const pass = await readyTicket();
    if (!pass) return { ok: false, error: 'Not working right now. Try again later.' };
    const payload = Object.assign({}, extra, { slug, key, ticket: pass });
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.ok) {
        getTicket();            // one ticket, one change
        return { ok: true, note: body.note };
      }
      if (!retried && res.status === 400 && /stale/i.test(body.error || '')) {
        await getTicket();
        return sendChange(endpoint, Object.assign({}, extra, { slug }), true);
      }
      return { ok: false, error: body.error || 'That did not save.' };
    } catch (e) {
      return { ok: false, error: 'That did not save. Try again later.' };
    }
  }

  /* ---- the list -------------------------------------------------- */

  function render(notes) {
    if (!list) return;
    list.innerHTML = '';
    if (!notes || !notes.length) {
      const empty = document.createElement('p');
      empty.className = 'note-empty';
      empty.textContent = 'No comments on this one yet.';
      list.appendChild(empty);
      return;
    }
    notes.forEach((n) => list.appendChild(row(n)));
  }

  /* Which load is the current one. Stepping quickly through drawings can
     leave an older request still in flight; without this its answer could
     land last and show the wrong drawing's comments. */
  let loadToken = 0;

  function load(slug) {
    if (!list) return;
    const mine = ++loadToken;
    showInk(slug, null);
    list.innerHTML = '';
    if (!slug) return;
    list.appendChild(penLoader('Loading...'));
    /* Ask past the browser's own copy. The answer may be kept for a
       minute, so without this a comment just posted, or ink just given,
       was missing after a reload. The edge copy still answers it. */
    fetch('/api/notes?slug=' + encodeURIComponent(slug), { cache: 'no-cache' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (mine !== loadToken) return;
        render(d && d.notes);
        showInk(slug, d ? d.ink : null);
      })
      .catch(() => {
        if (mine !== loadToken) return;
        render([]);
      });
  }

  /* ---- ink: the like ----------------------------------------------

     Which drawings this browser has inked is remembered here, the same
     way comment keys are. The random key goes to the server, which keeps
     only a hash of it, so inking twice cannot count twice. */

  const inkBtn = document.getElementById('inkBtn');
  const inkWord = document.getElementById('inkWord');
  const inkCountEl = document.getElementById('inkCount');
  const inkSay = document.getElementById('inkSay');
  const inkBusy = new Set();   // drawings with an answer still to come
  let ink = null;              // { key, on: { slug: 1 } }
  let inkSlug = '';
  let inkNumber = null;        // null: not known, so no number is shown

  function inkState() {
    if (ink) return ink;
    try { ink = JSON.parse(localStorage.getItem('ink') || 'null'); } catch (e) {}
    if (!ink || !/^[a-f0-9]{64}$/.test(ink.key || '') || !ink.on) {
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      ink = { key: Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(''), on: {} };
    }
    return ink;
  }

  function setInked(slug, on) {
    if (on) inkState().on[slug] = 1; else delete inkState().on[slug];
    try { localStorage.setItem('ink', JSON.stringify(ink)); } catch (e) {}
  }

  function showInk(slug, count) {
    if (!inkBtn) return;
    if (slug !== inkSlug) {
      inkSay.textContent = '';
      inkBtn.classList.remove('is-splashing', 'is-gathering');
    }
    inkSlug = slug;
    const on = !!(slug && inkState().on[slug]);
    // A held count can be a few minutes behind this browser's own ink.
    inkNumber = typeof count === 'number' ? Math.max(count, on ? 1 : 0) : null;
    inkBtn.classList.remove(on ? 'is-gathering' : 'is-splashing');
    inkBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    inkWord.textContent = on ? 'Inked' : 'Ink to like';
    inkCountEl.textContent = inkNumber ? String(inkNumber) : '';
  }

  // Done being drawn in: back to the plain button, whose hover is instant.
  if (inkBtn) inkBtn.addEventListener('animationend', (e) => {
    if (e.animationName === 'ink-rise') inkBtn.classList.remove('is-gathering');
  });

  if (inkBtn) inkBtn.addEventListener('click', async () => {
    const slug = inkSlug;
    if (!slug || inkBusy.has(slug)) return;
    inkBusy.add(slug);
    const before = inkNumber;
    const on = !inkState().on[slug];
    // The splash happens at once; the saving happens behind it.
    inkBtn.classList.toggle('is-splashing', on);
    inkBtn.classList.toggle('is-gathering', !on);
    setInked(slug, on);
    inkSay.textContent = '';
    showInk(slug, before === null ? null : Math.max(0, before + (on ? 1 : -1)));
    let count = null, error = '';
    try {
      const res = await fetch('/api/ink', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ slug, key: inkState().key, on }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.ok) count = body.ink;
      else error = body.error || 'That did not save. Try again later.';
    } catch (e) { error = 'That did not save. Try again later.'; }
    inkBusy.delete(slug);
    if (error) setInked(slug, !on);
    // They may have stepped to another drawing while this was on its way.
    if (slug !== inkSlug) return;
    showInk(slug, error ? before : count);
    // A refused like is drawn back in as well, rather than vanishing.
    if (error && on) inkBtn.classList.add('is-gathering');
    inkSay.textContent = error;
  });

  /* Called by the lightbox each time the drawing changes. */
  window.NoteBox = {
    setPiece: function (slug) {
      slugField.value = slug;
      say('', '');
      load(slug);
    },
  };

  load(slugField.value);

  /* ---- sending a new one ----------------------------------------- */

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = new FormData(form);
    const slug = (data.get('slug') || '').toString();
    const message = (data.get('message') || '').toString().trim();
    const trouble = noteTrouble(message);
    if (trouble) { say(trouble, 'bad'); return; }
    button.disabled = true;
    say('Sending...');
    try {
      const pass = await readyTicket();
      if (!pass) {
        say('Comments are not working right now. Please try again later.', 'bad');
        return;
      }
      const res = await fetch('/api/note', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          slug,
          name: (data.get('name') || '').toString(),
          website: (data.get('website') || '').toString(),  // honeypot
          message,
          ticket: pass,
        }),
      });
      const body = await res.json().catch(() => ({}));
      if (res.ok && body.ok) {
        // reset() may restore the hidden slug to its markup default, so it is
        // put back: to the drawing on screen now, not the one commented on.
        const here = slugField.value;
        form.reset();
        showCount();
        slugField.value = here;
        say('Posted. Thank you.', 'good');
        // The key comes back exactly once. Without it stored here this
        // comment can never be edited again from this browser.
        if (body.note && body.key) remember(body.note.id, body.key);
        /* Put it straight on the page. The read endpoint is cached at the
           edge for a minute, so without this the person who just wrote a
           comment would not see it and would write it again. */
        if (list && body.note && slug === here) {
          const empty = list.querySelector('.note-empty');
          if (empty) empty.remove();
          list.insertBefore(row(body.note), list.firstChild);
        }
        getTicket();  // one ticket, one comment
      } else {
        say(body.error || 'That did not send. Try again later.', 'bad');
      }
    } catch (err) {
      say('That did not send. Try again later.', 'bad');
    } finally {
      button.disabled = false;
    }
  });
})();
