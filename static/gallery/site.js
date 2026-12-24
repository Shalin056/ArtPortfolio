const WORKS = JSON.parse(document.getElementById('worksData').textContent);
const FEATURES = (() => {
  const el = document.getElementById('featureData');
  try { return el ? JSON.parse(el.textContent) : {banners:{}, hero:[]}; }
  catch(e) { return {banners:{}, hero:[]}; }
})();

/* A lead image for a view, shown above its grid. Each one is a drawing
   that is not in the gallery, so nothing on the page repeats. */
function bandFor(key){
  const b = FEATURES.banners && FEATURES.banners[key];
  if(!b) return null;
  const fig = document.createElement('figure');
  fig.className = 'band';

  /* The same drawing again, blown up, blurred and cropped to fill the
     strip. A tall sheet shown whole leaves a wide black field either
     side of it; this fills that with the drawing's own tone instead, so
     the band reads as one thing rather than a picture marooned in a box.
     Hidden from screen readers: it is the same image twice. */
  const bg = document.createElement('img');
  bg.className = 'band-bg';
  bg.src = b.src; bg.alt = ''; bg.setAttribute('aria-hidden', 'true');
  bg.loading = 'lazy'; bg.decoding = 'async';
  fig.appendChild(bg);

  const img = document.createElement('img');
  img.className = 'band-img';
  img.src = b.src; img.alt = b.alt; img.loading = 'lazy'; img.decoding = 'async';
  fig.appendChild(img);
  return fig;
}

/* What narrows the gallery. Three things, and they combine: what kind of
   work it is (a section or a medium), who it is of (a universe or a
   character), and the search box. Each is independent, so "ink" AND
   "Batman" AND the word "cape" can all apply at once - which is what one
   filter at a time could not do. */
const state = { kind: 'all', who: 'all', q: '', sort: 'curated' };

/* Everything worth matching a search against, lowercased once per
   drawing rather than on every keystroke. */
WORKS.forEach(w => {
  w._hay = [w.title, w.character, w.medium_label, w.section_label,
            w.description, w.display_alt, w.date_display]
    .filter(Boolean).join(' ').toLowerCase();
});

function matchesState(st, w){
  if(st.kind !== 'all' && !w.tags.includes(st.kind)) return false;
  if(st.who  !== 'all' && !w.tags.includes(st.who))  return false;
  if(st.q){
    // Every word has to appear somewhere, so "batman ink" narrows rather
    // than widening the way an OR would.
    for(const term of st.q.toLowerCase().split(/\s+/).filter(Boolean)){
      if(!w._hay.includes(term)) return false;
    }
  }
  return true;
}
const matches = (w) => matchesState(state, w);

const SECTION_ORDER = ['design', 'studies', 'rendered'];

/* The home page shows a few of each section rather than all of it: the
   whole body of work laid out at once is a wall to scroll past, and the
   three sections are an argument about how the work is made, which only
   needs an example each. Picking a Work chip opens that section in full. */
const PEEK = 3;

/* How wide a grid tile actually is, so the browser can pick the smallest
   copy that still covers it. Measured rather than guessed: the grid is
   auto-fill with a 300px minimum inside a 94vw page, so it holds one
   column below about 650px of viewport and the image inside a card comes
   out at 77vw, not the full 94vw the page uses. Above that the column
   count grows and a tile settles between 300 and 450px. Overstating
   these made a phone fetch the 900px copy for a 287px tile.
   The lightbox is untouched and still loads the full-size drawing. */
const TILE_SIZES = '(max-width: 650px) 77vw, 450px';

function makeCard(w){
  const card = document.createElement('div');
  /* The tile's frame follows the drawing's shape. Every tile used to be
     the same 4:5 box, so a wide drawing sat in it with deep empty bands
     above and below while a tall one filled it - identical frames, very
     different-looking drawings, which is what made the grid look uneven.
     Grouping by shape is what makes this work: a row is now all one
     frame, so the tops and bottoms line up. */
  card.className = 'card shape-' + (w.shape || 'square');
  card.innerHTML = `
    <div class="imgwrap"><img src="${w.thumb || w.image}" ${w.srcset ? `srcset="${w.srcset}" sizes="${TILE_SIZES}"` : ''} alt="${escapeHtml(w.display_alt)}" loading="lazy"></div>
    <div class="card-meta">
      <h3>${escapeHtml(w.short_title || w.title)}</h3>
      <span class="tag">${escapeHtml([w.medium_label, w.date_display].filter(Boolean).join(' \u00b7 '))}</span>
    </div>
  `;
  const img = card.querySelector('.imgwrap');
  img.setAttribute('role', 'button');
  img.setAttribute('tabindex', '0');
  img.setAttribute('aria-label', 'View ' + w.title);
  img.addEventListener('click', () => openLightbox(w));
  img.addEventListener('keydown', (e) => {
    if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); openLightbox(w); }
  });
  return card;
}

/* What the grid is showing right now, in the order it shows it. The
   lightbox arrows walk this rather than the whole gallery, so filtering
   to Batman and pressing next gives the next Batman. */
let visibleWorks = [];

/* Sorting counts here too. The three sections are an argument about
   how to read the work, and newest-first is a different argument, so
   the headings come off rather than sitting over a shuffled grid. */
const isUnfiltered = () =>
  state.kind === 'all' && state.who === 'all' && !state.q && state.sort === 'curated';

/* Newest first. made_on is a real date parsed from the written one, so
   "November 2025" and "2026" can sit in the same order. Ties fall back
   to the curated order, which keeps the result stable rather than
   letting the browser decide. */
function sortWorks(list){
  if(state.sort !== 'newest') return list;
  return list.slice().sort((a, b) => {
    const da = a.made_on || '', db = b.made_on || '';
    if(da !== db) return db < da ? -1 : 1;     // later date first
    return (a.order || 0) - (b.order || 0);
  });
}

