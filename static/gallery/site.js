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
  const img = document.createElement('img');
  img.src = b.src; img.alt = b.alt; img.loading = 'lazy'; img.decoding = 'async';
  fig.appendChild(img);
  return fig;
}

let currentFilter = 'all';

const SECTION_ORDER = ['design', 'studies', 'rendered'];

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
  card.className = 'card';
  card.innerHTML = `
    <div class="imgwrap"><img src="${w.thumb || w.image}" ${w.srcset ? `srcset="${w.srcset}" sizes="${TILE_SIZES}"` : ''} alt="${escapeHtml(w.display_alt)}" loading="lazy"></div>
    <div class="card-meta">
      <h3>${escapeHtml(w.title)}</h3>
      <span class="tag">${escapeHtml(w.date_display || '')}</span>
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

function renderGallery(){
  const host = document.getElementById('gallery');
  const works = WORKS.filter(w => currentFilter === 'all' || w.tags.includes(currentFilter));
  host.innerHTML = '';

  if(works.length === 0){
    host.innerHTML = '<div class="empty-msg">No pieces in this category yet.</div>';
    return;
  }

  // Unfiltered: keep the three sections visible, since the order is the argument.
  // Filtered: one flat grid, because the grouping would mostly be empty.
  if(currentFilter !== 'all'){
    host.className = 'gallery-sections';
    const band = bandFor(currentFilter);
    if(band) host.appendChild(band);
    const grid = document.createElement('div');
    grid.className = 'gallery';
    works.forEach(w => grid.appendChild(makeCard(w)));
    host.appendChild(grid);
    return;
  }

  host.className = 'gallery-sections';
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
    grid.className = 'gallery';
    inSection.forEach(w => grid.appendChild(makeCard(w)));
    host.appendChild(grid);
  });
}

function escapeHtml(str){
  const div = document.createElement('div');
  div.textContent = str || '';
  return div.innerHTML;
}

/* ---- the jelly pill -------------------------------------------------
   A single coloured pill behind the filter row that travels to whichever
   button is active. Its position is measured from the buttons rather than
   written into the CSS, because the row wraps at narrow widths and the
   buttons change width when the webfont finishes loading. */
const filterBar = document.getElementById('filters');
const pill = document.createElement('span');
pill.className = 'filter-pill no-anim';
pill.setAttribute('aria-hidden', 'true');
filterBar.appendChild(pill);
filterBar.classList.add('has-pill');

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let squishTimer;

function movePill(animate){
  const btn = filterBar.querySelector('.filter-btn.active');
  if(!btn) return;
  const bar = filterBar.getBoundingClientRect();
  const box = btn.getBoundingClientRect();
  if(!box.width) return;                    // row not laid out yet
  if(!animate) pill.classList.add('no-anim');
  pill.style.width  = box.width + 'px';
  pill.style.height = box.height + 'px';
  pill.style.setProperty('--x', (box.left - bar.left) + 'px');
  pill.style.setProperty('--y', (box.top  - bar.top)  + 'px');
  pill.style.opacity = '1';
  if(!animate){
    void pill.offsetWidth;                  // commit before re-enabling
    pill.classList.remove('no-anim');
    return;
  }
  if(reduceMotion) return;
  clearTimeout(squishTimer);
  pill.classList.add('squish');
  squishTimer = setTimeout(() => pill.classList.remove('squish'), 230);
}

movePill(false);
// The buttons are set in a webfont; until it loads they are the wrong
// width and the pill would settle in the wrong place.
if(document.fonts && document.fonts.ready) document.fonts.ready.then(() => movePill(false));
// Re-measure when the row reflows: a resize, or a wrap onto another line.
if(window.ResizeObserver) new ResizeObserver(() => movePill(false)).observe(filterBar);
window.addEventListener('resize', () => movePill(false));

filterBar.addEventListener('click', (e) => {
  const btn = e.target.closest('.filter-btn');
  if(!btn) return;
  document.querySelectorAll('.filter-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
  movePill(true);
  currentFilter = btn.dataset.filter;
  renderGallery();
});

const lightbox = document.getElementById('lightbox');
function fillLightbox(w){
  document.getElementById('lightboxImg').src = w.image;
  document.getElementById('lightboxImg').alt = w.display_alt;
  document.getElementById('lightboxTitle').textContent = w.title;
  document.getElementById('lightboxMeta').textContent =
    (w.date_display || '') +
    (w.description ? '. ' + w.description : '');
}

function openLightbox(w){
  fillLightbox(w);
  lightbox.classList.add('open');
  /* Put the piece's own address in the address bar while it is open, so
     the link can be copied and the back button closes the lightbox rather
     than leaving the site. That address is a real page: /work/<slug>/ is
     built for every piece, so reloading or sharing it still works. */
  try { history.pushState({ slug: w.slug }, '', '/work/' + w.slug + '/'); } catch (e) {}
}

function closeLightbox(){
  if(!lightbox.classList.contains('open')) return;
  lightbox.classList.remove('open');
  // Undo the pushState rather than adding another entry, so one press of
  // back does not land the visitor on a piece they already closed.
  try { if(history.state && history.state.slug) history.back(); } catch (e) {}
}

window.addEventListener('popstate', (e) => {
  const slug = e.state && e.state.slug;
  if(slug){
    const w = WORKS.find(x => x.slug === slug);
    if(w){ lightbox.classList.add('open'); fillLightbox(w); return; }
  }
  lightbox.classList.remove('open');
});

document.getElementById('lightboxClose').addEventListener('click', closeLightbox);
lightbox.addEventListener('click', (e) => { if(e.target === lightbox) closeLightbox(); });
document.addEventListener('keydown', (e) => { if(e.key === 'Escape') closeLightbox(); });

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
renderGallery();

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

  btn.addEventListener('click', () => {
    const next = showing() === 'dark' ? 'light' : 'dark';
    root.setAttribute('data-theme', next);
    try { localStorage.setItem('theme', next); } catch(e) {}
    label();
  });

  // Someone who has never pressed the button still follows their system,
  // including when they change it while the page is open.
  systemDark.addEventListener('change', () => {
    if(!root.getAttribute('data-theme')) label();
  });

  label();
})();