function renderGallery(){
  const host = document.getElementById('gallery');
  const works = sortWorks(WORKS.filter(matches));
  visibleWorks = works;
  showFilterCount();     // the badge is the only sign of a shut panel's filters
  host.innerHTML = '';
  host.className = 'gallery-sections';
  updateCounts();
  updateTally(works.length);

  if(works.length === 0){
    // Say what was asked for and offer a way out, rather than a dead end.
    const box = document.createElement('div');
    box.className = 'empty-msg';
    box.textContent = 'Nothing matches ' + describeFilters() + '.';
    const clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'empty-clear';
    clear.textContent = 'Clear filters';
    clear.addEventListener('click', clearFilters);
    box.appendChild(document.createElement('br'));
    box.appendChild(clear);
    host.appendChild(box);
    return;
  }

  // Nothing applied: keep the three sections, since their order is the
  // argument the page makes. Narrowed: one flat grid, because the
  // grouping would mostly be empty headings.
  if(!isUnfiltered()){
    const band = state.kind !== 'all' ? bandFor(state.kind) : null;
    if(band) host.appendChild(band);
    const grid = document.createElement('div');
    grid.className = 'gallery';
    works.forEach(w => grid.appendChild(makeCard(w)));
    host.appendChild(grid);
    return;
  }

  SECTION_ORDER.forEach(sec => {
    const inSection = works.filter(w => w.section === sec);
    if(inSection.length === 0) return;

    const head = document.createElement('div');
    head.className = 'group-head';
    head.innerHTML = `<h3>${escapeHtml(inSection[0].section_label || sec)}</h3>
      <span class="mono">${inSection.length} ${inSection.length === 1 ? 'piece' : 'pieces'}</span>`;
    host.appendChild(head);

    const band = bandFor(sec);
    if(band) host.appendChild(band);

    const grid = document.createElement('div');
    /* gallery-peek marks a row that holds only PEEK cards, so the
       stylesheet can stop it stretching across a wide screen. The flat
       grid below holds every match and must not carry it. */
    grid.className = 'gallery gallery-peek';

    /* The band above can be one of this section's own drawings, and the
       design band is. Showing it again a few hundred pixels below made
       the row look like it had repeated itself, so the row skips it and
       takes the next piece instead. Only when there is a spare piece to
       take: a short section keeps its three rather than losing one. The
       heading still counts the whole section. */
    const banner = FEATURES.banners && FEATURES.banners[sec];
    const shownAbove = banner && banner.piece;
    const forRow = (shownAbove && inSection.length > PEEK)
      ? inSection.filter(w => w.slug !== shownAbove)
      : inSection;

    forRow.slice(0, PEEK).forEach(w => grid.appendChild(makeCard(w)));
    host.appendChild(grid);

    /* The heading still says how many there are, so the three are plainly
       a taste of the section rather than the whole of it. */
    if(inSection.length > PEEK){
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'section-more';
      more.textContent = 'See all ' + inSection.length + ' \u2192';
      more.setAttribute('aria-label',
        'See all ' + inSection.length + ' in ' + (inSection[0].section_label || sec));
      more.addEventListener('click', () => {
        const row = filterRows.find(r => r.dataset.dim === 'kind');
        state.kind = sec;
        if(row){ setActive(row, sec); movePill(row, true); }
        renderGallery();
        syncUrl();
        const head = document.getElementById('work');
        if(head) head.scrollIntoView();
      });
      host.appendChild(more);
    }
  });
}

function escapeHtml(str){
  const div = document.createElement('div');
  div.textContent = str || '';
  return div.innerHTML;
}

/* ---- the filter controls -------------------------------------------
   Each row holds one dimension and keeps its own active button, so each
   needs its own jelly pill: the pill travels within its row, never
   between rows.

   Positions are measured from the buttons rather than written into the
   CSS, because the rows wrap at some widths, scroll sideways at others,
   and the buttons change width when the webfont finishes loading. */
const filterBar = document.getElementById('filters');
const filterRows = [...filterBar.querySelectorAll('.filter-row')];
const searchInput = document.getElementById('search');
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

filterRows.forEach(row => {
  const pill = document.createElement('span');
  pill.className = 'filter-pill no-anim';
  pill.setAttribute('aria-hidden', 'true');
  row.appendChild(pill);
  row.classList.add('has-pill');
  row._pill = pill;
  row._squish = null;
});

/* When a click last asked for a travelling pill. The observer below needs
   to know, because the click itself causes a reflow that would otherwise
   cancel the very animation it started. */
let pillMovedAt = -Infinity;   // not "a click at time zero": see below

function movePill(row, animate){
  if(animate) pillMovedAt = performance.now();
  const pill = row._pill;
  const btn = row.querySelector('.filter-btn.active');
  if(!pill) return;
  if(!btn){ pill.style.opacity = '0'; return; }   // nothing lit: no pill
  const bar = row.getBoundingClientRect();
  const box = btn.getBoundingClientRect();
  if(!box.width) return;                    // not laid out yet
  if(!animate) pill.classList.add('no-anim');
  pill.style.width  = box.width + 'px';
  pill.style.height = box.height + 'px';
  // scrollLeft matters: on a narrow screen the row scrolls sideways, and
  // the pill sits inside that scrolling box with it.
  pill.style.setProperty('--x', (box.left - bar.left + row.scrollLeft) + 'px');
  pill.style.setProperty('--y', (box.top  - bar.top  + row.scrollTop)  + 'px');
  pill.style.opacity = '1';
  if(!animate){
    void pill.offsetWidth;                  // commit before re-enabling
    pill.classList.remove('no-anim');
    return;
  }
  /* The pill is built carrying no-anim so its very first placement does
     not fly in from the corner. Only the branch above strips it, so an
     animated move has to clear it too - otherwise one early reflow that
     took this path would leave the class on for the life of the page,
     and every selection after it would jump. */
  pill.classList.remove('no-anim');
  if(reduceMotion) return;
  clearTimeout(row._squish);
  pill.classList.add('squish');
  row._squish = setTimeout(() => pill.classList.remove('squish'), 230);
}

const moveAllPills = (animate) => filterRows.forEach(r => movePill(r, animate));

/* ---- the filter panel ------------------------------------------------
   Shut to begin with: three rows of chips stood between someone arriving
   and the first drawing. The button beside the search box opens it. */
const filterToggle = document.getElementById('filterToggle');
const filterOn = document.getElementById('filterOn');
const filterClear = document.getElementById('filterClear');
if(filterClear) filterClear.addEventListener('click', clearFilters);

/* Sorting is left out on purpose - it is always set to one thing or the
   other, so counting it would mean the badge never read zero. The search
   is left out because the words are still sitting in the box in plain
   sight; this is only for what the shut panel is hiding. */
const activeFilters = () =>
  (state.kind !== 'all' ? 1 : 0) + (state.who !== 'all' ? 1 : 0);

function showFilterCount(){
  if(filterOn){
    const n = activeFilters();
    filterOn.textContent = n ? String(n) : '';
    filterOn.hidden = !n;
  }
  /* The search box counts here even though it is left out of the badge:
     the badge says what the shut panel is hiding, while this button
     clears the search box too, so it has to appear when only words have
     been typed. */
  if(filterClear) filterClear.hidden = !activeFilters() && !state.q;
}

function setFiltersOpen(open){
  if(!filterToggle) return;
  filterBar.classList.toggle('is-open', open);
  filterToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  if(!open) return;
  /* Until this moment the rows were clipped to no height at all, so no
     pill has ever been measured against a button that was really there.
     Once while it opens, and again at the end, because the rows can wrap
     differently as the panel grows. */
  moveAllPills(false);
  filterRows.forEach(revealActive);
}

if(filterToggle){
  filterToggle.addEventListener('click', () => {
    setFiltersOpen(!filterBar.classList.contains('is-open'));
  });
  filterBar.addEventListener('transitionend', (e) => {
    if(e.propertyName === 'grid-template-rows' && filterBar.classList.contains('is-open')){
      moveAllPills(false);
    }
  });
}

/* How many drawings each button would leave, given everything else that
   is already applied. A button that would leave none is dimmed and does
   nothing, so no click ever leads to an empty page. */
function updateCounts(){
  filterRows.forEach(row => {
    const dim = row.dataset.dim;
    // Sorting shows everything either way, so a count on it would just
    // print the same number twice.
    if(dim === 'sort') return;
    row.querySelectorAll('.filter-btn').forEach(btn => {
      const probe = Object.assign({}, state);
      probe[dim] = btn.dataset.filter;
      const n = WORKS.reduce((acc, w) => acc + (matchesState(probe, w) ? 1 : 0), 0);
      let tag = btn.querySelector('.chip-n');
      if(!tag){
        tag = document.createElement('span');
        tag.className = 'chip-n';
        btn.appendChild(tag);
      }
      tag.textContent = n;
      const dead = n === 0 && !btn.classList.contains('active');
      btn.classList.toggle('is-empty', dead);
      btn.disabled = dead;
    });
  });
}

function updateTally(n){
  const el = document.getElementById('countLabel');
  if(!el) return;
  el.textContent = isUnfiltered()
    ? n + (n === 1 ? ' piece' : ' pieces')
    : n + ' of ' + WORKS.length;
}

function describeFilters(){
  const bits = [];
  filterRows.forEach(row => {
    const v = state[row.dataset.dim];
    if(v === 'all') return;
    const btn = row.querySelector(`.filter-btn[data-filter="${CSS.escape(v)}"]`);
    if(btn) bits.push(btn.firstChild.textContent.trim());
  });
  if(state.q) bits.push('\u201c' + state.q + '\u201d');
  return bits.length ? bits.join(' + ') : 'that';
}

/* ---- keeping the address bar in step --------------------------------
   So a narrowed gallery can be shared, reloaded, and reached again with
   the back button. replaceState rather than pushState: typing in the
   search box should not fill the history with one entry per letter. */
let arriving = true;   // until the gallery has drawn itself once

function syncUrl(){
  // Not while a drawing is open: the address then belongs to that piece.
  if(lightbox && lightbox.classList.contains('open')) return;
  const p = new URLSearchParams();
  if(state.kind !== 'all') p.set('kind', state.kind);
  if(state.who  !== 'all') p.set('who',  state.who);
  if(state.q)              p.set('q',    state.q);
  if(state.sort !== 'curated') p.set('sort', state.sort);
  const qs = p.toString();
  /* #work only when there is a filter to go with it. It used to be added
     always, the first time the gallery drew itself included, and the
     browser then obeyed it: everybody was dropped past the opening, and
     a link to #about ended up at the work. */
  const hash = arriving ? location.hash || (qs ? '#work' : '')
             : qs ? '#work'
             : location.hash === '#work' ? '' : location.hash;
  try {
    history.replaceState(history.state, '', location.pathname + (qs ? '?' + qs : '') + hash);
  } catch(e) {}
}

function setActive(row, value){
  let found = null;
  row.querySelectorAll('.filter-btn').forEach(b => {
    const on = b.dataset.filter === value;
    b.classList.toggle('active', on);
    if(on) found = b;
  });
  // Work and Who have no "all" button any more: showing everything is
  // what you get when nothing is lit, and clicking a lit chip puts the
  // row back there. So nothing lit is a resting state, not a mistake,
  // and only a row that must always have an answer - the sort row -
  // falls back to its first button.
  if(!found && value !== 'all'){
    const fallback = row.querySelector('.filter-btn[data-filter="all"]');
    if(fallback){
      state[row.dataset.dim] = 'all';
      fallback.classList.add('active');
    } else if(row.dataset.dim === 'sort'){
      const first = row.querySelector('.filter-btn');
      if(first){
        state[row.dataset.dim] = first.dataset.filter;
        first.classList.add('active');
      }
    } else {
      state[row.dataset.dim] = 'all';     // a stale link: show everything
    }
  }
}

/* On a narrow screen the rows scroll sideways, so a chip restored from
   a shared link can be sitting off to the right where nobody would see
   it was lit. */
function revealActive(row){
  const btn = row.querySelector('.filter-btn.active');
  if(!btn || row.scrollWidth <= row.clientWidth) return;
  const b = btn.getBoundingClientRect(), r = row.getBoundingClientRect();
  if(b.left < r.left || b.right > r.right){
    row.scrollLeft += (b.left - r.left) - (r.width - b.width) / 2;
  }
}

function applyState(animate){
  filterRows.forEach(row => setActive(row, state[row.dataset.dim]));
  if(searchInput && searchInput.value !== state.q) searchInput.value = state.q;
  renderGallery();
  moveAllPills(animate);
  filterRows.forEach(revealActive);
  syncUrl();
}

function clearFilters(){
  state.kind = 'all'; state.who = 'all'; state.q = '';
  applyState(true);
}

function readUrl(){
  const p = new URLSearchParams(location.search);
  state.kind = p.get('kind') || 'all';
  state.who  = p.get('who')  || 'all';
  state.q    = (p.get('q')   || '').slice(0, 80);
  state.sort = p.get('sort') === 'newest' ? 'newest' : 'curated';
}

filterBar.addEventListener('click', (e) => {
  const btn = e.target.closest('.filter-btn');
  if(!btn || btn.disabled) return;
  const row = btn.closest('.filter-row');
  if(!row) return;
  const dim = row.dataset.dim;
  const value = btn.dataset.filter;
  // Clicking the lit button again lets go of that dimension - except
  // sorting, which is always in one state or the other.
  state[dim] = (dim !== 'sort' && state[dim] === value && value !== 'all')
    ? 'all' : value;
  setActive(row, state[dim]);
  renderGallery();
  movePill(row, true);
  syncUrl();
});

if(searchInput){
  let typing;
  searchInput.addEventListener('input', () => {
    clearTimeout(typing);
    // Short wait: re-rendering 83 cards on every keystroke is wasted work
    // and makes the field feel heavy.
    typing = setTimeout(() => {
      state.q = searchInput.value.trim().slice(0, 80);
      renderGallery();
      moveAllPills(false);
      syncUrl();
    }, 140);
  });
  searchInput.addEventListener('keydown', (e) => {
    if(e.key === 'Escape'){ searchInput.value = ''; searchInput.dispatchEvent(new Event('input')); }
  });
}

// The buttons are set in a webfont; until it loads they are the wrong
// width and the pills would settle in the wrong place.
if(document.fonts && document.fonts.ready) document.fonts.ready.then(() => moveAllPills(false));
/* Re-measure when a row reflows: a resize, or a wrap onto another line.

   Choosing a filter also lands here, and that was the bug behind a pill
   that jumped rather than travelled. Clicking changes how many drawings
   each button would leave, the counts beside the labels are rewritten,
   the buttons change width, and the row reflows - all before the pill
   has moved a pixel. Re-placing it with no-anim at that moment cancelled
   the animation the click had just started, every single time.

   So a reflow that arrives while a click is still settling keeps the
   animation; anything later is a real resize and should be instant. */
if(window.ResizeObserver){
  const ro = new ResizeObserver(() => {
    const settling = performance.now() - pillMovedAt < 700;
    moveAllPills(settling);
  });
  filterRows.forEach(r => ro.observe(r));
}
window.addEventListener('resize', () => moveAllPills(false));

const lightbox = document.getElementById('lightbox');
const lbPrev = document.getElementById('lightboxPrev');
const lbNext = document.getElementById('lightboxNext');
const lbRelated = document.getElementById('lightboxRelated');
const lbSide = document.getElementById('lightboxSide');
const lbSideTitle = document.getElementById('lightboxSideTitle');
const lbCount = document.getElementById('lightboxCount');
const noteForm = document.getElementById('noteForm');
const noteStatus = document.getElementById('noteStatus');

let currentSlug = null;

/* Other drawings worth seeing next to this one: the same character if
   it has one, otherwise the same kind of work. Studies and original
   designs have no character, and an empty panel is worse than a panel
   of the rest of its section. */
function relatedTo(w){
  if(w.character){
    const same = WORKS.filter(x => x.character === w.character && x.slug !== w.slug);
    if(same.length) return { title: 'More ' + w.character, list: same };
  }
  const sec = WORKS.filter(x => x.section === w.section && x.slug !== w.slug);
  return { title: 'More ' + (w.section_label || 'work').toLowerCase(), list: sec };
}

function fillRelated(w){
  const { title, list } = relatedTo(w);
  lbRelated.innerHTML = '';
  if(!list.length){ lbSide.hidden = true; return; }
  lbSide.hidden = false;
  lbSideTitle.textContent = title;
  // Capped: the panel is for a glance sideways, not a second gallery.
  list.slice(0, 12).forEach(x => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'lb-rel';
    b.title = x.short_title || x.title;
    b.innerHTML = `<img src="${x.thumb || x.image}" alt="${escapeHtml(x.display_alt)}" loading="lazy">`;
    b.addEventListener('click', () => showPiece(x, true));
    lbRelated.appendChild(b);
  });
}

const lbImg = document.getElementById('lightboxImg');

/* Zoom. A drawing opened on a laptop shows at roughly a third of the
   detail in the file, and for graphite the line quality is the work, so
   there has to be a way to get at it. Clicking the drawing swaps the
   fitted view for the file at its own size and lets the overlay scroll.
   The image is reset to fitted whenever the drawing changes, so stepping
   through does not leave the next one zoomed into a corner. */
let zoomed = false;

function setZoom(on){
  zoomed = !!on;
  lbImg.classList.toggle('zoomed', zoomed);
  lightbox.classList.toggle('is-zoomed', zoomed);
  const hint = document.getElementById('lightboxZoom');
  if(hint) hint.textContent = zoomed ? 'Fit to screen' : 'See it full size';
  if(zoomed){
    // Start in the middle rather than the top left corner.
    requestAnimationFrame(() => {
      lightbox.scrollLeft = (lightbox.scrollWidth - lightbox.clientWidth) / 2;
    });
  } else {
    lightbox.scrollLeft = 0;
  }
}

/* An email about this drawing, already addressed and already naming the
   piece. The address comes from the page rather than this file, so it
   stays in step with the one in the footer.

   encodeURIComponent, not raw text: a title with an & in it would
   otherwise cut the subject short. */
const ASK_TO = (document.querySelector('a[href^="mailto:"]') || {})
  .href ? (document.querySelector('a[href^="mailto:"]').href.replace('mailto:', '').split('?')[0]) : '';

function fillAsk(w){
  const ask = document.getElementById('lightboxAsk');
  if(!ask) return;
  if(!ASK_TO){ ask.hidden = true; return; }
  ask.hidden = false;
  const name = w.short_title || w.title;
  const subject = 'About your drawing: ' + name;
  const body = 'Hello Shalin,\n\nI was looking at "' + name + '"'
             + (w.date_display ? ' (' + w.date_display + ')' : '')
             + ' on your portfolio.\n\n';
  ask.href = 'mailto:' + ASK_TO
           + '?subject=' + encodeURIComponent(subject)
           + '&body=' + encodeURIComponent(body);
}

/* The drawings either side, so stepping is a choice rather than a
   gamble. They walk the same filtered list the arrows do, and wrap the
   same way, so what is shown is always what the arrow will open. */
function fillPeeks(i, many){
  const pairs = [
    [document.getElementById('lbPeekPrev'), -1],
    [document.getElementById('lbPeekNext'), +1],
  ];
  pairs.forEach(([el, delta]) => {
    if(!el) return;
    if(!many){ el.hidden = true; return; }
    const n = visibleWorks.length;
    const target = visibleWorks[(i + delta + n) % n];
    if(!target){ el.hidden = true; return; }
    el.hidden = false;
    const img = el.querySelector('img');
    img.src = target.thumb || target.image;
    img.alt = '';
    el.querySelector('span').textContent = target.short_title || target.title;
    el.setAttribute('aria-label',
      (delta < 0 ? 'Previous: ' : 'Next: ') + (target.short_title || target.title));
    el.dataset.slug = target.slug;
  });
}

function fillLightbox(w){
  currentSlug = w.slug;
  setZoom(false);
  document.getElementById('lightboxImg').src = w.image;
  document.getElementById('lightboxImg').alt = w.display_alt;
  document.getElementById('lightboxTitle').textContent = w.short_title || w.title;
  document.getElementById('lightboxMeta').textContent =
    (w.date_display || '') +
    (w.description ? '. ' + w.description : '');

  const i = visibleWorks.findIndex(x => x.slug === w.slug);
  const many = visibleWorks.length > 1 && i !== -1;
  lbCount.textContent = many ? `${i + 1} of ${visibleWorks.length}` : '';
  lbPrev.hidden = !many;
  lbNext.hidden = !many;

  fillAsk(w);
  fillPeeks(i, many);
  fillRelated(w);

  /* Point the comment box at the drawing now on screen: clear what was
     half-typed, then hand the slug to notes.js, which loads that
     drawing's comments. reset() comes first because it restores every
     field to its markup default, the hidden slug included. */
  if(noteForm){
    noteForm.reset();
    noteStatus.textContent = '';
    noteStatus.className = 'note-status';
    noteForm.querySelector('[name=slug]').value = w.slug;
  }
  // notes.js is deferred, so on a very early click it may not be ready.
  if(window.NoteBox) window.NoteBox.setPiece(w.slug);
}

/* Move to another drawing with the lightbox already open. The address
   is replaced rather than pushed, so stepping through twenty drawings
   still leaves one press of back to get out. */
function showPiece(w, replace){
  fillLightbox(w);
  lightbox.scrollTop = 0;
  try {
    if(replace) history.replaceState({ slug: w.slug }, '', '/work/' + w.slug + '/');
  } catch (e) {}
}

function step(delta){
  if(!visibleWorks.length) return;
  const i = visibleWorks.findIndex(x => x.slug === currentSlug);
  if(i === -1) return;
  // Wraps, so the last drawing's next is the first rather than nothing.
  const next = visibleWorks[(i + delta + visibleWorks.length) % visibleWorks.length];
  showPiece(next, true);
}

/* Where the page was before a drawing was opened. Closing used to land
   the visitor somewhere else entirely - open from halfway down a long
   grid, close, and the page was a thousand pixels further up. */
let scrollBeforeOpen = 0;

/* The browser restores its own remembered scroll position when the back
   button fires, and it does so after our handler runs - so setting the
   position there was simply overwritten. Taking it over here, and
   putting the page back on the next frame, is what actually holds. */
if('scrollRestoration' in history){
  try { history.scrollRestoration = 'manual'; } catch(e) {}
}

function restorePlace(){
  const go = () => {
    try { window.scrollTo({ top: scrollBeforeOpen, left: 0, behavior: 'instant' }); }
    catch(e) { window.scrollTo(0, scrollBeforeOpen); }
  };
  go();
  requestAnimationFrame(() => { go(); requestAnimationFrame(go); });
}

/* Where focus was before the drawing opened, so it can be put back. */
let focusBeforeOpen = null;

/* Everything inside the open drawing that can take focus, in the order
   the keyboard walks them. Asked for fresh each time: the related panel
   and the comment list are rebuilt per drawing. */
function lightboxStops(){
  return [...lightbox.querySelectorAll(
    'a[href],button:not([disabled]),input:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'
  )].filter(el => el.offsetParent !== null || el === document.activeElement);
}

/* Tab must stay inside the open drawing. Without this the next Tab goes
   to the gallery behind it: the visitor is walking a page they cannot
   see, and the drawing's own buttons and comment box are unreachable in
   order. */
function trapTab(e){
  if(e.key !== 'Tab') return;
  if(!lightbox.classList.contains('open')) return;
  const stops = lightboxStops();
  if(!stops.length) return;
  const first = stops[0], last = stops[stops.length - 1];
  if(e.shiftKey && (document.activeElement === first || !lightbox.contains(document.activeElement))){
    e.preventDefault(); last.focus();
  } else if(!e.shiftKey && document.activeElement === last){
    e.preventDefault(); first.focus();
  } else if(!lightbox.contains(document.activeElement)){
    e.preventDefault(); first.focus();
  }
}
document.addEventListener('keydown', trapTab);

function openLightbox(w){
  scrollBeforeOpen = window.scrollY;
  focusBeforeOpen = document.activeElement;
  fillLightbox(w);
  lightbox.classList.add('open');
  /* Hold the gallery still. Without this a scroll inside the drawing
     carries on into the page behind it once the overlay reaches its end,
     which on a phone means closing the drawing somewhere else entirely. */
  document.documentElement.classList.add('is-locked');
  lightbox.scrollTop = 0;
  // Into the drawing, not left behind on the card.
  const close = document.getElementById('lightboxClose');
  if(close) close.focus();
  /* Put the piece's own address in the address bar while it is open, so
     the link can be copied and the back button closes the lightbox rather
     than leaving the site. That address is a real page: /work/<slug>/ is
     built for every piece, so reloading or sharing it still works. */
  try { history.pushState({ slug: w.slug }, '', '/work/' + w.slug + '/'); } catch (e) {}
}

function closeLightbox(){
  if(!lightbox.classList.contains('open')) return;
  lightbox.classList.remove('open');
  document.documentElement.classList.remove('is-locked');
  setZoom(false);
  restorePlace();
  // Back to the card that was opened, so the keyboard carries on from
  // where it left off rather than at the top of the page.
  if(focusBeforeOpen && document.contains(focusBeforeOpen)){
    try { focusBeforeOpen.focus({ preventScroll: true }); } catch (e) { focusBeforeOpen.focus(); }
  }
  focusBeforeOpen = null;
  // Undo the pushState rather than adding another entry, so one press of
  // back does not land the visitor on a piece they already closed.
  try { if(history.state && history.state.slug) history.back(); } catch (e) {}
}

window.addEventListener('popstate', (e) => {
  /* A plain link to #about fires popstate too. Without this guard the
     handler below treated that as "the drawing was closed" and scrolled
     to a position that was never recorded - which is zero, the top of
     the page - so the menu links went nowhere. */
  const slug = e.state && e.state.slug;
  if(!slug && !lightbox.classList.contains('open')) return;
  if(slug){
    const w = WORKS.find(x => x.slug === slug);
    if(w){
      lightbox.classList.add('open');
      document.documentElement.classList.add('is-locked');
      fillLightbox(w);
      return;
    }
  }
  // The back button closing it has to let the gallery scroll again, and
  // hand focus back, exactly as the close button does.
  lightbox.classList.remove('open');
  document.documentElement.classList.remove('is-locked');
  setZoom(false);
  restorePlace();
  if(focusBeforeOpen && document.contains(focusBeforeOpen)){
    try { focusBeforeOpen.focus({ preventScroll: true }); } catch (e) {}
  }
  focusBeforeOpen = null;
});

document.getElementById('lightboxClose').addEventListener('click', closeLightbox);
lightbox.addEventListener('click', (e) => { if(e.target === lightbox) closeLightbox(); });
[['lbPeekPrev', -1], ['lbPeekNext', 1]].forEach(([id, d]) => {
  const el = document.getElementById(id);
  if(el) el.addEventListener('click', () => step(d));
});
lbPrev.addEventListener('click', () => step(-1));
lbNext.addEventListener('click', () => step(1));

/* Click the drawing to go in close, click again to come back. */
lbImg.addEventListener('click', () => setZoom(!zoomed));
const zoomBtn = document.getElementById('lightboxZoom');
if(zoomBtn) zoomBtn.addEventListener('click', () => setZoom(!zoomed));

/* Swipe sideways to step, which is what a thumb expects. Not while
   zoomed: there a drag is panning around the drawing, not leaving it. */
let touchX = 0, touchY = 0, touchLive = false;
lightbox.addEventListener('touchstart', (e) => {
  if(zoomed || e.touches.length !== 1){ touchLive = false; return; }
  // A swipe that starts inside the comment box is scrolling it, not
  // asking for the next drawing.
  if(e.target.closest('.lb-note') || e.target.closest('.lightbox-side')){ touchLive = false; return; }
  touchLive = true;
  touchX = e.touches[0].clientX;
  touchY = e.touches[0].clientY;
}, { passive: true });

lightbox.addEventListener('touchend', (e) => {
  if(!touchLive) return;
  touchLive = false;
  const t = e.changedTouches[0];
  const dx = t.clientX - touchX, dy = t.clientY - touchY;
  // Clearly sideways, and far enough to be deliberate.
  if(Math.abs(dx) < 55 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
  step(dx < 0 ? 1 : -1);
}, { passive: true });

document.addEventListener('keydown', (e) => {
  if(e.key === 'Escape'){ closeLightbox(); return; }
  if(!lightbox.classList.contains('open')) return;
  // Not while someone is typing a note: there the arrows move the caret.
  const t = e.target;
  if(t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
  if(e.key === 'ArrowLeft'){ e.preventDefault(); step(-1); }
  if(e.key === 'ArrowRight'){ e.preventDefault(); step(1); }
});

/* ---- hero ----------------------------------------------------------
   The opening image cycles rather than sitting on one piece. The slugs
   below are chosen to show range: ink design sheet, graphite design,
   coloured pencil, acrylic, mixed media. Anything missing is skipped,
   so retiring a piece cannot leave a hole here.
--------------------------------------------------------------------- */
/* The opening reel. These are feature images, chosen so that none of
   them appears in the gallery below: the hero no longer shows a piece
   the visitor is about to scroll past. */
const HERO_MS = 5200;

function heroReel(){
  const reel = (FEATURES.hero || []).map(h => ({
    image: h.src, display_alt: h.alt, medium_label: h.medium, date_display: h.date,
    medium: (h.medium || '').toLowerCase(),
  }));
  // If the feature images ever go missing, fall back to the gallery rather
  // than showing an empty frame.
  return reel.length >= 1 ? reel : WORKS.slice(0, 6);
}

function startHero(){
  const reel = heroReel();
  if(reel.length === 0) return;

  const a = document.getElementById('heroImg');
  const b = document.getElementById('heroImgB');
  // The same two slots again, blurred behind the whole hero band. They
  // reuse the identical URLs, so the backdrop costs no extra download.
  const bgA = document.getElementById('heroBgA');
  const bgB = document.getElementById('heroBgB');
  const backdrop = (el) => (el === a) ? bgA : bgB;
  const mediumEl = document.getElementById('heroMedium');
  const dateEl = document.getElementById('heroDate');

  const show = (el, w) => {
    el.src = w.image;
    el.alt = w.display_alt;
    const bg = backdrop(el);
    if(bg) bg.src = w.image;
  };
  const caption = (w) => {
    // "on paper" was safe when the hero never changed. Now that it cycles,
    // it has to be right for the acrylic too.
    const ground = (w.medium === 'acrylic') ? ' on canvas' : ' on paper';
    mediumEl.textContent = (w.medium_label || w.medium) + ground;
    dateEl.textContent = w.date_display || '';
  };
  const preload = (w) => { if(w){ const p = new Image(); p.src = w.image; } };

  let i = 0;
  let front = a;
  show(a, reel[0]);
  a.classList.add('on');
  if(bgA) bgA.classList.add('on');
  caption(reel[0]);

  // One piece, or a viewer who asked for less motion: leave it still.
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  if(reel.length < 2 || calm.matches) return;

  preload(reel[1]);

  setInterval(() => {
    // Nothing to see on a hidden tab, and swapping there just burns data.
    if(document.hidden) return;
    i = (i + 1) % reel.length;
    const back = (front === a) ? b : a;
    show(back, reel[i]);
    back.classList.add('on');
    front.classList.remove('on');
    const bOn = backdrop(back), bOff = backdrop(front);
    if(bOn) bOn.classList.add('on');
    if(bOff) bOff.classList.remove('on');
    front = back;
    caption(reel[i]);
    preload(reel[(i + 1) % reel.length]);   // fetch one ahead, never all of them
  }, HERO_MS);
}

startHero();
/* Start from whatever the address bar says, so a shared or reloaded
   link opens already narrowed. No animation on this first pass: the
   pills should be in place, not slide in from the corner. */
readUrl();
/* Because of that old habit, browsers and shared links still hold plain
   addresses ending in #work. Coming in from outside on one opens at the
   top like any first visit. From this site's own pages ("All work" on a
   drawing) it means what it says, and so it does with a filter. */
if(location.hash === '#work' && !location.search &&
   !document.referrer.startsWith(location.origin + '/')){
  try { history.replaceState(history.state, '', location.pathname); } catch(e) {}
  const toTop = () => {
    try { window.scrollTo({ top: 0, left: 0, behavior: 'instant' }); }
    catch(e) { window.scrollTo(0, 0); }
  };
  toTop();
  // The browser may still make its own jump once the page has settled.
  requestAnimationFrame(toTop);
}
applyState(false);
arriving = false;
/* A link someone shared can land here already narrowed. Leaving the panel
   shut would show a short gallery with nothing on screen saying why, so
   it starts open when something is already applied. */
if(activeFilters()) setFiltersOpen(true);

/* ---- theme ---------------------------------------------------------
   Three states, not two: an explicit choice, or "follow the system",
   which is what everyone starts on. The button flips to the opposite of
   whatever is showing right now, so it always does what it looks like
   it will do, and the choice is remembered per browser.
--------------------------------------------------------------------- */
(function themeSwitch(){
  const root = document.documentElement;
  const btn = document.getElementById('themeToggle');
  if(!btn) return;

  const systemDark = window.matchMedia('(prefers-color-scheme: dark)');
  const showing = () => root.getAttribute('data-theme')
                     || (systemDark.matches ? 'dark' : 'light');

  const label = () => {
    const next = showing() === 'dark' ? 'light' : 'dark';
    btn.setAttribute('aria-label', 'Switch to ' + next + ' theme');
    btn.setAttribute('title', 'Switch to ' + next + ' theme');
  };

  const apply = (next) => {
    root.setAttribute('data-theme', next);
    try { localStorage.setItem('theme', next); } catch(e) {}
    label();
  };

  const slow = window.matchMedia('(prefers-reduced-motion: reduce)');

  /* The sweep starts and ends at the button, so the page looks lit from
     the thing that was pressed. */
  function originAndReach(){
    const r = btn.getBoundingClientRect();
    const x = r.left + r.width / 2;
    const y = r.top + r.height / 2;
    // Far enough to clear the furthest corner from that point.
    const reach = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    return { x, y, reach };
  }

  /* Whichever face the button is left showing lights up with what it
     just took in: the sun yellow, the moon a milky white. Slow: the
     glow builds, holds for a moment and falls away, rather than
     blinking. */
  function glowFace(which){
    btn.classList.remove('is-glowing', 'glow-sun', 'glow-moon');
    void btn.offsetWidth;                   // restart the animation
    btn.classList.add('is-glowing', which === 'sun' ? 'glow-sun' : 'glow-moon');
    setTimeout(() => btn.classList.remove('is-glowing', 'glow-sun', 'glow-moon'), 2800);
  }

  /* Real light has no edge. A hard circle reads as a wipe, so the sweep
     is a soft-edged radial mask instead: solid in the middle, falling
     away to nothing over a wide band. Growing it moves that band across
     the page, so every part of the page changes gradually as the edge
     passes over it rather than all at once.

     Built from mask-size and mask-position, both plain lengths, which
     every browser interpolates smoothly. Animating the gradient itself
     is far less reliable. */
  /* How wide the soft edge is, in pixels, measured against the screen
     rather than against the distance to the far corner.

     Sizing it from the reach looked right on a laptop and wrong on a
     phone: the far corner of a tall screen is a long way from a button
     in the top bar, so the blur came out wider than the whole viewport
     and the light seemed to arrive from everywhere at once, with no
     sense of having come from the button. Tying the band to the screen
     keeps it the same softness on any size. */
  function featherFor(reach){
    const band = Math.max(130, Math.min(520, Math.min(innerWidth, innerHeight) * 0.5));
    const R = reach + band;                 // solid middle still clears the corner
    const solid = (reach / R) * 100;
    const rest = 100 - solid;
    const at = (f) => (solid + rest * f).toFixed(1);
    return {
      image: 'radial-gradient(closest-side, #000 0%, #000 ' + solid.toFixed(1) + '%,' +
             ' rgba(0,0,0,.8) ' + at(0.3) + '%,' +
             ' rgba(0,0,0,.45) ' + at(0.58) + '%,' +
             ' rgba(0,0,0,.16) ' + at(0.8) + '%,' +
             ' rgba(0,0,0,0) 100%)',
      size: R * 2,
    };
  }

  const SWEEP_TO_LIGHT = 1850;
  const SWEEP_TO_DARK  = 1850;
  // Eases in gently rather than leaving at full speed, and settles for
  // a long time at the end, so neither end of the sweep snaps.
  const SWEEP_EASE = 'cubic-bezier(.34,.07,.2,1)';



  function maskFrames(x, y, reach, outward){
    const f = featherFor(reach);
    const big = f.size;
    const at = (d) => (x - d / 2) + 'px ' + (y - d / 2) + 'px';
    const shut = { maskSize: '0px 0px',  maskPosition: at(0),
                   WebkitMaskSize: '0px 0px', WebkitMaskPosition: at(0) };
    const open = { maskSize: big + 'px ' + big + 'px', maskPosition: at(big),
                   WebkitMaskSize: big + 'px ' + big + 'px', WebkitMaskPosition: at(big) };
    const frames = outward ? [shut, open] : [open, shut];
    return frames.map(fr => Object.assign({
      maskImage: f.image, WebkitMaskImage: f.image,
      maskRepeat: 'no-repeat', WebkitMaskRepeat: 'no-repeat',
    }, fr));
  }

  /* Browsers without view transitions get the same gesture built by
     hand: a soft-edged disc of the colour we are heading for opens out
     of the button, the theme changes underneath it, the disc fades. */
  function sweepByHand(next){
    const { x, y, reach } = originAndReach();
    const veil = document.createElement('div');
    veil.className = 'theme-veil';
    veil.style.background = next === 'light' ? '#ffffff' : '#0a0a0a';
    document.body.appendChild(veil);
    const a = veil.animate(maskFrames(x, y, reach, true), {
      duration: next === 'light' ? SWEEP_TO_LIGHT : SWEEP_TO_DARK,
      easing: SWEEP_EASE, fill: 'forwards',
    });
    const land = () => {
      veil.remove();
      glowFace(next === 'light' ? 'sun' : 'moon');
    };
    a.finished.then(() => {
      apply(next);
      veil.animate({ opacity: [1, 0] }, { duration: 520, easing: 'ease-out' })
          .finished.then(land, land);
    }, () => { apply(next); veil.remove(); });
  }

  btn.addEventListener('click', () => {
    const next = showing() === 'dark' ? 'light' : 'dark';

    if(slow.matches){ apply(next); return; }
    if(!document.startViewTransition){ sweepByHand(next); return; }

    const { x, y, reach } = originAndReach();

    // Which copy of the page sits on top decides what the sweep means:
    // going light, the new page opens out over the old one; going dark,
    // the old lit page closes back into the button.
    const toLight = next === 'light';
    root.classList.add(toLight ? 'vt-to-light' : 'vt-to-dark');

    const t = document.startViewTransition(() => apply(next));
    t.ready.then(() => {
      root.animate(maskFrames(x, y, reach, toLight), {
        duration: toLight ? SWEEP_TO_LIGHT : SWEEP_TO_DARK,
        easing: SWEEP_EASE,
        /* Hold the last frame. Without this the mask stops applying the
           moment the animation ends, so the layer springs back to fully
           opaque for the frame or two before the browser takes the
           transition down. Going dark that is the old lit page coming
           back — a white flash right at the end. */
        fill: 'forwards',
        pseudoElement: toLight
          ? '::view-transition-new(root)'
          : '::view-transition-old(root)',
      });
    }).catch(() => {});
    /* The glow waits for the sweep to finish, for two reasons. The face
       that will be lit does not exist yet while the old theme is still
       showing — the two icons swap with the theme — and during a view
       transition the browser paints frozen pictures of the page, so
       anything animating underneath them is not seen. Waiting reads
       better anyway: the light settles, and then the icon lights up
       with what it took in. */
    const done = (glow) => {
      root.classList.remove('vt-to-light', 'vt-to-dark');
      if(glow) glowFace(toLight ? 'sun' : 'moon');
    };
    t.finished.then(() => done(true), () => done(false));
  });

  // Someone who has never pressed the button still follows their system,
  // including when they change it while the page is open.
  systemDark.addEventListener('change', () => {
    if(!root.getAttribute('data-theme')) label();
  });

  label();
})();

/* Gliding to a section is pleasant across a screen or two and silly
   across a gallery: About sits some thirty thousand pixels down, so the
   smooth scroll took several seconds of blurred drawings to arrive, and
   on a phone it has to decode every lazy image it passes on the way.
   A long jump goes straight there; a short one still glides.

   This leaves the browser to do the navigating - it only borrows the
   scrolling style for one frame - so the address, the history entry and
   the room left for the header all behave as they already did. */
(function(){
  const root = document.documentElement;
  const FAR = () => window.innerHeight * 4;
  document.addEventListener('click', (e) => {
    const link = e.target.closest('a[href^="#"]');
    if(!link) return;
    const id = link.getAttribute('href').slice(1);
    if(!id) return;
    const target = document.getElementById(id);
    if(!target) return;
    if(Math.abs(target.getBoundingClientRect().top) < FAR()) return;
    const had = root.style.scrollBehavior;
    root.style.scrollBehavior = 'auto';
    requestAnimationFrame(() => requestAnimationFrame(() => {
      root.style.scrollBehavior = had;
    }));
  }, true);
})();

/* Turning aside the easy ways to take a drawing: the right-click menu
   over a picture, and dragging one out of the page. Both are everyday
   gestures rather than deliberate copying, so turning them off is worth
   doing; neither is a defence. The file still reaches the browser, and
   a screenshot is beyond any website's reach. */
(function(){
  const isArtwork = (el) => !!(el && el.closest &&
    el.closest('.card, .lightbox-img, .band, .hero-figure, .piece-figure, .lb-peek, .piece-step'));

  document.addEventListener('contextmenu', (e) => {
    if(e.target && e.target.tagName === 'IMG' && isArtwork(e.target)) e.preventDefault();
  });

  document.addEventListener('dragstart', (e) => {
    if(e.target && e.target.tagName === 'IMG' && isArtwork(e.target)) e.preventDefault();
  });
})();
