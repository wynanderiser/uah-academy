/* UAH Academy app.
   One page, plain JavaScript, no build step. Screens are drawn from the hash route
   (#/learn, #/lesson/lesson3, #/tutor/sideshoot/moon ...) and talk to the same server
   routes as the website. */
(() => {
'use strict';

const APP_VERSION = '1.60.0';
const ARTWAY = 'https://artway.co.uk/art-kits/?ref=jghmoseg';
// The UAH Frame Studio, for planning a frame. Leave empty to hide the link until it's ready.
const FRAME_STUDIO = '/frame-studio/';
const SEQUENCE = ['lesson1','lesson2','lesson3','lesson4','lesson5','lesson6','intermediate1','intermediate2','intermediate3','intermediate4','intermediate5','intermediate6','advanced1','advanced2','advanced3','advanced4','advanced5'];
const TIERS = [
  { key: 'beginner', name: 'Beginner', needs: null },
  { key: 'intermediate', name: 'Intermediate', needs: 'lesson6', after: 'Beginner' },
  { key: 'advanced', name: 'Advanced', needs: 'intermediate6', after: 'Intermediate' }
];
// Medium courses sit beside the pathway: six lessons each, no prerequisite. Each one
// appears here as it's written; its lessons are in lessons.json with tier = its key.
const MEDIUM_COURSES = [
  { key: 'drawing', name: 'Drawing', open: true, blurb: 'Graphite pencil, from your first marks to a finished drawing you would happily frame.',
    kit: ['Graphite pencils: HB, 2B, 4B and 6B (a boxed set is fine)', 'A putty eraser and a sharpener', 'An A4 cartridge pad, around 120 to 150 gsm', 'One sheet of good A3 drawing paper, for lesson 6', 'A small A5 sketchbook', 'Optional: a blending stump or a stick of willow charcoal'] },
  { key: 'watercolour', name: 'Watercolour', open: true, blurb: 'Washes, edges, layers and mixing, ending in a fresh, finished painting you would happily frame.',
    kit: ['Watercolour paints: a student pan set of about 12, or 7 tubes (lemon yellow, yellow ochre, a warm red, a rose, ultramarine, a cool blue and burnt sienna)', 'A round brush, size 8 or 10, and a small round, size 4', 'A flat or mop brush, about 2.5 cm', 'An A4 pad of 300 gsm watercolour paper', 'One sheet of 100% cotton watercolour paper, for lesson 6', 'A board, masking tape, a white palette, two water jars and kitchen roll', 'Optional: masking fluid and a spray bottle'], cost: 'Roughly £35 to £60 for the whole course; the paper matters most.' },
  { key: 'pastel', name: 'Pastel', open: true, blurb: 'Soft pastel, from the stick and the paper to a rich, layered pastel you would happily frame.',
    kit: ['Soft pastels: a set of about 24 to 36 half sticks, with plenty of darks, greys and earth colours', 'Pastel pencils: white, black, a mid grey and 2 or 3 earth colours', 'An A4 pad of tinted pastel paper, such as Canson Mi-Teintes', 'One sheet of sanded pastel paper, such as UART or Pastelmat, for lesson 6', 'A board, masking tape or clips, and glassine or baking paper', 'A kneadable eraser, cotton buds, and baby wipes or a damp cloth', 'Optional: a blending stump and fixative'], cost: 'Roughly £30 to £60 for the whole course. Work upright, and wash your hands after: pastel dust shouldn\'t be breathed in.' },
  { key: 'acrylic', name: 'Acrylic', open: true, blurb: 'Mixing, blocking in, light over dark and texture, ending in a confident finished painting on canvas.',
    kit: ['Acrylic paint: titanium white, lemon yellow, a warm red, a rose or magenta, ultramarine and burnt sienna, plus a large white', 'Synthetic brushes: flats of about 2.5 cm and 1 cm, and a size 4 round', 'A palette knife', 'A stay-wet palette, or a plate with damp kitchen roll under baking paper', 'An A4 canvas pad or acrylic paper', 'One canvas or canvas board, about 30 × 40 cm, for lesson 6', 'Two water jars, a spray bottle, kitchen roll and an apron', 'Optional: slow-drying medium, glazing medium and texture paste'], cost: 'Roughly £40 to £70 for the whole course. Keep brushes wet while you work: dried acrylic ruins them.' },
  { key: 'oil', name: 'Oil', open: true, blurb: 'A tonal underpainting, fat over lean, wet into wet and edges, ending in a finished oil on canvas. No solvents needed.',
    kit: ['Oil paint: titanium white (large), lemon yellow, yellow ochre, a warm red, a rose, ultramarine and burnt sienna. Water-mixable oils are fine', 'Bristle brushes: flats or filberts around sizes 4, 8 and 12, and a small round', 'A palette knife and a palette', 'Linseed oil or a solvent-free medium', 'Oil painting paper or canvas boards, about A4', 'One canvas or canvas board, about 30 × 40 cm, for lesson 6', 'Vegetable oil, soap and plenty of rags, for cleaning'], cost: 'Roughly £50 to £90 for the whole course. No turps or white spirit needed. Dry oily rags flat outside, or keep them in a sealed tin, before throwing away.' }
];
const courseByKey = (key) => MEDIUM_COURSES.find(c => c.key === key);
const GROUPS = [
  ['seasonal', 'This Christmas'], ['winter', 'This winter'], ['general', 'Light and mood'], ['texture', 'Texture'], ['memory', 'Memory Lane']
];
// The Christmas side-shoot is featured through November and up to Christmas Eve; the rest of
// the winter, Frost on Glass is featured instead. (Card orders themselves are open all year.)
function christmasSeason(d = new Date()) { return d.getMonth() === 10 || (d.getMonth() === 11 && d.getDate() <= 24); }
const WINTER_FEATURE = 'frost';
const CHRISTMAS = 'christmas-card';
function themeGroup(t) {
  if (!state.christmas && t.slug === WINTER_FEATURE) return 'winter';
  return t.group || 'general';
}
function visibleThemes() {
  const list = state.themes.filter(t => state.christmas || t.slug !== CHRISTMAS);
  const order = GROUPS.map(g => g[0]);
  return list.slice().sort((a, b) => order.indexOf(themeGroup(a)) - order.indexOf(themeGroup(b)));
}
const MEDIUMS = [['drawing','Drawing'],['watercolour','Watercolour'],['pastel','Pastel'],['acrylic','Acrylic'],['oil','Oil'],['mixed','Mixed media'],['printmaking','Printmaking'],['photography','Photography'],['sculpture','Sculpture'],['ceramics','Ceramics'],['glass','Glass'],['textiles','Textiles'],['wood','Wood'],['other','Something else']];
const MAX_REVISIONS = 3;
// The pricing guide. Rates are £ per square centimetre of the picture (unframed), by career
// stage; medium factors scale them (oil sells for roughly 25-30% more than watercolour of
// the same size). A guide only: change these figures here to match what sells at UAH.
const PRICE_GUIDE = {
  stages: [
    { key: 'starting', name: 'Starting out', rate: [0.06, 0.10], who: "You're new to selling. Your first buyers are friends, family or people at a local fair, and you don't yet have a track record." },
    { key: 'emerging', name: 'Emerging', rate: [0.12, 0.20], who: "You've sold several pieces to people you don't know, shown in a group exhibition, or built a small following." },
    { key: 'established', name: 'Established', rate: [0.25, 0.45], who: 'You sell regularly, take commissions, show with a gallery, or have people waiting for new work.' }
  ],
  media: { drawing: 0.8, watercolour: 1, pastel: 1, acrylic: 1.15, oil: 1.3, mixed: 1, printmaking: 0.9, photography: 0.85, sculpture: 1, ceramics: 1, glass: 1, textiles: 1, wood: 1, other: 1 },
  reference: { w: 30, h: 42, name: 'roughly A3 (30 × 42 cm)' },
  // Giclée prints on Premium Smooth Matte, as charged by UAH. A4 and A0 are the website prices;
  // A3, A2 and A1 are estimates between them: replace them with the real prices.
  prints: {
    sizes: [['A4', 8], ['A3', 13], ['A2', 22], ['A1', 35], ['A0', 58]],
    memberDiscount: 0.2,
    // Open edition selling price = print cost × this, by stage.
    openMarkup: { starting: [3, 4], emerging: [4, 6], established: [6, 8] },
    // Limited edition = open edition price × this, by edition size: smaller runs are worth more.
    editions: [[10, 3], [25, 2], [50, 1.5], [100, 1.25]]
  }
};
const THREE_D = ['sculpture', 'ceramics', 'glass', 'textiles', 'wood'];
const is3D = (m) => THREE_D.includes(m);
let COUNTIES = null;
async function loadCounties() { if (!COUNTIES) COUNTIES = (await api('/api/counties')).counties; return COUNTIES; }
function placeOptions(sel) {
  return `<option value=""${sel ? '' : ' selected'} disabled>Choose one</option><option value="none"${sel === 'none' ? ' selected' : ''}>Not of a particular place</option>` + countyOptions(sel, true);
}
function countyOptions(sel, bare) {
  const by = {}; for (const c of COUNTIES || []) (by[c.nation] = by[c.nation] || []).push(c);
  return (bare ? '' : `<option value="">Choose a county</option>`) + ['England', 'Scotland', 'Wales', 'Northern Ireland'].filter(n => by[n]).map(n => `<optgroup label="${n}">${by[n].sort((a, b) => a.name.localeCompare(b.name)).map(c => `<option value="${c.key}"${c.key === sel ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</optgroup>`).join('');
}
const MARKETPLACE_URL = 'https://ulverstonarthouse.co.uk/my-account/';

// ---------- small helpers ----------
const app = document.getElementById('app');
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ICONS = {
  learn: '<path d="M4 5h11a3 3 0 0 1 3 3v12H7a3 3 0 0 1-3-3z"/><path d="M18 8h2v12"/>',
  star: '<path d="M12 3l2.6 5.6 6 .7-4.5 4.1 1.2 6-5.3-3-5.3 3 1.2-6-4.5-4.1 6-.7z"/>',
  medal: '<circle cx="12" cy="15" r="5"/><path d="M8.5 11.4 6 3h4l2 5 2-5h4l-2.5 8.4"/><path d="M12 13v4"/>',
  people: '<circle cx="9" cy="8" r="3.2"/><circle cx="17" cy="9" r="2.6"/><path d="M3 19c.8-3.2 3.2-5 6-5s5.2 1.8 6 5"/><path d="M15.5 14.2c2.6-.4 4.8 1.2 5.5 4.3"/>',
  grid: '<rect x="3" y="3" width="8" height="8" rx="1"/><rect x="13" y="3" width="8" height="8" rx="1"/><rect x="3" y="13" width="8" height="8" rx="1"/><rect x="13" y="13" width="8" height="8" rx="1"/>',
  studio: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 15h10M7 11h4"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  chev: '<path d="M9 6l6 6-6 6"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
  chat: '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  send: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  upload: '<path d="M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/><path d="M12 15V3"/><path d="M7 8l5-5 5 5"/>',
  download: '<path d="M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/><path d="M12 3v12"/><path d="M7 10l5 5 5-5"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  phone: '<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M12 7v7M9 11l3 3 3-3"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 16l-5-5-9 9"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/>',
  share: '<path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7"/><path d="M12 3v12"/><path d="M7 8l5-5 5 5"/>',
  card: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18"/>',
  palette: '<path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.8 1.6-1.6 0-.9-.6-1.3-.6-2.1 0-1 .8-1.7 1.8-1.7H17a4 4 0 0 0 4-4C21 6.6 17 3 12 3z"/><circle cx="7.5" cy="11" r="1"/><circle cx="10.5" cy="7.5" r="1"/><circle cx="15" cy="7.5" r="1"/>',
  tag: '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.5"/>',
  bag: '<path d="M5 8h14l-1 12H6z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
  pencil: '<path d="M4 20l1-4L16 5l3 3L8 19z"/><path d="M14 7l3 3"/>',
  exit: '<path d="M10 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5"/><path d="M15 8l4 4-4 4M19 12H9"/>'
};
const icon = (name, cls = '') => `<svg${cls ? ` class="${cls}"` : ''} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
const fmtDate = (d, opts = { day: 'numeric', month: 'long', year: 'numeric' }) => { try { return new Date(d).toLocaleDateString('en-GB', opts); } catch (e) { return ''; } };
const plural = (n, one, many) => `${n} ${n === 1 ? one : (many || one + 's')}`;
const store = {
  get(k) { try { return localStorage.getItem('uah-' + k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem('uah-' + k, v); } catch (e) { /* private mode */ } }
};

// ---------- state ----------
const state = {
  me: null, progress: [], lessons: [], themes: [],
  portfolio: null, tutor: {}, ssAccess: null,
  install: null, pathwayTier: null, filter: null, piece: null, beta: null,
  christmas: christmasSeason()
};
const loggedIn = () => !!(state.me && state.me.loggedIn);
const member = () => loggedIn() && !!(state.me.isAdmin || (state.me.plan && state.me.plan.active));
// Shop plus is its own subscription, separate from the Academy
const anyMember = () => member() || shopPlus();
const shopPlus = () => loggedIn() && !!(state.me.isAdmin || (state.me.shopPlus && state.me.shopPlus.active));
// The free beta: while it's open there's nothing to buy, and "Join" means joining the beta.
const betaInfo = () => (state.me && state.me.beta) || state.beta || null;
const betaOn = () => { const b = betaInfo(); return !!(b && b.open); };
const joinLabel = () => betaOn() ? 'Join the free beta' : 'See the plan';
const betaUntil = () => fmtDate((betaInfo() || {}).until || '2027-03-31');
const passed = (slug) => state.progress.includes(slug) || !!(state.me && state.me.isAdmin);
const tierOpen = (tier) => { const t = TIERS.find(x => x.key === tier); return !t || !t.needs || passed(t.needs); };
const lessonBySlug = (slug) => state.lessons.find(l => l.slug === slug);
const themeBySlug = (slug) => state.themes.find(t => t.slug === slug);
const tierName = (key) => { const t = TIERS.find(x => x.key === key); if (t) return t.name; const c = courseByKey(key); return c ? c.name + ' course' : key; };
const tierCount = (key) => state.lessons.filter(l => l.tier === key).length;
function conversationsLeft() {
  const me = state.me; if (!me || !me.loggedIn) return null;
  if (me.isAdmin) return Infinity;
  return (me.allowance ? me.allowance.left : 0) + (me.conversationCredits || 0);
}
function leftLabel() {
  const n = conversationsLeft();
  if (n === Infinity) return 'Admin';
  return `${n} left`;
}

// ---------- server ----------
async function api(path, opts = {}) {
  const init = { method: opts.method || (opts.body !== undefined ? 'POST' : 'GET'), headers: {}, credentials: 'same-origin' };
  // A slow answer must never leave a screen waiting for ever.
  if (opts.timeout) init.signal = AbortSignal.timeout(opts.timeout);
  if (opts.body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
  let res;
  try { res = await fetch(path, init); }
  catch (e) {
    if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) { const err = new Error('That took too long to answer, so it was stopped. Please try again in a moment.'); err.timeout = true; throw err; }
    const err = new Error("You seem to be offline. Please check your connection and try again."); err.offline = true; throw err;
  }
  let data = null;
  try { data = await res.json(); } catch (e) { /* not JSON */ }
  if (!res.ok) {
    const err = new Error((data && data.error) || `Something went wrong (${res.status}). Please try again.`);
    err.status = res.status; err.data = data || {};
    // something that needs Shop plus: say so, then show what Shop plus is
    if (data && data.needsShopPlus && location.hash.indexOf('#/shop-plus') !== 0) setTimeout(() => go('/shop-plus'), 1600);
    throw err;
  }
  return data;
}
async function loadMe() {
  try { state.me = await api('/api/auth/me'); }
  catch (e) { if (!state.me) state.me = { loggedIn: false, offline: !!e.offline }; }
  if (loggedIn()) {
    try { state.progress = (await api('/api/lessons/progress')).passed || []; } catch (e) { /* keep what we had */ }
  } else { state.progress = []; state.portfolio = null; }
}
async function loadPortfolio(force) {
  if (!loggedIn()) return null;
  if (state.portfolio && !force) return state.portfolio;
  state.portfolio = await api('/api/portfolio');
  return state.portfolio;
}
async function sideshootAccess(slug, force) {
  if (!force && state.ssAccess && state.ssAccess.slug === slug) return state.ssAccess;
  const a = await api('/api/sideshoot/access?theme=' + encodeURIComponent(slug));
  state.ssAccess = Object.assign({ slug }, a);
  return state.ssAccess;
}
function clearPrivateCaches() {
  try { if (navigator.serviceWorker && navigator.serviceWorker.controller) navigator.serviceWorker.controller.postMessage('clear-private'); } catch (e) { /* ignore */ }
  try { if (window.caches) caches.delete('uah-private'); } catch (e) { /* ignore */ }
}

// ---------- photos ----------
// Every photo is shrunk on the phone before it's sent: a smaller copy for the tutor, a
// larger one for the portfolio, and a thumbnail, so uploads stay quick on a weak signal.
function readPhoto(file) {
  return new Promise((resolve, reject) => {
    if (!file) return reject(new Error('No photo was chosen.'));
    if (file.type && !/^image\//.test(file.type)) return reject(new Error("That doesn't look like a photo. Please choose a picture."));
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const make = (max, quality) => {
          const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
          const w = Math.max(1, Math.round(img.naturalWidth * s)), h = Math.max(1, Math.round(img.naturalHeight * s));
          const c = document.createElement('canvas'); c.width = w; c.height = h;
          const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); x.drawImage(img, 0, 0, w, h);
          return c.toDataURL('image/jpeg', quality);
        };
        const tutor = make(1100, 0.88);
        resolve({ tutor, b64: tutor.split(',')[1], full: make(2000, 0.86), thumb: make(480, 0.8) });
      } catch (e) { reject(new Error("That photo couldn't be prepared. Please try another.")); }
      finally { URL.revokeObjectURL(url); }
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("That photo couldn't be opened. Please try a JPEG or PNG.")); };
    img.src = url;
  });
}
function pickPhoto() {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = 'image/*';
    input.style.display = 'none';
    input.addEventListener('change', () => { resolve(input.files && input.files[0]); input.remove(); }, { once: true });
    document.body.appendChild(input);
    input.click();
  });
}

// ---------- toast and sheets ----------
let toastTimer = null;
// A destructive button asks for a second tap instead of a browser dialog.
function confirmTwice(el, label) {
  if (el.dataset.armed) return true;
  el.dataset.armed = '1'; const was = el.textContent; el.textContent = label;
  setTimeout(() => { if (document.body.contains(el)) { delete el.dataset.armed; el.textContent = was; } }, 4000);
  return false;
}
function toast(text) {
  const t = document.getElementById('toast');
  t.innerHTML = `<div>${esc(text)}</div>`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.innerHTML = ''; }, 3600);
}
let sheetReturnFocus = null;
function openSheet(html, { label = 'Dialog', onClose } = {}) {
  closeSheet();
  sheetReturnFocus = document.activeElement;
  const back = document.createElement('div');
  back.className = 'sheet-back'; back.id = 'sheet';
  back.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(label)}"><div class="grab" aria-hidden="true"></div>${html}</div>`;
  back.addEventListener('click', (e) => { if (e.target === back) closeSheet(); });
  back._onClose = onClose;
  document.body.appendChild(back);
  document.body.style.overflow = 'hidden';
  const first = back.querySelector('input:not([type=radio]):not([type=hidden]), select, textarea, button, a[href]');
  if (first) setTimeout(() => first.focus(), 30);
  return back.querySelector('.sheet');
}
function closeSheet() {
  const s = document.getElementById('sheet');
  if (!s) return;
  const cb = s._onClose;
  s.remove();
  document.body.style.overflow = '';
  if (sheetReturnFocus && document.contains(sheetReturnFocus)) sheetReturnFocus.focus();
  if (cb) cb();
}
document.addEventListener('keydown', (e) => {
  const s = document.getElementById('sheet');
  if (!s) return;
  if (e.key === 'Escape') { closeSheet(); return; }
  if (e.key === 'Tab') { // keep focus inside the open sheet
    const f = [...s.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select, textarea')].filter(el => el.offsetParent !== null);
    if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
  }
});

// ---------- install ----------
const standalone = () => window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
// Always offer it outside the installed app. Chrome only allows its own install prompt
// after a little use of the site, so until then (and in browsers without one) the
// button explains where that browser keeps its install option.
const canInstall = () => !standalone();
function browserKind() {
  const ua = navigator.userAgent;
  if (isIOS()) return 'ios';
  if (/Android/i.test(ua)) return /SamsungBrowser/i.test(ua) ? 'samsung' : /Firefox/i.test(ua) ? 'android-firefox' : 'android';
  if (/Firefox\//.test(ua)) return 'firefox';
  if (/Edg\//.test(ua)) return 'edge';
  if (/Chrome\//.test(ua)) return 'chrome';
  if (/Safari\//.test(ua) && /Macintosh/.test(ua)) return 'mac-safari';
  return 'other';
}
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); state.install = e; if (/^\/(learn|account|welcome)?$/.test(route().path)) render(); });
window.addEventListener('appinstalled', () => { state.install = null; toast('UAH Academy is on your home screen.'); });
async function doInstall() {
  if (state.install) {
    state.install.prompt();
    try { await state.install.userChoice; } catch (e) { /* ignore */ }
    state.install = null;
    render();
    return;
  }
  const share = icon('share').replace('<svg', '<svg style="width:18px;height:18px;vertical-align:-3px"');
  const STEPS = {
    ios: ['Add to your home screen', [`Tap the <b>Share</b> button ${share}. In Safari it's in the toolbar; in Chrome it's at the top right.`, 'Scroll down and choose <b>Add to Home Screen</b>.', 'Tap <b>Add</b>.']],
    android: ['Install the app', ['Tap the <b>⋮</b> menu at the top right of Chrome.', 'Choose <b>Install app</b> or <b>Add to Home screen</b>.', 'Tap <b>Install</b>.']],
    samsung: ['Install the app', ['Tap the <b>☰</b> menu at the bottom right.', 'Choose <b>Add page to</b>, then <b>Home screen</b>.']],
    'android-firefox': ['Install the app', ['Tap the <b>⋮</b> menu.', 'Choose <b>Add to Home screen</b> or <b>Install</b>.']],
    chrome: ['Install the app', ['Click the <b>install icon</b> at the right-hand end of the address bar.', "If it isn't there, open the <b>⋮</b> menu, then <b>Cast, save and share</b>, then <b>Install page as app</b>."]],
    edge: ['Install the app', ['Click the <b>app available</b> icon at the right-hand end of the address bar.', "If it isn't there, open the <b>…</b> menu, then <b>Apps</b>, then <b>Install this site as an app</b>."]],
    'mac-safari': ['Add to your Dock', ['Open the <b>File</b> menu in Safari.', 'Choose <b>Add to Dock</b>, then click <b>Add</b>.']],
    firefox: ['Use another browser to install', ["Firefox on computers can't install web apps. Open this page in Chrome, Edge or Safari to install it.", 'Everything also works here in Firefox, just inside the browser.']],
    other: ['Install the app', ["Open your browser's menu and look for <b>Install</b>, <b>Add to Home screen</b> or <b>Add to Dock</b>."]]
  };
  const [title, steps] = STEPS[browserKind()];
  openSheet(`
    <div class="head"><h2>${title}</h2><button class="icon-btn" data-act="close-sheet" aria-label="Close">${icon('close')}</button></div>
    <ol class="lesson-text" style="padding-left:20px;margin:0;">${steps.map(x => `<li>${x}</li>`).join('')}</ol>
    <p class="muted small">UAH Academy then opens from its own icon, in its own window, like any other app.</p>
    <button class="btn primary block" data-act="close-sheet">Got it</button>`, { label: title });
}
function installBanner() {
  if (!canInstall() || store.get('install-dismissed')) return '';
  return `<div class="banner">
    <img src="icons/icon-192.png" alt="">
    <div class="grow"><b>Add to your home screen</b><span>Open Ulverston Art House from its own icon.</span></div>
    <button class="btn small primary" data-act="install">Install</button>
    <button class="icon-btn" data-act="dismiss-install" aria-label="Not now">${icon('close')}</button>
  </div>`;
}

// ---------- frame ----------
// On galleries.ulverstonarthouse.co.uk the app is the gallery maker only: no Academy screens or menus.
const GALLERY_MODE = /^galleries\./i.test(location.hostname);
const BRAND = GALLERY_MODE ? 'UAH Celebration galleries' : 'UAH Academy';
const GALLERY_ROUTES = /^\/(celebrate|celebrate-new|celebrate\/\d+|celebrations-admin|login)$/;
// Two separate areas in one sign-in: the Academy (learn) and Shop plus (sell). Each has its own tabs.
const NAVS = {
  academy: [['portfolio', 'My work', 'grid'], ['learn', 'Learn', 'learn'], ['sideshoots', 'Side-shoots', 'star'], ['community', 'Community', 'people'], ['studio', 'Studio', 'studio']],
  shop: [['portfolio', 'My work', 'grid'], ['pricing', 'Pricing', 'tag'], ['hotel-requests', 'Hotels', 'image'], ['community', 'Community', 'people'], ['studio', 'Studio', 'studio']]
};
const AREA_NAME = { academy: 'UAH Academy', shop: 'UAH Shop plus' };
let AREA = (() => { try { const q = new URLSearchParams(location.search).get('area'); if (q === 'shop' || q === 'academy') { localStorage.setItem('uah-area', q); return q; } return localStorage.getItem('uah-area') || ''; } catch (e) { return ''; } })();
// with no choice made yet: the area of the one subscription they have, else the Academy
const area = () => AREA || (loggedIn() && shopPlus() && !member() ? 'shop' : 'academy');
function setArea(a) { AREA = a === 'shop' ? 'shop' : 'academy'; try { localStorage.setItem('uah-area', AREA); } catch (e) {} }
const HOME = '/portfolio';
function navHtml(current) {
  const a = area(), p = (location.hash.replace(/^#\//, '').split(/[/?]/)[0] || '');
  const here = NAVS[a].some(k => k[0] === p) ? p : current;
  return `<nav class="nav" aria-label="${a === 'shop' ? 'Shop plus' : 'Academy'}">
    <a class="rail-brand" href="#/portfolio"><img src="icons/icon-192.png" alt="">${AREA_NAME[a]}</a>
    ${NAVS[a].map(([key, label, ic]) => `<a href="#/${key}"${key === here ? ' aria-current="page"' : ''}>${icon(ic)}${label}</a>`).join('')}
    <button class="rail-switch" data-act="area" data-to="${a === 'shop' ? 'academy' : 'shop'}">${a === 'shop' ? 'Go to the Academy' : 'Go to Shop plus'}</button>
  </nav>`;
}
// a small switch at the top of My work, for anyone who uses both
function areaSwitch() {
  const a = area();
  return `<div class="area-switch" role="group" aria-label="Academy or Shop plus"><button type="button" data-act="area" data-to="academy" aria-pressed="${a === 'academy'}">Academy</button><button type="button" data-act="area" data-to="shop" aria-pressed="${a === 'shop'}">Shop plus</button></div>`;
}
function mount(html, { nav = null, cls = '', title = '' } = {}) {
  app.innerHTML = `<main class="screen${nav ? ' with-nav' : ''}${cls ? ' ' + cls : ''}" id="main">${html}</main>${nav ? navHtml(nav) : ''}`;
  const brand = GALLERY_MODE ? BRAND : AREA_NAME[area()];
  document.title = title ? `${title} · ${brand}` : brand;
}
function focusHeading() {
  const h = app.querySelector('h1');
  if (h) { h.setAttribute('tabindex', '-1'); h.style.outline = 'none'; h.focus({ preventScroll: true }); }
}
const backBtn = (href, label) => `<a class="icon-btn" href="${href}" aria-label="${esc(label)}">${icon('back')}</a>`;
function topChip() {
  if (!loggedIn()) return `<a class="chip-link" href="#/login">Log in</a>`;
  if (area() === 'shop' && !shopPlus()) return `<a class="chip-link" href="#/${betaOn() ? 'plan' : 'shop-plus'}">${betaOn() ? (betaInfo().waitlisted ? 'Waiting list' : 'Join the beta') : 'Join Shop plus'}</a>`;
  if (area() === 'academy' && !member()) return `<a class="chip-link" href="#/plan">${betaOn() ? (betaInfo().waitlisted ? 'Waiting list' : 'Join the beta') : 'Join'}</a>`;
  return `<a class="chip-link" href="#/account" aria-label="${esc(leftLabel())} tutor conversations. Your account">${icon('chat')}${esc(leftLabel())}</a>`;
}
function loading(nav) {
  mount(`<div class="topbar titled"><div class="skeleton" style="width:140px;height:30px"></div></div>
    <div class="body"><div class="skeleton" style="height:120px"></div><div class="skeleton" style="height:220px"></div></div>`, { nav });
}
function failed(err, nav) {
  mount(`<div class="topbar">${backBtn('#/learn', 'Back')}</div>
    <div class="body"><div class="empty"><h2>That didn't load</h2><p>${esc(err.message)}</p>
    <button class="btn primary" data-act="reload">Try again</button></div></div>`, { nav });
}

// ---------- router ----------
function route() {
  const h = location.hash.replace(/^#/, '') || '/';
  const [path, qs] = h.split('?');
  return { path, query: new URLSearchParams(qs || '') };
}
function go(path) { if (location.hash === '#' + path) render(); else location.hash = path; }
const ROUTES = [
  [/^\/?$/, () => go(loggedIn() ? HOME : '/welcome')],
  [/^\/welcome$/, screenWelcome],
  [/^\/login$/, screenLogin],
  [/^\/learn$/, screenLearn],
  [/^\/lesson\/([a-z]+\d+)$/, screenLesson],
  [/^\/course\/([a-z]+)$/, screenCourse],
  [/^\/sideshoots$/, screenSideshoots],
  [/^\/sideshoot\/([a-z-]+)$/, screenSideshoot],
  [/^\/tutor\/(lesson|sideshoot)\/([a-z0-9-]+)$/, screenTutor],
  [/^\/portfolio$/, screenPortfolio],
  [/^\/piece\/(\d+)$/, screenPiece],
  [/^\/plan$/, screenPlan],
  [/^\/shop-plus$/, screenShopPlus],
  [/^\/account$/, screenAccount],
  [/^\/community$/, screenCommunity],
  [/^\/pricing$/, screenPricing],
  [/^\/c\/(\d+)$/, screenCommunityPiece],
  [/^\/artist\/(\d+)$/, screenArtist],
  [/^\/studio$/, screenStudio],
  [/^\/shop-requests$/, screenShopRequests],
  [/^\/card-orders$/, screenCardOrders],
  [/^\/catalogue-admin$/, screenCatalogueAdmin],
  [/^\/hotel-admin$/, screenHotelAdmin],
  [/^\/ripple-admin$/, screenRippleAdmin],
  [/^\/print-files$/, screenPrintFilesAdmin],
  [/^\/postcards$/, screenPostcardsAdmin],
  [/^\/preview-invites$/, screenPreviewInvites],
  [/^\/celebrate$/, screenCelebrate],
  [/^\/celebrate-new$/, screenCelebrateNew],
  [/^\/celebrate\/(\d+)$/, screenCelebrateEdit],
  [/^\/celebrations-admin$/, screenCelebrationsAdmin],
  [/^\/journal-admin$/, screenJournalAdmin],
  [/^\/hotel-requests$/, screenHotelRequests],
  [/^\/expert$/, screenExpertPick],
  [/^\/expert\/(\d+)$/, (id, q, seq) => screenExpert(Number(id), q, seq)]
];
let renderSeq = 0;
async function render() {
  const seq = ++renderSeq;
  const { path, query } = route();
  closeSheet();
  if (GALLERY_MODE && !GALLERY_ROUTES.test(path)) return go('/celebrate');
  for (const [re, fn] of ROUTES) {
    const m = path.match(re);
    if (m) {
      try { await fn(...m.slice(1), query, seq); }
      catch (e) { console.error(e); if (seq === renderSeq) failed(e); }
      if (seq === renderSeq) {
        window.scrollTo(0, 0); focusHeading();
        if (state.scrollToEnd) { state.scrollToEnd = false; window.scrollTo(0, document.body.scrollHeight); }
        if (state.scrollToId) { const el = document.getElementById(state.scrollToId); state.scrollToId = null; if (el) el.scrollIntoView({ block: 'start' }); }
      }
      return;
    }
  }
  go(loggedIn() ? HOME : '/welcome');
}
window.addEventListener('hashchange', render);

// ---------- welcome ----------
function screenWelcome() {
  if (loggedIn()) return go(HOME);
  mount(`<div class="pic">
      <div class="brand"><img src="img/logo-cream.png" alt="Ulverston Art House"><span>Academy</span></div>
      <img src="img/welcome.webp" alt="Someone painting a watercolour at a kitchen table, with a cup of tea beside them">
    </div>
    <div class="side">
      <div class="copy">
        <h1>Learn to paint and draw. Build a portfolio you're proud of.</h1>
        <ul>
          <li>A step-by-step course from first marks to your own style</li>
          <li>An AI tutor that looks at your actual work and talks it through</li>
          <li>Every piece kept, and standout work shown by a real gallery</li>
        </ul>
      </div>
      <div class="acts">
        <a class="btn brass block" href="#/sideshoots">Try your first side-shoot free</a>
        <a class="btn ghost-light block" href="#/login">I already have an account</a>
        ${betaOn() ? `<a class="fine" href="#/plan" style="color:#F0D58A">Free beta: ${betaInfo().left > 0 ? plural(betaInfo().left, 'place') + ' left. Join now' : 'join the waiting list'}</a>` : '<span class="fine">No card needed to start</span>'}
        ${canInstall() ? `<button class="btn ghost-light block" data-act="install" style="border:none;min-height:44px;font-size:14.5px;text-decoration:underline;text-underline-offset:3px">${icon('phone')}Add to your home screen</button>` : ''}
      </div>
    </div>`, { cls: 'welcome', title: 'Welcome' });
}

// ---------- login (screen and sheet share one form) ----------
function loginForm(ctx) {
  if (ctx.step === 'code') {
    return `<form class="section" data-form="login-code" novalidate>
      <p>We've emailed a 6-digit code to <b>${esc(ctx.email)}</b>. It works for 15 minutes.</p>
      <div class="field"><label for="loginCode">Your code</label>
        <input id="loginCode" name="code" class="code-input" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]*" required></div>
      <p class="small muted" role="alert" data-msg></p>
      <button class="btn primary block" type="submit">Log in</button>
      <p class="small muted">Can't see it? Check your spam folder. <button type="button" class="link-btn" data-act="login-resend">Send a new code</button> or <button type="button" class="link-btn" data-act="login-restart">use a different email</button>.</p>
    </form>`;
  }
  return `<form class="section" data-form="login-email" novalidate>
    <div class="field"><label for="loginEmail">Your email</label>
      <input id="loginEmail" name="email" type="email" autocomplete="email" inputmode="email" required value="${esc(ctx.email || '')}"></div>
    <p class="small muted" role="alert" data-msg></p>
    <button class="btn primary block" type="submit">Email me a code</button>
    <p class="small muted">No passwords. We'll send a code to type in here. ${GALLERY_MODE ? 'New here? The same steps make your account.' : 'New to the Academy? The same steps make your account.'}</p>
  </form>`;
}
const loginCtx = { step: 'email', email: '', then: null, inSheet: false };
function drawLogin() {
  const where = loginCtx.inSheet ? document.querySelector('#sheet [data-login]') : document.querySelector('[data-login]');
  if (where) { where.innerHTML = loginForm(loginCtx); const f = where.querySelector('input'); if (f) f.focus(); }
}
function screenLogin(query) {
  if (loggedIn()) return go(HOME);
  loginCtx.inSheet = false;
  loginCtx.then = () => go(HOME);
  mount(`<div class="topbar">${backBtn('#/welcome', 'Back')}</div>
    <div class="body" style="max-width:480px">
      <h1 style="font-size:28px">Log in or join</h1>
      <div data-login>${loginForm(loginCtx)}</div>
    </div>`, { title: 'Log in' });
}
function askLogin(reason, then) {
  loginCtx.inSheet = true; loginCtx.then = then; if (loginCtx.step !== 'code') loginCtx.step = 'email';
  openSheet(`<div class="head"><h2>Log in to carry on</h2><button class="icon-btn" data-act="close-sheet" aria-label="Close">${icon('close')}</button></div>
    ${reason ? `<p class="muted">${esc(reason)}</p>` : ''}<div data-login>${loginForm(loginCtx)}</div>`, { label: 'Log in' });
}
async function submitLoginEmail(form) {
  const email = form.email.value.trim();
  const msg = form.querySelector('[data-msg]');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { msg.textContent = 'Please enter your email address.'; return; }
  const btn = form.querySelector('button[type=submit]'); btn.disabled = true; btn.textContent = 'Sending…';
  try {
    await api('/api/auth/request-login', { body: { email, from: 'app' } });
    loginCtx.email = email; loginCtx.step = 'code'; drawLogin();
  } catch (e) { msg.textContent = e.message; btn.disabled = false; btn.textContent = 'Email me a code'; }
}
async function submitLoginCode(form) {
  const code = form.code.value.replace(/\D/g, '');
  const msg = form.querySelector('[data-msg]');
  if (code.length !== 6) { msg.textContent = 'Please enter all 6 digits.'; return; }
  const btn = form.querySelector('button[type=submit]'); btn.disabled = true; btn.textContent = 'Logging in…';
  try {
    await api('/api/auth/verify-code', { body: { email: loginCtx.email, code } });
    await loadMe();
    const then = loginCtx.then;
    Object.assign(loginCtx, { step: 'email', then: null });
    if (loginCtx.inSheet) { const s = document.getElementById('sheet'); if (s) { s._onClose = null; closeSheet(); } }
    toast('You are logged in.');
    if (then) then(); else go(HOME);
  } catch (e) { msg.textContent = e.message; btn.disabled = false; btn.textContent = 'Log in'; }
}

// ---------- learn ----------
function nextLesson() {
  for (const slug of SEQUENCE) {
    const l = lessonBySlug(slug);
    if (l && !state.progress.includes(slug) && tierOpen(l.tier)) return l;
  }
  return null;
}
function lessonLine(l) { return `${tierName(l.tier)} · lesson ${l.number} of ${tierCount(l.tier)}`; }
function screenLearn(query) {
  if (query && query.get('courses')) state.scrollToId = 'coursesTitle';
  const next = nextLesson();
  const current = next ? next.tier : 'advanced';
  if (!state.pathwayTier) state.pathwayTier = current;
  const tier = state.pathwayTier;
  const tierDone = (key) => state.lessons.filter(l => l.tier === key && state.progress.includes(l.slug)).length;
  const carry = next ? `<a class="dark-card" href="#/lesson/${next.slug}">
      <span class="eyebrow">${state.progress.length ? 'Carry on' : 'Start here'}</span>
      <div style="display:flex;gap:12px;align-items:center">
        <span class="lesson-mark" aria-hidden="true">${next.number}</span>
        <div style="display:flex;flex-direction:column;gap:3px;min-width:0"><span class="t">${esc(next.title)}</span><span class="s">${esc(lessonLine(next))}</span></div>
      </div>
      <div class="progress" role="img" aria-label="${tierDone(next.tier)} of ${tierCount(next.tier)} ${esc(tierName(next.tier))} lessons passed"><span style="width:${Math.round(100 * tierDone(next.tier) / tierCount(next.tier))}%"></span></div>
    </a>` : `<div class="dark-card"><span class="eyebrow">The whole pathway</span><span class="t">You've finished every lesson.</span><span class="s">Keep going with side-shoots, and keep adding to your portfolio.</span></div>`;
  const rows = state.lessons.filter(l => l.tier === tier).map(l => {
    const done = state.progress.includes(l.slug);
    const open = tierOpen(l.tier);
    const isNext = next && next.slug === l.slug;
    return `<a class="row${open ? '' : ' locked'}" href="#/lesson/${l.slug}">
      <span class="num-badge${done ? ' done' : ''}" aria-hidden="true">${done ? icon('check') : l.number}</span>
      <span class="grow"><span class="title">${esc(l.title)}</span><span class="sub">${esc(l.headline)}</span></span>
      <span class="end${done ? ' done' : isNext ? ' next' : ''}">${done ? 'Passed' : isNext ? 'Next' : open ? '' : icon('lock')}</span>
    </a>`;
  }).join('');
  const strip = visibleThemes().slice(0, 8).map(t => ssCard(t)).join('');
  mount(`<header class="topbar titled"><h1>Learn</h1>${topChip()}</header>
    <div class="body">
      ${installBanner()}
      ${!member() ? joinCard() : ''}
      ${carry}
      <section class="section" aria-labelledby="pathTitle">
        <div class="section-head"><h2 id="pathTitle">The Academy pathway</h2></div>
        <div class="tiers" role="group" aria-label="Choose a level">
          ${TIERS.map(t => {
            const open = tierOpen(t.key);
            return `<button class="tier${open ? '' : ' locked'}" data-act="tier" data-tier="${t.key}" aria-pressed="${t.key === tier}">
              <b>${t.name}</b><span>${open ? `${tierDone(t.key)} of ${tierCount(t.key)}` : 'After ' + t.after}</span></button>`;
          }).join('')}
        </div>
        <div class="list">${rows}</div>
        <p class="small muted">Each lesson works in whatever you like to use, from a pencil to oils.</p>
      </section>
      <section class="section" aria-labelledby="ssTitle">
        <div class="section-head"><h2 id="ssTitle">Side-shoots</h2><a href="#/sideshoots">See all</a></div>
        <div class="strip">${strip}</div>
      </section>
      <section class="section" aria-labelledby="coursesTitle">
        <div class="section-head"><h2 id="coursesTitle">Medium courses</h2></div>
        <div class="list">${MEDIUM_COURSES.map(courseRow).join('')}</div>
        <p class="small muted">Six lessons each, in one medium. Take them any time, alongside the pathway.</p>
      </section>
    </div>`, { nav: 'learn', title: 'Learn' });
}
function courseLessons(key) { return state.lessons.filter(l => l.tier === key).sort((a, b) => a.number - b.number); }
function courseDone(key) { return courseLessons(key).filter(l => state.progress.includes(l.slug)).length; }
function courseNext(key) { return courseLessons(key).find(l => !state.progress.includes(l.slug)) || null; }
function courseRow(c) {
  const n = courseLessons(c.key).length;
  if (!c.open || !n) return `<div class="row locked"><span class="num-badge" aria-hidden="true">${esc(c.name[0])}</span>
    <span class="grow"><span class="title">${esc(c.name)}</span><span class="sub">Six lessons</span></span><span class="end">${esc(c.status || 'Coming soon')}</span></div>`;
  const done = courseDone(c.key);
  return `<a class="row" href="#/course/${c.key}"><span class="num-badge${done === n ? ' done' : ''}" aria-hidden="true">${done === n ? icon('check') : icon('pencil')}</span>
    <span class="grow"><span class="title">${esc(c.name)}</span><span class="sub">${done === n ? 'Finished' : done ? `${done} of ${n} lessons passed` : `${n} lessons · open now`}</span></span>
    <span class="end${done && done < n ? ' next' : done === n ? ' done' : ''}">${done === n ? 'Passed' : done ? 'Carry on' : 'Start'}</span>${icon('chev', 'chev')}</a>`;
}
function screenCourse(key) {
  const c = courseByKey(key);
  if (!c || !c.open) return go('/learn');
  const lessons = courseLessons(key), n = lessons.length, done = courseDone(key), next = courseNext(key);
  const carry = next ? `<a class="dark-card" href="#/lesson/${next.slug}">
      <span class="eyebrow">${done ? 'Carry on' : 'Start here'}</span>
      <div style="display:flex;gap:12px;align-items:center">
        <span class="lesson-mark" aria-hidden="true">${next.number}</span>
        <div style="display:flex;flex-direction:column;gap:3px;min-width:0"><span class="t">${esc(next.title)}</span><span class="s">${esc(next.headline)}</span></div>
      </div>
      <div class="progress" role="img" aria-label="${done} of ${n} lessons passed"><span style="width:${Math.round(100 * done / n)}%"></span></div>
    </a>` : `<div class="dark-card"><span class="eyebrow">${esc(c.name)} course</span><span class="t">You've finished the course.</span><span class="s">Your finished piece is worth framing. Members get money off framing their own work at UAH.</span></div>`;
  const rows = lessons.map(l => {
    const isDone = state.progress.includes(l.slug), isNext = next && next.slug === l.slug;
    return `<a class="row" href="#/lesson/${l.slug}">
      <span class="num-badge${isDone ? ' done' : ''}" aria-hidden="true">${isDone ? icon('check') : l.number}</span>
      <span class="grow"><span class="title">${esc(l.title)}</span><span class="sub">${esc(l.headline)}</span></span>
      <span class="end${isDone ? ' done' : isNext ? ' next' : ''}">${isDone ? 'Passed' : isNext ? 'Next' : ''}</span></a>`;
  }).join('');
  mount(`<div class="topbar">${backBtn('#/learn', 'Back to Learn')}<span class="crumb">Medium course</span></div>
    <div class="body">
      <div class="lesson-hero"><span class="eyebrow">${n} lessons · about 1 to 2 hours each</span><h1>${esc(c.name)}</h1><p class="muted">${esc(c.blurb)}</p></div>
      ${!member() ? joinCard() : ''}
      ${carry}
      <section class="section" aria-labelledby="cLessons"><div class="section-head"><h2 id="cLessons">The lessons</h2></div><div class="list">${rows}</div></section>
      ${c.kit ? `<section class="section" aria-labelledby="cKit"><div class="section-head"><h2 id="cKit">What you'll need</h2></div>
        <ul class="cues">${c.kit.map(k => `<li>${esc(k)}</li>`).join('')}</ul>
        <p class="small muted">${esc(c.cost || 'Roughly £20 to £30 for the whole course.')} <a href="${ARTWAY}" target="_blank" rel="noopener">Art kits at Artway</a>, or use what you have.</p></section>` : ''}
    </div>`, { nav: 'learn', title: c.name + ' course' });
}
function joinCard() {
  if (betaOn()) {
    const b = betaInfo();
    if (b.waitlisted) return `<div class="join-card"><h2>You're on the beta waiting list</h2><p>You're number ${b.position} in the queue. We'll be in touch if a place opens. In the meantime, your free side-shoot is waiting.</p></div>`;
    return `<div class="join-card">
      <h2>${b.left > 0 ? 'Join the free beta' : 'The free beta is full'}</h2>
      <p>${b.left > 0 ? `Every lesson, every side-shoot and 10 tutor conversations a month, free until ${esc(betaUntil())}. ${plural(b.left, 'place')} left.` : 'Every place has been taken. Join the waiting list and we\'ll be in touch if one opens.'}</p>
      <div class="btn-row"><a class="btn brass small" href="#/plan">${b.left > 0 ? 'Join the beta' : 'Waiting list'}</a><a class="btn ghost-light small" href="#/sideshoots">Free side-shoot</a></div>
    </div>`;
  }
  const prices = (state.me && state.me.plan && state.me.plan.prices) || { monthly: 2.5, yearly: 25 };
  return `<div class="join-card">
    <h2>Join the Academy</h2>
    <p>All ${SEQUENCE.length} lessons, every side-shoot, and 10 tutor conversations a month. £${prices.monthly.toFixed(2)} a month, or £${prices.yearly} a year.</p>
    <div class="btn-row"><a class="btn brass small" href="#/plan">See the plan</a><a class="btn ghost-light small" href="#/sideshoots">Free side-shoot</a></div>
  </div>`;
}

// ---------- lesson ----------
function screenLesson(slug) {
  const l = lessonBySlug(slug);
  if (!l) return go('/learn');
  const open = tierOpen(l.tier);
  const canRead = member() || slug === 'lesson1' || slug === 'drawing1' || slug === 'watercolour1' || slug === 'pastel1' || slug === 'acrylic1' || slug === 'oil1';
  const done = state.progress.includes(slug);
  const s = state.tutor['lesson:' + slug];
  let foot;
  if (!loggedIn()) foot = `<button class="btn primary block" data-act="login-then" data-to="/lesson/${slug}">Log in to show the tutor</button>`;
  else if (!member()) foot = `<a class="btn primary block" href="#/plan">${betaOn() ? 'Join the free beta to get feedback' : 'Join to get feedback on this lesson'}</a>`;
  else if (!open) foot = `<button class="btn primary block" aria-disabled="true" disabled>${icon('lock')}Opens after you finish ${esc(TIERS.find(t => t.key === l.tier).after)}</button>`;
  else foot = `<a class="btn primary block" href="#/tutor/lesson/${slug}">${icon('camera')}${s && s.items.length ? 'Back to your conversation' : done ? 'Show the tutor again' : "I've finished: show the tutor"}</a>`;
  const intro = (l.html.match(/<p class="brief-intro">[\s\S]*?<\/p>/) || [''])[0];
  const backTo = courseByKey(l.tier) ? ['#/course/' + l.tier, 'Back to the course'] : ['#/learn', 'Back to Learn'];
  mount(`<div class="topbar">${backBtn(backTo[0], backTo[1])}<span class="crumb">${esc(lessonLine(l))}</span>${done ? '<span class="tag green">Passed</span>' : ''}</div>
    <div class="body">
      <div class="lesson-hero"><span class="eyebrow">Lesson ${l.number} · ${esc(l.title)}</span><h1>${esc(l.headline)}</h1></div>
      <div class="lesson-text">${canRead ? l.html : intro}</div>
      ${canRead ? `<a class="small" href="${ARTWAY}" target="_blank" rel="noopener">Need materials? Art kits at Artway</a>` : joinCard()}
    </div>
    <div class="sticky-foot"><div class="inner">${foot}</div></div>`, { title: l.title });
}

// ---------- side-shoots ----------
function ssTag(t) {
  if (t.free) return '<span class="tag green">Free</span>';
  if (member() || !state.ssAccess) return '';
  const ft = state.ssAccess.freeTheme;
  if (ft === t.slug) return '<span class="tag navy">Your free one</span>';
  if (ft) return `<span class="tag">${icon('lock').replace('<svg', '<svg style="width:12px;height:12px;vertical-align:-1px"')} Members</span>`;
  return '';
}
function ssCard(t) {
  return `<a class="ss-card" href="#/sideshoot/${t.slug}">
    <span class="pic"><img src="${esc(t.image)}" alt="" loading="lazy" width="320" height="320">${ssTag(t)}</span>
    <span class="t">${esc(t.title)}</span>
    ${t.tagline ? `<span class="s">${esc(t.tagline)}</span>` : ''}
  </a>`;
}
async function screenSideshoots(query, seq) {
  if (!member() && !state.ssAccess) { try { await sideshootAccess('moon'); } catch (e) { /* offline: no tags */ } }
  if (seq !== renderSeq) return;
  const intro = member() ? 'Short, themed pieces for an afternoon, with the same tutor. Every one is included.'
    : state.ssAccess && state.ssAccess.freeTheme ? `You've had your free side-shoot (${esc(state.ssAccess.freeThemeTitle || 'chosen')}). ${betaOn() ? 'Join the free beta to do them all.' : 'The rest come with the Academy membership.'}`
    : 'Short, themed pieces for an afternoon, with the same tutor. Your first one is free, no card needed.';
  mount(`<header class="topbar titled"><h1>Side-shoots</h1>${topChip()}</header>
    <div class="body">
      <p class="muted">${intro}</p>
      ${GROUPS.map(([g, label]) => {
        const list = visibleThemes().filter(t => themeGroup(t) === g);
        return list.length ? `<section class="section" aria-label="${esc(label)}"><div class="section-head"><h2>${esc(label)}</h2></div>
          <div class="ss-grid">${list.map(ssCard).join('')}</div></section>` : '';
      }).join('')}
    </div>`, { nav: 'sideshoots', title: 'Side-shoots' });
}
async function screenSideshoot(slug, query, seq) {
  const t = themeBySlug(slug);
  if (!t) return go('/sideshoots');
  let access = null;
  try { access = await sideshootAccess(slug, true); } catch (e) { /* offline */ }
  if (seq !== renderSeq) return;
  const locked = access && access.mode === 'locked';
  const s = state.tutor['sideshoot:' + slug];
  const group = (GROUPS.find(g => g[0] === themeGroup(t)) || [0, 'Side-shoot'])[1];
  const foot = locked
    ? `<a class="btn primary block" href="#/plan">${betaOn() ? 'Join the free beta for this one' : 'Join to do this side-shoot'}</a><span class="small muted" style="text-align:center">Your free side-shoot was ${esc(access.freeThemeTitle || 'another one')}.</span>`
    : `<a class="btn primary block" href="#/tutor/sideshoot/${slug}">${icon('camera')}${s && s.items.length ? 'Back to your conversation' : "I've finished: show the tutor"}</a>
       ${access && access.mode === 'free' && !access.freeTheme ? '<span class="small muted" style="text-align:center">This will be your free side-shoot.</span>' : ''}`;
  mount(`<div class="topbar">${backBtn('#/sideshoots', 'Back to side-shoots')}<span class="crumb">${esc(group)}</span></div>
    <div class="body">
      <img src="${esc(t.image)}" alt="" style="width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:12px;background:var(--line-soft)">
      <div class="lesson-hero"><h1>${esc(t.title)}</h1>${t.tagline ? `<p class="muted">${esc(t.tagline)}</p>` : ''}</div>
      <div class="card pad section"><span class="eyebrow">The brief</span><p>${esc(t.brief)}</p></div>
      ${t.cues && t.cues.length ? `<div class="section"><span class="eyebrow">Ideas to start from</span><ul class="cues">${t.cues.map(c => `<li>${esc(c)}</li>`).join('')}</ul></div>` : ''}
      ${t.swatches && t.swatches.length ? `<div class="section"><span class="eyebrow">Colours to try</span><div class="swatches">${t.swatches.map(p => `<span style="background:linear-gradient(90deg,${esc(p[0])},${esc(p[1] || p[0])})" title="${esc(p.join(' to '))}"></span>`).join('')}</div></div>` : ''}
      ${t.nudge ? `<p class="quote">${esc(t.nudge)}</p>` : ''}
      ${slug === CHRISTMAS ? (state.christmas
        ? `<div class="note">${icon('card')}<span><b>Turn it into cards.</b> When you're happy with it, the Card Studio prints a pack of 10 with envelopes for £17.95, including UK postage. <a href="/card-studio.html">Open the Card Studio</a></span></div>`
        : `<div class="note">${icon('info')}<span><b>Card orders for this Christmas have closed.</b> You can still paint a design and get feedback on it.</span></div>`) : ''}
      <a class="small" href="${ARTWAY}" target="_blank" rel="noopener">Need materials? Art kits at Artway</a>
    </div>
    <div class="sticky-foot"><div class="inner">${foot}</div></div>`, { title: t.title });
}

// ---------- tutor ----------
function session(kind, slug) {
  const key = kind + ':' + slug;
  if (!state.tutor[key]) state.tutor[key] = { kind, slug, items: [], images: [], pending: null, notice: null, explanation: '', lastFeedback: null, details: null, chat: [], revisions: 0, busy: false, saved: null, passedNow: false, access: null };
  return state.tutor[key];
}
function contextTitle(s) {
  if (s.kind === 'lesson') { const l = lessonBySlug(s.slug); return l ? l.title : 'Lesson'; }
  const t = themeBySlug(s.slug); return t ? t.title : 'Side-shoot';
}
function endpoints(s) {
  return s.kind === 'lesson'
    ? { critique: '/api/critique', detail: '/api/more-detail', revision: '/api/revision', chat: '/api/lesson-chat', key: { lesson: s.slug } }
    : { critique: '/api/sideshoot/critique', detail: '/api/sideshoot/more-detail', revision: '/api/sideshoot/revision', chat: '/api/sideshoot/chat', key: { theme: s.slug } };
}
function tutorSubline(s) {
  const title = contextTitle(s);
  if (s.access && s.access.mode === 'seasonal') return `${title} · free for everyone`;
  if (s.access && s.access.mode === 'free') return `${title} · your free side-shoot`;
  const n = conversationsLeft();
  if (n === null) return title;
  if (n === Infinity) return `${title} · admin`;
  const a = state.me.allowance || { left: 0, limit: 10 };
  const credits = state.me.conversationCredits || 0;
  return `${title} · ${a.left} of ${a.limit} left this month${credits ? ` + ${credits} extra` : ''}`;
}
async function screenTutor(kind, slug, query, seq) {
  const ctx = kind === 'lesson' ? lessonBySlug(slug) : themeBySlug(slug);
  if (!ctx) return go('/learn');
  const s = session(kind, slug);
  // Check access before asking for a photo, so nobody does the work and then hits a wall.
  let block = null;
  if (kind === 'lesson') {
    if (!loggedIn()) block = { title: 'Log in to show the tutor', text: betaOn() ? 'Lesson feedback is for Academy members, and it\'s free during the beta.' : 'Lesson feedback is part of the Academy membership.', btn: `<button class="btn primary block" data-act="login-then" data-to="/tutor/lesson/${slug}">Log in</button>` };
    else if (!member()) block = betaOn()
      ? { title: 'Lessons are for members', text: `Join the free beta for feedback on every lesson, free until ${betaUntil()}.`, btn: '<a class="btn primary block" href="#/plan">Join the free beta</a>' }
      : { title: 'Lessons come with membership', text: 'Join the Academy for feedback on every lesson, from £2.50 a month.', btn: '<a class="btn primary block" href="#/plan">See the plan</a>' };
    else if (!tierOpen(ctx.tier)) block = { title: 'Not quite yet', text: `${tierName(ctx.tier)} lessons open once you've finished ${TIERS.find(t => t.key === ctx.tier).after}.`, btn: '<a class="btn primary block" href="#/learn">Back to Learn</a>' };
  } else {
    try { s.access = await sideshootAccess(slug, true); } catch (e) { /* the server checks again anyway */ }
    if (s.access && s.access.mode === 'locked') block = { title: 'This one comes with the plan', text: `Your free side-shoot was ${s.access.freeThemeTitle || 'another one'}. ${betaOn() ? 'Join the free beta to do every side-shoot.' : 'Every side-shoot is included in the Academy, from £2.50 a month.'}`, btn: `<a class="btn primary block" href="#/plan">${joinLabel()}</a>` };
  }
  if (seq !== renderSeq) return;
  const backHref = kind === 'lesson' ? `#/lesson/${slug}` : `#/sideshoot/${slug}`;
  mount(`<div class="topbar tutor-head">${backBtn(backHref, 'Back')}
      <div class="who"><b>Your tutor</b><span data-subline>${esc(tutorSubline(s))}</span></div></div>
    <h1 class="sr">Your tutor: ${esc(contextTitle(s))}</h1>
    <div class="thread" data-thread aria-live="polite"></div>
    <div class="composer" data-composer></div>`, { title: 'Your tutor' });
  if (block) {
    document.querySelector('[data-thread]').innerHTML = `<div class="empty"><h2>${esc(block.title)}</h2><p>${esc(block.text)}</p>${block.btn}</div>`;
    document.querySelector('[data-composer]').remove();
    return;
  }
  drawTutor(s, false);
  if (s.items.length) state.scrollToEnd = true;
}
function fbBlock(fb, revision) {
  return `<div class="fb"><span class="lab good">${revision ? "What's changed" : "What's working"}</span><span>${esc(fb.praise)}</span></div>
    <div class="fb"><span class="lab try">${revision ? 'Try this next' : 'Try this'}</span><span>${esc(fb.fix)}</span></div>
    ${fb.encouragement ? `<div class="fb"><span class="lab go">Keep going</span><span>${esc(fb.encouragement)}</span></div>` : ''}`;
}
function drawTutor(s, scroll = true) {
  const thread = document.querySelector('[data-thread]');
  const composer = document.querySelector('[data-composer]');
  if (!thread) return;
  const sub = document.querySelector('[data-subline]'); if (sub) sub.textContent = tutorSubline(s);
  let html = '';
  if (!s.items.length) {
    html = s.pending
      ? `<div class="preview"><img src="${s.pending.tutor}" alt="The photo you chose"></div>
         <button class="link-btn" data-act="t-pick" style="align-self:center">Choose a different photo</button>
         <div class="field"><label for="tExplain">Anything the tutor should know? <span style="font-weight:400">(optional)</span></label>
         <textarea id="tExplain" rows="2" placeholder="e.g. I wanted the shadow side really dark">${esc(s.explanation)}</textarea></div>`
      : `<button class="drop" data-act="t-pick" data-drop>${icon('camera')}<b>Add a photo of your piece</b><span>Take one now, or choose one you've already taken. Daylight and straight-on works best.</span></button>`;
  } else {
    html = s.items.map(it => {
      if (it.t === 'photo') return `<div class="bubble photo"><img src="${it.src}" alt="${esc(it.label)}"><span>${esc(it.label)}</span></div>`;
      if (it.t === 'fb') return `<div class="bubble tutor">${fbBlock(it.fb, it.revision)}</div>`;
      if (it.t === 'detail') return `<div class="bubble tutor"><div class="fb"><span class="lab go">More detail</span><ul>${it.details.map(d => `<li>${esc(d)}</li>`).join('')}</ul></div></div>`;
      if (it.t === 'me') return `<div class="bubble me">${esc(it.text)}</div>`;
      if (it.t === 'tutor') return `<div class="bubble tutor"><span style="white-space:pre-wrap">${esc(it.text)}</span></div>`;
      if (it.t === 'sys') return `<p class="sys">${esc(it.text)}</p>`;
      if (it.t === 'html') return it.html;
      return '';
    }).join('');
  }
  if (s.notice) html += `<p class="sys${s.notice.err ? ' err' : ''}" role="alert">${esc(s.notice.text)}${s.notice.act ? ' ' + s.notice.act : ''}</p>`;
  if (s.busy) html += '<div class="thinking" aria-label="The tutor is looking"><i></i><i></i><i></i></div>';
  thread.innerHTML = html;

  let c = '';
  if (!s.items.length) {
    c = `<button class="btn primary block" data-act="t-send-photo"${s.pending && !s.busy ? '' : ' disabled'}>${s.busy ? 'Looking closely…' : 'Get feedback'}</button>`;
  } else if (s.lastFeedback) {
    const saveBtn = s.saved
      ? `<a class="btn outline small" href="#/piece/${s.saved}">${icon('check')}In your portfolio</a>`
      : `<button class="btn primary small" data-act="t-save"${s.busy ? ' disabled' : ''}>${icon('check')}Done: add to portfolio</button>`;
    const chips = [];
    if (!s.details && !s.busy) chips.push('<button class="chip" data-act="t-detail">Go deeper</button>');
    if (s.kind === 'lesson' && !state.progress.includes(s.slug) && !s.busy) chips.push('<button class="chip" data-act="t-pass">Mark lesson as passed</button>');
    if (s.kind === 'sideshoot' && s.slug === CHRISTMAS && state.christmas) chips.push('<a class="chip" style="display:inline-flex;align-items:center;text-decoration:none" href="/card-studio.html">Make it into cards</a>');
    c = `<div class="btn-row">
        <button class="btn outline small" data-act="t-revise"${s.busy || s.revisions >= MAX_REVISIONS ? ' disabled' : ''}>${icon('camera')}${s.revisions >= MAX_REVISIONS ? 'Revisions used' : 'Revised photo'}</button>
        ${saveBtn}
      </div>
      ${chips.length ? `<div class="chips">${chips.join('')}</div>` : ''}
      <form class="send-row" data-form="t-chat">
        <label class="sr" for="tReply">Reply to your tutor</label>
        <textarea id="tReply" rows="1" placeholder="Ask or explain something…" ${s.busy ? 'disabled' : ''}></textarea>
        <button class="send-btn" type="submit" aria-label="Send"${s.busy ? ' disabled' : ''}>${icon('send')}</button>
      </form>`;
  }
  composer.innerHTML = `<div class="inner">${c}</div>`;
  if (scroll) window.scrollTo({ top: document.body.scrollHeight, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
function currentTutorSession() {
  const m = route().path.match(/^\/tutor\/(lesson|sideshoot)\/([a-z0-9-]+)$/);
  return m ? session(m[1], m[2]) : null;
}
function tutorError(s, e) {
  let act = '';
  if (e.status >= 500) { s.notice = { text: "The tutor couldn't answer just now, and nothing was used up. Please try again in a moment.", err: true, act: '' }; return; }
  if (e.status === 401) act = `<button class="link-btn" data-act="login-then" data-to="${esc(route().path)}">Log in</button>`;
  else if (e.status === 402 && e.data && e.data.locked) act = `<a href="#/plan">${joinLabel()}</a>`;
  else if (e.status === 402 && anyMember()) act = betaOn() ? '' : '<a href="#/account">Top up</a>';
  else if (e.status === 402 || e.status === 403) act = `<a href="#/plan">${joinLabel()}</a>`;
  s.notice = { text: e.message, err: true, act };
}
async function tutorCall(s, fn) {
  if (s.busy) return;
  s.busy = true; s.notice = null; drawTutor(s);
  try { await fn(); }
  catch (e) { tutorError(s, e); }
  finally {
    s.busy = false;
    loadMe().then(() => { if (currentTutorSession() === s) { const sub = document.querySelector('[data-subline]'); if (sub) sub.textContent = tutorSubline(s); } });
    if (currentTutorSession() === s) drawTutor(s);
  }
}
async function tutorPick(s) {
  const file = await pickPhoto();
  if (!file) return;
  try { s.pending = await readPhoto(file); s.notice = null; }
  catch (e) { toast(e.message); return; }
  if (currentTutorSession() === s) drawTutor(s, false);
}
async function tutorSendPhoto(s) {
  const ex = document.getElementById('tExplain');
  if (ex) s.explanation = ex.value.trim().slice(0, 500);
  if (!s.pending) return;
  const ep = endpoints(s);
  const photo = s.pending;
  await tutorCall(s, async () => {
    const fb = await api(ep.critique, { body: Object.assign({}, ep.key, { image: photo.b64, mediaType: 'image/jpeg', explanation: s.explanation }) });
    s.images.push(photo); s.pending = null;
    s.items.push({ t: 'photo', src: photo.tutor, label: 'Your piece' });
    if (s.explanation) s.items.push({ t: 'me', text: s.explanation });
    s.items.push({ t: 'fb', fb });
    s.lastFeedback = fb; s.details = null; s.chat = [];
  });
}
async function tutorRevise(s) {
  if (s.revisions >= MAX_REVISIONS) return;
  const file = await pickPhoto();
  if (!file) return;
  let photo;
  try { photo = await readPhoto(file); } catch (e) { toast(e.message); return; }
  const prior = s.images[s.images.length - 1];
  const ep = endpoints(s);
  await tutorCall(s, async () => {
    s.items.push({ t: 'photo', src: photo.tutor, label: `Revised version ${s.revisions + 1}` });
    try {
      const fb = await api(ep.revision, { body: Object.assign({}, ep.key, { priorImage: prior.b64, priorMediaType: 'image/jpeg', image: photo.b64, mediaType: 'image/jpeg' }) });
      s.images.push(photo); s.revisions += 1;
      s.items.push({ t: 'fb', fb, revision: true });
      s.lastFeedback = fb; s.details = null; s.chat = [];
    } catch (e) { s.items.pop(); throw e; }
  });
}
async function tutorDetail(s) {
  const ep = endpoints(s);
  const img = s.images[s.images.length - 1];
  await tutorCall(s, async () => {
    const r = await api(ep.detail, { body: Object.assign({}, ep.key, { image: img.b64, mediaType: 'image/jpeg', explanation: s.explanation, lastFeedback: s.lastFeedback }) });
    s.details = Array.isArray(r.details) ? r.details : [String(r.details)];
    s.items.push({ t: 'detail', details: s.details });
  });
}
function chatHistory(s, text) {
  const img = s.images[s.images.length - 1];
  const fb = s.lastFeedback;
  const seed = (s.kind === 'lesson' ? `Please give feedback on this piece for ${contextTitle(s)}.` : `Please give feedback on this piece for the Side Shoot "${contextTitle(s)}".`)
    + (s.explanation ? ` The student added this note about their submission: "${s.explanation}"` : '');
  let summary = `What's working: ${fb.praise}\nTry this: ${fb.fix}`;
  if (fb.encouragement) summary += `\n${fb.encouragement}`;
  if (s.details) summary += `\nMore detail: ${s.details.join(' ')}`;
  return [
    { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: img.b64 } }, { type: 'text', text: seed }] },
    { role: 'assistant', content: summary },
    ...s.chat.slice(-16),
    { role: 'user', content: text }
  ];
}
async function tutorChat(s, form) {
  const box = form.querySelector('textarea');
  const text = box.value.trim().slice(0, 1000);
  if (!text) return;
  const ep = endpoints(s);
  const messages = chatHistory(s, text);
  s.items.push({ t: 'me', text });
  box.value = '';
  await tutorCall(s, async () => {
    try {
      const r = await api(ep.chat, { body: Object.assign({}, ep.key, { messages }) });
      s.chat.push({ role: 'user', content: text }, { role: 'assistant', content: r.reply });
      s.items.push({ t: 'tutor', text: r.reply });
    } catch (e) { s.items.pop(); setTimeout(() => { const box2 = document.getElementById('tReply'); if (box2) box2.value = text; }, 0); throw e; }
  });
}
async function tutorPass(s) {
  await tutorCall(s, async () => {
    const before = rewards() ? rewards().level : null;
    const passed = await api('/api/lessons/mark-passed', { body: { lesson: s.slug } });
    if (!state.progress.includes(s.slug)) state.progress.push(s.slug);
    await loadMe();
    // the bridge: a finished course brings three months of Shop plus
    if (passed && passed.bridge) s.items.push({ t: 'html', html: `<div class="bubble tutor"><div class="fb"><span class="lab good">Three months of Shop plus, on us</span><span>You\u2019ve finished ${esc(passed.bridge.course)}. Ready to sell? Your own shop on the UAH website, the hotel collection and selling from your gallery walls are yours free ${new Date(passed.bridge.from) > new Date() ? 'for three months from ' + esc(fmtDate(passed.bridge.from)) : 'until ' + esc(fmtDate(passed.bridge.until))}. <a href="#/account" data-act="area" data-to="shop">Go to Shop plus</a></span></div></div>` });
    const r = rewards();
    if (r && r.active && before && r.level !== before) {
      s.items.push({ t: 'html', html: `<div class="bubble tutor"><div class="fb"><span class="lab good">You're now a ${esc(r.level)}</span><span>Finishing that course takes your framing discount at UAH to ${r.discount}% on your own artwork. Yours to keep while you're a member.</span></div><button class="btn outline small" data-act="framing">See your reward</button></div>` });
    }
    state.pathwayTier = null;
    const cur = lessonBySlug(s.slug);
    const course = cur && courseByKey(cur.tier);
    let nl;
    if (course) nl = courseLessons(course.key).find(l => l.number === cur.number + 1);
    else { const i = SEQUENCE.indexOf(s.slug); nl = SEQUENCE[i + 1] && lessonBySlug(SEQUENCE[i + 1]); }
    const lastWords = course ? `That was the last lesson of the ${esc(course.name)} course. Well done. Keep this one in your portfolio: it's your finished piece.` : 'That was the last lesson of the whole pathway. Well done.';
    if (s.slug === 'lesson6') {
      s.items.push({ t: 'html', html: rewardHtml() });
    } else {
      s.items.push({ t: 'html', html: `<div class="bubble tutor"><div class="fb"><span class="lab good">Lesson passed</span><span>You've engaged honestly with the feedback. That's what passing means here, not perfection.</span></div>
        ${nl ? `<a class="btn primary small" href="#/lesson/${nl.slug}">Next: ${esc(nl.title)}</a>` : `<span>${lastWords}</span>`}</div>` });
    }
  });
}
function rewardHtml() {
  return `<div class="bubble tutor" style="max-width:100%;width:100%">
    <div class="fb"><span class="lab good">Beginner complete</span><span>Six lessons done. As a thank-you, we'd love to turn this piece into a real UAH greetings card, free, posted to whoever you choose.</span></div>
    <form class="section" data-form="reward">
      <div class="field"><label for="rwName">Who's it for?</label><input id="rwName" name="recipient" autocomplete="name" required></div>
      <div class="field"><label for="rwAddr">Their address</label><textarea id="rwAddr" name="address" rows="2" autocomplete="street-address" required></textarea></div>
      <div class="field"><label for="rwPost">Postcode</label><input id="rwPost" name="postcode" autocomplete="postal-code" required></div>
      <div class="field"><label for="rwMsg">Message inside <span style="font-weight:400">(optional)</span></label><textarea id="rwMsg" name="message" rows="2"></textarea></div>
      <p class="small muted" role="alert" data-msg></p>
      <button class="btn primary block" type="submit">Send my card</button>
    </form></div>`;
}
async function submitReward(form) {
  const s = currentTutorSession(); if (!s) return;
  const msg = form.querySelector('[data-msg]');
  const body = { recipientName: form.recipient.value.trim(), address: form.address.value.trim(), postcode: form.postcode.value.trim(), message: form.message.value.trim() };
  if (!body.recipientName || !body.address || !body.postcode) { msg.textContent = "Please fill in who it's for and their full address."; return; }
  const img = s.images[s.images.length - 1];
  const btn = form.querySelector('button[type=submit]'); btn.disabled = true; btn.textContent = 'Sending…';
  try {
    await api('/api/claim-reward', { body: Object.assign(body, { image: img.b64, mediaType: 'image/jpeg' }) });
    const i = s.items.findIndex(it => it.t === 'html' && it.html.includes('data-form="reward"'));
    if (i >= 0) s.items[i] = { t: 'sys', text: "Claimed. We'll get your card in the post." };
    drawTutor(s, false);
  } catch (e) { msg.textContent = e.message; btn.disabled = false; btn.textContent = 'Send my card'; }
}

// ---------- saving to the portfolio ----------
function saveFromTutor(s) {
  const cl = s.kind === 'lesson' ? lessonBySlug(s.slug) : null;
  const course = cl && courseByKey(cl.tier);
  const last = course && cl.number === courseLessons(course.key).length;
  const run = () => openSaveSheet({
    images: s.images.slice(),
    title: last ? `${course.name} course: finished piece` : course ? `${course.name} ${cl.number}: ${cl.title}` : contextTitle(s),
    medium: course ? course.key : '',
    continues: cl && cl.continues ? cl.continues : null,
    sourceType: s.kind, sourceRef: s.slug,
    tutorNote: s.lastFeedback ? s.lastFeedback.praise : '',
    onSaved: (pieceId) => { s.saved = pieceId; if (currentTutorSession() === s) drawTutor(s, false); }
  });
  if (!loggedIn()) return askLogin('Log in to keep this piece in your portfolio. Your conversation stays here.', () => { go(route().path); setTimeout(run, 60); });
  run();
}
async function openSaveSheet(opts) {
  let pf = null;
  try { pf = await loadPortfolio(); } catch (e) { /* new piece still works */ }
  const pieces = pf ? pf.pieces : [];
  const n = opts.images.length;
  // A lesson that continues an earlier one (oil 3 paints over oil 2) suggests adding to that piece.
  const sug = opts.continues ? pieces.find(p => p.source && p.source.type === 'lesson' && p.source.ref === opts.continues) : null;
  const choices = sug ? [sug, ...pieces.filter(p => p !== sug)].slice(0, 6) : pieces.slice(0, 6);
  if (sug) { opts.title = sug.title; opts.medium = sug.medium || opts.medium; }
  const sheet = openSheet(`
    <div class="head"><h2>Keep it in your portfolio</h2><button class="icon-btn" data-act="close-sheet" aria-label="Close">${icon('close')}</button></div>
    <form class="section" data-form="save">
      <div style="display:flex;gap:12px;align-items:center">
        <img src="${opts.images[n - 1].thumb}" alt="" style="width:72px;height:72px;object-fit:cover;border-radius:8px">
        <span class="small muted">${n > 1 ? `Keeps all ${n} photos as versions, so you can see how it developed.` : 'Your photo is kept at full quality, with the tutor\'s note.'}</span>
      </div>
      <div class="field"><label for="svTitle">Title</label><input id="svTitle" name="title" maxlength="80" value="${esc(opts.title || '')}" required></div>
      <div class="field"><label for="svMedium">What did you use?</label>
        <select id="svMedium" name="medium"><option value="">Choose…</option>${MEDIUMS.map(([v, l]) => `<option value="${v}"${opts.medium === v ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
      ${pieces.length ? `<fieldset class="field" style="border:none;padding:0;margin:0"><legend class="lab" style="margin-bottom:6px">Where should it go?</legend>
        <div class="opt-list">
          <label class="opt"><input type="radio" name="target" value="new"${sug ? '' : ' checked'}><span>A new piece</span></label>
          ${choices.map(p => `<label class="opt"><input type="radio" name="target" value="${p.id}"${sug === p ? ' checked' : ''}>${p.image ? `<img src="${esc(p.image.thumb)}" alt="">` : ''}<span>New version of <b>${esc(p.title)}</b></span></label>`).join('')}
        </div>${sug ? `<p class="small muted" style="margin:6px 0 0">This lesson paints over your lesson ${esc(String(opts.continues).replace(/\D/g, ''))} piece, so it's added as its next version. Choose "A new piece" if you'd rather keep them apart.</p>` : ''}</fieldset>` : ''}
      <p class="small muted" role="alert" data-msg></p>
      <button class="btn primary block" type="submit">Keep it</button>
    </form>`, { label: 'Keep it in your portfolio' });
  sheet._save = opts;
}
async function submitSave(form) {
  const opts = form.closest('.sheet')._save;
  const msg = form.querySelector('[data-msg]');
  const title = form.title.value.trim();
  if (!title) { msg.textContent = 'Please give it a title.'; return; }
  const target = form.target ? (form.querySelector('input[name=target]:checked') || {}).value || 'new' : 'new';
  const btn = form.querySelector('button[type=submit]'); btn.disabled = true;
  const imgs = opts.images;
  try {
    let pieceId; let rest;
    if (target === 'new') {
      btn.textContent = imgs.length > 1 ? `Saving 1 of ${imgs.length}…` : 'Saving…';
      const r = await api('/api/portfolio/pieces', { body: { image: imgs[0].full, thumb: imgs[0].thumb, title, medium: form.medium.value || undefined, sourceType: opts.sourceType, sourceRef: opts.sourceRef, tutorNote: imgs.length === 1 ? opts.tutorNote : undefined } });
      pieceId = r.piece.id; rest = imgs.slice(1);
    } else { pieceId = Number(target); rest = imgs; }
    for (let i = 0; i < rest.length; i++) {
      btn.textContent = `Saving ${imgs.length - rest.length + i + 1} of ${imgs.length}…`;
      await api(`/api/portfolio/pieces/${pieceId}/versions`, { body: { image: rest[i].full, thumb: rest[i].thumb, tutorNote: i === rest.length - 1 ? opts.tutorNote : undefined } });
    }
    if (target !== 'new' && (form.medium.value || title)) {
      try { await api(`/api/portfolio/pieces/${pieceId}`, { method: 'PATCH', body: Object.assign({ title }, form.medium.value ? { medium: form.medium.value } : {}) }); } catch (e) { /* the photos are safe */ }
    }
    state.portfolio = null;
    loadMe();
    const s = document.getElementById('sheet'); if (s) { s._onClose = null; closeSheet(); }
    toast('Kept in your portfolio.');
    if (opts.onSaved) opts.onSaved(pieceId);
  } catch (e) {
    msg.innerHTML = esc(e.message) + (e.status === 402 ? ` <a href="#/plan">${joinLabel()}</a>` : '');
    btn.disabled = false; btn.textContent = 'Keep it';
  }
}
async function uploadPiece() {
  if (!loggedIn()) return askLogin('Log in to start your portfolio.', () => go('/portfolio'));
  const file = await pickPhoto(); if (!file) return;
  let photo; try { photo = await readPhoto(file); } catch (e) { toast(e.message); return; }
  openSaveSheet({ images: [photo], title: '', sourceType: 'upload', onSaved: (id) => go('/piece/' + id) });
}

// ---------- pricing guide ----------
const round5 = (n) => Math.max(5, Math.round(n / 5) * 5);
function priceRange(w, h, medium, stageKey) {
  const st = PRICE_GUIDE.stages.find(x => x.key === stageKey) || PRICE_GUIDE.stages[0];
  const f = PRICE_GUIDE.media[medium] || 1;
  const area = Math.max(0, w) * Math.max(0, h);
  return [round5(area * st.rate[0] * f), round5(area * st.rate[1] * f)];
}
const money = (n) => '£' + Math.round(n).toLocaleString('en-GB');
function saleLine(sale) {
  if (!sale) return '';
  if (sale.sold) return 'Sold';
  return [sale.original ? `Original ${money(sale.original)}` : '', sale.prints ? `Prints from ${money(sale.prints)}` : ''].filter(Boolean).join(' · ');
}
function printCost(size) {
  const c = (PRICE_GUIDE.prints.sizes.find(x => x[0] === size) || PRICE_GUIDE.prints.sizes[0])[1];
  return anyMember() ? c * (1 - PRICE_GUIDE.prints.memberDiscount) : c;
}
function printRange(size, stageKey, extras, edition) {
  const m = PRICE_GUIDE.prints.openMarkup[stageKey] || PRICE_GUIDE.prints.openMarkup.starting;
  // The selling price comes from the normal print price, so a member's discount adds to what
  // they keep rather than lowering what buyers pay.
  const list = (PRICE_GUIDE.prints.sizes.find(x => x[0] === size) || PRICE_GUIDE.prints.sizes[0])[1];
  const cost = printCost(size);
  let lo = list * m[0], hi = list * m[1];
  if (edition) { const e = (PRICE_GUIDE.prints.editions.find(x => x[0] === Number(edition)) || PRICE_GUIDE.prints.editions[0])[1]; lo *= e; hi *= e; }
  return [round5(lo + (extras || 0)), round5(hi + (extras || 0)), cost];
}
function printRows() {
  return PRICE_GUIDE.prints.sizes.map(([k]) => `<tr><th scope="row">${k}</th><td>${money(printCost(k))}</td>${PRICE_GUIDE.stages.map(st => { const [a, b] = printRange(k, st.key, 0, null); return `<td>${money(a)}–${Math.round(b)}</td>`; }).join('')}</tr>`).join('');
}
async function screenPricing(query, seq) {
  let piece = null;
  const pid = query && query.get('piece');
  if (pid && loggedIn()) { try { piece = (await api('/api/portfolio/pieces/' + pid)).piece; } catch (e) { piece = null; } }
  if (seq !== renderSeq) return;
  const ref = PRICE_GUIDE.reference;
  const medium = (piece && PRICE_GUIDE.media[piece.medium] !== undefined) ? piece.medium : 'watercolour';
  state.pricing = { w: '', h: '', medium, stage: state.pricing ? state.pricing.stage : 'starting', materials: '', frame: '' };
  const startKind = query && ['open', 'limited'].includes(query.get('kind')) ? query.get('kind') : 'original';
  const rows = MEDIUMS.filter(([k]) => k !== 'other').map(([k, label]) => `<tr><th scope="row">${esc(label)}</th>${PRICE_GUIDE.stages.map(st => { const [a, b] = priceRange(ref.w, ref.h, k, st.key); return `<td>${money(a)}–${Math.round(b).toLocaleString('en-GB')}</td>`; }).join('')}</tr>`).join('');
  mount(`<div class="topbar">${backBtn(piece ? '#/piece/' + piece.id : '#/studio', piece ? 'Back to the piece' : 'Back to Studio')}<span class="crumb">Selling</span></div>
    <div class="body">
      <div class="lesson-hero"><span class="eyebrow">A guide only</span><h1>Pricing your work</h1>
        <p class="muted">Most people's hardest question. This gives you a sensible place to start. Your own judgement, and what similar work sells for, always come first.</p></div>
      <section class="section" aria-labelledby="stT"><div class="section-head"><h2 id="stT">1. Find your stage</h2></div>
        <div class="list">${PRICE_GUIDE.stages.map(st => `<div class="row"><span class="grow"><span class="title">${esc(st.name)}</span><span class="sub">${esc(st.who)}</span></span></div>`).join('')}</div>
        <p class="small muted">Most Academy members start at <b>Starting out</b>. Move up when work sells steadily to people you don't know.</p></section>
      <section class="section" aria-labelledby="gT"><div class="section-head"><h2 id="gT">2. Guide prices</h2></div>
        <p class="small muted" style="margin:0">An original, unframed, ${esc(ref.name)}. Smaller work less, larger work more.</p>
        <div class="price-table"><table><thead><tr><th scope="col">Medium</th>${PRICE_GUIDE.stages.map(st => `<th scope="col">${esc(st.name)}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div>
      </section>
      <section class="section" aria-labelledby="gpT"><div class="section-head"><h2 id="gpT">Prints of your work</h2></div>
        <p class="small muted" style="margin:0">Giclée prints on smooth matte paper, printed at UAH. An <b>open edition</b> can be reprinted whenever you like. A <b>limited edition</b> is a fixed run, signed and numbered (12/50), so each print is worth more. The guide prices below are for open editions.</p>
        <div class="price-table"><table><thead><tr><th scope="col">Size</th><th scope="col">Print cost${anyMember() ? ' (you)' : ''}</th>${PRICE_GUIDE.stages.map(st => `<th scope="col">${esc(st.name)}</th>`).join('')}</tr></thead><tbody>${printRows()}</tbody></table></div>
        <p class="small muted" style="margin:0">Limited editions: about ${PRICE_GUIDE.prints.editions.map(([n, m], i) => i === 0 ? `${m}× the open edition price for a run of ${n}` : `${m}× for ${n}`).join(', ').replace(/, ([^,]*)$/, ' and $1')}.</p>
      </section>
      <section class="card pad section" aria-labelledby="cT"><h2 id="cT" style="font-size:19px;margin:0">3. Work out a price for your piece</h2>
        ${piece ? `<p class="small muted" style="margin:0">For <b>${esc(piece.title)}</b>. Measure the picture itself, not the frame.</p>` : '<p class="small muted" style="margin:0">Measure the picture itself, not the frame.</p>'}
        <form class="section" data-form="pricing" style="gap:12px">
          <div class="field"><label for="prK">What are you selling?</label><select id="prK" name="kind">
            ${[['original', 'The original'], ['open', 'Open edition print'], ['limited', 'Limited edition print']].map(([v, l]) => `<option value="${v}"${v === startKind ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
          <div class="field"><label for="prS">Your stage</label><select id="prS" name="stage">${PRICE_GUIDE.stages.map(st => `<option value="${st.key}"${st.key === state.pricing.stage ? ' selected' : ''}>${esc(st.name)}</option>`).join('')}</select></div>
          <div class="section" data-kind="print" hidden style="gap:12px">
            <div class="btn-row"><div class="field"><label for="prSize">Print size</label><select id="prSize" name="size">${PRICE_GUIDE.prints.sizes.map(([k, c]) => `<option value="${k}"${k === 'A3' ? ' selected' : ''}>${k}</option>`).join('')}</select></div>
              <div class="field" data-kind="limited" hidden><label for="prEd">Edition size</label><select id="prEd" name="edition">${PRICE_GUIDE.prints.editions.map(([n]) => `<option value="${n}"${n === 50 ? ' selected' : ''}>${n} prints</option>`).join('')}</select></div></div>
            <div class="field"><label for="prX">Other costs per print (£, optional)</label><input id="prX" name="extras" inputmode="decimal" placeholder="Mount, sleeve, postage"></div>
          </div>
          <div class="section" data-kind="original" style="gap:12px">
          <div class="btn-row"><div class="field"><label for="prW">Width (cm)</label><input id="prW" name="w" inputmode="decimal" placeholder="30"></div>
            <div class="field"><label for="prH">Height (cm)</label><input id="prH" name="h" inputmode="decimal" placeholder="42"></div></div>
          <div class="field"><label for="prM">Medium</label><select id="prM" name="medium">${MEDIUMS.map(([k, l]) => `<option value="${k}"${k === medium ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
          <div class="btn-row"><div class="field"><label for="prMat">Materials (£, optional)</label><input id="prMat" name="materials" inputmode="decimal" placeholder="0"></div>
            <div class="field"><label for="prF">Framing (£, if framed)</label><input id="prF" name="frame" inputmode="decimal" placeholder="0"></div></div>
          </div>
        </form>
        <div class="price-out" aria-live="polite" data-price-out><p class="small muted" style="margin:0">Enter the width and height to see a suggested range.</p></div>
      </section>
      <section class="card pad section set-price" aria-labelledby="spT"><h2 id="spT" style="font-size:19px;margin:0">4. Set your price${piece ? '' : ' and sell'}</h2>
        ${piece && piece.mine !== false ? `<p class="small muted" style="margin:0">Your decision, shown with <b>${esc(piece.title)}</b> in the community${piece.visibility === 'public' ? '' : ' once you share it'}. Leave a box empty if it isn't for sale that way.</p>
        <form class="section" data-form="sale" data-id="${piece.id}" style="gap:12px">
          <div class="btn-row"><div class="field"><label for="spO">Original (£)</label><input id="spO" name="original" inputmode="numeric" placeholder="e.g. 250" value="${piece.sale && piece.sale.original ? piece.sale.original : ''}"><button type="button" class="link-btn small" data-act="use-price" data-field="spO" data-from="original" hidden></button></div>
            <div class="field"><label for="spP">Prints from (£)</label><input id="spP" name="prints" inputmode="numeric" placeholder="e.g. 40" value="${piece.sale && piece.sale.prints ? piece.sale.prints : ''}"><button type="button" class="link-btn small" data-act="use-price" data-field="spP" data-from="prints" hidden></button></div></div>
          <div class="field"><label for="spU">Link to it on the UAH shop <span style="font-weight:400">(optional)</span></label>
            <input id="spU" name="shopUrl" type="url" inputmode="url" placeholder="https://ulverstonarthouse.co.uk/…" value="${esc((piece.sale && piece.sale.shopUrl) || '')}">
            <span class="small muted">Once it's listed, paste the page address here so buyers in the community can go straight to it.</span></div>
          <p class="small muted" role="alert" data-msg></p>
          <div class="btn-row"><button class="btn primary" type="submit">Save my price</button><a class="btn outline" href="${MARKETPLACE_URL}" target="_blank" rel="noopener">Sell now</a></div>
        </form>` : `<p class="small muted" style="margin:0">Ready to sell? List it on the UAH web shop. To show a price with a piece in the community, open the piece from <a href="#/portfolio">My work</a> and tap <b>Price it</b>.</p>
        <a class="btn primary block" href="${MARKETPLACE_URL}" target="_blank" rel="noopener">Sell now</a>`}
      </section>
      <section class="section" aria-labelledby="tT"><div class="section-head"><h2 id="tT">Good habits</h2></div>
        <ul class="habits">
          <li><b>Be consistent.</b> Work of the same size and medium should carry the same price. Buyers notice.</li>
          <li><b>Price for a gallery, too.</b> Galleries often take 40% to 50%. Set a price you'd be happy with after that, and never sell for less yourself than a gallery would.</li>
          <li><b>Framing is a separate cost.</b> Add what the frame cost you, rather than guessing.</li>
          <li><b>Raise prices gently.</b> When work sells steadily, put prices up by a modest step. Avoid lowering them: earlier buyers trust that the work holds its value.</li>
          <li><b>Prints sit well below originals.</b> They let more people own your work without undercutting it. A limited edition should stay limited: never reprint it once the run has sold.</li>
        </ul>
        <p class="small muted">These figures are a starting point, not a valuation. Local demand, your subject, the quality of the work and how you present it all matter more than any formula. Ask us in the shop if you'd like a second opinion.</p>
      </section>
    </div>`, { nav: 'studio', title: 'Pricing your work' });
  updatePrice(document.querySelector('form[data-form=pricing]'));
}
async function submitSale(form) {
  const msg = form.querySelector('[data-msg]');
  const btn = form.querySelector('button[type=submit]'); btn.disabled = true;
  try {
    const r = await api(`/api/community/mine/${form.dataset.id}/sale`, { body: { original: form.original.value, prints: form.prints.value, shopUrl: form.shopUrl.value } });
    msg.textContent = '';
    state.portfolio = null; state.community = null;
    if (state.piece && String(state.piece.id) === form.dataset.id) state.piece = null;
    toast(r.shopError ? r.shopError : r.shopResult === 'updated' ? `Saved, and the shop price is now ${money(r.sale.original)}.` : r.shopResult === 'withdrawn' ? 'Saved. With no price for the original, it was taken off the shop.' : r.sale ? `Saved: ${saleLine(r.sale)}` : 'Prices cleared.');
  } catch (e) { msg.textContent = e.message; }
  btn.disabled = false;
}
// The "Use £X" buttons sit beside the price boxes and take the calculator's latest middle figure.
function refreshUseButtons() {
  const out = document.querySelector('[data-price-out]');
  document.querySelectorAll('[data-act=use-price]').forEach(b => {
    const v = out && out.dataset[b.dataset.from];
    b.hidden = !v; if (v) { b.dataset.value = v; b.textContent = `Use ${money(Number(v))} from the guide`; }
  });
}
function updatePrice(form) {
  const num = (v) => { const n = parseFloat(String(v || '').replace(/[^0-9.]/g, '')); return isFinite(n) ? n : 0; };
  const out = document.querySelector('[data-price-out]'); if (!out) return;
  state.pricing = { ...state.pricing, stage: form.stage.value };
  const kind = form.kind.value;
  form.querySelectorAll('[data-kind]').forEach(el => { const k = el.dataset.kind; el.hidden = !(k === kind || (k === 'print' && kind !== 'original')); });
  // Shop plus: no commission, only the card fee at cost (about 1.5% + 20p); a Shop on its own: 7%
  const fee = shopPlus() ? 0.015 : 0.07, fixed = shopPlus() ? 0.2 : 0;
  const feeWords = shopPlus() ? 'the card fee (no commission with Shop plus)' : `${Math.round(fee * 100)}% commission`;
  const stageName = (PRICE_GUIDE.stages.find(x => x.key === form.stage.value) || {}).name || '';
  if (kind !== 'original') {
    const extras = num(form.extras.value);
    const ed = kind === 'limited' ? form.edition.value : null;
    const [lo, hi, cost] = printRange(form.size.value, form.stage.value, extras, ed);
    const mid = round5((lo + hi) / 2);
    const keep = mid * (1 - fee) - fixed - cost - extras;
    out.innerHTML = `<span class="eyebrow">Suggested price per print</span>
      <span class="big">${money(lo)} – ${money(hi)}</span>
      <span class="small muted">${esc(form.size.value)} ${kind === 'limited' ? `limited edition of ${esc(ed)}` : 'open edition'}, ${esc(stageName)}. Printing costs about ${money(cost)} a print at UAH${anyMember() ? ' with your 20% members\' discount' : ''}${extras ? `, plus ${money(extras)} of other costs` : ''}.</span>
      <span class="small muted">Sold at ${money(mid)} on the UAH marketplace, you'd keep about ${money(keep)} a print after ${feeWords} and printing${kind === 'limited' ? `, or about ${money(keep * Number(ed))} if the whole run sells` : ''}.</span>`;
    out.dataset.prints = mid; refreshUseButtons();
    return;
  }
  const w = num(form.w.value), h = num(form.h.value);
  if (!w || !h) { out.innerHTML = '<p class="small muted" style="margin:0">Enter the width and height to see a suggested range.</p>'; return; }
  const saleForm = document.querySelector('form[data-form=sale]');
  if (saleForm) state.lastSize = { piece: Number(saleForm.dataset.id), w, h };
  if (w > 500 || h > 500) { out.innerHTML = '<p class="small" style="margin:0;color:var(--rust)">That looks very large. Check the size is in centimetres.</p>'; return; }
  const extra = num(form.materials.value) + num(form.frame.value);
  const [a, b] = priceRange(w, h, form.medium.value, form.stage.value);
  const lo = round5(a + extra), hi = round5(b + extra), mid = round5((lo + hi) / 2);
  out.innerHTML = `<span class="eyebrow">Suggested range</span>
    <span class="big">${money(lo)} – ${money(hi)}</span>
    <span class="small muted">${Math.round(w)} × ${Math.round(h)} cm, ${esc((MEDIUMS.find(m => m[0] === form.medium.value) || [0, ''])[1].toLowerCase())}, ${esc((PRICE_GUIDE.stages.find(x => x.key === form.stage.value) || {}).name || '')}${extra ? `, including ${money(extra)} of materials and framing` : ''}.</span>
    <span class="small muted">Sold at ${money(mid)} on the UAH marketplace, you'd receive about ${money(mid * (1 - fee) - fixed)} after ${feeWords}.</span>`;
  out.dataset.original = mid; refreshUseButtons();
}
// ---------- portfolio: the home screen ----------
function featuredTheme() {
  const slug = state.christmas ? CHRISTMAS : WINTER_FEATURE;
  return themeBySlug(slug) || state.themes[0];
}
function makeRow() {
  const next = nextLesson();
  const t = featuredTheme();
  const open = MEDIUM_COURSES.filter(c => c.open);
  const card = (href, img, eyebrow, title, sub) => `<a class="make-card" href="${href}">
      ${img ? `<img src="${esc(img)}" alt="" loading="lazy">` : ''}
      <span class="eyebrow">${eyebrow}</span><span class="t">${esc(title)}</span><span class="s">${esc(sub)}</span></a>`;
  return `<section class="section" aria-labelledby="makeT">
    <div class="section-head"><h2 id="makeT">Make something new</h2></div>
    <div class="make-row">
      ${card(next ? '#/lesson/' + next.slug : '#/learn', 'img/welcome.webp', 'The Academy course', next ? (state.progress.length ? 'Carry on: ' : 'Start: ') + next.title : 'Every lesson passed', next ? lessonLine(next) : 'Revisit any lesson, any time')}
      ${t ? card('#/sideshoot/' + t.slug, t.image, 'Side-shoots', t.title, t.free ? 'Free to try, then a new one whenever you like' : 'One-off projects, whenever you like') : ''}
      <a class="make-card plain" href="#/learn?courses=1">
        <span class="make-ico" aria-hidden="true">${icon('pencil')}</span>
        <span class="eyebrow">Medium courses</span><span class="t">${open.length === MEDIUM_COURSES.length ? 'All five mediums' : esc(open.map(c => c.name).join(', '))}</span><span class="s">${esc(open.map(c => c.name.toLowerCase()).join(', ').replace(/, ([^,]*)$/, ' and $1').replace(/^./, m => m.toUpperCase()))}: six lessons each</span></a>
    </div>
  </section>`;
}
// ---------- portfolio ----------
async function screenPortfolio(query, seq) {
  if (!loggedIn()) {
    mount(`<header class="topbar titled"><h1>My portfolio</h1>${topChip()}</header>
      <div class="body"><div class="empty">${icon('grid').replace('<svg', '<svg style="width:40px;height:40px;color:var(--navy)"')}
        <h2>Everything you make, kept in one place</h2>
        <p>Save your pieces with every version and your tutor's notes. Private unless you choose to share.</p>
        <a class="btn primary" href="#/login">Log in or join</a><a class="link-btn" href="#/sideshoots">Or try a free side-shoot</a></div></div>`, { nav: 'portfolio', title: 'My work' });
    return;
  }
  if (!state.portfolio) loading('portfolio');
  const pf = await loadPortfolio();
  if (seq !== renderSeq) return;
  const pieces = pf.pieces; // newest first
  const anyPublic = pieces.some(p => p.visibility === 'public');
  const filter = state.filter && pf.collections.some(c => c.id === state.filter) ? state.filter : null;
  const shown = pieces.filter(p => !filter || p.collections.includes(filter)); // newest first
  const latest = pieces[0];
  const sourceLine = (p) => {
    if (p.source.type === 'lesson') { const l = lessonBySlug(p.source.ref); return l ? `Lesson ${l.number}, ${tierName(l.tier)}` : 'Lesson'; }
    if (p.source.type === 'sideshoot') { const t = themeBySlug(p.source.ref); return t ? t.title : 'Side-shoot'; }
    return 'Your upload';
  };
  const mediumName = (m) => (MEDIUMS.find(x => x[0] === m) || [0, ''])[1];
  const anySale = pieces.some(p => p.sale);
  const stages = [['Kept', pieces.length > 0], ['Shared', anyPublic], ['For sale', anySale], ['Featured', false], ['Shown', false]];
  const nextIdx = stages.findIndex(st => !st[1]);
  const nextLabel = nextIdx === 0 ? 'Next: keep a piece' : nextIdx === 1 ? 'Next: share a piece' : nextIdx === 2 ? 'Next: price a piece' : 'Next: a Gallery pick';
  const collThumb = (c) => { const p = pieces.find(x => x.collections.includes(c.id) && x.image); return p ? `<img class="im" src="${esc(p.image.thumb)}" alt="">` : `<span class="im">${icon('folder')}</span>`; };
  const free = !anyMember();
  let body;
  if (!pieces.length) {
    body = `<div class="empty">${icon('image').replace('<svg', '<svg style="width:40px;height:40px;color:var(--navy)"')}
      <h2>Your portfolio starts here</h2>
      <p>${area() === 'shop' ? 'Add photos of the work you want to sell. Price each piece once, then send it to your shop or offer it to hotels.' : 'Add a photo of something you\u2019ve already made, or make something new with the Academy below. Everything you keep lands here, with every version.'}</p>
      <button class="btn primary" data-act="upload">${icon('plus')}Add work</button></div>
      ${area() === 'shop' ? '' : makeRow()}`;
  } else {
    body = `
      <div class="btn-row home-acts"><button class="btn primary" data-act="upload">${icon('plus')}Add work</button>${area() === 'shop' ? '<a class="btn outline" href="#/pricing">' + icon('tag') + 'Price a piece</a>' : ''}<a class="btn outline" href="#/learn" ${area() === 'shop' ? 'hidden ' : ''}aria-label="Create something new with the Academy">${icon('learn')}Create new</a></div>
      <section class="section" aria-labelledby="allT">
        <div class="section-head"><h2 id="allT">${filter ? esc((pf.collections.find(c => c.id === filter) || {}).name || 'Collection') : 'Your work'}</h2>
          ${filter ? '<button class="link-btn" data-act="filter" data-id="">Show all</button>' : '<span class="small muted">Newest first · tap to open</span>'}</div>
        <div class="thumbs">${shown.map(p => `<a href="#/piece/${p.id}" aria-label="${esc(p.title)}">${p.image ? `<img src="${esc(p.image.thumb)}" alt="" loading="lazy">` : ''}${p.visibility === 'public' ? '<span class="dot-shared" aria-hidden="true"></span>' : ''}</a>`).join('')}</div>
      </section>
      ${area() === 'shop' ? '' : makeRow()}
      <section class="dark-card" aria-label="Your journey" style="gap:12px">
        <div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px"><span class="eyebrow">Your journey</span><span class="s" style="font-size:12.5px">${esc(nextLabel)}</span></div>
        <div class="journey">${stages.map(([label, on], i) => `<div><span class="dot${on ? ' on' : i === nextIdx ? ' next' : ''}">${on ? icon('check') : ''}</span><span class="${on ? '' : i === nextIdx ? 'now' : 'off'}">${label}</span></div>`).join('')}</div>
      </section>
      <section class="section" aria-labelledby="collT">
        <div class="section-head"><h2 id="collT">Collections</h2><button class="link-btn" data-act="new-collection">New collection</button></div>
        ${pf.collections.length ? `<div class="col-grid">${pf.collections.map(c => `<button class="col" data-act="filter" data-id="${c.id}" aria-pressed="${filter === c.id}">${collThumb(c)}<b>${esc(c.name)}</b><span>${plural(c.count, 'piece')}</span></button>`).join('')}</div>`
          : '<p class="small muted">Group pieces however you like: by subject, by season, by medium. Open a piece to add it to one.</p>'}
      </section>
`;
  }
  const mediums = pf.stats.mediums;
  mount(`<header class="topbar titled"><h1>My work</h1>${topChip()}</header>
    <div class="body">
      ${areaSwitch()}
      ${pieces.length ? `<p class="small muted" style="margin-top:-8px">${plural(pieces.length, 'piece')}${mediums ? ` in ${plural(mediums, 'medium')}` : ''}${pf.stats.since ? ` · since ${fmtDate(pf.stats.since, { month: 'long', year: 'numeric' })}` : ''}</p>` : ''}
      ${pf.storageReady === false ? `<div class="note">${icon('info')}<span><b>Picture storage isn't connected yet.</b> Saving will work once it's set up on the server.</span></div>` : ''}
      ${free ? `<div class="note">${icon('info')}<span>Without ${betaOn() ? 'joining the beta' : 'a membership'} you can keep ${pf.limits.freePieces} pieces (${Math.min(pieces.length, pf.limits.freePieces)} used). <a href="#/plan">${betaOn() ? 'Join the free beta' : 'Join'} to keep everything.</a></span></div>` : ''}
      ${body}
    </div>`, { nav: 'portfolio', title: 'My work' });
}

// ---------- piece ----------
async function screenPiece(id, query, seq) {
  if (!loggedIn()) return go('/portfolio');
  if (!state.piece || state.piece.id !== Number(id)) loading('portfolio');
  const [r, pf] = await Promise.all([api('/api/portfolio/pieces/' + id), loadPortfolio().catch(() => null)]);
  if (seq !== renderSeq) return;
  const p = r.piece;
  const keep = state.piece && state.piece.id === p.id ? state.piece.sel : p.versions.length - 1;
  state.piece = { id: p.id, data: p, sel: Math.min(keep, p.versions.length - 1) };
  drawPiece(pf);
  drawMyCommunity(p);
  drawPrintFile(p);
  loadBuyerDetails(p);
}
function drawPiece(pf) {
  const p = state.piece.data; const sel = state.piece.sel;
  const v = p.versions[sel];
  const mediumName = (MEDIUMS.find(x => x[0] === p.medium) || [0, ''])[1];
  let source = 'Your upload';
  if (p.source.type === 'lesson') { const l = lessonBySlug(p.source.ref); source = l ? `Lesson ${l.number}: ${l.title}` : 'Lesson'; }
  if (p.source.type === 'sideshoot') { const t = themeBySlug(p.source.ref); source = t ? `Side-shoot: ${t.title}` : 'Side-shoot'; }
  const cols = (pf && pf.collections) || [];
  mount(`<div class="topbar">${backBtn('#/portfolio', 'Back to my portfolio')}<span class="crumb">${esc(mediumName || 'Piece')}</span>
      <button class="icon-btn" data-act="piece-more" aria-label="More options">${icon('more')}</button></div>
    <div class="body">
      ${v ? `<img class="piece-img" src="${esc(v.full)}" alt="${esc(p.title)}${p.versions.length > 1 ? `, version ${sel + 1} of ${p.versions.length}` : ''}">` : ''}
      <div class="lesson-hero"><h1>${esc(p.title)}</h1>
        <span class="small muted">${esc([mediumName, source, fmtDate(p.createdAt)].filter(Boolean).join(' · '))}</span></div>
      ${v ? `<a class="expert-cta" href="#/expert/${p.id}">${EXPERT_ICON}<span class="grow"><b>Ask Umber, THE Art Expert</b><span>Honest, experienced feedback on this piece, at any stage</span></span>${icon('chev').replace('<svg', '<svg style="width:18px;height:18px;flex-shrink:0"')}</a>` : ''}
      ${p.versions.length > 1 || p.tutorNote ? `<section class="card pad section" aria-label="How it developed">
        <span class="eyebrow">${p.versions.length > 1 ? 'How it developed' : 'From your tutor'}</span>
        ${p.versions.length > 1 ? `<div class="versions">${p.versions.map((x, i) => `<button data-act="version" data-i="${i}" aria-pressed="${i === sel}" aria-label="Version ${i + 1}"><img src="${esc(x.thumb)}" alt=""></button>`).join('')}
          <span class="small muted" style="flex-shrink:0">${plural(p.versions.length, 'version')}</span></div>` : ''}
        ${p.tutorNote ? `<p class="quote">“${esc(p.tutorNote)}”</p>` : ''}
      </section>` : ''}
      <div class="note brass" data-buy-nudge hidden></div>
      <section class="list" aria-label="Sharing">
        <div class="toggle-row"><span style="display:flex;flex-direction:column"><b style="font-size:15px">Share in the community</b>
          <span class="small muted" data-community>${p.visibility === 'public' ? 'Shared.' : 'Other members can see it and react, and anyone with its link can view it.'}</span></span>
          <label class="switch"><input type="checkbox" data-change="visibility" ${p.visibility === 'public' ? 'checked' : ''} aria-label="Share in the community"><span></span></label></div>
        <div class="toggle-row" data-comments-row hidden><span style="display:flex;flex-direction:column"><b style="font-size:15px">Invite comments and critique</b>
          <span class="small muted" data-comments-sub>For the brave: other members can write what they think. You can delete any comment.</span></span>
          <label class="switch"><input type="checkbox" data-change="comments" aria-label="Invite comments and critique"><span></span></label></div>
      </section>
      <section class="card pad section sell" aria-labelledby="sellT">
        <h2 id="sellT" style="font-size:19px;margin:0">${icon('tag').replace('<svg', '<svg style="width:20px;height:20px;color:var(--oxblood);vertical-align:-3px;margin-right:6px"')}Sell this piece</h2>
        ${p.sale && (p.sale.original || p.sale.prints) ? `<p style="margin:0;font-weight:600">${esc(saleLine({ original: p.sale.original, prints: p.sale.prints }))}${p.sale.shopUrl && !(p.sale.shop && p.sale.shop.status === 'listed') ? ` · <a href="${esc(p.sale.shopUrl)}" target="_blank" rel="noopener">On the UAH shop</a>` : ''}</p>` : ''}
        <div data-shop-row></div>
        <p class="small muted" style="margin:0">${p.sale ? 'Shown with this piece in the community when it\'s shared.' : 'Not sure what to ask? Start with the pricing guide, then list it on the UAH web shop'}${!p.sale && shopPlus() ? ', with no commission on Shop plus' : ''}${p.sale ? '' : '.'}</p>
        <div class="btn-row">
          <a class="btn primary small" href="#/pricing?piece=${p.id}">${icon('tag')}${p.sale ? 'Change price' : 'Price it'}</a>
          <a class="btn outline small" href="${MARKETPLACE_URL}" target="_blank" rel="noopener">Sell now</a>
        </div>
        <p class="small muted" style="margin:0">Selling prints too? ${anyMember() ? 'Members get 20% off giclée printing of their own work, from A4 to A0.' : 'UAH prints fine art giclées from A4 to A0.'} <a href="#/pricing?piece=${p.id}&kind=open">Price prints of it</a>.</p>
      <div data-print-file></div>
      </section>
      <section class="card pad section buyers" aria-labelledby="buyT">
        <h2 id="buyT" style="font-size:19px;margin:0">Details for buyers</h2>
        <p class="small muted" style="margin:0">How this piece is described on the UAH shop and in the hospitality catalogue. Worked out from the photo; you can change any of it.</p>
        <div data-buyer-details><p class="small muted" style="margin:0">Reading the photo…</p></div>
        <div data-catalogue-row></div>
      </section>
      <section class="section" aria-labelledby="pcT">
        <div class="section-head"><h2 id="pcT" style="font-size:17px">Collections</h2><button class="link-btn" data-act="new-collection" data-piece="${p.id}">New collection</button></div>
        ${cols.length ? `<div class="coll-chips">${cols.map(c => `<button data-act="toggle-collection" data-id="${c.id}" aria-pressed="${p.collections.includes(c.id)}">${esc(c.name)}</button>`).join('')}</div>` : '<p class="small muted">No collections yet.</p>'}
      </section>
      <section class="section" aria-label="Take it further">
        <span class="eyebrow">Take it further</span>
        <div class="btn-row">
          <button class="btn outline small" data-act="add-version">${icon('camera')}New photo</button>
          ${v ? `<a class="btn outline small" href="${esc(v.full)}" download="${esc(p.title.replace(/[^\w\- ]+/g, '').trim() || 'piece')}.jpg">${icon('download')}Download</a>` : ''}
        </div>
        <button class="row card" data-act="framing" data-piece="${p.id}" style="border:1px solid var(--line);border-radius:12px">${icon('image').replace('<svg', '<svg style="width:22px;height:22px;color:var(--navy)"')}<span class="grow"><span class="title">Frame it at UAH</span><span class="sub">${rewards() && rewards().active ? `${rewards().discount}% off framing your own artwork` : 'Members get 10% off framing their own artwork'}</span></span>${icon('chev', 'chev')}</button>
        <a class="row card" href="/card-studio.html?piece=${p.id}" style="border:1px solid var(--line);border-radius:12px">${icon('card').replace('<svg', '<svg style="width:22px;height:22px;color:var(--navy)"')}<span class="grow"><span class="title">Make it into cards</span><span class="sub">Design a card in the Card Studio and order a printed pack</span></span>${icon('chev', 'chev')}</a>
      </section>
    </div>`, { nav: 'portfolio', title: p.title });
}
function pieceMore() {
  const p = state.piece.data;
  openSheet(`<div class="head"><h2>${esc(p.title)}</h2><button class="icon-btn" data-act="close-sheet" aria-label="Close">${icon('close')}</button></div>
    <div class="list">
      <button class="row" data-act="edit-piece"><span class="grow"><span class="title">Edit title and medium</span></span>${icon('chev', 'chev')}</button>
      <button class="row" data-act="add-version"><span class="grow"><span class="title">Add a new photo</span><span class="sub">Keeps the earlier ones as versions</span></span>${icon('chev', 'chev')}</button>
      <button class="row danger" data-act="delete-piece">Delete this piece</button>
    </div>`, { label: 'Piece options' });
}
function editPiece() {
  const p = state.piece.data;
  openSheet(`<div class="head"><h2>Edit details</h2><button class="icon-btn" data-act="close-sheet" aria-label="Close">${icon('close')}</button></div>
    <form class="section" data-form="edit-piece">
      <div class="field"><label for="epTitle">Title</label><input id="epTitle" name="title" maxlength="80" value="${esc(p.title)}" required></div>
      <div class="field"><label for="epMedium">What did you use?</label><select id="epMedium" name="medium"><option value="">Not set</option>${MEDIUMS.map(([v, l]) => `<option value="${v}"${p.medium === v ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
      <p class="small muted" role="alert" data-msg></p>
      <button class="btn primary block" type="submit">Save</button>
    </form>`, { label: 'Edit details' });
}
async function submitEditPiece(form) {
  const msg = form.querySelector('[data-msg]');
  try {
    await api('/api/portfolio/pieces/' + state.piece.id, { method: 'PATCH', body: { title: form.title.value.trim() || 'Untitled', medium: form.medium.value || null } });
    state.portfolio = null; closeSheet(); toast('Saved.'); render();
  } catch (e) { msg.textContent = e.message; }
}
function deletePiece() {
  openSheet(`<div class="head"><h2>Delete this piece?</h2><button class="icon-btn" data-act="close-sheet" aria-label="Close">${icon('close')}</button></div>
    <p>Every version of “${esc(state.piece.data.title)}” will be removed from your portfolio. This can't be undone.</p>
    <div class="btn-row"><button class="btn outline" data-act="close-sheet">Keep it</button><button class="btn primary" style="background:var(--rust)" data-act="confirm-delete-piece">Delete</button></div>`, { label: 'Delete this piece' });
}
async function addVersion() {
  closeSheet();
  const file = await pickPhoto(); if (!file) return;
  let photo; try { photo = await readPhoto(file); } catch (e) { toast(e.message); return; }
  toast('Saving the new photo…');
  try {
    const r = await api(`/api/portfolio/pieces/${state.piece.id}/versions`, { body: { image: photo.full, thumb: photo.thumb } });
    state.portfolio = null; state.piece.sel = r.piece.versions.length - 1; toast('New version saved.'); render();
  } catch (e) { toast(e.message); }
}
function newCollection(pieceId) {
  openSheet(`<div class="head"><h2>New collection</h2><button class="icon-btn" data-act="close-sheet" aria-label="Close">${icon('close')}</button></div>
    <form class="section" data-form="new-collection" data-piece="${pieceId || ''}">
      <div class="field"><label for="ncName">Name</label><input id="ncName" name="name" maxlength="40" placeholder="e.g. Still life" required></div>
      <p class="small muted" role="alert" data-msg></p>
      <button class="btn primary block" type="submit">Create</button>
    </form>`, { label: 'New collection' });
}
async function submitNewCollection(form) {
  const msg = form.querySelector('[data-msg]');
  const name = form.name.value.trim();
  if (!name) { msg.textContent = 'Give the collection a name.'; return; }
  try {
    const r = await api('/api/portfolio/collections', { body: { name } });
    const pid = form.dataset.piece;
    if (pid && r.collection) await api(`/api/portfolio/collections/${r.collection.id}/pieces/${pid}`, { method: 'PUT', body: {} });
    state.portfolio = null; closeSheet(); toast('Collection created.'); render();
  } catch (e) { msg.textContent = e.message; }
}

// ---------- plan ----------
function screenBeta() {
  const b = betaInfo();
  const full = b.left <= 0;
  let action;
  if (loggedIn() && b.member) action = `<a class="btn primary block" href="#/learn">You're in. Start learning</a>`;
  else if (loggedIn() && b.waitlisted) action = `<div class="note">${icon('info')}<span><b>You're number ${b.position} on the waiting list.</b> We'll be in touch if a place opens.</span></div>`;
  else action = `<button class="btn primary block" data-act="join-beta">${full ? 'Join the waiting list' : 'Join the free beta'}</button>
    <p class="small muted" style="text-align:center">${loggedIn() ? 'No card, nothing to pay.' : "No card, nothing to pay. You'll make an account with just your email."}</p>`;
  mount(`<div class="topbar" style="justify-content:flex-end"><a class="icon-btn" href="#/learn" aria-label="Close">${icon('close')}</a></div>
    <div class="body" style="max-width:560px">
      <div class="section" style="gap:8px"><span class="eyebrow" style="color:var(--oxblood)">Free beta · ${b.places} places</span>
        <h1 style="font-weight:400;font-size:30px;line-height:1.1;letter-spacing:-0.02em">${full ? 'The free beta is full' : `Be one of the first ${b.places}`}</h1>
        <p class="muted">Help us shape UAH Academy. Beta members get everything, free, until ${esc(betaUntil())}.</p></div>
      <div class="card pad section" aria-label="Places left">
        <div style="display:flex;justify-content:space-between;align-items:baseline"><b style="font-family:var(--serif);font-size:26px">${b.left}</b><span class="small muted">of ${b.places} places left</span></div>
        <div class="progress" style="background:var(--line-soft)" role="img" aria-label="${b.places - b.left} of ${b.places} places taken"><span style="width:${Math.round(100 * (b.places - b.left) / b.places)}%"></span></div>
      </div>
      <ul class="ticks">
        <li>${icon('check')}<span><b>Every lesson</b>, Beginner to Advanced</span></li>
        <li>${icon('check')}<span><b>Every side-shoot</b>, with new ones as they're added</span></li>
        <li>${icon('check')}<span><b>10 tutor conversations</b> every month</span></li>
        <li>${icon('check')}<span><b>Your portfolio</b>: keep every piece and every version</span></li>
        <li>${icon('check')}<span><b>10% off framing</b> your own artwork at UAH, rising to 20% through courses, sales or hotels</span></li>
        <li>${icon('check')}<span><b>A founder price</b> when we launch: your first year for £${b.founderYearly} instead of £25</span></li>
      </ul>
      <div class="note">${icon('chat')}<span><b>In return, we'll ask what you think</b> now and then. Honest is best: it's how we'll make it better.</span></div>
      <details class="card pad" style="gap:6px"><summary style="cursor:pointer;font-weight:600">Why £2.50 a month?</summary><p class="small" style="margin:8px 0 0;color:var(--ink-soft)">We've kept membership as close to cost as we can. It covers what it takes to run the app: hosting, the AI behind your tutor, the Art Expert and the curator, and the ongoing work to grow and improve it. UAH earns its living the way a gallery always has, from framing, printing, and a small commission when your work sells. Your success is our success.</p></details>
      <div class="section">${action}</div>
    </div>`, { title: 'Join the free beta' });
}
async function joinBeta(btn) {
  if (!loggedIn()) return askLogin('Make your account or log in with your email. Then you\'re straight in.', () => { go('/plan'); setTimeout(() => joinBeta(), 300); });
  if (btn) { btn.disabled = true; btn.textContent = 'Joining…'; }
  try {
    const r = await api('/api/beta/join', { body: {} });
    await loadMe();
    if (r.member) { toast('Welcome to the beta.'); go(HOME); }
    else { toast(`You're on the waiting list, number ${r.position}.`); render(); }
  } catch (e) { toast(e.message); if (btn) { btn.disabled = false; btn.textContent = 'Join the free beta'; } }
}
function screenPlan() {
  if (betaOn() && !(loggedIn() && state.me.isAdmin)) return screenBeta();
  if (member()) return go('/account');
  const prices = (state.me && state.me.plan && state.me.plan.prices) || { monthly: 2.5, yearly: 25 };
  const choice = store.get('plan-choice') || 'yearly';
  mount(`<div class="topbar" style="justify-content:flex-end"><a class="icon-btn" href="#/learn" aria-label="Close">${icon('close')}</a></div>
    <div class="body" style="max-width:560px">
      <div class="section" style="gap:8px">${state.portfolio && state.portfolio.pieces.length ? '<span class="eyebrow" style="color:var(--green)">Your work is safe in your portfolio</span>' : ''}
        <h1 style="font-weight:400;font-size:30px;line-height:1.1;letter-spacing:-0.02em">Keep going with the whole Academy</h1></div>
      <ul class="ticks">
        <li>${icon('check')}<span><b>The Academy pathway</b>: all ${SEQUENCE.length} lessons, Beginner to Advanced</span></li>
        <li>${icon('check')}<span><b>Every side-shoot</b>, with new ones as they're added</span></li>
        <li>${icon('check')}<span><b>10 tutor conversations</b> every month, and 10 more for £2 whenever you need them</span></li>
        <li>${icon('check')}<span><b>Your portfolio</b>: keep every piece and every version</span></li>
        <li>${icon('check')}<span><b>New medium courses</b> as they arrive, at no extra cost</span></li>
        <li>${icon('check')}<span><b>10% off framing</b> your own artwork at UAH, rising to 20% as you finish courses</span></li>
      </ul>
      <div class="note">${icon('shield')}<span><b>Your portfolio is always yours.</b> If you stop, your work stays here to view and download.</span></div>
      <details class="card pad" style="gap:6px"><summary style="cursor:pointer;font-weight:600">Why £2.50 a month?</summary><p class="small" style="margin:8px 0 0;color:var(--ink-soft)">We've kept membership as close to cost as we can. It covers what it takes to run the app: hosting, the AI behind your tutor, the Art Expert and the curator, and the ongoing work to grow and improve it. UAH earns its living the way a gallery always has, from framing, printing, and a small commission when your work sells. Your success is our success.</p></details>
      <form class="section" data-form="plan">
        <fieldset style="border:none;padding:0;margin:0;display:flex;flex-direction:column;gap:8px"><legend class="sr">Choose how to pay</legend>
          <label class="plan-opt"><input type="radio" name="plan" value="yearly"${choice === 'yearly' ? ' checked' : ''}><span class="grow"><b>A whole year</b><span>2 months free · cancel any time</span></span><span class="price">£${prices.yearly}</span></label>
          <label class="plan-opt"><input type="radio" name="plan" value="monthly"${choice === 'monthly' ? ' checked' : ''}><span class="grow"><b>Monthly</b><span>Cancel any time</span></span><span class="price">£${prices.monthly.toFixed(2)}</span></label>
        </fieldset>
        <p class="small muted" role="alert" data-msg></p>
        <button class="btn primary block" type="submit">Continue to payment</button>
        <p class="small muted" style="text-align:center">Payment is handled securely by Stripe.</p>
      </form>
    </div>`, { title: 'Join the Academy' });
}
// Shop plus: selling, as a subscription of its own (the Academy is separate)
function screenShopPlus() {
  if (betaOn() && !(loggedIn() && state.me.isAdmin)) return screenBeta();
  const spx = (state.me && state.me.shopPlus) || {};
  if (loggedIn() && (state.me.isAdmin || spx.paid)) return go('/account');
  const bridge = spx.bridge && spx.bridge.on ? spx.bridge : null;
  const prices = spx.prices || { monthly: 2.5, yearly: 25 };
  const choice = store.get('shop-plan-choice') || 'monthly';
  mount(`<div class="topbar" style="justify-content:flex-end"><a class="icon-btn" href="#/account" aria-label="Close">${icon('close')}</a></div>
    <div class="body" style="max-width:560px">
      <div class="section" style="gap:8px"><span class="eyebrow">Sell with Ulverston Art House</span>
        <h1 style="font-weight:400;font-size:30px;line-height:1.1;letter-spacing:-0.02em">Shop plus</h1>
        <p class="muted">Your own shop on the UAH website, and everything that helps it sell. Separate from the Academy: you don\u2019t need lessons to have it.</p>
        ${bridge ? `<div class="note">${icon('check')}<span><b>You have Shop plus free until ${esc(fmtDate(bridge.until))}</b>, for finishing ${esc(bridge.course)}. To carry on after that, choose a plan below: nothing is charged before your free months end.</span></div>` : ''}</div>
      <ul class="ticks">
        <li>${icon('check')}<span><b>Your shop, opened in one tap</b>: price a piece once and send it. We check it and put it live</span></li>
        <li>${icon('check')}<span><b>0% commission</b> on shop sales, instead of 7%: you only pay the card fee, at cost</span></li>
        <li>${icon('check')}<span><b>The hotel collection</b>: offer work to hotels, and rise from First Walls to Landmark</span></li>
        <li>${icon('check')}<span><b>Sell from your gallery walls</b>, with prices on the labels and red dots</span></li>
        <li>${icon('check')}<span><b>The pricing guide and the Art Expert</b>, with 10 conversations a month</span></li>
        <li>${icon('check')}<span><b>10% off framing</b> your own artwork, rising to 20% through sales and hotels, and 20% off gicl\u00e9e prints</span></li>
      </ul>
      <form class="section" data-form="shop-plan">
        <fieldset style="border:none;padding:0;margin:0;display:flex;flex-direction:column;gap:8px"><legend class="sr">Choose how to pay</legend>
          <label class="plan-opt"><input type="radio" name="plan" value="monthly"${choice === 'monthly' ? ' checked' : ''}><span class="grow"><b>Monthly</b><span>Cancel any time</span></span><span class="price">\u00a3${prices.monthly.toFixed(2)}</span></label>
          <label class="plan-opt"><input type="radio" name="plan" value="yearly"${choice === 'yearly' ? ' checked' : ''}><span class="grow"><b>A whole year</b><span>2 months free \u00b7 cancel any time</span></span><span class="price">\u00a3${prices.yearly}</span></label>
        </fieldset>
        <p class="small muted" role="alert" data-msg></p>
        <button class="btn primary block" type="submit">Continue to payment</button>
        <p class="small muted" style="text-align:center">Payment is handled securely by Stripe. ${member() ? 'Your Academy membership carries on as it is.' : 'Learning as well? The Academy is a separate \u00a32.50 a month.'}</p>
      </form>
    </div>`, { title: 'Shop plus' });
}
async function submitShopPlan(form) {
  const plan = (form.querySelector('input[name=plan]:checked') || {}).value || 'monthly';
  store.set('shop-plan-choice', plan);
  if (!loggedIn()) return askLogin('Log in or make your account first. It only takes your email.', () => go('/shop-plus'));
  const btn = form.querySelector('button[type=submit]'); btn.disabled = true; btn.textContent = 'Opening payment\u2026';
  try {
    const r = await api('/api/create-checkout-session', { body: { product: 'shop:' + plan, from: 'app' } });
    location.href = r.url;
  } catch (e) { form.querySelector('[data-msg]').textContent = e.message; btn.disabled = false; btn.textContent = 'Continue to payment'; }
}
async function submitPlan(form) {
  const plan = (form.querySelector('input[name=plan]:checked') || {}).value || 'yearly';
  store.set('plan-choice', plan);
  if (!loggedIn()) return askLogin('Log in or make your account first. It only takes your email.', () => go('/plan'));
  const btn = form.querySelector('button[type=submit]'); btn.disabled = true; btn.textContent = 'Opening payment…';
  try {
    const r = await api('/api/create-checkout-session', { body: { product: 'plan:' + plan, from: 'app' } });
    location.href = r.url;
  } catch (e) { form.querySelector('[data-msg]').textContent = e.message; btn.disabled = false; btn.textContent = 'Continue to payment'; }
}

// ---------- account ----------
async function screenAccount(query, seq) {
  if (!loggedIn()) return go('/login');
  const checkout = query.get('checkout');
  if (checkout) {
    history.replaceState(null, '', '#/account');
    if (checkout === 'success') {
      toast('Thank you. Setting up your plan…');
      for (let i = 0; i < 6 && !anyMember(); i++) { await new Promise(r => setTimeout(r, i ? 2000 : 300)); await loadMe(); }
      toast(anyMember() ? 'Thank you. You\u2019re all set.' : "Payment received. Your plan will appear in a moment.");
    } else toast('Payment cancelled. Nothing was charged.');
    if (seq !== renderSeq) return;
  }
  let hotelAsks = 0, shopMe = null;
  if (!checkout) { try { const [, hr, sm] = await Promise.all([loadMe(), api('/api/hotel-requests'), api('/api/shop/me').catch(() => null)]); hotelAsks = hr.requests.filter(i => i.status === 'asked').length; shopMe = sm; } catch (e) {} if (seq !== renderSeq) return; }
  const me = state.me;
  const a = me.allowance || { left: 0, limit: 10, refreshesOn: null };
  const credits = me.conversationCredits || 0;
  let planRow;
  const b = betaInfo();
  if (me.isAdmin) planRow = `<div class="row"><span class="grow"><span class="title">Admin access</span><span class="sub">Everything is open on this account</span></span></div>`
    + (b && b.open ? `<button class="row" data-act="beta-admin"><span class="grow"><span class="title">Free beta: ${b.places - b.left} of ${b.places} places taken</span><span class="sub">${b.waiting ? plural(b.waiting, 'person', 'people') + ' waiting · ' : ''}See who's joined</span></span>${icon('chev', 'chev')}</button>` : '');
  else if (b && b.open && b.member && !(me.plan && ['active', 'trialing', 'past_due'].includes(me.plan.status))) {
    planRow = `<div class="row"><span class="grow"><span class="title">Free beta member</span><span class="sub">Everything included until ${esc(betaUntil())}</span></span></div>`;
  }
  else if (b && b.open && !member()) {
    planRow = b.waitlisted
      ? `<div class="row"><span class="grow"><span class="title">On the beta waiting list</span><span class="sub">Number ${b.position} in the queue</span></span></div>`
      : `<div class="row"><span class="grow"><span class="title">Not in the beta yet</span><span class="sub">${b.left > 0 ? plural(b.left, 'free place') + ' left' : 'The beta is full: join the waiting list'}</span></span><a class="link-btn" href="#/plan">Join</a></div>`;
  }
  else if (member() && me.plan && me.plan.active) {
    const p = me.plan;
    const when = p.renewsOn ? fmtDate(p.renewsOn) : '';
    planRow = `<div class="row"><span class="grow"><span class="title">UAH Academy, ${p.interval === 'yearly' ? 'yearly' : 'monthly'}</span>
      <span class="sub">${p.cancelling ? `Ends on ${when}` : when ? `Renews on ${when}` : 'Active'}${p.status === 'past_due' ? ' · payment needs attention' : ''}</span></span>
      <button class="link-btn" data-act="billing">Manage</button></div>`;
  } else planRow = `<div class="row"><span class="grow"><span class="title">The Academy: not joined</span><span class="sub">For learning, \u00a32.50 a month</span></span><a class="link-btn" href="#/plan">Join</a></div>`;
  // Shop plus: a separate subscription, shown on its own row
  const sp = me.shopPlus || {};
  const br = sp.bridge;
  if (br && !sp.paid && !me.isAdmin) {
    planRow += br.on
      ? `<div class="row"><span class="grow"><span class="title">Shop plus, free until ${esc(fmtDate(br.until))}</span><span class="sub">A thank-you for finishing ${esc(br.course)}</span></span><a class="link-btn" href="#/shop-plus">Carry on</a></div>`
      : new Date(br.from) > new Date() ? `<div class="row"><span class="grow"><span class="title">Three months of Shop plus, from ${esc(fmtDate(br.from))}</span><span class="sub">A thank-you for finishing ${esc(br.course)}. It starts when the beta ends</span></span></div>` : '';
  }
  if (!me.isAdmin && !(b && b.open) && !(br && br.on && !sp.paid)) {
    const when = sp.renewsOn ? fmtDate(sp.renewsOn) : '';
    planRow += sp.paid
      ? `<div class="row"><span class="grow"><span class="title">Shop plus, ${sp.interval === 'yearly' ? 'yearly' : 'monthly'}</span><span class="sub">${sp.cancelling ? `Ends on ${when}` : when ? `Renews on ${when}` : 'Active'}${sp.status === 'past_due' ? ' \u00b7 payment needs attention' : ''}</span></span><button class="link-btn" data-act="billing">Manage</button></div>`
      : `<div class="row"><span class="grow"><span class="title">Shop plus: not joined</span><span class="sub">For selling, \u00a32.50 a month</span></span><a class="link-btn" href="#/shop-plus">Join</a></div>`;
  }
  const allowanceRow = anyMember() && !me.isAdmin ? `<div class="row"><span class="grow"><span class="title">${a.left} of ${a.limit} tutor conversations left</span>
      <span class="sub">${credits ? `Plus ${credits} extra from top-ups. ` : ''}${a.refreshesOn ? `This month's refresh on ${fmtDate(a.refreshesOn, { day: 'numeric', month: 'long' })}` : ''}</span></span>
      ${betaOn() ? '' : '<button class="link-btn" data-act="topup">Top up</button>'}</div>` : '';
  mount(`<div class="topbar">${backBtn('#/learn', 'Back')}<h1 style="font-size:24px">Account</h1></div>
    <div class="body">
      <div style="display:flex;align-items:center;gap:14px"><span class="avatar" aria-hidden="true">${esc((me.email || '?')[0])}</span>
        <span style="display:flex;flex-direction:column;min-width:0"><b style="font-size:16px;overflow:hidden;text-overflow:ellipsis">${esc(me.email)}</b><span class="small muted">${plural(me.portfolioPieces || 0, 'piece')} in your portfolio</span></span></div>
      ${me.isAdmin ? '' : rewardsCard()}
      <section class="list" aria-label="Your plan">${planRow}${allowanceRow}${me.isAdmin ? `<a class="row" href="#/catalogue-admin"><span class="grow"><span class="title">Hospitality catalogue</span><span class="sub">Pieces offered for hotels and businesses</span></span>${icon('chev', 'chev')}</a><a class="row" href="#/hotel-admin"><span class="grow"><span class="title">Hotel page and enquiries</span><span class="sub">The public page for hotels, its preview and enquiries</span></span>${icon('chev', 'chev')}</a><a class="row" href="#/ripple-admin"><span class="grow"><span class="title">Community rewards</span><span class="sub">Community choices, the numbers behind them, the weekly note</span></span>${icon('chev', 'chev')}</a><a class="row" href="#/card-orders"><span class="grow"><span class="title">Card orders</span><span class="sub">Print them yourself, or send them to Prodigi</span></span>${icon('chev', 'chev')}</a><a class="row" href="/exhibition-preview"><span class="grow"><span class="title">Exhibition preview</span><span class="sub">South Lakes Art Collective: the page and gallery screens, for showing the committee</span></span>${icon('chev', 'chev')}</a><a class="row" href="#/celebrations-admin"><span class="grow"><span class="title">Celebration galleries</span><span class="sub">Galleries customers have ordered: finish, open and send</span></span>${icon('chev', 'chev')}</a><a class="row" href="#/preview-invites"><span class="grow"><span class="title">Share the preview</span><span class="sub">Email someone a private link to the exhibition preview</span></span>${icon('chev', 'chev')}</a><a class="row" href="#/journal-admin"><span class="grow"><span class="title">The journal</span><span class="sub">Sienna and Umber's drafts: edit, publish or discard</span></span>${icon('chev', 'chev')}</a><button class="row" type="button" data-act="admin-bio"><span class="grow"><span class="title">Shop bios</span><span class="sub">Add or change the bio on any artist's shop page</span></span>${icon('chev', 'chev')}</button><a class="row" href="#/postcards"><span class="grow"><span class="title">Postcards</span><span class="sub">Prodigi: settings, test orders and every postcard sold</span></span>${icon('chev', 'chev')}</a><a class="row" href="#/print-files"><span class="grow"><span class="title">Print files</span><span class="sub">Download members' files for printing, and enlargement requests</span></span>${icon('chev', 'chev')}</a><a class="row" href="#/shop-requests"><span class="grow"><span class="title">Shop requests</span><span class="sub">Approve pieces for the UAH shop</span></span>${icon('chev', 'chev')}</a><button class="row" data-act="code-check"><span class="grow"><span class="title">Check a member code</span><span class="sub">At the counter, before giving the framing discount</span></span>${icon('chev', 'chev')}</button>` : ''}</section>
      ${canInstall() ? `<section class="list" aria-label="Home screen"><button class="row" data-act="install">${icon('phone').replace('<svg', '<svg style="width:22px;height:22px;color:var(--navy)"')}<span class="grow"><span class="title">Add to your home screen</span><span class="sub">Open Ulverston Art House from its own icon</span></span>${icon('chev', 'chev')}</button></section>` : ''}
      ${shopMe && shopMe.on ? `<section class="list" aria-label="Your UAH shop">${shopMe.seller
        ? `<a class="row" href="${esc(shopMe.storeUrl || MARKETPLACE_URL)}" target="_blank" rel="noopener"><span class="grow"><span class="title">Your UAH shop: ${esc(shopMe.storeName || '')}</span><span class="sub">Linked to this app. Price pieces here and send them to it.</span></span>${icon('chev', 'chev')}</a>
          <button class="row" type="button" data-act="shop-bio"><span class="grow"><span class="title">Your shop bio</span><span class="sub">${shopMe.bio ? esc(shopMe.bio.slice(0, 80)) + (shopMe.bio.length > 80 ? '…' : '') : 'A few lines about you, shown on your shop page'}</span></span>${icon('chev', 'chev')}</button>`
        : `<button class="row" type="button" data-act="open-shop"><span class="grow"><span class="title">Open your UAH shop</span><span class="sub">Your own shop on ulverstonarthouse.co.uk, linked to this app: one sign-in for everything.</span></span>${icon('chev', 'chev')}</button>`}</section>` : ''}
      <section class="list" aria-label="Celebration galleries"><a class="row" href="#/celebrate"><span class="grow"><span class="title">Celebration galleries</span><span class="sub">A private online gallery made for someone special</span></span>${icon('chev', 'chev')}</a></section>
      ${hotelAsks ? `<section class="list" aria-label="Hotel requests"><a class="row" href="#/hotel-requests"><span class="grow"><span class="title">Hotel requests</span><span class="sub">${plural(hotelAsks, 'piece')} a hotel has chosen: please answer</span></span><span class="count-badge">${hotelAsks}</span>${icon('chev', 'chev')}</a></section>` : ''}
      <section class="list" aria-label="Community emails">
        <div class="toggle-row"><span style="display:flex;flex-direction:column"><b style="font-size:15px">Community emails</b>
          <span class="small muted">A weekly note when people react to your work, Community choice news, and a note when a piece you said you'd buy goes on sale.</span></span>
          <label class="switch"><input type="checkbox" data-change="community-emails" ${me.communityEmails !== false ? 'checked' : ''} aria-label="Community emails"><span></span></label></div>
      </section>
      <section class="list" aria-label="The journal">
        <div class="toggle-row"><span style="display:flex;flex-direction:column"><b style="font-size:15px">Sienna and Umber may feature my work</b>
          <span class="small muted">UAH's AI curator and art expert write about pieces you've shared in the community, in our public journal. The gallery approves every post, emails you when one features you, and takes it down if you ask.</span></span>
          <label class="switch"><input type="checkbox" data-change="journal-ok" ${me.journalOk ? 'checked' : ''} aria-label="Sienna and Umber may feature my work"><span></span></label></div>
      </section>
      <section class="list" aria-label="Your work and data">
        <a class="row" href="/api/account/export" download><span class="grow"><span class="title">Download all my work</span><span class="sub">Every picture and version, in one zip file</span></span>${icon('download', 'chev')}</a>
        <button class="row" data-act="help"><span class="grow"><span class="title">Help and contact</span></span>${icon('chev', 'chev')}</button>
        <button class="row danger" data-act="delete-account">Delete my account</button>
      </section>
      <div style="display:flex;justify-content:center;gap:18px"><button class="link-btn" data-act="logout">Log out</button></div>
      <p class="small muted" style="text-align:center">UAH Academy app ${APP_VERSION}</p>
    </div>`, { title: 'Account' });
}
async function openBilling() {
  try { const r = await api('/api/billing-portal', { body: { from: 'app' } }); location.href = r.url; }
  catch (e) { toast(e.message); }
}
async function topUp() {
  try { const r = await api('/api/create-checkout-session', { body: { product: 'topup:10', from: 'app' } }); location.href = r.url; }
  catch (e) { toast(e.message); }
}
async function betaAdmin() {
  try {
    const r = await api('/api/admin/beta');
    const rows = (list) => list.length ? list.map(x => `<div class="row"><span class="grow"><span class="title" style="font-weight:500">${esc(x.email)}</span><span class="sub">${fmtDate(x.since, { day: 'numeric', month: 'short' })}</span></span></div>`).join('') : '<div class="row"><span class="sub">No one yet</span></div>';
    openSheet(`<div class="head"><h2>Free beta</h2><button class="icon-btn" data-act="close-sheet" aria-label="Close">${icon('close')}</button></div>
      <p class="small muted">${r.members.length} of ${r.places} places taken · open until ${fmtDate(r.until)}</p>
      <span class="eyebrow">Members</span><div class="list">${rows(r.members)}</div>
      ${r.waiting.length ? `<span class="eyebrow">Waiting list</span><div class="list">${rows(r.waiting)}</div>` : ''}
      ${r.members.length ? `<button class="btn outline block" data-act="copy-beta" data-emails="${esc(r.members.map(x => x.email).join(', '))}">Copy members' emails</button>` : ''}`, { label: 'Free beta' });
  } catch (e) { toast(e.message); }
}
function rewards() { return (state.me && state.me.rewards) || null; }
const REWARD_LEVELS_FALLBACK = [
  { name: 'Member', discount: 10, how: 'As a member' },
  { name: 'Maker', discount: 15, how: 'Finish a course, make your first sale through UAH, or have a piece included in the hotel collection' },
  { name: 'Artist', discount: 20, how: 'Finish two courses, sell £500 in total through UAH (shop, gallery and hotels), or have a piece placed with a hotel' }
];
function rewardsCard() {
  const r = rewards();
  if (!r) return '';
  if (!r.active) return `<a class="dark-card" href="#/plan" style="gap:8px"><span class="eyebrow">Members' reward</span>
    <span class="t">10% off framing your own artwork at UAH</span>
    <span class="s">${betaOn() ? 'Join the free beta and it starts straight away' : 'Comes with membership'}. Rising to 20% through courses, sales or hotels: whichever suits you.</span></a>`;
  return `<section class="dark-card" aria-label="Your framing reward" style="gap:10px">
    <div style="display:flex;justify-content:space-between;align-items:baseline;gap:8px"><span class="eyebrow">Your reward · ${esc(r.level)}</span><span class="s">No limit</span></div>
    <span class="t" style="font-size:24px">${r.discount}% off framing your own artwork at UAH</span>
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;background:var(--navy-deep);border-radius:10px;padding:10px 14px">
      <span class="s">Member code</span><b style="font-family:var(--sans);font-size:20px;letter-spacing:0.06em;color:var(--brass-light);white-space:nowrap">${esc(r.code)}</b></div>
    ${r.next ? `<div class="reward-next"><span class="s"><b>${r.next.discount}% off as ${/^[AEIOU]/.test(r.next.name) ? 'an' : 'a'} ${esc(r.next.name)}</b>: any one of these</span>
      <ul>${r.next.steps.map(st => `<li>${esc(st)}</li>`).join('')}</ul></div>` : `<span class="s">${r.featuredArtist ? "You're a featured artist, at the top level." : "You've reached the top level, and it's yours to keep while you're a member."} Thank you for being part of it.</span>`}
    <span class="s">Show your code at the counter in Ulverston.</span>
    <span class="s">${shopPlus() ? `Selling through UAH? With Shop plus you pay no commission on the marketplace (just the card fee, at cost), and get 20% off giclée printing of your own work. Give your code when you register as a seller.` : 'Selling your work? With <a href="#/shop-plus" style="color:inherit">Shop plus</a> there\u2019s no commission on the UAH shop, and 20% off giclée printing.'}</span>
    <button class="btn ghost-light small" data-act="framing">How it works</button>
  </section>`;
}
function framingSheet(pieceId) {
  const r = rewards();
  openSheet(`<div class="head"><h2>Framing at UAH</h2><button class="icon-btn" data-act="close-sheet" aria-label="Close">${icon('close')}</button></div>
    <p>${r && r.active ? `As a ${esc(r.level)}, you get <b>${r.discount}% off framing your own artwork</b>, every time, with no limit.` : `Members get <b>10% off framing their own artwork</b>, every time, with no limit.`} Bring your piece into the shop and show your member code at the counter.</p>
    <p class="small muted" style="margin:0">It rises by whichever route suits you: courses, selling, or hotels. Once you reach a level, it's yours while you're a member.</p>
    <div class="list">${(r ? r.levels : REWARD_LEVELS_FALLBACK).map(l => `<div class="row"><span class="grow"><span class="title">${esc(l.name)}${r && r.level === l.name && r.active ? ' · you' : ''}</span><span class="sub">${esc(l.how)}</span></span><span class="end done">${l.discount}%</span></div>`).join('')}</div>
    ${r && r.active && r.routes ? `<div class="list">${r.routes.map(x => `<div class="row"><span class="grow"><span class="title">${esc(x.label)}</span><span class="sub">${esc(x.progress)}</span></span><span class="end">${[10, 15, 20][x.level]}%</span></div>`).join('')}</div>` : ''}
    <div class="card pad section"><b>Ulverston Art House</b><span class="muted">2–4 Brogden Street, Ulverston, Cumbria LA12 7AH</span></div>
    ${FRAME_STUDIO ? `<a class="btn outline block" href="${FRAME_STUDIO}${pieceId ? '?piece=' + encodeURIComponent(pieceId) : ''}">${pieceId ? 'Plan a frame for this piece' : 'Plan a frame in the Frame Studio'}</a>` : ''}
    ${r && r.active ? '' : `<a class="btn primary block" href="#/plan">${betaOn() ? 'Join the free beta' : 'Join'}</a>`}`, { label: 'Framing at UAH' });
}
function codeCheckSheet() {
  openSheet(`<div class="head"><h2>Check a member code</h2><button class="icon-btn" data-act="close-sheet" aria-label="Close">${icon('close')}</button></div>
    <form class="section" data-form="code-check">
      <div class="field"><label for="ccCode">Member code</label><input id="ccCode" name="code" autocomplete="off" autocapitalize="characters" placeholder="UAH-XXXXXX"></div>
      <div data-result></div>
      <button class="btn primary block" type="submit">Check</button>
    </form>`, { label: 'Check a member code' });
}
async function submitCodeCheck(form) {
  const out = form.querySelector('[data-result]');
  try {
    const r = await api('/api/admin/member-code/' + encodeURIComponent(form.code.value.trim()));
    out.innerHTML = codeResultHtml(r);
  } catch (e) { out.innerHTML = `<p class="small" style="color:var(--rust)">${esc(e.message)}</p>`; }
}
function codeResultHtml(r) {
  const body = r.active
    ? `<div class="note" style="background:#E3EEE6">${icon('check')}<span><b>${r.discount}% off framing their own artwork.</b> ${esc(r.level)}${r.featuredArtist ? ' (featured artist)' : ''} · ${esc(r.email)}${r.coursesFinished.length ? ` · finished ${esc(r.coursesFinished.join(', '))}` : ''}${r.sold ? ` · £${r.sold} sold through UAH` : ''}<br>Marketplace commission: ${r.commission}% · 20% off giclée printing.</span></div>`
    : `<div class="note">${icon('info')}<span><b>Not a current member</b> (${esc(r.email)}), so no discount right now. Marketplace commission: ${r.commission}%, no printing discount.</span></div>`;
  const plans = r.active ? `<p class="small muted" style="margin:6px 0">${[r.academy ? 'Academy' : '', r.shopPlus ? 'Shop plus' : ''].filter(Boolean).join(' and ') || 'Member'} \u00b7 marketplace commission ${r.commission}%</p>` : '';
  return body + plans + `<button type="button" class="btn outline small" data-act="toggle-featured" data-code="${esc(r.code)}" data-on="${r.featuredArtist ? '' : '1'}">${r.featuredArtist ? 'Remove featured artist' : 'Make a featured artist'}</button>`;
}
async function toggleFeatured(el) {
  const out = el.closest('[data-result]');
  try {
    const r = await api('/api/admin/member-code/' + encodeURIComponent(el.dataset.code) + '/featured', { body: { on: !!el.dataset.on } });
    out.innerHTML = codeResultHtml(r);
    toast(r.featuredArtist ? 'Now a featured artist.' : 'No longer a featured artist.');
  } catch (e) { out.innerHTML = `<p class="small" style="color:var(--rust)">${esc(e.message)}</p>`; }
}
function helpSheet() {
  openSheet(`<div class="head"><h2>Help and contact</h2><button class="icon-btn" data-act="close-sheet" aria-label="Close">${icon('close')}</button></div>
    <p>UAH Academy is run by Ulverston Art House, a gallery and framing studio in Cumbria. We're happy to help with anything, from a lesson to your plan.</p>
    <div class="card pad section"><b>Ulverston Art House</b><span class="muted">2–4 Brogden Street, Ulverston, Cumbria LA12 7AH</span>
      <a href="https://ulverstonarthouse.co.uk" target="_blank" rel="noopener">ulverstonarthouse.co.uk</a></div>
    <p class="small muted">Questions about the Academy itself are also answered on the <a href="/academy#prices">Academy page</a>.</p>`, { label: 'Help and contact' });
}
function deleteAccountSheet() {
  openSheet(`<div class="head"><h2>Delete your account?</h2><button class="icon-btn" data-act="close-sheet" aria-label="Close">${icon('close')}</button></div>
    <p>This cancels your plan, and permanently removes your portfolio pictures and your account. You may want to <a href="/api/account/export" download>download your work</a> first.</p>
    <form class="section" data-form="delete-account">
      <div class="field"><label for="daConfirm">Type DELETE to confirm</label><input id="daConfirm" name="confirm" autocomplete="off" autocapitalize="characters"></div>
      <p class="small muted" role="alert" data-msg></p>
      <button class="btn primary block" type="submit" style="background:var(--rust)">Delete my account</button>
    </form>`, { label: 'Delete your account' });
}
async function submitDeleteAccount(form) {
  const msg = form.querySelector('[data-msg]');
  if (form.confirm.value.trim() !== 'DELETE') { msg.textContent = 'Type DELETE in capitals to confirm.'; return; }
  const btn = form.querySelector('button[type=submit]'); btn.disabled = true; btn.textContent = 'Deleting…';
  try {
    await api('/api/account/delete', { body: { confirm: 'DELETE' } });
    resetUser(); closeSheet(); go('/welcome'); toast('Your account has been deleted.');
  } catch (e) { msg.textContent = e.message; btn.disabled = false; btn.textContent = 'Delete my account'; }
}
async function logout() {
  try { await api('/api/auth/logout', { body: {} }); } catch (e) { /* the cookie will expire anyway */ }
  resetUser(); go('/welcome'); toast('You are logged out.');
}
function resetUser() {
  clearPrivateCaches();
  state.me = { loggedIn: false }; state.progress = []; state.portfolio = null; state.tutor = {}; state.piece = null; state.ssAccess = null; state.pathwayTier = null; state.filter = null;
}

// ---------- community and studio ----------
// ---------- community ----------
function reactRow(p, reactions, withLabels) {
  return `<div class="reacts${withLabels ? ' labelled' : ''}" role="group" aria-label="Reactions">${reactions.map(r => {
    const on = p.mine.includes(r.key), n = p.reactions[r.key] || 0;
    return `<button class="react" data-act="react" data-id="${p.id}" data-kind="${r.key}" aria-pressed="${on}" ${p.own ? 'disabled' : ''} title="${esc(r.label)}" aria-label="${esc(r.label)}${n ? `, ${n}` : ''}">
      <span class="emo" aria-hidden="true">${r.emoji}</span>${withLabels ? `<span class="lab">${esc(r.label)}</span>` : ''}<span class="n">${n || ''}</span></button>`;
  }).join('')}</div>`;
}
function feedCard(p, reactions) {
  return `<article class="feed-card">
    <a href="#/c/${p.id}" class="pic"><img src="${esc(p.image.full)}" alt="${esc(p.title)}" loading="lazy"></a>
    <div class="meta"><span class="t">${esc(p.title)}</span>
      <span class="s"><a href="#/artist/${p.artist.id}">${esc(p.artist.name)}</a>${p.medium ? ` · ${esc((MEDIUMS.find(m => m[0] === p.medium) || [0, ''])[1])}` : ''} · ${esc(fmtDate(p.sharedAt, { day: 'numeric', month: 'short' }))}</span></div>
    ${p.choice ? `<span class="choice-tag">${icon('medal')}<span>Community choice</span></span>` : ''}
    ${p.sale ? `<span class="sale-tag">${icon('tag')}<span>${esc(saleLine(p.sale))}</span></span>` : ''}
    ${p.commentsOpen ? `<a class="crit-tag" href="#/c/${p.id}?comments=1">${icon('chat')}<span>Open to critique${p.commentCount ? ` · ${plural(p.commentCount, 'comment')}` : ''}</span></a>` : ''}
    ${reactRow(p, reactions, false)}
  </article>`;
}
function communityIntro(c) {
  if (!c.canPost) return `<div class="note">${icon('info')}<span>${c.open
    ? `<b>Share your own work here.</b> ${betaOn() ? 'Join the free beta' : 'Join the Academy'}, then turn on <b>Share in the community</b> on any piece in your portfolio. <a href="#/plan">${esc(joinLabel())}</a>`
    : `<b>Founding artists are posting first.</b> The community opens to every member soon. Pieces you share from your portfolio will appear here then.`}</span></div>`;
  if (!c.artistName) return `<div class="note">${icon('people')}<span><b>Choose the name shown with your work.</b> Then turn on <b>Share in the community</b> on any piece in your portfolio. <button class="link-btn" data-act="artist-name">Choose a name</button></span></div>`;
  return `<p class="small muted">Share a piece from your <a href="#/portfolio">portfolio</a> to add it here. Showing as <b>${esc(c.artistName)}</b> · <button class="link-btn" data-act="artist-name">Change</button></p>`;
}
async function screenCommunity(query, seq) {
  if (!loggedIn()) {
    return mount(`<header class="topbar titled"><h1>Community</h1>${topChip()}</header>
      <div class="body"><div class="empty" style="padding-top:12px">${icon('people').replace('<svg', '<svg style="width:44px;height:44px;color:var(--navy)"')}
        <h2>Work by Academy members</h2>
        <p>See what members are making, leave a reaction, and share your own pieces. Standout work goes up on the screens in our gallery in Ulverston.</p>
        <button class="btn primary" data-act="login-then" data-to="/community">Log in to see it</button></div></div>`, { nav: 'community', title: 'Community' });
  }
  loading('community');
  const c = await api(communityUrl());
  if (seq !== renderSeq) return;
  state.community = c;
  drawCommunity();
}
// Ways to look at the community, and a medium to narrow any of them.
const COMMUNITY_VIEWS = [
  ['latest', 'Latest', 'Nothing shared yet', 'The first pieces will appear here as artists share them.'],
  ['moving', 'Moving people', 'Nothing yet this week', "Pieces that people say they'd hang, buy or were moved by in the last 7 days appear here."],
  ['new', 'New voices', 'No new voices yet', "Each artist's first few shared pieces appear here, so newcomers get seen."],
  ['critique', 'Open to critique', 'No pieces asking for critique', 'When an artist invites comments on a piece, it appears here.'],
  ['sale', 'For sale', 'Nothing for sale yet', 'Pieces their artists have priced, or put on the UAH shop, appear here.']
];
function communityUrl(extra) {
  const q = new URLSearchParams();
  if (state.communityView && state.communityView !== 'latest') q.set('view', state.communityView);
  if (state.communityMedium) q.set('medium', state.communityMedium);
  Object.entries(extra || {}).forEach(([k, v]) => q.set(k, v));
  const s = q.toString();
  return '/api/community' + (s ? '?' + s : '');
}
async function reloadCommunity() {
  const box = document.querySelector('.feed, .community-empty');
  if (box) box.style.opacity = '0.5';
  try { state.community = await api(communityUrl()); drawCommunity(); }
  catch (e) { if (box) box.style.opacity = ''; toast(e.message); }
}
function drawCommunity() {
  const c = state.community;
  const pick = c.pick ? `<a class="dark-card pick" href="#/c/${c.pick.id}">
      <span class="eyebrow">${icon('star').replace('<svg', '<svg style="width:14px;height:14px;vertical-align:-2px"')} Gallery pick · ${esc(fmtDate(c.pick.pick.at, { day: 'numeric', month: 'long' }))}</span>
      <img src="${esc(c.pick.image.full)}" alt="${esc(c.pick.title)}">
      <span class="t">${esc(c.pick.title)} · ${esc(c.pick.artist.name)}</span>
      ${c.pick.pick.note ? `<span class="s">“${esc(c.pick.pick.note)}” Ulverston Art House</span>` : ''}
      ${c.pick.choice ? `<span class="s choice-tag light">${icon('medal')}<span>Community choice</span></span>` : ''}
      ${c.pick.sale ? `<span class="s sale-tag light">${icon('tag')}<span>${esc(saleLine(c.pick.sale))}</span></span>` : ''}
      ${c.pick.commentsOpen ? `<span class="s crit-tag light">${icon('chat')}<span>Open to critique${c.pick.commentCount ? ` · ${plural(c.pick.commentCount, 'comment')}` : ''}</span></span>` : ''}
    </a>` : '';
  const list = c.pieces.filter(p => !c.pick || p.id !== c.pick.id);
  const view = COMMUNITY_VIEWS.find(v => v[0] === (state.communityView || 'latest')) || COMMUNITY_VIEWS[0];
  const medName = state.communityMedium ? (MEDIUMS.find(m => m[0] === state.communityMedium) || [0, ''])[1] : '';
  const views = `<div class="c-views" role="group" aria-label="Ways to look at the community">
      ${COMMUNITY_VIEWS.map(v => `<button class="chip" data-act="community-view" data-v="${v[0]}" aria-pressed="${v[0] === view[0]}">${esc(v[1])}</button>`).join('')}
    </div>
    <div class="c-medium"><label for="cMedium" class="small muted">Medium</label><select id="cMedium" data-change="community-medium">
        <option value="">All mediums</option>${MEDIUMS.map(m => `<option value="${m[0]}" ${m[0] === state.communityMedium ? 'selected' : ''}>${esc(m[1])}</option>`).join('')}</select></div>`;
  mount(`<header class="topbar titled"><h1>Community</h1>${topChip()}</header>
    <div class="body">
      ${communityIntro(c)}
      ${views}
      ${view[0] === 'latest' && !state.communityMedium ? pick : ''}
      ${list.length ? `<div class="feed">${list.map(p => feedCard(p, c.reactions)).join('')}</div>`
        : !(c.pick && view[0] === 'latest' && !state.communityMedium) ? `<div class="empty community-empty">${icon('people').replace('<svg', '<svg style="width:40px;height:40px;color:var(--navy)"')}<h2>${esc(medName ? `${view[2]} in ${medName.toLowerCase()}` : view[2])}</h2><p>${esc(view[3])}</p></div>` : ''}
      ${c.more ? `<button class="btn outline block" data-act="more-community">Show more</button>` : ''}
    </div>`, { nav: 'community', title: 'Community' });
  const on = document.querySelector('.c-views [aria-pressed="true"]');
  if (on && on.parentNode.scrollWidth > on.parentNode.clientWidth) on.parentNode.scrollLeft = Math.max(0, on.offsetLeft - 24);
}
async function moreCommunity(el) {
  const c = state.community; const last = c.pieces[c.pieces.length - 1];
  el.disabled = true;
  try {
    const r = await api(communityUrl((state.communityView || 'latest') === 'latest' ? { before: last.id } : { offset: c.pieces.length }));
    c.pieces = c.pieces.concat(r.pieces); c.more = r.more;
    const y = window.scrollY; drawCommunity(); window.scrollTo(0, y);
  } catch (e) { el.disabled = false; toast(e.message); }
}
async function screenCommunityPiece(id, query, seq) {
  if (!loggedIn()) return go('/community');
  loading('community');
  const r = await api('/api/community/piece/' + id);
  if (seq !== renderSeq) return;
  const p = r.piece;
  state.cpiece = r;
  mount(`<div class="topbar">${backBtn('#/community', 'Back to the community')}<span class="crumb">Community</span>${p.pick ? '<span class="tag navy">Gallery pick</span>' : ''}${p.choice ? '<span class="tag brass">Community choice</span>' : ''}</div>
    <div class="body">
      <img src="${esc(p.image.full)}" alt="${esc(p.title)}" class="c-full">
      <div class="lesson-hero"><h1>${esc(p.title)}</h1>
        <p class="muted"><a href="#/artist/${p.artist.id}">${esc(p.artist.name)}</a>${p.medium ? ` · ${esc((MEDIUMS.find(m => m[0] === p.medium) || [0, ''])[1])}` : ''} · shared ${esc(fmtDate(p.sharedAt, { day: 'numeric', month: 'long' }))}</p></div>
      ${p.pick && p.pick.note ? `<p class="quote">“${esc(p.pick.note)}” Ulverston Art House</p>` : ''}
      ${p.commentsOpen && !p.own ? `<div class="note crit">${icon('chat')}<span><b>${esc(p.artist.name)} would like to hear what you think.</b> Be honest and kind: say what works, and one thing you'd try.</span></div>` : ''}
      ${p.sale ? `<div class="sale-box"><span class="eyebrow">${p.sale.sold ? 'Sold' : 'For sale'}</span>${p.sale.sold ? '' : `<span class="t">${esc(saleLine(p.sale))}</span>`}
        ${p.sale.sold ? '<span class="small muted">This piece has found a home.</span>' : p.sale.shopUrl ? `<a class="btn primary small" href="${esc(p.sale.shopUrl)}" target="_blank" rel="noopener">Buy on the UAH shop</a>` : '<span class="small muted">Ask about it at Ulverston Art House, 2–4 Brogden Street.</span>'}</div>` : ''}
      ${p.own ? '<p class="small muted">This is your piece. Reactions from other members show here.</p>' : ''}
      ${reactRow(p, r.reactions, true)}
      ${p.commentsOpen ? `<section class="section comments" id="comments" aria-labelledby="cmT" data-comments>${commentsHtml(r)}</section>` : ''}
      <a class="row card" href="#/artist/${p.artist.id}" style="border:1px solid var(--line);border-radius:12px"><span class="grow"><span class="title">More by ${esc(p.artist.name)}</span></span>${icon('chev', 'chev')}</a>
      ${p.own ? '' : `<button class="link-btn small" data-act="report" data-id="${p.id}" style="align-self:flex-start">Report this piece</button>`}
      ${r.isAdmin ? `<section class="card pad section" aria-label="Admin"><span class="eyebrow">Admin</span>
        <div class="btn-row">
          <button class="btn outline small" data-act="pick-sheet" data-id="${p.id}">${p.pick ? 'Change the pick note' : 'Make Gallery pick'}</button>
          ${p.pick ? `<button class="btn outline small" data-act="unpick" data-id="${p.id}">Remove pick</button>` : ''}
          <button class="btn outline small" data-act="take-down" data-id="${p.id}" style="color:var(--rust)">Take down</button>
        </div></section>` : ''}
    </div>`, { nav: 'community', title: p.title });  if (query && query.get('comments')) {
    state.scrollToId = 'comments';
    // The picture above pushes the comments down once it loads, so scroll again then.
    const img = document.querySelector('.c-full');
    if (img && !img.complete) img.addEventListener('load', () => { const c = document.getElementById('comments'); if (c) c.scrollIntoView({ block: 'start' }); }, { once: true });
  }
}
function commentsHtml(r) {
  const p = r.piece, list = r.comments || [];
  const items = list.map(c => `<li class="comment" data-cid="${c.id}">
      <div class="c-head"><a href="#/artist/${c.author.id}">${esc(c.author.name)}</a><span>${esc(fmtDate(c.createdAt, { day: 'numeric', month: 'short' }))}</span></div>
      <p>${esc(c.body).replace(/\n/g, '<br>')}</p>
      <div class="c-acts">${c.canDelete ? `<button class="link-btn small" data-act="del-comment" data-cid="${c.id}">Delete</button>` : ''}${!c.mine ? `<button class="link-btn small" data-act="report-comment" data-cid="${c.id}">Report</button>` : ''}</div>
    </li>`).join('');
  let form = '';
  if (p.own) form = '<p class="small muted">You invited comments on this piece. You can delete any comment, or turn comments off from the piece in your portfolio.</p>';
  else if (!r.canComment) form = `<p class="small muted">Comments are for Academy members. <a href="#/plan">${esc(joinLabel())}</a></p>`;
  else form = `<form class="section" data-form="comment" data-id="${p.id}">
      <div class="field"><label for="cmBody">Your thoughts${r.myName ? ` <span style="font-weight:400">(as ${esc(r.myName)})</span>` : ''}</label>
        <textarea id="cmBody" name="body" rows="3" maxlength="600" placeholder="What works for you, and one thing you'd try" required></textarea></div>
      <p class="small muted" role="alert" data-msg></p>
      <button class="btn primary block" type="submit">Post comment</button>
    </form>`;
  return `<div class="section-head"><h2 id="cmT" style="font-size:19px">What people think</h2><span class="small muted">${plural(list.length, 'comment')}</span></div>
    ${list.length ? `<ul class="comment-list">${items}</ul>` : '<p class="small muted">No comments yet. Be the first.</p>'}
    ${form}`;
}
async function submitComment(form) {
  const msg = form.querySelector('[data-msg]');
  const post = async () => {
    const btn = form.querySelector('button[type=submit]'); btn.disabled = true;
    try {
      const r = await api(`/api/community/piece/${form.dataset.id}/comments`, { body: { body: form.body.value } });
      state.cpiece.comments = r.comments; state.cpiece.piece.commentCount = r.comments.length; state.community = null;
      const box = document.querySelector('[data-comments]'); if (box) box.innerHTML = commentsHtml(state.cpiece);
      toast('Posted. Thank you.');
    } catch (e) {
      btn.disabled = false;
      if (e.data && e.data.needName) return artistNameSheet(() => { state.cpiece.myName = (state.community && state.community.artistName) || state.cpiece.myName; post(); });
      msg.textContent = e.message;
    }
  };
  post();
}
async function deleteComment(el) {
  if (!confirmTwice(el, 'Tap again to delete')) return;
  try {
    await api(`/api/community/comment/${el.dataset.cid}/delete`, { body: {} });
    state.cpiece.comments = state.cpiece.comments.filter(c => String(c.id) !== el.dataset.cid); state.community = null;
    const box = document.querySelector('[data-comments]'); if (box) box.innerHTML = commentsHtml(state.cpiece);
    toast('Comment deleted.');
  } catch (e) { toast(e.message); }
}
function reportCommentSheet(cid) {
  openSheet(`<div class="head"><h2>Report this comment</h2><button class="icon-btn" data-act="close-sheet" aria-label="Close">${icon('close')}</button></div>
    <p class="muted">Tell us what's wrong. We'll look at it and remove it if needed. Nobody else will see who reported it.</p>
    <form class="section" data-form="report-comment" data-cid="${cid}">
      <div class="field"><label for="rcWhy">What's the problem? <span style="font-weight:400">(optional)</span></label><textarea id="rcWhy" name="reason" rows="3" maxlength="400"></textarea></div>
      <p class="small muted" role="alert" data-msg></p>
      <button class="btn primary block" type="submit">Send report</button>
    </form>`, { label: 'Report this comment' });
}
async function submitReportComment(form) {
  try { await api(`/api/community/comment/${form.dataset.cid}/report`, { body: { reason: form.reason.value } }); closeSheet(); toast("Thank you. We'll take a look."); }
  catch (e) { form.querySelector('[data-msg]').textContent = e.message; }
}
async function screenArtist(id, query, seq) {
  if (!loggedIn()) return go('/community');
  loading('community');
  const r = await api('/api/community/artist/' + id);
  if (seq !== renderSeq) return;
  mount(`<div class="topbar">${backBtn('#/community', 'Back to the community')}<span class="crumb">Artist</span></div>
    <div class="body">
      <div class="lesson-hero"><h1>${esc(r.artist.name)}</h1>
        <p class="muted">${plural(r.pieces.length, 'piece')} shared${r.artist.featured ? ' · <span class="tag navy">Featured artist</span>' : ''}</p></div>
      <div class="ss-grid">${r.pieces.map(p => `<a class="ss-card" href="#/c/${p.id}"><span class="pic"><img src="${esc(p.image.thumb)}" alt="" loading="lazy">${p.pick ? '<span class="tag navy">Gallery pick</span>' : ''}</span><span class="t">${esc(p.title)}</span></a>`).join('')}</div>
    </div>`, { nav: 'community', title: r.artist.name });
}
async function react(el) {
  const on = el.getAttribute('aria-pressed') !== 'true';
  const id = el.dataset.id, kind = el.dataset.kind;
  el.disabled = true;
  try {
    const r = await api(`/api/community/piece/${id}/react`, { body: { kind, on } });
    document.querySelectorAll(`.react[data-id="${id}"]`).forEach(b => {
      const k = b.dataset.kind; const n = r.reactions[k] || 0;
      b.setAttribute('aria-pressed', String(r.mine.includes(k)));
      b.querySelector('.n').textContent = n || '';
    });
    const all = [state.community && state.community.pieces, state.community && state.community.pick && [state.community.pick], state.cpiece && [state.cpiece.piece]].filter(Boolean).flat();
    all.filter(p => String(p.id) === String(id)).forEach(p => { p.reactions = r.reactions; p.mine = r.mine; });
  } catch (e) { toast(e.message); }
  el.disabled = false;
}
function artistNameSheet(then) {
  const current = (state.community && state.community.artistName) || (state.mine && state.mine.artistName) || '';
  const sheet = openSheet(`<div class="head"><h2>Your name in the community</h2><button class="icon-btn" data-act="close-sheet" aria-label="Close">${icon('close')}</button></div>
    <p class="muted">Shown with every piece you share. Your own name, or the name you sign your work with. Never your email address.</p>
    <form class="section" data-form="artist-name">
      <div class="field"><label for="anName">Name</label><input id="anName" name="name" maxlength="40" autocomplete="name" value="${esc(current)}" required></div>
      <p class="small muted" role="alert" data-msg></p>
      <button class="btn primary block" type="submit">Save</button>
    </form>`, { label: 'Your name in the community' });
  sheet._then = then || null;
}
async function submitArtistName(form) {
  const msg = form.querySelector('[data-msg]');
  try {
    const r = await api('/api/community/name', { body: { name: form.name.value } });
    if (state.community) state.community.artistName = r.artistName;
    if (state.mine) state.mine.artistName = r.artistName;
    const then = form.closest('.sheet')._then;
    closeSheet();
    toast('Saved.');
    if (then) then(); else if (route().path === '/community') drawCommunity();
  } catch (e) { msg.textContent = e.message; }
}
function reportSheet(id) {
  openSheet(`<div class="head"><h2>Report this piece</h2><button class="icon-btn" data-act="close-sheet" aria-label="Close">${icon('close')}</button></div>
    <p class="muted">Tell us what's wrong. We'll look at it and take it down if needed. The artist won't see who reported it.</p>
    <form class="section" data-form="report" data-id="${id}">
      <div class="field"><label for="rpWhy">What's the problem? <span style="font-weight:400">(optional)</span></label><textarea id="rpWhy" name="reason" rows="3" maxlength="400"></textarea></div>
      <p class="small muted" role="alert" data-msg></p>
      <button class="btn primary block" type="submit">Send report</button>
    </form>`, { label: 'Report this piece' });
}
async function submitReport(form) {
  try { await api(`/api/community/piece/${form.dataset.id}/report`, { body: { reason: form.reason.value } }); closeSheet(); toast("Thank you. We'll take a look."); }
  catch (e) { form.querySelector('[data-msg]').textContent = e.message; }
}
function pickSheet(id) {
  const note = (state.cpiece && state.cpiece.piece.pick && state.cpiece.piece.pick.note) || '';
  openSheet(`<div class="head"><h2>Gallery pick</h2><button class="icon-btn" data-act="close-sheet" aria-label="Close">${icon('close')}</button></div>
    <p class="muted">This becomes the pick at the top of the community, replacing the current one. Say what makes it stand out, in a sentence.</p>
    <form class="section" data-form="pick" data-id="${id}">
      <div class="field"><label for="pkNote">Why it's the pick</label><textarea id="pkNote" name="note" rows="3" maxlength="240">${esc(note)}</textarea></div>
      <button class="btn primary block" type="submit">Make it the pick</button>
    </form>`, { label: 'Gallery pick' });
}
async function adminPiece(id, body, done) {
  try { await api('/api/admin/community/piece/' + id, { body }); closeSheet(); state.community = null; toast(done); render(); }
  catch (e) { toast(e.message); }
}
// ---------- The Art Expert ----------
// Feedback on an artist's own work, at any stage and any level. It lives per piece, on the
// server, so the conversation is there when they come back with a newer photo.
const EXPERT_ICON = '<svg class="ex-ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.3 15.3L21 21"/><path d="M8 9.2c.6-1.4 1.8-2.2 3.2-2.2"/></svg>';
const EXPERT_STAGES = [['starting', 'Just started'], ['underway', 'Under way'], ['nearly', 'Nearly there'], ['finished', 'Finished?']];
const EXPERT_FOCUS = [['composition', 'Composition'], ['values', 'Light & values'], ['colour', 'Colour'], ['drawing', 'Drawing'], ['edges', 'Edges & surface'], ['mood', 'Mood'], ['finished', 'Is it finished?'], ['presenting', 'Framing & selling']];
function expertSubline(e) {
  const n = conversationsLeft();
  if (n === Infinity) return `${e.piece.title} · admin`;
  if (n === null) return e.piece.title;
  const a = state.me.allowance || { left: 0, limit: 10 }, credits = state.me.conversationCredits || 0;
  return `${e.piece.title} · ${a.left} of ${a.limit} conversations left${credits ? ` + ${credits}` : ''}`;
}
async function screenExpertPick(query, seq) {
  if (!loggedIn()) return mount(`<div class="topbar">${backBtn('#/studio', 'Back to Studio')}<span class="crumb">Art Expert</span></div>
    <div class="body"><div class="empty"><h2>The Art Expert</h2><p>Honest, experienced feedback on your own work, at any stage. Log in to choose a piece.</p><button class="btn primary block" data-act="login-then" data-to="/expert">Log in</button></div></div>`, { nav: 'studio', title: 'Art Expert' });
  loading('studio');
  await loadPortfolio();
  if (seq !== renderSeq) return;
  const pieces = (state.portfolio.pieces || []).filter(p => p.image);
  mount(`<div class="topbar">${backBtn('#/studio', 'Back to Studio')}<span class="crumb">Art Expert</span></div>
    <div class="body">
      <div class="lesson-hero"><span class="eyebrow">Art Expert</span><h1>Which piece?</h1>
        <p class="muted">The expert looks at your own work, whatever stage it's at, and tells you honestly how it reads and what would make the biggest difference. Keep talking it through, then show it a newer photo to see what's moved on.</p></div>
      ${pieces.length ? `<div class="thumbs expert-pick">${pieces.map(p => `<a href="#/expert/${p.id}" aria-label="${esc(p.title)}"><img src="${esc(p.image.thumb)}" alt="" loading="lazy"><span>${esc(p.title)}</span></a>`).join('')}</div>` : ''}
      <button class="btn ${pieces.length ? 'outline' : 'primary'} block" data-act="add-work">${icon('camera')}Add a new piece</button>
      <p class="small muted">Each new look uses one of your monthly tutor conversations. Questions and comparisons on the same piece within a day are included.</p>
    </div>`, { nav: 'studio', title: 'Art Expert' });
}
async function screenExpert(id, query, seq) {
  if (!loggedIn()) return go('/expert');
  loading('studio');
  let e;
  try { e = await api('/api/expert/' + id); } catch (err) { if (seq === renderSeq) { toast(err.message); go('/expert'); } return; }
  if (seq !== renderSeq) return;
  state.expert = Object.assign({ id, busy: false, notice: null, fresh: false, stage: null, focus: [], note: '' }, e);
  mount(`<div class="topbar tutor-head">${backBtn('#/piece/' + id, 'Back to the piece')}
      <div class="who"><b>Umber, THE Art Expert</b><span data-subline>${esc(expertSubline(e))}</span></div>
      <button class="icon-btn" data-act="ex-more" aria-label="More options">${icon('more')}</button></div>
    <h1 class="sr">Art Expert: ${esc(e.piece.title)}</h1>
    <div class="thread" data-thread aria-live="polite"></div>
    <div class="composer" data-composer></div>`, { nav: 'studio', title: 'Art Expert' });
  drawExpert(false);
  if (e.messages.length) state.scrollToEnd = true;
}
function exList(items, numbered) {
  if (!items || !items.length) return '';
  const tag = numbered ? 'ol' : 'ul';
  return `<${tag}>${items.map(x => `<li>${esc(x)}</li>`).join('')}</${tag}>`;
}
function exBubble(m, e) {
  const b = m.body || {};
  const ver = (vid) => e.piece.versions.find(v => v.id === vid);
  if (m.kind === 'ask') {
    const v = ver(m.versionId);
    const stage = (EXPERT_STAGES.find(x => x[0] === b.stage) || [])[1];
    const focus = (b.focus || []).map(f => (EXPERT_FOCUS.find(x => x[0] === f) || [])[1]).filter(Boolean);
    const said = [stage ? `Stage: ${stage}` : '', focus.length ? `Look at: ${focus.join(', ')}` : ''].filter(Boolean).join(' · ');
    return `<p class="sys">${fmtDate(m.createdAt)}</p>
      ${v ? `<div class="bubble photo"><img src="${esc(v.full)}" alt="Version ${v.n} of ${esc(e.piece.title)}"><span>Version ${v.n}</span></div>` : ''}
      ${said || b.note ? `<div class="bubble me">${said ? `<span class="small" style="display:block;opacity:.8">${esc(said)}</span>` : ''}${b.note ? esc(b.note) : ''}</div>` : ''}`;
  }
  if (m.kind === 'compare' && m.role === 'artist') {
    const v = ver(m.versionId);
    return v ? `<div class="bubble photo"><img src="${esc(v.full)}" alt="Version ${v.n} of ${esc(e.piece.title)}"><span>Newer photo: version ${v.n}</span></div>` : '';
  }
  if (m.role === 'artist') return `<div class="bubble me">${esc(b.text)}</div>`;
  if (m.kind === 'critique') return `<div class="bubble tutor ex">
      <div class="fb"><span class="lab">How it reads</span><span>${esc(b.seeing)}</span></div>
      ${b.working && b.working.length ? `<div class="fb"><span class="lab good">What's working</span>${exList(b.working)}</div>` : ''}
      ${b.consider && b.consider.length ? `<div class="fb"><span class="lab try">To consider</span>${exList(b.consider, true)}</div>` : ''}
      ${b.next ? `<div class="fb"><span class="lab go">Next step</span><span>${esc(b.next)}</span></div>` : ''}
      ${b.question ? `<p class="ex-q">${esc(b.question)}</p>` : ''}</div>`;
  if (m.kind === 'compare') return `<div class="bubble tutor ex">
      <div class="fb"><span class="lab good">What's moved on</span><span>${esc(b.progress)}</span></div>
      ${b.working && b.working.length ? `<div class="fb"><span class="lab good">Working now</span>${exList(b.working)}</div>` : ''}
      ${b.consider && b.consider.length ? `<div class="fb"><span class="lab try">Still to consider</span>${exList(b.consider, true)}</div>` : ''}
      ${b.next ? `<div class="fb"><span class="lab go">Next step</span><span>${esc(b.next)}</span></div>` : ''}</div>`;
  return `<div class="bubble tutor"><span style="white-space:pre-wrap">${esc(b.text)}</span></div>`;
}
function drawExpert(scroll = true) {
  const e = state.expert; const thread = document.querySelector('[data-thread]'), composer = document.querySelector('[data-composer]');
  if (!e || !thread) return;
  const sub = document.querySelector('[data-subline]'); if (sub) sub.textContent = expertSubline(e);
  const latest = e.piece.versions[e.piece.versions.length - 1];
  const intake = !e.open || e.fresh;
  let html = e.messages.map(m => exBubble(m, e)).join('');
  if (intake) {
    if (e.blocked && !(e.credits > 0)) {
      html += `<div class="empty"><h2>The Art Expert is for members</h2><p>${esc(e.blocked)}</p><a class="btn primary block" href="#/plan">${joinLabel()}</a></div>`;
    } else {
      html += `<div class="card pad section ex-intake">
        ${e.messages.length ? '<span class="eyebrow">A fresh look</span>' : '<span class="eyebrow">Ask the Art Expert</span>'}
        ${latest ? `<img class="ex-photo" src="${esc(latest.full)}" alt="${esc(e.piece.title)}, version ${latest.n}">` : ''}
        <p class="small muted" style="margin:0">The expert will look at ${e.piece.versions.length > 1 ? `your newest photo (version ${latest.n})` : 'this photo'}. A clear, straight-on photo in daylight gives the best reading.</p>
        <fieldset><legend>What stage is it at?</legend><div class="chips">${EXPERT_STAGES.map(([k, l]) => `<button type="button" class="chip" data-act="ex-stage" data-k="${k}" aria-pressed="${e.stage === k}">${l}</button>`).join('')}</div></fieldset>
        <fieldset><legend>What would you like looked at? <span style="font-weight:400">(up to four)</span></legend><div class="chips">${EXPERT_FOCUS.map(([k, l]) => `<button type="button" class="chip" data-act="ex-focus" data-k="${k}" aria-pressed="${e.focus.includes(k)}">${l}</button>`).join('')}</div></fieldset>
        <div class="field"><label for="exNote">Anything the expert should know? <span style="font-weight:400">(optional)</span></label>
          <textarea id="exNote" rows="3" maxlength="800" placeholder="What you're after, what's bothering you, the paper or support…">${esc(e.note)}</textarea></div>
      </div>`;
    }
  }
  if (e.notice) html += `<p class="sys err" role="alert">${esc(e.notice)}${e.noticeAct || ''}</p>`;
  if (e.busy) html += '<div class="thinking" aria-label="The expert is looking"><i></i><i></i><i></i></div><p class="sys">The Art Expert is looking closely. This usually takes 20 to 40 seconds.</p>';
  thread.innerHTML = html;

  let c = '';
  if (intake) {
    if (!(e.blocked && !(e.credits > 0))) c = `<button class="btn primary block" data-act="ex-ask"${e.busy || !latest ? ' disabled' : ''}>${e.busy ? 'Looking closely…' : 'Ask the Art Expert'}</button>
      <p class="small muted" style="margin:6px 0 0;text-align:center">Uses one tutor conversation. Questions on it for the next day are included.${e.fresh ? ' <button class="link-btn small" data-act="ex-cancel-fresh">Cancel</button>' : ''}</p>`;
  } else {
    c = `${e.canCompare ? `<button class="btn primary block" data-act="ex-compare"${e.busy ? ' disabled' : ''}>${icon('camera')}Show the expert your newest photo (version ${latest.n})</button>` : ''}
      <div class="btn-row">
        <button class="btn outline small" data-act="ex-new-photo"${e.busy ? ' disabled' : ''}>${icon('camera')}Add a newer photo</button>
        <button class="btn outline small" data-act="ex-fresh"${e.busy ? ' disabled' : ''}>Start a fresh look</button>
      </div>
      <form class="send-row" data-form="ex-chat">
        <label class="sr" for="exReply">Ask the Art Expert</label>
        <textarea id="exReply" rows="1" placeholder="Ask about it, or explain what you meant…" ${e.busy ? 'disabled' : ''}></textarea>
        <button class="send-btn" type="submit" aria-label="Send"${e.busy ? ' disabled' : ''}>${icon('send')}</button>
      </form>`;
  }
  composer.innerHTML = `<div class="inner">${c}</div>`;
  if (scroll) window.scrollTo({ top: document.body.scrollHeight, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
async function expertCall(path, body) {
  const e = state.expert; if (!e || e.busy) return;
  const note = document.getElementById('exNote'); if (note) e.note = note.value;
  e.busy = true; e.notice = null; e.noticeAct = ''; drawExpert();
  try {
    const r = await api(`/api/expert/${e.id}/${path}`, { body, timeout: 120000 });
    if (state.expert !== e) return;
    Object.assign(e, r, { fresh: false, stage: null, focus: [], note: '' });
  } catch (err) {
    e.notice = err.message;
    if (err.status === 402 && anyMember() && !betaOn()) e.noticeAct = ' <a href="#/account">Top up</a>';
    else if (err.status === 402 || err.status === 403) e.noticeAct = ` <a href="#/plan">${joinLabel()}</a>`;
  } finally {
    e.busy = false;
    loadMe().then(() => { const sub = document.querySelector('[data-subline]'); if (sub && state.expert === e) sub.textContent = expertSubline(e); });
    if (state.expert === e && document.querySelector('[data-thread]')) drawExpert();
  }
}
async function expertNewPhoto() {
  const e = state.expert; if (!e) return;
  const file = await pickPhoto(); if (!file) return;
  let photo; try { photo = await readPhoto(file); } catch (err) { toast(err.message); return; }
  toast('Saving the new photo…');
  try {
    await api(`/api/portfolio/pieces/${e.id}/versions`, { body: { image: photo.full, thumb: photo.thumb } });
    state.portfolio = null; state.piece = null;
    const r = await api('/api/expert/' + e.id);
    if (state.expert === e) { Object.assign(e, r); drawExpert(); toast('Saved. Show it to the expert when you\'re ready.'); }
  } catch (err) { toast(err.message); }
}
function expertMore() {
  const e = state.expert; if (!e) return;
  openSheet(`<div class="head"><h2>Art Expert</h2><button class="icon-btn" data-act="close-sheet" aria-label="Close">${icon('close')}</button></div>
    <div class="list">
      <a class="row" href="#/piece/${e.id}"><span class="grow"><span class="title">Open the piece</span></span>${icon('chev', 'chev')}</a>
      ${e.messages.length ? `<button class="row" data-act="ex-clear"><span class="grow"><span class="title">Clear this conversation</span><span class="sub">Deletes what the expert has said about this piece</span></span></button>` : ''}
    </div>`, { label: 'Art Expert options' });
}

// ---------- Details for buyers: colours, tags, and the hospitality catalogue ----------
// Colours are measured here from the photo with the same method as Colour Companion (hues
// weighted by how vivid they are), so nothing heavy runs on the server. Tags are suggested by
// AI on the server and checked by the artist.
const COLOUR_FAMILIES = [[15, 'red'], [40, 'orange'], [55, 'ochre'], [70, 'yellow'], [160, 'green'], [195, 'teal'], [255, 'blue'], [290, 'violet'], [340, 'pink'], [361, 'red']];
function colourFamily(h, s, l) {
  if (s < 0.15) return l > 0.82 ? 'white' : l < 0.18 ? 'black' : 'grey';
  if ((h < 45 || h > 340) && l < 0.4 && s < 0.65) return 'brown';
  for (const [max, name] of COLOUR_FAMILIES) if (h < max) return name;
  return 'red';
}
function hsl2hex(h, s, l) {
  h = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return '#' + [r, g, b].map(v => Math.round((v + m) * 255).toString(16).padStart(2, '0')).join('');
}
function rgb2hsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b); let h = 0, s = 0; const l = (max + min) / 2;
  if (max !== min) { const d = max - min; s = l > 0.5 ? d / (2 - max - min) : d / (max + min); h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4; h *= 60; }
  return [h, s, l];
}
function analyseColours(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const N = 100, cv = document.createElement('canvas'); cv.width = N; cv.height = N;
        const ctx = cv.getContext('2d'); ctx.drawImage(img, 0, 0, N, N);
        const d = ctx.getImageData(0, 0, N, N).data;
        const buckets = Array.from({ length: 24 }, () => ({ w: 0, h: 0, s: 0, l: 0, n: 0 }));
        const greys = { n: 0, l: 0 }; let lSum = 0, warm = 0, cool = 0, total = 0;
        for (let i = 0; i < d.length; i += 4) {
          const [h, sat, l] = rgb2hsl(d[i], d[i + 1], d[i + 2]); lSum += l; total++;
          if (sat < 0.12 || l < 0.06 || l > 0.96) { greys.n++; greys.l += l; continue; }
          const b = buckets[Math.floor(h / 15) % 24]; b.w += sat; b.h += h * sat; b.s += sat * sat; b.l += l * sat; b.n++;
          if (h < 70 || h > 330) warm += sat; else if (h > 150 && h < 290) cool += sat;
        }
        const live = buckets.filter(b => b.w > 0).sort((a, b) => b.w - a.w);
        const all = live.reduce((t, b) => t + b.n, 0) + greys.n;
        const palette = live.slice(0, 5).map(b => { const h = b.h / b.w, sat = Math.min(b.s / b.w, 1), l = Math.min(Math.max(b.l / b.w, 0.2), 0.8);
          return { hex: hsl2hex(h, sat, l), share: Math.round(b.n / all * 100) / 100, family: colourFamily(h, sat, l), h, s: sat, l }; });
        if (greys.n / total > 0.25) { const gl = greys.l / greys.n; palette.push({ hex: hsl2hex(0, 0, gl), share: Math.round(greys.n / all * 100) / 100, family: colourFamily(0, 0, gl), h: 0, s: 0, l: gl }); }
        palette.sort((a, b) => b.share - a.share);
        const top = live[0] ? palette.find(p => p.s > 0) || palette[0] : palette[0];
        if (!top) return reject(new Error('No colours found'));
        const avgL = lSum / total;
        resolve({ colours: {
          dominant: top.hex, palette: palette.slice(0, 6).map(({ hex, share, family }) => ({ hex, share, family })),
          temperature: warm > cool * 1.3 ? 'warm' : cool > warm * 1.3 ? 'cool' : 'neutral',
          lightness: avgL > 0.62 ? 'light' : avgL < 0.38 ? 'dark' : 'mid',
          companions: { complementary: hsl2hex(top.h + 180, top.s, top.l), analogous: [hsl2hex(top.h - 30, top.s, top.l), hsl2hex(top.h + 30, top.s, top.l)] }
        }, aspect: img.naturalWidth / img.naturalHeight });
      } catch (e) { reject(e); }
    };
    img.onerror = () => reject(new Error('Could not load the photo'));
    img.src = src;
  });
}
const TAG_LABELS = { subject: 'Subject', style: 'Style', mood: 'Mood', suits: 'Suits' };
// The artist's tier for hotels and businesses: First Walls, New Light, Landmark.
async function loadStanding() {
  try { state.standing = await api('/api/catalogue/me'); } catch (e) { state.standing = null; }
  return state.standing;
}
function standingLine(st) {
  if (!st) return '';
  if (st.tier === 'first_walls') return `You're a <b>First Walls</b> artist. Your first hotel or business placement moves you to New Light.`;
  if (st.tier === 'new_light') return `You're a <b>New Light</b> artist, with ${st.points} of ${st.landmarkAt} points towards Landmark.`;
  return `You're a <b>Landmark</b> artist.`;
}
function tiersSheet() {
  const st = state.standing; if (!st) return;
  const bar = Math.min(100, Math.round(st.points / st.landmarkAt * 100));
  openSheet(`<div class="head"><h2>Artist tiers</h2><button class="icon-btn" data-act="close-sheet" aria-label="Close">${icon('close')}</button></div>
    <p class="muted">Hotels and businesses choose from three groups of UAH artists. You move up as your work is placed and sold.</p>
    <ol class="tier-list">
      <li class="${st.tier === 'first_walls' ? 'on' : ''}"><b>First Walls</b><span>Artists chosen by UAH who haven't yet been placed with a hotel. Hotels that buy from First Walls are the ones who discovered you.</span></li>
      <li class="${st.tier === 'new_light' ? 'on' : ''}"><b>New Light</b><span>Your first hotel or business placement moves you here automatically. Another hotel has already chosen you.</span></li>
      <li class="${st.tier === 'landmark' ? 'on' : ''}"><b>Landmark</b><span>Artists hotels seek out. ${st.landmarkAt} points, with at least one placement, confirmed by UAH.</span></li>
    </ol>
    <div class="card pad section" style="gap:8px">
      <b>Your points: ${st.points}</b>
      <div class="tier-bar" role="img" aria-label="${st.points} of ${st.landmarkAt} points"><span style="width:${bar}%"></span></div>
      <span class="small muted">${st.placements} placement${st.placements === 1 ? '' : 's'} (3 points each) · ${st.commissions} commission${st.commissions === 1 ? '' : 's'} (3 points each) · ${money(st.sales)} of sales through UAH (1 point per £500; ${money(st.towardsNextSalePoint)} to the next point)</span>
      <span class="small muted">Points add up over your whole career, and nobody moves down a tier.</span>
    </div>`, { label: 'Artist tiers' });
}
async function loadBuyerDetails(p) {
  let r;
  try { [r] = await Promise.all([api('/api/index/' + p.id), loadStanding()]); } catch (e) { const b = document.querySelector('[data-buyer-details]'); if (b) b.innerHTML = `<p class="small muted" style="margin:0">${esc(e.message)}</p>`; return; }
  if (!state.piece || state.piece.id !== p.id) return;
  state.buyer = Object.assign({ pieceId: p.id, busy: false }, r);
  drawBuyerDetails();
  // Measure the colours if they're missing or from an older photo.
  const latest = p.versions[p.versions.length - 1];
  if (latest && (!r.index || !r.index.colours || r.index.versionId !== latest.id)) {
    try {
      const a = await analyseColours(latest.full);
      const saved = await api(`/api/index/${p.id}/colours`, { body: { colours: a.colours, aspect: a.aspect } });
      if (state.buyer && state.buyer.pieceId === p.id) { state.buyer.index = saved.index; drawBuyerDetails(); }
    } catch (e) { /* colours are a nice-to-have */ }
  }
}
function drawBuyerDetails() {
  const b = state.buyer; const box = document.querySelector('[data-buyer-details]'); if (!b || !box) return;
  const i = b.index || {}, c = i.colours, t = i.tags;
  const sw = c ? `<div class="bd-colours" aria-label="Colours: ${esc(c.families.join(', '))}">${c.palette.map(x => `<span class="bd-sw" style="background:${x.hex}" title="${esc(x.family)}"></span>`).join('')}
      <span class="small muted">${esc([c.temperature, c.lightness ? c.lightness + ' overall' : '', i.orientation].filter(Boolean).join(' · '))}</span></div>` : '';
  const chips = t ? Object.keys(TAG_LABELS).filter(k => t[k] && t[k].length).map(k => `<div class="bd-row"><span class="bd-k">${TAG_LABELS[k]}</span><span class="bd-v">${t[k].map(x => `<span class="bd-chip">${esc(x)}</span>`).join('')}</span></div>`).join('') : '';
  box.innerHTML = `${sw}
    ${t ? `${chips}${t.keywords && t.keywords.length ? `<p class="small muted" style="margin:0">${esc(t.keywords.join(', '))}</p>` : ''}${i.summary ? `<p class="bd-sum">${esc(i.summary)}</p>` : ''}` : ''}
    <div class="btn-row">
      ${t ? `<button class="btn outline small" data-act="bd-edit">Edit the details</button>` : ''}
      <button class="btn ${t ? 'outline' : 'primary'} small" data-act="bd-suggest"${b.busy ? ' disabled' : ''}>${b.busy ? 'Looking at the photo…' : t ? 'Ask again from the photo' : 'Fill in from the photo'}</button>
    </div>`;
  drawCatalogueRow();
}
async function buyerSuggest() {
  const b = state.buyer; if (!b || b.busy) return;
  b.busy = true; drawBuyerDetails();
  try { const r = await api(`/api/index/${b.pieceId}/suggest`, { body: {}, timeout: 90000 }); b.index = r.index; }
  catch (e) { toast(e.message); }
  b.busy = false; if (state.buyer === b) drawBuyerDetails();
}
function buyerEditSheet() {
  const b = state.buyer; if (!b) return;
  const t = (b.index && b.index.tags) || {}, v = b.vocab;
  openSheet(`<div class="head"><h2>Details for buyers</h2><button class="icon-btn" data-act="close-sheet" aria-label="Close">${icon('close')}</button></div>
    <form class="section" data-form="bd-tags">
      ${Object.keys(TAG_LABELS).map(k => `<fieldset class="bd-fs"><legend>${TAG_LABELS[k]}</legend><div class="chips">${v[k].map(w => `<label class="chip-check"><input type="checkbox" name="${k}" value="${esc(w)}"${(t[k] || []).includes(w) ? ' checked' : ''}><span>${esc(w)}</span></label>`).join('')}</div></fieldset>`).join('')}
      <div class="field"><label for="bdK">Keywords <span style="font-weight:400">(separate with commas)</span></label><input id="bdK" name="keywords" value="${esc((t.keywords || []).join(', '))}" placeholder="e.g. coniston, morning mist"></div>
      <div class="field"><label for="bdS">One line for a curator</label><textarea id="bdS" name="summary" rows="2" maxlength="240">${esc((b.index && b.index.summary) || '')}</textarea></div>
      <button class="btn primary block" type="submit">Save the details</button>
    </form>`, { label: 'Details for buyers' });
}
async function submitBuyerTags(form) {
  const b = state.buyer; if (!b) return;
  const tags = {}; for (const k of Object.keys(TAG_LABELS)) tags[k] = [...form.querySelectorAll(`input[name="${k}"]:checked`)].map(x => x.value);
  tags.keywords = form.keywords.value.split(',').map(x => x.trim()).filter(Boolean);
  try { const r = await api(`/api/index/${b.pieceId}/tags`, { body: { tags, summary: form.summary.value } }); b.index = r.index; closeSheet(); toast('Saved.'); drawBuyerDetails(); }
  catch (e) { toast(e.message); }
}
function drawCatalogueRow() {
  const b = state.buyer; const row = document.querySelector('[data-catalogue-row]'); if (!b || !row) return;
  const e = b.catalogue, st = e && e.status;
  const what = e ? [e.original ? (e.originalSold ? 'the original (sold)' : 'the original') : '', e.prints ? `prints at ${money(e.printPrice)} each` : ''].filter(Boolean).join(' and ') + (e.commission ? `, ${e.commission}% commission` : '') + (e.placeName ? `, of ${e.placeName}` : '')
    + (e.original && !e.originalSold ? (e.lodge === 'held' ? '. The original is at the gallery, ready to go' : e.lodge === 'sending' ? '. We\'re expecting the original at the gallery' : `. You'll send the original within ${e.dispatchDays / 7} week${e.dispatchDays === 7 ? '' : 's'} of an order`) : '') : '';
  let html;
  if (st === 'offered') html = `<div class="shop-state wait">${icon('clock')}<span class="grow"><b>Offered to the hospitality catalogue</b><span class="small muted">UAH will look at it soon: ${esc(what)}.</span></span><button class="link-btn small" data-act="cat-withdraw">Cancel</button></div>`;
  else if (st === 'included') html = `<div class="shop-state live">${icon('check')}<span class="grow"><b>In the hospitality catalogue</b><span class="small muted">Offered: ${esc(what)}. We'll contact you before anything is agreed.</span></span><button class="link-btn small" data-act="cat-offer">Change</button><button class="link-btn small" data-act="cat-withdraw">Take it out</button></div>`;
  else html = `${st === 'declined' ? `<div class="shop-state">${icon('info')}<span class="grow"><b>Not included last time</b>${e.adminNote ? `<span class="small muted">${esc(e.adminNote)}</span>` : ''}</span></div>` : ''}
    <div class="cat-offer"><span class="grow"><b>Hotels and businesses</b><span class="small muted">UAH puts art packages together for hotels, restaurants and offices. Offer this piece, as an original or as prints, to be considered.</span></span>
    <button class="btn outline small" data-act="cat-offer">Offer it</button></div>`;
  const stg = state.standing;
  if (stg) html += `<p class="small muted" style="margin:0">${standingLine(stg)} <button class="link-btn small" data-act="tiers">How the tiers work</button></p>`;
  row.innerHTML = html;
}
function catalogueSheet() {
  const b = state.buyer, p = state.piece && state.piece.data; if (!b || !p) return;
  const e = b.catalogue || {}, sale = p.sale || {};
  openSheet(`<div class="head"><h2>The UAH hospitality catalogue</h2><button class="icon-btn" data-act="close-sheet" aria-label="Close">${icon('close')}</button></div>
    <p class="muted">A curated collection, separate from the web shop, that UAH draws on to put art together for hotels, restaurants and businesses. When a client is interested, we contact you before anything is agreed.</p>
    <div class="cat-terms"><b>The terms</b>
      <span>Your original has one price everywhere: ${sale.original ? `<b>${money(sale.original)}</b>, ` : ''}the same as on the web shop.</span>
      <span>If it sells through the catalogue, UAH's commission is <b>${b.commission}%</b> of your price${b.commission === b.commissionRates.member ? ' (the members\' rate)' : ` (${b.commissionRates.member}% for Academy members)`}, so you'd receive ${sale.original ? `<b>${money(sale.original * (100 - b.commission) / 100)}</b>` : 'the rest'}. Framing, hanging and curation are charged to the client separately.</span>
      <span>Prints for hotels are priced by you, per print. We print them here, and the giclée printing comes out of your share at the members' rate (20% off). Mounting and framing are part of the hotel's order, so they don't come out of your price.</span>
      <span>If the original sells in one place, it comes off the other.</span>
      <span>Once included, it can appear on UAH's <a href="/hospitality" target="_blank" rel="noopener">page for hotels</a> with your name and its description, never its price. Ask us and we'll keep it off that page.</span>
      <span>Everything for a hotel goes through the gallery: you send the work to UAH, and we check, frame where needed and deliver it with the rest of the hotel's order.</span></div>
    <form class="section" data-form="cat-offer">
      <label class="check"><input type="checkbox" name="original"${(e.status ? e.original : !!sale.original) && !(sale.shop && sale.shop.status === 'sold') ? ' checked' : ''}${sale.original && !(sale.shop && sale.shop.status === 'sold') ? '' : ' disabled'}> The original${sale.shop && sale.shop.status === 'sold' ? ' (already sold)' : sale.original ? ` at ${money(sale.original)}` : ' (set a price first)'}</label>
      <fieldset class="bd-fs" data-orig-only><legend>Where will the original be?</legend><div class="chips">
        <label class="chip-check"><input type="radio" name="where" value="artist"${e.lodge === 'held' || e.lodge === 'sending' ? '' : ' checked'}><span>With me: I'll send it when a hotel order is confirmed</span></label>
        <label class="chip-check"><input type="radio" name="where" value="uah"${e.lodge === 'held' || e.lodge === 'sending' ? ' checked' : ''}><span>${e.lodge === 'held' ? 'At UAH (it has arrived)' : 'I\'ll lodge it at UAH'}</span></label></div>
        <span class="small muted">Pieces held at the gallery are shown to hotels as ready now, which makes them an easier choice.</span></fieldset>
      <div class="field" data-orig-only><label for="catD">If it's with you, you can get it to UAH within</label><select id="catD" name="dispatchDays">${[7, 14, 21, 28].map(d => `<option value="${d}"${(e.dispatchDays || 14) === d ? ' selected' : ''}>${d / 7} week${d === 7 ? '' : 's'} of an order being confirmed</option>`).join('')}</select></div>
      <label class="check" data-orig-only><input type="checkbox" name="readyToHang"${e.readyToHang ? ' checked' : ''}> ${is3D(p.medium) ? 'It\'s ready to display, with any fixings, plinth or stand it needs, and a label.' : 'It\'s framed and ready to hang (D-rings and cord, a label on the back). <span class="small muted">If not, UAH frames it.</span>'}</label>
      <div class="field"><label for="catC">Is it of a particular place?</label><select id="catC" name="place" required>${placeOptions(e.place)}</select><span class="small muted">The county it shows, if it shows one. Hotels love art of their own area. Abstracts, still lifes and most 3D work aren't of a particular place, and suit hotels anywhere.</span></div>
      ${is3D(p.medium) ? `<p class="small muted" style="margin:0">3D works are offered as the original. Transport and installation are arranged with UAH for each hotel.</p>` : `<label class="check"><input type="checkbox" name="prints"${e.prints ? ' checked' : ''}> Prints, for several rooms <span class="small muted">(we print and frame them here from your print file)</span></label>`}
      <div class="field"${is3D(p.medium) ? ' hidden' : ''}><label for="catP">Your price for each print (£)</label><input id="catP" name="printPrice" inputmode="numeric" value="${e.printPrice || sale.prints || ''}" placeholder="e.g. 45"><span class="small muted">Hotels often want several copies. We'll agree the sizes and quantities with you.</span></div>
      <div class="field"><label for="catN">Anything UAH should know <span style="font-weight:400">(optional)</span></label><textarea id="catN" name="note" rows="2" maxlength="600" placeholder="Other sizes, a matching series, framing…">${esc(e.note || '')}</textarea></div>
      <label class="check"><input type="checkbox" name="commissions"${b.openToCommissions ? ' checked' : ''}> I'm open to commissions for hotels and businesses <span class="small muted">(applies to all your work)</span></label>
      <label class="check"><input type="checkbox" name="agree" required> When a hotel chooses this piece, I'll answer within a few days, get the work to UAH by the date I give, and not sell it elsewhere while it's held for the hotel (up to 14 days).</label>
      <p class="small muted" role="alert" data-msg></p>
      <button class="btn primary block" type="submit">${e.status === 'included' ? 'Save the changes' : 'Agree and offer it'}</button>
    </form>`, { label: 'Hospitality catalogue' });
}
async function submitCatalogue(form) {
  const b = state.buyer; if (!b) return;
  const msg = form.querySelector('[data-msg]'); const btn = form.querySelector('button[type=submit]'); btn.disabled = true; msg.textContent = '';
  try {
    if (form.commissions.checked !== !!b.openToCommissions) { await api('/api/catalogue/commissions', { body: { open: form.commissions.checked } }); b.openToCommissions = form.commissions.checked; }
    const where = form.querySelector('input[name=where]:checked');
    const r = await api(`/api/catalogue/${b.pieceId}/offer`, { body: { original: form.original.checked, prints: !!(form.prints && form.prints.checked), place: form.place.value, printPrice: form.printPrice.value, note: form.note.value,
      where: where ? where.value : 'artist', readyToHang: form.readyToHang.checked, dispatchDays: form.dispatchDays.value, agree: form.agree.checked }, timeout: 90000 });
    b.catalogue = r.catalogue; if (r.index) b.index = r.index;
    closeSheet(); toast(r.catalogue.status === 'included' ? 'Saved.' : 'Offered. UAH will look at it soon.'); drawBuyerDetails();
  } catch (e) { msg.textContent = e.message; btn.disabled = false; }
}
async function catalogueWithdraw(el) {
  const b = state.buyer; if (!b) return;
  if (!confirmTwice(el, 'Tap again to confirm')) return;
  try { const r = await api(`/api/catalogue/${b.pieceId}/withdraw`, { body: {} }); b.catalogue = r.catalogue; toast('Taken out of the catalogue.'); drawCatalogueRow(); }
  catch (e) { toast(e.message); }
}
function eventSheet(id) {
  const a = (state.adminArtists || []).find(x => String(x.id) === String(id)); if (!a) return;
  openSheet(`<div class="head"><h2>Record for ${esc(a.name)}</h2><button class="icon-btn" data-act="close-sheet" aria-label="Close">${icon('close')}</button></div>
    <form class="section" data-form="ev-add" data-id="${a.id}">
      <fieldset class="bd-fs"><legend>What happened?</legend><div class="chips">
        <label class="chip-check"><input type="radio" name="kind" value="placement" checked><span>Hotel or business placement</span></label>
        <label class="chip-check"><input type="radio" name="kind" value="commission"><span>Commission completed</span></label>
        <label class="chip-check"><input type="radio" name="kind" value="sale"><span>Gallery sale</span></label></div></fieldset>
      <div class="field"><label for="evC">Hotel or business <span style="font-weight:400">(not needed for a gallery sale)</span></label><input id="evC" name="client" maxlength="120"></div>
      <div class="field"><label for="evA">Sale price (£) <span style="font-weight:400">(gallery sales)</span></label><input id="evA" name="amount" inputmode="numeric"></div>
      <div class="field"><label for="evN">Note <span style="font-weight:400">(optional)</span></label><input id="evN" name="note" maxlength="300" placeholder="e.g. 12 A2 prints for the bedrooms"></div>
      <p class="small muted">A print order for a hotel counts as a placement. Sales on the web shop are counted automatically.</p>
      <p class="small muted" role="alert" data-msg></p>
      <button class="btn primary block" type="submit">Record it</button>
    </form>`, { label: 'Record a sale or placement' });
}
function soldSheet(id) {
  openSheet(`<div class="head"><h2>Original sold to a client</h2><button class="icon-btn" data-act="close-sheet" aria-label="Close">${icon('close')}</button></div>
    <p class="muted">This marks the original sold, takes it off the web shop, and counts as a hotel or business placement for the artist.</p>
    <form class="section" data-form="cat-sold" data-id="${id}">
      <div class="field"><label for="soC">Which hotel or business?</label><input id="soC" name="client" maxlength="120" required></div>
      <p class="small muted" role="alert" data-msg></p>
      <button class="btn primary block" type="submit">Mark it sold</button>
    </form>`, { label: 'Original sold to a client' });
}
async function screenCatalogueAdmin(query, seq) {
  if (!loggedIn() || !state.me.isAdmin) return go('/account');
  loading('studio');
  const [r, ar] = await Promise.all([api('/api/admin/catalogue'), api('/api/admin/artists')]);
  if (seq !== renderSeq) return;
  state.adminArtists = ar.artists;
  const artistCard = (a) => `<article class="card pad shop-req" data-artist="${a.id}">
      <div class="artist-top"><span class="grow"><b>${esc(a.name)}</b><span class="small muted">${esc(a.email)}${a.openToCommissions ? ' · open to commissions' : ''}</span></span><span class="tier-tag t-${a.tier}">${esc(a.tierName)}</span></div>
      <div class="tier-bar" role="img" aria-label="${a.points} of ${a.landmarkAt} points"><span style="width:${Math.min(100, Math.round(a.points / a.landmarkAt * 100))}%"></span></div>
      <span class="small">${a.points} points · ${a.placements} placement${a.placements === 1 ? '' : 's'} · ${a.commissions} commission${a.commissions === 1 ? '' : 's'} · ${money(a.sales)} sales</span>
      ${a.events.length ? `<details><summary class="small">History</summary><ul class="ev-list">${a.events.map(e => `<li><span>${esc({ placement: 'Placement', commission: 'Commission', sale: 'Sale' }[e.kind])}${e.client ? `: ${esc(e.client)}` : ''}${e.title ? ` · ${esc(e.title)}` : ''}${e.amount ? ` · ${money(e.amount)}` : ''} <span class="muted">(${esc(e.source)}, ${fmtDate(e.at)})</span></span><button class="link-btn small" data-act="ev-del" data-id="${e.id}" aria-label="Remove this entry">Remove</button></li>`).join('')}</ul></details>` : ''}
      <div class="btn-row">${a.eligibleForLandmark ? `<button class="btn primary small" data-act="make-landmark" data-id="${a.id}">${icon('check')}Make Landmark</button>` : ''}
        <button class="btn outline small" data-act="ev-add" data-id="${a.id}">Record a sale or placement</button></div>
    </article>`;
  const q = (query.get('q') || '').toLowerCase().trim();
  const words = (x) => [x.title, x.artist, x.tierName, x.medium, x.summary, x.orientation, ...(x.colours ? x.colours.families || [] : []), ...Object.values(x.tags || {}).flat()].join(' ').toLowerCase();
  const match = (x) => !q || q.split(/\s+/).every(w => words(x).includes(w));
  const offered = r.entries.filter(x => x.status === 'offered'), included = r.entries.filter(x => x.status === 'included' && match(x)), other = r.entries.filter(x => !['offered', 'included'].includes(x.status));
  const card = (x) => `<article class="card pad shop-req" data-cat="${x.id}">
      <div class="shop-req-top">${x.thumb ? `<a href="${esc(x.full)}" target="_blank" rel="noopener"><img src="${esc(x.thumb)}" alt="${esc(x.title)}"></a>` : ''}
        <div class="grow"><b>${esc(x.title)}</b><span class="small muted">${esc(x.artist)} · <span class="tier-tag t-${x.tier}">${esc(x.tierName)}</span>${x.openToCommissions ? ' · open to commissions' : ''}</span>
          <span class="small">${[x.original && x.price ? `Original ${money(x.price)}${x.originalSold ? ' (sold)' : ''}` : '', x.prints ? `Prints ${money(x.printPrice)} each` : '', x.commission ? `${x.commission}% commission` : '', x.medium, x.size ? `${x.size.w} × ${x.size.h} cm` : '', x.orientation].filter(Boolean).map(esc).join(' · ')}</span></div></div>
      ${x.colours ? `<div class="bd-colours">${x.colours.palette.map(c => `<span class="bd-sw" style="background:${c.hex}"></span>`).join('')}<span class="small muted">${esc([x.colours.temperature, ...(x.colours.families || [])].filter(Boolean).join(', '))}</span></div>` : ''}
      ${x.tags ? `<p class="small" style="margin:0">${esc(['subject', 'style', 'mood', 'suits'].flatMap(k => x.tags[k] || []).join(' · '))}</p>` : ''}
      ${x.summary ? `<p class="bd-sum">${esc(x.summary)}</p>` : ''}
      ${x.note ? `<p class="small muted" style="margin:0">Artist's note: ${esc(x.note)}</p>` : ''}
      ${x.original && !x.originalSold ? `<p class="small" style="margin:0">${x.lodge === 'held' ? 'The original is at the gallery.' : x.lodge === 'sending' ? '<b>On its way to the gallery.</b>' : `The original is with the artist: to UAH within ${x.dispatchDays / 7} week${x.dispatchDays === 7 ? '' : 's'} of an order.`} ${x.readyToHang ? 'Framed, ready to hang.' : 'Needs framing.'}
        ${x.lodge === 'held' ? `<button class="link-btn small" data-act="cat-lodge" data-id="${x.id}" data-v="0">Back with the artist</button>` : `<button class="link-btn small" data-act="cat-lodge" data-id="${x.id}" data-v="1">Received at UAH</button>`}</p>` : ''}
      ${x.status === 'offered' ? `<div class="btn-row"><button class="btn primary small" data-act="cat-include" data-id="${x.id}">${icon('check')}Include</button>
        <button class="btn outline small" data-act="cat-decline" data-id="${x.id}">Decline</button></div>
        <form class="section" data-form="cat-decline" data-id="${x.id}" hidden><div class="field"><label for="cd${x.id}">A short note for the artist <span style="font-weight:400">(optional)</span></label><textarea id="cd${x.id}" name="note" rows="2" maxlength="300"></textarea></div>
        <button class="btn outline small" type="submit">Send decline</button></form>`
      : `<div class="btn-row"><span class="tag ${x.status === 'included' ? 'navy' : ''}">${{ included: 'In the catalogue', declined: 'Declined', withdrawn: 'Withdrawn by the artist' }[x.status] || x.status}</span>${x.status === 'included' && x.original && !x.originalSold ? `<button class="btn outline small" data-act="cat-sold" data-id="${x.id}">Original sold to a client</button>` : ''}</div>`}
    </article>`;
  mount(`<div class="topbar">${backBtn('#/account', 'Back to your account')}<span class="crumb">Hospitality catalogue</span></div>
    <div class="body">
      <div class="lesson-hero"><h1>Hospitality catalogue</h1><p class="muted">Pieces artists have offered for hotels and businesses. Separate from the web shop: including a piece doesn't list or sell anything.</p></div>
      <a class="row card" href="#/hotel-admin" style="margin-bottom:14px"><span class="grow"><span class="title">Hotel page and enquiries</span><span class="sub">What hotels see, works from the WordPress shop, and enquiries</span></span>${icon('chev', 'chev')}</a>
      ${ar.artists.some(a => a.eligibleForLandmark) ? `<div class="note">${ar.artists.filter(a => a.eligibleForLandmark).length} artist${ar.artists.filter(a => a.eligibleForLandmark).length === 1 ? ' is' : 's are'} ready for Landmark: see Artists below.</div>` : ''}
      <section class="section"><div class="section-head"><h2 style="font-size:17px">Offered (${offered.length})</h2></div>
        ${offered.length ? offered.map(card).join('') : '<p class="small muted">Nothing waiting.</p>'}</section>
      <section class="section"><div class="section-head"><h2 style="font-size:17px">In the catalogue (${included.length})</h2></div>
        <form class="send-row" data-form="cat-search" role="search"><label class="sr" for="catQ">Search the catalogue</label>
          <input id="catQ" name="q" value="${esc(q)}" placeholder="e.g. calm blue landscape bedroom"><button class="send-btn" type="submit" aria-label="Search">${icon('search')}</button></form>
        ${included.length ? included.map(card).join('') : `<p class="small muted">${q ? 'Nothing matches that.' : 'Nothing included yet.'}</p>`}</section>
      ${other.length ? `<section class="section"><div class="section-head"><h2 style="font-size:17px">Recent</h2></div>${other.map(card).join('')}</section>` : ''}
      <section class="section" id="artists-admin"><div class="section-head"><h2 style="font-size:17px">Artists (${ar.artists.length})</h2></div>
        <p class="small muted" style="margin:0">First Walls → New Light at the first placement, automatically. Landmark at ${ar.rules.landmark} points with at least one placement, when you confirm it. Placements and commissions 3 points; sales 1 point per £${ar.rules.salePounds}.</p>
        ${ar.artists.length ? ar.artists.map(artistCard).join('') : '<p class="small muted">No artists yet.</p>'}</section>
    </div>`, { nav: 'studio', title: 'Hospitality catalogue' });
}

// ---------- Hotel requests, for artists ----------
async function screenHotelRequests(query, seq) {
  if (!loggedIn()) return go('/login');
  loading('portfolio');
  const r = await api('/api/hotel-requests');
  if (seq !== renderSeq) return;
  const dnice = (d) => new Date(d).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  const item = (i) => `<article class="card pad shop-req">
      <div class="shop-req-top">${i.thumb ? `<img src="${esc(i.thumb)}" alt="" loading="lazy">` : ''}
        <div class="grow"><b>${esc(i.title)}</b><span class="small muted">${i.format === 'print' ? `${plural(i.copies, 'print')}: we print and frame them at the gallery from your print file` : 'The original'}</span>
        <span class="small">${i.status === 'asked' ? `Needed at the gallery by <b>${esc(dnice(i.sendBy))}</b>` : i.status === 'confirmed' ? `You said it will reach the gallery by <b>${esc(dnice(i.readyBy))}</b>. Thank you.` : 'It has arrived at the gallery. Thank you.'}</span></div></div>
      ${i.status === 'asked' ? `<form class="section" data-form="hr-yes" data-id="${i.id}">
        <div class="field"><label for="hr${i.id}">${i.format === 'print' ? 'I can send the print file by' : 'It can reach the gallery by'}</label><input id="hr${i.id}" name="readyBy" type="date" value="${esc(String(i.sendBy).slice(0, 10))}" required></div>
        <div class="field"><label for="hn${i.id}">A note for UAH <span style="font-weight:400">(optional)</span></label><input id="hn${i.id}" name="note" maxlength="400"></div>
        <div class="btn-row"><button class="btn primary small" type="submit">${icon('check')}Yes, I'll send it</button><button class="btn outline small" type="button" data-act="hr-no">I can't</button></div>
        ${i.format === 'print' ? '' : `<p class="small muted" style="margin:0">Please don't sell it elsewhere while it's held for the hotel${i.holdUntil ? `, until ${esc(dnice(i.holdUntil))}` : ''}.</p>`}</form>` : ''}
    </article>`;
  mount(`<div class="topbar">${backBtn('#/account', 'Back to your account')}<span class="crumb">Hotel requests</span></div>
    <div class="body">
      <div class="lesson-hero"><h1>Hotel requests</h1><p class="muted">When a hotel client of UAH chooses your work, it appears here. Send it to the gallery and we'll frame, deliver and hang it with the rest of their order.</p></div>
      ${r.requests.length ? r.requests.map(item).join('') : '<p class="small muted">Nothing at the moment. Offer pieces to the hospitality catalogue from their page in your portfolio.</p>'}
      <p class="small muted">UAH, 2–4 Brogden Street, Ulverston, Cumbria LA12 7AH</p>
    </div>`, { nav: 'portfolio', title: 'Hotel requests' });
}
async function submitHotelYes(form) {
  const btn = form.querySelector('button[type=submit]'); btn.disabled = true;
  try { await api('/api/hotel-requests/' + form.dataset.id, { body: { yes: true, readyBy: form.readyBy.value, note: form.note.value } }); toast('Thank you. We\'ll let the hotel know.'); render(); }
  catch (e) { toast(e.message); btn.disabled = false; }
}

// ---------- Community rewards ----------
async function screenRippleAdmin(query, seq) {
  if (!loggedIn() || !state.me.isAdmin) return go('/account');
  loading('studio');
  const r = await api('/api/admin/ripple');
  if (seq !== renderSeq) return;
  const s = r.settings, lim = r.limits;
  const num = (k, label, help) => `<div class="field"><label for="rp-${k}">${label}</label><input id="rp-${k}" name="${k}" type="number" inputmode="numeric" min="${lim[k][0]}" max="${lim[k][1]}" value="${s[k]}" required><span class="small muted">${help}</span></div>`;
  const choice = (c) => `<article class="card pad shop-req">
      <div class="shop-req-top">${c.thumb ? `<img src="${esc(c.thumb)}" alt="" loading="lazy">` : ''}
        <div class="grow"><b><a href="#/c/${c.id}">${esc(c.title)}</a></b><span class="small muted">${esc(c.artist || '')} · ${plural(c.count, 'member')} · ${fmtDate(c.at)}</span>
          <span class="small">${c.screens ? 'On the shop screens' : 'Not on the screens yet'}${c.catalogue === 'included' ? ' · In the hotel collection' : c.catalogue === 'offered' ? ' · Offered to the hotel collection' : ''}</span></div></div>
      <div class="btn-row">${c.screens ? `<button class="btn outline small" data-act="choice-screens" data-id="${c.id}" data-v="0">Off the screens</button>` : `<button class="btn primary small" data-act="choice-screens" data-id="${c.id}" data-v="1">On the screens now</button>`}</div>
    </article>`;
  mount(`<div class="topbar">${backBtn('#/account', 'Back to your account')}<span class="crumb">Community rewards</span></div>
    <div class="body">
      <div class="lesson-hero"><h1>Community rewards</h1><p class="muted">What comes back to artists from the community. Change the numbers as it grows.</p></div>
      <form class="section card pad" data-form="ripple-settings">
        <h2 style="font-size:17px;margin:0">The numbers</h2>
        ${num('choice_min', 'Community choice', "Different members who said I'd hang this, I'd buy this or This really moved me.")}
        ${num('buy_nudge_min', "Nudge to price it", "Members saying I'd buy this before an artist with no price is nudged to set one.")}
        ${num('digest_min', 'Weekly note', 'Reactions and comments in a week before an artist gets the Monday note.')}
        <label class="check"><input type="checkbox" name="digest_on" ${s.digest_on ? 'checked' : ''}> Send the weekly note on Monday mornings</label>
        <p class="small muted" style="margin:0">Lowering a number checks every shared piece again straight away, so new Community choices may be announced at once.</p>
        <button class="btn primary" type="submit">Save</button>
      </form>
      <section class="section"><div class="section-head"><h2 style="font-size:17px">Community choices (${r.choices.length})</h2></div>
        <p class="small muted" style="margin:0">Consider each for the shop screens and the hotel collection. Marking one as on the screens tells the artist.</p>
        ${r.choices.length ? r.choices.map(choice).join('') : '<p class="small muted">None yet.</p>'}</section>
      <section class="section"><div class="section-head"><h2 style="font-size:17px">The weekly note</h2></div>
        <p class="small" style="margin:0">${r.lastRun ? `Last sent ${fmtDate(r.lastRun.at)} to ${plural(r.lastRun.sent || 0, 'artist')}.` : 'Not sent yet. It goes out on Monday mornings.'}</p>
        <div class="btn-row"><button class="btn outline small" data-act="weekly-preview">Send me a preview</button><button class="btn outline small" data-act="weekly-send">Send to everyone now</button></div></section>
    </div>`, { nav: 'studio', title: 'Community rewards' });
}
async function submitRippleSettings(form) {
  const body = { choice_min: form.choice_min.value, buy_nudge_min: form.buy_nudge_min.value, digest_min: form.digest_min.value, digest_on: form.digest_on.checked ? 1 : 0 };
  await api('/api/admin/ripple/settings', { body, timeout: 120000 });
  toast('Saved.'); render();
}

// ---------- The page for hotels ----------
async function screenHotelAdmin(query, seq) {
  if (!loggedIn() || !state.me.isAdmin) return go('/account');
  loading('studio');
  const [r, ord, cons] = await Promise.all([api('/api/admin/hospitality'), api('/api/admin/hotel-orders'), api('/api/admin/hospitality/consultations')]);
  if (seq !== renderSeq) return;
  const sy = r.sync || {};
  const orderFor = (qid) => ord.orders.find(o => o.enquiryId === qid && o.status !== 'cancelled');
  const ITEM = { ready: 'At the gallery', asked: 'Asked the artist', confirmed: 'Artist confirmed', received: 'Arrived at UAH', declined: 'Artist can\'t send it', manual: 'Arrange by hand' };
  const dateNice = (d) => d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '';
  const order = (o) => `<article class="card pad shop-req">
      <div class="artist-top"><span class="grow"><b>${esc(o.business)}</b><span class="small muted">${o.route === 'full' ? 'Leave it to us' : 'Choose and hang it themselves'} · started ${fmtDate(o.createdAt)}</span></span>
        <span class="tier-tag ${o.allConfirmed ? 't-landmark' : ''}">${o.status === 'delivered' ? 'Delivered' : o.status === 'cancelled' ? 'Cancelled' : o.allConfirmed ? 'All confirmed' : 'Gathering'}</span></div>
      ${o.estimate && o.status !== 'delivered' && o.status !== 'cancelled' ? `<p class="small" style="margin:0">${o.allConfirmed ? 'You can promise delivery by' : 'Delivery likely by'} <b>${esc(new Date(o.estimate).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }))}</b>.</p>` : ''}
      <ul class="order-items">${o.items.map(i => `<li><span class="grow"><b>${esc(i.title)}</b> <span class="small muted">${esc(i.artist || '')} · ${i.format === 'print' ? `${plural(i.copies, 'print')}` : 'original'}${i.space ? ` · ${esc(i.space)}` : ''}</span>
          <span class="small">${esc(ITEM[i.status] || i.status)}${i.readyBy ? `, to UAH by ${esc(dateNice(i.readyBy))}` : i.sendBy && i.status === 'asked' ? `, asked for by ${esc(dateNice(i.sendBy))}` : ''}${i.note ? `. “${esc(i.note)}”` : ''}</span></span>
          ${o.status === 'gathering' || o.status === 'ready' ? `<span class="btn-row">${i.status !== 'confirmed' && i.status !== 'ready' && i.status !== 'received' ? `<button class="link-btn small" data-act="order-item" data-id="${i.id}" data-v="confirmed">Confirmed</button>` : ''}${i.status !== 'received' && i.status !== 'ready' ? `<button class="link-btn small" data-act="order-item" data-id="${i.id}" data-v="received">Arrived</button>` : ''}${i.status !== 'declined' ? `<button class="link-btn small" data-act="order-item" data-id="${i.id}" data-v="declined">Can't be sent</button>` : ''}</span>` : ''}</li>`).join('')}</ul>
      ${o.status === 'gathering' || o.status === 'ready' ? `<div class="btn-row"><button class="btn outline small" data-act="order-close" data-id="${o.id}" data-v="delivered">Delivered</button><button class="btn outline small" data-act="order-close" data-id="${o.id}" data-v="cancelled">Cancel the order</button></div>` : ''}
    </article>`;
  const open = r.enquiries.filter(q => !q.handled), done = r.enquiries.filter(q => q.handled);
  const syncLine = !sy.configured ? 'Not connected yet. On Render, add WP_HOSPITALITY_USER and WP_HOSPITALITY_APP_PASSWORD (an Application Password from Users → Profile in WordPress).'
    : sy.ok === false ? `Last try failed: ${sy.error}` : sy.at ? `Last checked ${fmtDate(sy.at)}: ${sy.count} approved work${sy.count === 1 ? '' : 's'}${sy.added ? `, ${sy.added} new` : ''}. Checks again every hour.` : 'Connected. The first check runs shortly after each restart.';
  const enq = (q) => `<article class="card pad shop-req">
      <div class="artist-top"><span class="grow"><b>${esc(q.business)}</b><span class="small muted">${esc(q.name)} · <a href="mailto:${esc(q.email)}">${esc(q.email)}</a>${q.phone ? ` · ${esc(q.phone)}` : ''} · ${fmtDate(q.at)}</span></span>
        ${q.founding ? `<span class="tier-tag t-landmark">${q.foundingConfirmed ? 'Founding Hotel' : 'Asks about Founding'}</span>` : ''}</div>
      <span class="small">${[q.location, q.spaces, q.timing].filter(Boolean).map(esc).join(' · ')}</span>
      ${q.message ? `<p class="small" style="margin:0;white-space:pre-line">${esc(q.message)}</p>` : ''}
      ${q.concept && q.concept.text ? `<p class="small" style="margin:0"><b>Curator's concept${q.concept.title ? `: ${esc(q.concept.title)}` : ''}.</b> ${esc(q.concept.text)} <span class="muted">(${plural(q.concept.messages, 'message')} in the consultation; the full conversation is in the enquiry email)</span></p>` : ''}
      ${q.route ? `<p class="small" style="margin:0"><b>${q.route === 'full' ? 'Wants to leave it to us.' : 'Wants to choose and hang it themselves.'}</b></p>` : ''}
      ${q.brief && q.brief.length ? `<p class="small" style="margin:0"><b>Proposal from the curation tool:</b> ${q.brief.map(sp => `${esc(sp.name || 'A space')}${sp.format === 'prints' ? ` (prints ×${sp.copies})` : ''}: ${sp.picks.length ? sp.picks.map(esc).join(', ') : 'no pieces chosen'}`).join('; ')}</p>` : ''}
      ${q.shortlist.length ? `<div class="hotel-picks">${q.shortlist.map(w => `<span title="${esc(w.title + ', ' + w.artist)}"><img src="${esc(w.thumb)}" alt="">${esc(w.title)}</span>`).join('')}</div>` : ''}
      <div class="btn-row">${(q.shortlist.length || (q.brief || []).some(sp => sp.picks.length)) ? (orderFor(q.id) ? '<span class="tag navy">Order started</span>' : `<button class="btn primary small" data-act="order-start" data-id="${q.id}">Start the order</button>`) : ''}${q.handled ? `<button class="btn outline small" data-act="enq-handled" data-id="${q.id}" data-v="0">Move back to open</button>` : `<button class="btn primary small" data-act="enq-handled" data-id="${q.id}" data-v="1">${icon('check')}Replied</button>`}
        ${q.founding ? `<button class="btn outline small" data-act="enq-founding" data-id="${q.id}" data-v="${q.foundingConfirmed ? 0 : 1}">${q.foundingConfirmed ? 'Not a Founding Hotel after all' : 'Confirm Founding Hotel place'}</button>` : ''}</div>
    </article>`;
  const work = (w) => `<article class="card pad shop-req${w.hidden ? ' faded' : ''}">
      <div class="shop-req-top"><img src="${esc(w.image.thumb)}" alt="" loading="lazy">
        <div class="grow"><b>${esc(w.title)}</b><span class="small muted">${esc(w.artist)}${w.tierName ? ` · ${esc(w.tierName)}` : ''} · ${w.source === 'shop' ? 'from the WordPress shop' : 'from the app'}${w.isNew ? ' · new' : ''}${w.placed ? ' · placed' : ''}</span>
          <span class="small">${w.hidden ? 'Hidden from the page' : w.featured ? 'Featured: shown first' : 'On the page'}</span></div></div>
      <div class="btn-row"><button class="btn outline small" data-act="hotel-flag" data-key="${esc(w.key)}" data-f="featured" data-v="${w.featured ? 0 : 1}">${w.featured ? 'Stop featuring' : 'Feature'}</button>
        <button class="btn outline small" data-act="hotel-flag" data-key="${esc(w.key)}" data-f="hidden" data-v="${w.hidden ? 0 : 1}">${w.hidden ? 'Show on the page' : 'Hide from the page'}</button></div>
    </article>`;
  mount(`<div class="topbar">${backBtn('#/catalogue-admin', 'Back to the catalogue')}<span class="crumb">Hotel page</span></div>
    <div class="body">
      <div class="lesson-hero"><h1>Hotel page and enquiries</h1><p class="muted">The public page shows everything in the catalogue, from the app and from the WordPress shop, without prices.</p>
        <div class="btn-row"><a class="btn primary small" href="/hospitality" target="_blank" rel="noopener">${icon('share')}Open the page</a></div></div>
      <section class="section"><div class="section-head"><h2 style="font-size:17px">Enquiries (${open.length} open)</h2></div>
        ${open.length ? open.map(enq).join('') : '<p class="small muted">No open enquiries.</p>'}
        ${done.length ? `<details><summary class="small">Replied (${done.length})</summary>${done.map(enq).join('')}</details>` : ''}</section>
      <section class="section"><div class="section-head"><h2 style="font-size:17px">Consultations with the curator</h2></div>
        <p class="small" style="margin:0">Helpful: <b>${cons.feedback.yes}</b> yes, <b>${cons.feedback.no}</b> not really.${cons.feedback.notes.length ? ` Latest comment: “${esc(cons.feedback.notes[0].note)}”` : ''}</p>
        <p class="small muted" style="margin:0">Conversations hotels chose to keep: proposal pages they made, and briefs they sent. Read them back to see how the curator is doing.</p>
        ${cons.items.length ? cons.items.map(c => `<details class="card pad consult-item"><summary><b>${esc(c.business || c.title || 'A consultation')}</b> <span class="small muted">· ${c.kind === 'page' ? `proposal page, viewed ${plural(c.views, 'time')}` : 'sent as an enquiry'} · ${fmtDate(c.at)}${c.helpful === true ? ' · found it helpful' : c.helpful === false ? ' · not helpful' : ''}</span></summary>
          ${c.title ? `<p class="small" style="margin:8px 0 0"><b>${esc(c.title)}</b>${c.link ? ` · <a href="${esc(c.link)}" target="_blank" rel="noopener">open the page</a>` : ''}</p>` : ''}
          ${c.feedback ? `<p class="small" style="margin:4px 0 0">Their comment: “${esc(c.feedback)}”</p>` : ''}
          ${c.brief ? `<p class="small muted" style="margin:6px 0 0">${esc([c.brief.property, c.brief.place, c.brief.feeling].filter(Boolean).join(' · '))}</p>` : ''}
          <div class="consult-log">${c.transcript.map(m => `<p class="${m.role === 'assistant' ? 'cur' : 'hot'}"><b>${m.role === 'assistant' ? 'Curator' : 'Hotel'}:</b> ${esc(m.content)}</p>`).join('')}</div></details>`).join('') : '<p class="small muted">None yet.</p>'}</section>
      <section class="section"><div class="section-head"><h2 style="font-size:17px">Orders (${ord.orders.filter(o => o.status === 'gathering' || o.status === 'ready').length} open)</h2></div>
        <p class="small muted" style="margin:0">Start an order from an enquiry. Artists are asked to get their work to the gallery by a date, and you're told when everything is confirmed.</p>
        ${ord.orders.length ? ord.orders.map(order).join('') : '<p class="small muted">No orders yet.</p>'}</section>
      <section class="section"><div class="section-head"><h2 style="font-size:17px">Works from the WordPress shop</h2></div>
        <p class="small" style="margin:0">${esc(syncLine)}</p>
        ${sy.configured ? `<div class="btn-row"><button class="btn outline small" data-act="hotel-sync">Check WordPress now</button></div>` : ''}
        ${sy.ok === false && /removing it/.test(sy.error || '') ? `<div class="note small">Many hosts strip the login from requests. Ask your host, or add this line near the top of the <b>.htaccess</b> file in your WordPress folder, above "# BEGIN WordPress":<br><code>SetEnvIf Authorization "(.*)" HTTP_AUTHORIZATION=$1</code></div>` : ''}
        <p class="small muted" style="margin:0">The hotel collection is for app members. Works approved in WordPress before that rule stay on the page; newer ones wait below until you let them in, for an artist you've invited for a specific hotel (35% commission, 50% rental share). Untick a work in WordPress and it leaves. Prices and trade prices are never copied.</p>
        ${(r.waiting || []).length ? `<h3 style="font-size:15px;margin:14px 0 6px">Waiting (${r.waiting.length})</h3>${r.waiting.map(w => `<div class="row" style="align-items:center;gap:10px">
          ${w.thumb ? `<img src="${esc(w.thumb)}" alt="" style="width:44px;height:44px;object-fit:cover;border-radius:4px" onerror="this.style.visibility='hidden'">` : ''}
          <div style="flex:1;min-width:0"><b>${esc(w.title)}</b><div class="small muted">${esc(w.artist)}: not in the app</div></div>
          <button class="btn outline small" data-act="wp-letin" data-id="${w.wpId}">Let in</button></div>`).join('')}
          <p class="small muted" style="margin:6px 0 0">Better still, invite the artist to the app with the selling page: academy.ulverstonarthouse.co.uk/sell</p>` : ''}</section>
      <section class="section"><div class="section-head"><h2 style="font-size:17px">On the page (${r.works.filter(w => !w.hidden).length})</h2></div>
        ${r.works.length ? r.works.map(work).join('') : '<p class="small muted">Nothing yet. Include pieces in the catalogue, or approve works in WordPress, and they appear here.</p>'}</section>
    </div>`, { nav: 'studio', title: 'Hotel page' });
}

// ---------- The journal (Sienna and Umber) ----------
const JR_MARK = {
  sienna: '<svg width="30" height="30" viewBox="0 0 132 132" aria-hidden="true"><path d="M66 8c26 1 54 18 57 48 3 28-17 60-52 63-33 3-60-20-62-50C7 39 34 7 66 8z" fill="#A9522B"/><text x="62" y="86" text-anchor="middle" font-family="Georgia, serif" font-size="62" font-style="italic" fill="#FFF3E2">S</text></svg>',
  umber: '<svg width="30" height="30" viewBox="0 0 132 132" aria-hidden="true"><path d="M62 9c30-2 58 20 60 52 2 30-22 58-55 59-32 1-58-22-59-53C7 38 31 11 62 9z" fill="#6A5236"/><text x="60" y="86" text-anchor="middle" font-family="Georgia, serif" font-size="62" font-style="italic" fill="#F3EEE6">U</text></svg>'
};
async function screenJournalAdmin() {
  if (!loggedIn() || !state.me.isAdmin) return go('/account');
  mount(`<div class="topbar"><a class="icon-btn" href="#/account" aria-label="Back">${icon('back')}</a></div><div class="body"><p class="muted">Loading…</p></div>`, { title: 'The journal' });
  let d; try { d = await api('/api/admin/journal'); } catch (e) { return mount(`<div class="body"><p>${esc(e.message)}</p></div>`); }
  const drafts = d.posts.filter(p => p.status === 'draft'), live = d.posts.filter(p => p.status === 'published');
  const draftCard = (p) => `<form class="card pad section jr" data-form="jr-save" data-id="${p.id}" style="gap:10px">
      <div style="display:flex;gap:12px">${p.image ? `<img src="${esc(p.image)}" alt="" style="width:84px;height:84px;object-fit:cover;border-radius:6px;flex-shrink:0">` : ''}
        <div style="min-width:0"><span class="small muted">${esc(p.kind)}${p.pieceTitle ? ` · ${esc(p.pieceTitle)}${p.artist ? ', ' + esc(p.artist) : ''}` : ''}</span>
        <div class="field" style="margin:4px 0 0"><label class="sr" for="jt${p.id}">Title</label><input id="jt${p.id}" name="title" value="${esc(p.title)}" style="font-weight:600"></div></div></div>
      ${p.paragraphs.map((x, i) => `<div style="display:flex;gap:10px;align-items:flex-start">${JR_MARK[x.who] || ''}<div class="field" style="flex:1;margin:0"><label class="sr" for="jp${p.id}-${i}">${x.who === 'umber' ? 'Umber' : 'Sienna'}</label><textarea id="jp${p.id}-${i}" data-para data-who="${x.who}" rows="5">${esc(x.text)}</textarea></div></div>`).join('')}
      <div class="field" style="margin:0"><label for="js${p.id}">One line for the journal list</label><input id="js${p.id}" name="summary" value="${esc(p.summary)}"></div>
      <p class="small" data-msg role="alert" style="margin:0;color:var(--rust)"></p>
      <div class="btn-row"><button class="btn outline small" type="submit">Save changes</button><button class="btn primary small" type="button" data-act="jr-status" data-action="publish" data-id="${p.id}">Publish</button><button class="btn outline small" type="button" data-act="jr-status" data-action="discard" data-id="${p.id}">Discard</button></div>
    </form>`;
  const liveRow = (p) => `<div class="row" style="align-items:center"><span class="grow"><span class="title">${esc(p.title)}</span><span class="sub">${esc(p.kind)} · ${new Date(p.publishedAt).toLocaleDateString('en-GB')}</span></span>
      <a class="btn outline small" href="${esc(p.url)}" target="_blank" rel="noopener">View</a><button class="btn outline small" data-act="jr-status" data-action="unpublish" data-id="${p.id}">Unpublish</button></div>`;
  mount(`<div class="topbar"><a class="icon-btn" href="#/account" aria-label="Back">${icon('back')}</a></div>
    <div class="body"><div class="lesson-hero"><h1>The journal</h1><p class="muted">Sienna and Umber write; you decide. Nothing goes on the public journal until you publish it. ${d.optedIn ? `${plural(d.optedIn, 'member')} ${d.optedIn === 1 ? 'has' : 'have'} said yes to being featured.` : 'No members have said yes to being featured yet.'}</p></div>
    <section class="card pad section" style="gap:10px"><h2 style="font-size:17px;margin:0">Ask for a draft</h2>
      ${d.candidates.length ? `<div class="field" style="margin:0"><label for="jrPiece">About which piece?</label><select id="jrPiece"><option value="">Let them choose (newest, not yet featured)</option>${d.candidates.map(c => `<option value="${c.id}">${esc(c.title || 'Untitled')}, ${esc(c.artist)}${c.featured ? ' (featured before)' : ''}</option>`).join('')}</select></div>
      <div class="btn-row"><button class="btn primary small" data-act="jr-draft" data-voice="sienna">Sienna writes</button><button class="btn primary small" data-act="jr-draft" data-voice="umber">Umber writes</button><button class="btn outline small" data-act="jr-draft" data-voice="both">Both, in conversation</button></div>
      <p class="small muted" style="margin:0">Sienna's "Discovered this week" is about where a piece would sing; Umber's "Looking closely" is about how it was made.</p>
      <p class="small muted" data-jr-note style="margin:0"></p>` : '<p class="small muted" style="margin:0">No pieces to write about yet. They choose from work members have shared in the community, and only from members who have switched on "Sienna and Umber may feature my work" in Account.</p>'}
    </section>
    ${drafts.length ? `<h2 style="font-size:17px">Drafts (${drafts.length})</h2>${drafts.map(draftCard).join('')}` : ''}
    <h2 style="font-size:17px">On the journal</h2>${live.length ? `<div class="list">${live.map(liveRow).join('')}</div>` : '<p class="muted">Nothing published yet.</p>'}
    <p class="small muted"><a href="/journal" target="_blank" rel="noopener">Open the public journal</a></p></div>`, { title: 'The journal' });
}

// ---------- Shop bio ----------
// Members edit their own; UAH (email given) can edit any shop's, e.g. for artists who sell without the app.
async function bioSheet(adminEmail) {
  const admin = adminEmail !== null;
  let bio = '', name = '';
  if (!admin) { try { const m = await api('/api/shop/me'); bio = m.bio || ''; name = m.storeName || ''; } catch (e) { return toast(e.message); } }
  openSheet(`<div class="head"><h2>${admin ? 'A shop\'s bio' : 'Your shop bio'}</h2><button class="icon-btn" data-act="close-sheet" aria-label="Close">${icon('close')}</button></div>
    <form class="section" data-form="shop-bio"${admin ? ' data-admin="1"' : ''}>
      ${admin ? `<div class="field"><label for="bioEmail">Email address their shop uses</label><div style="display:flex;gap:8px"><input id="bioEmail" name="email" type="email" required autocomplete="off" style="flex:1"><button class="btn outline small" type="button" data-act="admin-bio-load">Load</button></div></div>` : `<p class="small muted" style="margin:0">Shown on ${name ? esc(name) : 'your shop'}'s page on ulverstonarthouse.co.uk. A few lines about you and your work is plenty.</p>`}
      <div class="field"><label for="bioText">Bio</label><textarea id="bioText" name="bio" rows="8" maxlength="2000" placeholder="Where you work, what draws you to it, how you make it.">${esc(bio)}</textarea><span class="small muted">Leave a blank line between paragraphs.</span></div>
      <p class="small" data-msg role="alert" style="margin:0;color:var(--rust)"></p>
      <button class="btn primary block" type="submit">Save the bio</button>
    </form>`, { label: admin ? 'A shop\'s bio' : 'Your shop bio' });
}

// ---------- Print files ----------
// One full-size file per piece, kept private, for prints made at UAH.
function fmtBytes(n) { return n >= 1e9 ? (n / 1e9).toFixed(1) + ' GB' : n >= 1e6 ? Math.round(n / 1e6) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB'; }
const capFirst = (t) => t.charAt(0).toUpperCase() + t.slice(1);
function printSizesHtml(d, pieceId, admin) {
  return `<ul class="pf-sizes">${d.sizes.map(z => {
    const asked = d.enlarge && d.enlarge.size === z.size && d.enlarge.status === 'requested';
    const act = z.ok ? '' : asked ? '<span class="pf-act small">Enlargement asked for</span>'
      : z.canEnlarge ? (admin ? '<span class="pf-act small muted">Could be enlarged</span>' : `<button class="link-btn pf-act" data-act="pf-enlarge" data-piece="${pieceId}" data-size="${esc(z.size)}">Ask us to enlarge it</button>`)
      : '<span class="pf-act small muted">Too small to enlarge well</span>';
    return `<li class="${z.ok ? 'ok' : 'soft'}"><span class="pf-size">${esc(z.size)}</span><span class="pf-q"><b>${z.ok ? icon('check') : ''}${esc(capFirst(z.quality))}</b><span class="small muted">${z.ppi} ppi${z.own ? '' : ` · printed ${esc(z.printed)}`}</span></span>${act}</li>`;
  }).join('')}</ul>`;
}
function printFileHtml(p, d) {
  const pick = (label, cls) => `<label class="btn ${cls} small">${icon('upload')}${label}<input type="file" accept=".tif,.tiff,.jpg,.jpeg,.png,image/tiff,image/jpeg,image/png" data-change="print-file" data-piece="${p.id}" hidden></label>`;
  const head = `<div class="pf-head"><b>Print file</b><span class="small muted">For prints made at UAH. Kept private: only you and UAH see it, and only UAH can download it.</span></div>`;
  const prog = `<div class="pf-prog" data-pf-progress hidden><div class="bar"><span></span></div><span class="small" data-pf-text>Uploading…</span></div>`;
  if (!d.file) return `<div class="pf">${head}
    ${d.storage === false ? '<p class="small muted" style="margin:0">Print files aren\'t available just yet.</p>' : `${pick('Add the full-size file', 'outline')}
    <p class="small muted" style="margin:0">A TIFF or top-quality JPEG, as large as you have it, up to 500 MB. We'll show you which sizes it prints well at.</p>`}${prog}</div>`;
  const f = d.file;
  return `<div class="pf">${head}
    <p class="pf-file">${esc(f.name || 'Print file')}<span class="small muted"> · ${f.width.toLocaleString('en-GB')} × ${f.height.toLocaleString('en-GB')} px · ${esc(f.format)} · ${fmtBytes(f.bytes)}${f.byUah ? ' · enlarged by UAH' : ''}</span></p>
    ${f.cmyk ? `<p class="small" style="margin:0;color:var(--rust)">This file is CMYK. We can print it, but an RGB file (Adobe RGB or sRGB) gives truer colour.</p>` : ''}
    ${printSizesHtml(d, p.id, false)}
    <p class="small muted" style="margin:0">Sharp at 240 ppi or more; good from 180; large prints, which are seen from further away, are fine from 150.</p>
    <div class="btn-row">${pick('Replace', 'outline')}<button class="btn outline small" data-act="pf-remove" data-piece="${p.id}">Remove</button></div>${prog}
    <div data-postcards></div></div>`;
}
function postcardsHtml(p, d) {
  return `<div class="toggle-row" style="padding:10px 0 0;border-top:1px solid var(--line)"><span style="display:flex;flex-direction:column"><b style="font-size:15px">Offer postcards of this piece</b>
      <span class="small muted">${d.ok ? `Visitors can buy a postcard for ${esc(d.price)}, printed and posted for you. You earn ${esc(d.royalty)} on each one.${d.on && !d.public ? ' Share the piece in the community so people can find it.' : ''}${d.on && d.live ? ` <a href="${esc(d.link)}" target="_blank" rel="noopener">See its postcard page</a>` : ''}` : esc(d.reason || '')}</span></span>
      <label class="switch"><input type="checkbox" data-change="postcards" data-piece="${p.id}" ${d.on ? 'checked' : ''} ${d.ok ? '' : 'disabled'} aria-label="Offer postcards of this piece"><span></span></label></div>`;
}
async function drawPrintFile(p) {
  const box = document.querySelector('[data-print-file]'); if (!box || !p) return;
  let d; try { d = await api(`/api/portfolio/pieces/${p.id}/print-file`); } catch (e) { box.innerHTML = ''; return; }
  if (!document.body.contains(box)) return;
  box.innerHTML = printFileHtml(p, d);
  const pc = box.querySelector('[data-postcards]');
  if (pc) { try { const q = await api(`/api/portfolio/pieces/${p.id}/postcards`); pc.innerHTML = postcardsHtml(p, q); } catch (e) { pc.innerHTML = ''; } }
}
async function uploadPrintFile(input, admin) {
  const file = input.files && input.files[0]; if (!file) return;
  const id = input.dataset.piece, base = admin ? `/api/admin/print-files/${id}` : `/api/portfolio/pieces/${id}/print-file`;
  const box = input.closest('.pf'), prog = box && box.querySelector('[data-pf-progress]'), bar = prog && prog.querySelector('.bar span'), txt = prog && prog.querySelector('[data-pf-text]');
  if (prog) prog.hidden = false;
  box && box.querySelectorAll('label.btn, button').forEach(b => { b.style.pointerEvents = 'none'; b.style.opacity = '.5'; });
  try {
    const st = await api(base + '/start', { body: { name: file.name, bytes: file.size } });
    await new Promise((resolve, reject) => {
      const x = new XMLHttpRequest();
      x.open('PUT', st.uploadUrl);
      x.setRequestHeader('Content-Type', st.contentType);
      x.upload.onprogress = (e) => { if (e.lengthComputable && bar) { const pc = Math.round(e.loaded / e.total * 100); bar.style.width = pc + '%'; if (txt) txt.textContent = `Uploading… ${pc}% of ${fmtBytes(file.size)}`; } };
      x.onload = () => x.status >= 200 && x.status < 300 ? resolve() : reject(new Error(`The upload was refused (${x.status}). Please try again.`));
      x.onerror = () => reject(new Error('The upload stopped. Please check your connection and try again.'));
      x.send(file);
    });
    if (txt) txt.textContent = 'Checking the file…';
    await api(base + '/done', { body: {} });
    toast(admin ? 'Enlarged file uploaded. The artist has been emailed.' : 'Print file added.');
  } catch (e) { toast(e.message); }
  if (admin) render(); else drawPrintFile(state.piece && state.piece.data);
}
function enlargeSheet(pieceId, size) {
  api(`/api/portfolio/pieces/${pieceId}/print-file`).then(d => {
    const z = (d.sizes || []).find(x => x.size === size); if (!z) return;
    openSheet(`<div class="head"><h2>Enlarge it for ${esc(size)}?</h2><button class="icon-btn" data-act="close-sheet" aria-label="Close">${icon('close')}</button></div>
      <p style="margin:0">At ${esc(size)} your file comes out at ${z.ppi} ppi, so the print would look soft. We can enlarge it for you with specialist software, which adds pixels so it prints cleanly.</p>
      <p class="small muted" style="margin:0">It works well up to about twice the size, for most photographs and paintings. It can't add detail that was never captured, so we'll look at the result before printing anything, and tell you honestly if it isn't good enough.</p>
      <p style="margin:0"><b>${d.enlargePrice ? esc(d.enlargePrice) : 'We\'ll confirm the price with you before we start.'}</b></p>
      <button class="btn primary block" data-act="pf-enlarge-go" data-piece="${pieceId}" data-size="${esc(size)}">Ask UAH to enlarge it</button>`, { label: 'Enlarge the print file' });
  }).catch(e => toast(e.message));
}
async function screenPrintFilesAdmin() {
  if (!loggedIn() || !state.me.isAdmin) return go('/account');
  mount(`<div class="topbar"><a class="icon-btn" href="#/account" aria-label="Back">${icon('back')}</a></div><div class="body"><p class="muted">Loading…</p></div>`, { title: 'Print files' });
  let d; try { d = await api('/api/admin/print-files'); } catch (e) { return mount(`<div class="body"><p>${esc(e.message)}</p></div>`); }
  const asked = d.files.filter(f => f.enlarge && f.enlarge.status === 'requested');
  const card = (f) => `<div class="card pad section pf" style="gap:8px">
      <div class="pf-head"><b>${esc(f.title || 'Untitled')}</b><span class="small muted">${esc(f.artist)}</span></div>
      <p class="pf-file">${esc(f.file.name || '')}<span class="small muted"> · ${f.file.width.toLocaleString('en-GB')} × ${f.file.height.toLocaleString('en-GB')} px · ${esc(f.file.format)} · ${fmtBytes(f.file.bytes)}${f.file.cmyk ? ' · CMYK' : ''}</span></p>
      ${f.enlarge && f.enlarge.status === 'requested' ? `<p class="small" style="margin:0;color:var(--oxblood)"><b>Enlargement asked for: ${esc(f.enlarge.size)}</b>. Download it, enlarge it, then upload the result here. The artist is emailed when you do.</p>` : ''}
      ${printSizesHtml(f, f.pieceId, true)}
      <div class="btn-row"><a class="btn primary small" href="/api/admin/print-files/${f.pieceId}/download">${icon('download')}Download</a>
        ${f.enlarge && f.enlarge.status === 'requested' ? `<label class="btn outline small">${icon('upload')}Upload enlarged file<input type="file" accept=".tif,.tiff,.jpg,.jpeg,.png" data-change="print-file" data-admin="1" data-piece="${f.pieceId}" hidden></label>` : ''}</div>
      <div class="pf-prog" data-pf-progress hidden><div class="bar"><span></span></div><span class="small" data-pf-text>Uploading…</span></div></div>`;
  mount(`<div class="topbar"><a class="icon-btn" href="#/account" aria-label="Back">${icon('back')}</a></div>
    <div class="body"><div class="lesson-hero"><h1>Print files</h1><p class="muted">Members' full-size files for printing. Download links last 15 minutes.</p></div>
    ${asked.length ? `<h2 style="font-size:17px">Enlargements asked for (${asked.length})</h2>${asked.map(card).join('')}` : ''}
    <h2 style="font-size:17px">All print files</h2>${d.files.filter(f => !asked.includes(f)).map(card).join('') || '<p class="muted">No print files yet.</p>'}</div>`, { title: 'Print files' });
}

// ---------- Postcards, printed and posted by Prodigi (UAH's side) ----------
const PC_STATUS = { prepared: 'Ready to check', submitted: 'Sent to Prodigi', in_production: 'Being printed', shipped: 'Posted', failed: 'Problem', cancelled: 'Cancelled', pending: 'Not paid yet' };
// ---------- celebration galleries ----------
function loadShapes() {
  if (window.UAHShapes) return Promise.resolve(window.UAHShapes);
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = '/exhibition/shapes.js'; s.onload = () => res(window.UAHShapes); s.onerror = () => rej(new Error('The gallery shapes didn\u2019t load. Please try again.')); document.head.appendChild(s); });
}
// from this to THIS: three small rooms grow into the full building
const cgGrow = () => { const b = (n, z, gold) => Array.from({ length: n }, (_, i) => `<rect x="${i * (z + 3)}" y="${18 - z}" width="${z}" height="${z}" rx="2" fill="${gold && i === n - 1 ? '#B8862C' : '#1B2740'}" opacity="${gold ? 1 : .45}"/>`).join(''); return `<svg class="cg-grow" viewBox="0 0 150 20" width="150" height="20" aria-hidden="true">${b(3, 8, false)}<path d="M40 10h18m-5-4 5 4-5 4" stroke="#B8862C" stroke-width="1.6" fill="none"/><g transform="translate(66,0)">${b(5, 14, true)}</g></svg>`; };
const cgHash = (t) => { let h = 5381; for (let i = 0; i < t.length; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
// the invitation card preview sizes itself; the printed-cards section remembers whether it was open
addEventListener('message', (e) => { if (e.origin !== location.origin || !e.data || typeof e.data.cgInviteH !== 'number') return; const f = document.querySelector('.cg-inv-pv'); if (f) f.style.height = Math.ceil(e.data.cgInviteH + 4) + 'px'; });
document.addEventListener('toggle', (e) => { const d = e.target; if (d && d.dataset && d.dataset.invOpen) state.cgInvOpen = d.open ? Number(d.dataset.invOpen) : null; }, true);
const cgPrice = (p) => '£' + (p / 100).toFixed(p % 100 ? 2 : 0);
const cgPlan = (S, shape, n, names, here, labels) => `<div class="cg-plan">${S.planSVG(shape, n, { names, here, labels, attrs: 'role="img" aria-label="Plan of the gallery" preserveAspectRatio="xMidYMid meet"' })}</div>`;
const CG_CSS = `<style>
.cg-plan{background:#11457d;background-image:linear-gradient(rgba(255,255,255,.07) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.07) 1px,transparent 1px);background-size:18px 18px;border-radius:12px;padding:10px;display:flex;justify-content:center}
.cg-plan svg{width:100%;max-height:220px;height:auto}
.cg-shapes{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}
.cg-shape{display:flex;flex-direction:column;gap:6px;text-align:left;background:var(--card,#fff);border:2px solid transparent;border-radius:14px;padding:8px;cursor:pointer;font:inherit;color:inherit;box-shadow:0 1px 3px rgba(0,0,0,.08)}
.cg-shape[aria-pressed=true]{border-color:var(--navy,#1B2740)}
.cg-shape .cg-plan{padding:6px}.cg-shape .cg-plan svg{max-height:96px}
.cg-sizes{display:flex;gap:8px;flex-wrap:wrap}
.cg-size{flex:1;min-width:92px;border:2px solid var(--line,#E5DED0);border-radius:12px;padding:10px;background:none;font:inherit;color:inherit;cursor:pointer;text-align:left}
.cg-size[aria-pressed=true]{border-color:var(--navy,#1B2740);background:rgba(27,39,64,.05)}
.cg-size[disabled]{opacity:.35;cursor:default}
.cg-pics{display:grid;grid-template-columns:repeat(auto-fill,minmax(104px,1fr));gap:10px;min-height:40px}
.cg-pic{display:flex;flex-direction:column;gap:4px}
.cg-pic img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:8px;background:#eee}
.cg-pic .input{font-size:13px;padding:6px 8px}
.cg-pic[draggable=true]{cursor:grab}
.cg-pic.dragging{opacity:.4}
.cg-pics.over{outline:2px dashed var(--navy,#1B2740);outline-offset:4px;border-radius:8px}
.cg-imgwrap{position:relative;display:block}
.cg-steph{display:flex;align-items:center;gap:10px;font-size:17px}
.cg-step{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;border-radius:50%;background:var(--ink,#1B2740);color:#fff;font-size:14px;flex:none}
.cg-opts>summary{cursor:pointer;font-weight:600;padding:6px 0}
.cg-more{margin-top:16px}.cg-more>summary{cursor:pointer;font-weight:600;padding:10px 0;list-style:revert}
.cg-looks{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.cg-look{display:flex;flex-direction:column;gap:4px;align-items:flex-start;text-align:left;background:none;border:2px solid var(--line,#E5DED0);border-radius:12px;padding:6px 6px 10px;cursor:pointer;color:inherit;font:inherit}
.cg-look.on{border-color:var(--ink,#1B2740)}.cg-look[disabled]{opacity:.55;cursor:not-allowed}
.cg-look b{font-size:14px}.cg-look .small{font-size:12px;line-height:1.3}
.lk-pic{display:block;width:100%;aspect-ratio:4/3;border-radius:8px;position:relative;overflow:hidden}
.lk-pic i{position:absolute;left:30%;top:22%;width:40%;height:34%;background:#C98F6B}
.lk-arthouse .lk-pic{background:linear-gradient(180deg,#F3EEE4 0 78%,#B9A27E 78%)}.lk-arthouse .lk-pic i{box-shadow:0 0 0 3px #FBF8F2,0 0 0 5px #2B2621}
.lk-masters .lk-pic{background:linear-gradient(180deg,#E9DFCC 0 9%,#7F97A5 9% 66%,#E8E0D1 66% 78%,#4A3424 78%)}.lk-masters .lk-pic i{box-shadow:0 0 0 4px #C9993E;background:#6E3B2A}
.lk-contemporary .lk-pic{background:linear-gradient(180deg,rgba(0,0,0,0) 0 78%,#C3C7C9 78%),repeating-linear-gradient(90deg,#F0EFEC 0 6%,#9DB4C8 6% 30%,#F0EFEC 30% 36%),#F0EFEC}.lk-contemporary .lk-pic::before{content:'';position:absolute;left:20%;right:20%;top:12%;bottom:22%;background:#FBFBF9;box-shadow:3px 0 0 #DADAD5}.lk-contemporary .lk-pic i{z-index:1;box-shadow:2px 2px 0 #CFCBC3}
@media (max-width:420px){.cg-looks{grid-template-columns:1fr 1fr 1fr}.cg-look .small{display:none}}
.cg-cards{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}
.cg-card{display:flex;flex-direction:column;gap:4px;align-items:center;background:none;border:2px solid transparent;border-radius:10px;padding:3px;cursor:pointer;font:600 12px 'Work Sans',sans-serif;color:inherit}
.cg-card img{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:7px;display:block}
.cg-card.on{border-color:var(--ink,#1B2740)}
@media (max-width:420px){.cg-cards{grid-template-columns:repeat(2,1fr)}}
.cg-sale{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px;align-items:center}.cg-sale .input{width:100%;min-height:36px;padding:0 8px}.cg-sale .btn{padding:0 10px;min-height:36px}
.cg-small{position:absolute;left:4px;top:4px;background:#8A5A00;color:#fff;font:600 10.5px/1 'Work Sans',sans-serif;padding:3px 6px;border-radius:4px}
.cg-hearts{position:absolute;right:4px;top:4px;background:#B3261E;color:#fff;font-size:11px;font-weight:700;padding:2px 7px;border-radius:10px}
.cg-entry{display:flex;flex-direction:column;gap:2px;border-top:1px solid var(--line,#E5DED0);padding-top:8px}
.cg-entry.hid{opacity:.5}
.cg-entry-m{font-family:Georgia,serif;font-size:15px;white-space:pre-wrap}
.cg-tiers{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.cg-tier{display:flex;flex-direction:column;gap:3px;text-align:left;padding:12px;border-radius:12px;border:1.5px solid var(--line,#E5DED0);background:var(--card,#fff);color:inherit;cursor:pointer;font:inherit}
.cg-tier[aria-pressed=true]{border-color:#1B2740;box-shadow:0 0 0 2px #1B2740 inset}
.cg-shape,.cg-size,.cg-tier,.cg-look{position:relative}
.cg-shape[aria-pressed=true],.cg-size[aria-pressed=true],.cg-tier[aria-pressed=true],.cg-look.on{border-color:#1B2740;box-shadow:0 0 0 2px #1B2740 inset;background:#EEF1F7}
.cg-shape[aria-pressed=true]::after,.cg-size[aria-pressed=true]::after,.cg-tier[aria-pressed=true]::after,.cg-look.on::after{content:"\\2713";position:absolute;top:7px;right:7px;width:22px;height:22px;border-radius:50%;background:#1B2740;color:#fff;font:700 13px/22px system-ui,sans-serif;text-align:center;z-index:2}
.cg-size[disabled],.cg-tier:disabled,.cg-look[disabled]{opacity:.45;border-style:dashed;box-shadow:none;background:none}
.btn.choice{background:#fff}
.cg-choice3{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.cg-choice3 .btn{width:100%;padding:6px 6px;flex-direction:column;gap:0;line-height:1.2;position:relative;min-height:52px}
.cg-choice3 .btn.choice[aria-pressed=true]::before{position:absolute;left:10px;top:50%;transform:translateY(-50%);margin:0}
.cg-size{padding-right:34px}
.btn.choice[aria-pressed=true]{background:#1B2740;color:#F5EFE3;border-color:#1B2740;opacity:1;cursor:default}
.btn.choice[aria-pressed=true]::before{content:"\\2713";margin-right:6px;font-weight:700}
.btn.choice[disabled]{border-style:dashed}
.cg-printbox>summary{cursor:pointer;list-style:none}.cg-printbox>summary::-webkit-details-marker{display:none}
.cg-printbox>summary b::after{content:" \\25BE";color:#8A6A2F}.cg-printbox[open]>summary b::after{content:" \\25B4"}
.cg-inv-pv{width:100%;height:520px;border:0;background:transparent;display:block}
.cg-qty{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;width:100%}.cg-qty .btn{width:100%;padding-left:4px;padding-right:4px}
.cg-inv-order{display:flex;flex-direction:column;gap:6px;border:1px solid #E3DACB;border-radius:12px;padding:12px;align-items:flex-start}
.cg-style-on{display:flex;align-items:center;gap:14px;background:#fff;border:2px solid #1B2740;border-radius:14px;padding:10px 14px 10px 10px}
.cg-style-on .cg-shape.mini{width:96px;flex-shrink:0;padding:4px;pointer-events:none;box-shadow:none;background:none;border:0}
.cg-style-on .cg-shape.mini b,.cg-style-on .cg-shape.mini::after{display:none}
.cg-style-on>div{display:flex;flex-direction:column;align-items:flex-start;gap:2px;min-width:0}
.cg-style-on>div b{font-size:17px}
.cg-style-on .link-btn{padding:6px 0 0;font-weight:600;text-decoration:underline}
.cg-grow{display:block;margin:4px 0 6px}
.cg-step-h{display:flex;align-items:center;gap:10px;margin:18px 0 6px;font-weight:600;font-size:16px}
.cg-step-h span{width:26px;height:26px;border-radius:50%;background:#1B2740;color:#fff;display:grid;place-items:center;font-size:13px;flex-shrink:0}
.card .cg-step-h{margin:10px 0 0}
.cg-summary{margin:12px 0 0;padding:10px 12px;border-radius:10px;background:#F6F1E6;font-size:14px;line-height:1.45}
.cg-summary span{font-weight:600;color:#6B6152;margin-right:2px}
.cg-tier:disabled{opacity:.45;cursor:default}
.cg-online{font:600 17px Fraunces,Georgia,serif;color:#1B2740;line-height:1.2}
.cg-tier b{font-size:14px}.cg-tprice{font-weight:600;color:#B8862C}
@media (max-width:520px){.cg-tiers{grid-template-columns:1fr}.cg-tier{display:grid;grid-template-columns:1fr auto;column-gap:10px}.cg-tier .cg-online{grid-column:1/-1}.cg-tier .small{grid-column:1/-1}}
.cg-poster-pick{display:flex;flex-direction:column;gap:8px;padding:12px;border:1.5px dashed #B8862C;border-radius:10px;background:#FBF6EA}
.cg-poster-pick.done{flex-direction:row;align-items:center;gap:10px;border-style:solid;border-color:var(--line-soft,#e4ded2);background:none;padding:8px}
.cg-poster-pick.done img{width:52px;height:52px;object-fit:cover;border-radius:6px;flex-shrink:0}
.cg-onposter{position:absolute;left:4px;bottom:4px;background:#1B2740;color:#F5EFE3;font-size:10px;font-weight:700;padding:2px 6px;border-radius:8px}
.cg-tools{display:flex;justify-content:space-between;gap:2px}
.cg-tool{flex:1;min-height:36px;border:1px solid var(--line,#E5DED0);background:#fff;border-radius:8px;display:inline-flex;align-items:center;justify-content:center;color:var(--navy,#1B2740);cursor:pointer;padding:0}
.cg-tool svg{width:16px;height:16px}
.cg-tool[disabled]{opacity:.3;cursor:default}
.cg-tool[aria-pressed=true]{color:#B08A3E;border-color:#B08A3E}
.cg-moveto{font-size:12px!important;padding:4px 6px!important}
.cg-pill{font-size:12px;font-weight:700;padding:3px 10px;border-radius:20px;background:rgba(27,39,64,.08);white-space:nowrap}
.cg-pill.live{background:#2f6b3a;color:#fff}
.cg-pkg-on{display:flex;flex-direction:column;gap:2px;background:#6B2737;color:#F5EFE3;border-radius:10px;padding:10px 12px}
</style>`;

function cgNeedLogin() {
  mount(`${CG_CSS}<div class="topbar">${backBtn('/celebration-galleries', 'Back')}</div><div class="body"><div class="lesson-hero"><h1>Make a gallery</h1><p class="muted">First, your email address, so your gallery is kept safe for you and you can come back to it.</p></div><button class="btn primary" data-act="cg-login">Continue</button></div>`, { title: 'Make a gallery' });
  askLogin('We\u2019ll email you a code. Your gallery is saved to this account.', () => render());
}
async function screenCelebrate() {
  if (!loggedIn()) return cgNeedLogin();
  mount(`<div class="topbar">${backBtn(GALLERY_MODE ? '/' : '#/account', 'Back')}</div><div class="body"><p class="muted">Loading…</p></div>`, { title: 'Celebration galleries' });
  const [d, S] = await Promise.all([api('/api/celebrations/mine'), loadShapes()]);
  const pk = Object.entries(S.PACKAGES).filter(([k]) => S.packageOpen(k));
  const row = (g) => `<a class="row" href="#/celebrate/${g.id}"><span class="grow"><span class="title">${esc(g.recipient ? 'For ' + g.recipient : (g.title || g.shapeName))}</span><span class="sub">${esc(g.shapeName)} · ${g.rooms} rooms · ${g.pictures} picture${g.pictures === 1 ? '' : 's'}</span></span><span class="cg-pill${g.status === 'live' ? ' live' : ''}">${esc(g.statusText)}</span></a>`;
  mount(`${CG_CSS}<div class="topbar">${backBtn(GALLERY_MODE ? '/' : '#/account', 'Back')}</div>
    <div class="body"><div class="lesson-hero"><h1>Celebration galleries</h1><p class="muted">A private online gallery made for one person: a birthday, a wedding, an anniversary, a life remembered. You choose the size and shape, add your pictures and a dedication, and walk through it, all free. Then open the door yourself: free as a three-week Pop-up, or make it Permanent from \u00a35. They walk in with a code you choose.</p></div>
    ${pk.length ? `<h2 class="small" style="margin:6px 0;text-transform:uppercase;letter-spacing:.08em">Offers</h2><div class="cg-shapes" style="margin-bottom:14px">${pk.map(([k, P]) => `<button class="cg-shape" type="button" data-act="cg-package" data-pkg="${k}">${cgPlan(S, P.shape, P.rooms, null, -1).replace('<svg', '<svg aria-hidden="true"')}<b style="font-size:15px">${esc(P.name)} · ${cgPrice(P.pence)}</b><span class="small muted">${esc(P.line)}${P.until ? ' Until ' + esc(new Date(P.until + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })) + '.' : ''}</span></button>`).join('')}</div>` : ''}
    <div class="btn-row"><a class="btn primary" href="#/celebrate-new">Make a gallery</a><a class="btn outline" href="${GALLERY_MODE ? '/' : '/celebration-galleries'}">See the shapes in 3D</a></div>
    ${d.galleries.length ? `<h2 class="small" style="margin:18px 0 6px;text-transform:uppercase;letter-spacing:.08em">Your galleries</h2><section class="list">${d.galleries.map(row).join('')}</section>` : ''}
    <p class="small muted" style="margin-top:14px">Pop-up, free: three rooms, online for 3 weeks. Permanent, \u00a35 a year: every look. Build it, \u00a312 for two years: up to five rooms, sound and film. For a wedding, an event or a collective, from \u00a339: please <a href="mailto:hello@ulverstonarthouse.co.uk">tell us about it</a>.</p>
    ${GALLERY_MODE ? `<div style="display:flex;justify-content:center;margin-top:18px"><button class="link-btn small" data-act="logout">Log out</button></div>` : ''}</div>`, { title: 'Celebration galleries' });
}

async function screenCelebrateNew(query) {
  if (!loggedIn()) return cgNeedLogin();
  const S = await loadShapes();
  const sel = state.cgPick || (state.cgPick = { shape: 'honeycomb', rooms: 3 });
  if (query && query.get && S.SHAPES[query.get('shape')]) { sel.shape = query.get('shape'); const n = Number(query.get('rooms')); if (n) sel.rooms = n; sel.pkg = null; const t = query.get('tier'); if (['free', 'picture', 'multimedia'].indexOf(t) >= 0) sel.kind = t; if (n > 3) sel.kind = 'multimedia'; if (query.get('vis') === 'public') sel.vis = 'public'; sel.styleSet = true; history.replaceState(null, '', '#/celebrate-new'); }
  if (query && query.get && S.PACKAGES[query.get('package')] && S.packageOpen(query.get('package'))) { const P = S.PACKAGES[query.get('package')]; sel.shape = P.shape; sel.rooms = P.rooms; sel.pkg = query.get('package'); sel.styleSet = true; history.replaceState(null, '', '#/celebrate-new'); }
  if (sel.pkg && !(S.PACKAGES[sel.pkg] && S.PACKAGES[sel.pkg].shape === sel.shape && S.PACKAGES[sel.pkg].rooms === sel.rooms && S.packageOpen(sel.pkg))) sel.pkg = null;
  if (S.SHAPES[sel.shape].sizes.indexOf(sel.rooms) < 0) sel.rooms = S.SHAPES[sel.shape].sizes[0];
  const shapeBtn = (k) => { const s = S.SHAPES[k]; const n = s.sizes.indexOf(sel.rooms) >= 0 ? sel.rooms : s.sizes[0];
    return `<button class="cg-shape" type="button" data-act="cg-shape" data-shape="${k}" aria-pressed="${sel.shape === k}">${cgPlan(S, k, n, [], -1, false).replace('<svg', '<svg aria-hidden="true"')}<b style="font-size:14px">${esc(s.name)}</b></button>`; };
  const group = (kind) => Object.keys(S.SHAPES).filter(k => S.SHAPES[k].kind === kind).map(shapeBtn).join('');
  const freeOK = !sel.pkg && S.SHAPES[sel.shape].sizes.indexOf(S.FREE.rooms) >= 0 && S.FREE.notShapes.indexOf(sel.shape) < 0;
  if (sel.kind === 'free' && !freeOK) sel.kind = 'picture';
  if (sel.kind === 'free') sel.rooms = S.FREE.rooms;
  if (S.SHAPES[sel.shape] && S.SHAPES[sel.shape].sizes.indexOf(3) < 0 && sel.kind !== 'multimedia') { sel.kind = 'multimedia'; sel.rooms = Math.max.apply(null, S.SHAPES[sel.shape].sizes); }
  const FREE = sel.kind === 'free', keepOK = !S.SHAPES[sel.shape] || S.SHAPES[sel.shape].sizes.indexOf(3) >= 0;
  const L = Object.entries(S.LEVELS), s = S.SHAPES[sel.shape], lk = S.levelFor(sel.rooms), lv = S.LEVELS[lk], P = sel.pkg ? S.PACKAGES[sel.pkg] : null, price = S.priceFor({ free: FREE, package: sel.pkg, level: lk, kind: sel.kind === 'multimedia' || sel.rooms > 3 ? 'multimedia' : 'picture' });
  mount(`${CG_CSS}<div class="topbar">${backBtn('#/celebrate', 'Back')}</div>
    <div class="body"><div class="lesson-hero"><h1>Make a gallery</h1><p class="muted">Three choices, and you can change any of them later.</p></div>
    <p class="cg-step-h"><span>1</span>Choose your style</p>
    ${sel.styleSet ? `<div class="cg-style-on">${shapeBtn(sel.shape).replace('class="cg-shape"', 'class="cg-shape mini" tabindex="-1" aria-hidden="true"').replace('data-act="cg-shape"', '')}<div><span class="small muted">Your style</span><b>${esc(S.SHAPES[sel.shape].name)}</b>${sel.pkg ? '' : `<button type="button" class="link-btn small" data-act="cg-style-open" aria-expanded="false">Change style</button>`}</div></div>` : `<div class="cg-shapes">${group('creative')}${group('business')}</div>`}
    <div class="card pad section" style="gap:10px;margin-top:16px">
      ${sel.styleSet ? '' : `<b style="font-size:18px">${esc(s.name)}</b>`}
      ${cgPlan(S, sel.shape, sel.rooms, null, -1)}
      ${P ? `<div class="cg-pkg-on"><b>${esc(P.name)} package · ${cgPrice(P.pence)}</b><span class="small">${esc(P.line)}${P.until ? ' Offer ends ' + esc(new Date(P.until + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })) + '.' : ''}</span></div>` : ''}
      ${P ? '' : `<p class="cg-step-h"><span>2</span>Who it\u2019s for</p>`}
      ${P ? '' : `<div class="cg-sizes" role="group" aria-label="Who is it for" style="grid-template-columns:1fr 1fr"><button class="cg-size" type="button" data-act="cg-vis" data-vis="private" aria-pressed="${sel.vis !== 'public'}"><b>Someone special</b><br><span class="small">Private, with a door code</span></button><button class="cg-size" type="button" data-act="cg-vis" data-vis="public" aria-pressed="${sel.vis === 'public'}"><b>Everyone</b><br><span class="small">Public, to show your work</span></button></div>`}
      ${P ? '' : `<p class="cg-step-h"><span>3</span>Pop-up or permanent?</p>`}
      ${P ? '' : `<div class="cg-tiers" role="group" aria-label="Choose a gallery">${[['free', S.TIERS.free, freeOK ? 'Three rooms, any style, the Art House look' : 'This style needs more rooms'], ['picture', S.TIERS.celebration, keepOK ? 'Every look, a mount for each picture. Then \u00a35 a year to keep it up' : 'This style needs more rooms'], ['multimedia', S.TIERS.plus, `${cgGrow()}Up to ${Math.max.apply(null, (S.SHAPES[sel.shape] || { sizes: [5] }).sizes.concat([3]))} rooms, sound clips and film walls. Permanent: two years, then \u00a35 a year`]].map(([k, T, line]) => `<button class="cg-tier" type="button" data-act="cg-kind" data-kind="${k}" aria-pressed="${k === 'free' ? FREE : !FREE && (sel.kind || 'picture') === k}" ${(k === 'free' && !freeOK) || (k === 'picture' && !keepOK) ? 'disabled' : ''}><span class="cg-online">${k === 'free' ? 'Up for 3 weeks' : k === 'picture' ? 'Stays up' : 'From this to THIS'}</span><b>${esc(T.name)}</b><span class="cg-tprice">${T.pence ? cgPrice(T.pence) : 'Free'}</span><span class="small">${line}</span></button>`).join('')}</div>`}
      ${!P && sel.kind === 'multimedia' && s.sizes.length > 1 ? `<span class="small" style="margin-top:4px"><b>How many rooms?</b> Build it can have up to ${Math.max.apply(null, s.sizes)}.</span><div class="cg-sizes" role="group" aria-label="How many rooms">${L.filter(([k, l]) => s.sizes.indexOf(l.rooms) >= 0).map(([k, l]) => `<button class="cg-size" type="button" data-act="cg-size" data-rooms="${l.rooms}" aria-pressed="${sel.rooms === l.rooms}"><b>${l.rooms} rooms</b><br><span class="small">up to ${S.maxPictures(sel.shape, l.rooms)} pictures</span></button>`).join('')}</div>` : ''}
      ${P ? '' : `<p class="cg-summary"><span>Your gallery:</span> ${esc(s.name)} \u00b7 ${sel.vis === 'public' ? 'for everyone' : 'for someone special'} \u00b7 ${sel.rooms} rooms \u00b7 <b>${esc(S.TIERS[FREE ? 'free' : sel.kind === 'multimedia' ? 'plus' : 'celebration'].name)}${price ? ', ' + cgPrice(price) : ', free'}</b>, ${FREE ? 'online for 3 weeks' : 'stays up (then ' + cgPrice(S.FREE.extendPence) + ' a year after the first ' + (sel.kind === 'multimedia' ? 'two years' : 'year') + ')'}</p>`}
      ${P ? `<span class="small muted">${esc(S.TIERS.plus.online)}, with sound clips and film walls. Free to build: you pay ${cgPrice(P.pence)} when you open it.</span>` : `<span class="small muted">${FREE ? `You open it yourself. Another year is ${cgPrice(S.FREE.extendPence)}.` : `Free to build. You pay ${cgPrice(price)} when you open it${sel.vis === 'public' ? ', then we check it and open it to everyone' : ', and it opens straight away'}.`}</span>`}
      <button class="btn primary" data-act="cg-create">${FREE ? 'Start my free gallery' : 'Start building, free'}</button>
      ${state.me.isAdmin ? '<button class="btn outline small" data-act="cg-create" data-comp="1">Make one without payment (UAH)</button>' : ''}
    </div></div>`, { title: 'Make a gallery' });
}

// on an open gallery: move up a tier (paying the difference), or another year at the same tier
function cgGrowBox(S, g) {
  if (g.comp) return '';
  const now = S.tierOf(g), ups = ['celebration', 'plus'].filter(k => !g.package && S.TIERS[k].rank > S.TIERS[now].rank && !(k === 'celebration' && g.rooms > 3));
  const b = ups.map(k => { const T = S.TIERS[k], d = S.upgradePence(g, k); return `<button class="btn ${k === 'plus' ? 'primary' : 'outline'} small" data-act="cg-tier" data-id="${g.id}" data-to="${k}">${esc(T.name)} · ${cgPrice(d)}<span class="small" style="display:block;font-weight:400">${k === 'plus' ? 'Up to five rooms, sound and film, two years' : 'Stays up, every look, then \u00a35 a year'}</span></button>`; }).join('');
  return `${ups.length ? `<span class="small" style="margin-top:6px"><b>${g.free ? 'They love it?' : 'Want more?'}</b> ${ups.length > 1 ? 'Make it permanent, or build it bigger.' : 'Build it bigger, with more rooms, sound and film.'} You pay the difference, and its time online starts again from today.</span><div class="btn-row">${b}</div>` : ''}${now !== 'free' ? `<button class="btn outline small" data-act="cg-extend" data-id="${g.id}" style="align-self:flex-start">Another year online · ${cgPrice(g.extendPence)}</button>` : ''}`;
}

// the tier a gallery is, and (while it's being built, three rooms, no offer) a switch between the two paid tiers
function cgTier(S, g) { return S.TIERS[S.tierOf(g)]; }
function cgTierSwitch(S, g, st) {
  if (g.package || g.comp || st !== 'draft') return '';
  const now = S.tierOf(g), big = g.rooms > 3;
  return `<span class="small" style="margin-top:4px"><b>Pop-up, permanent, or build it?</b> You pay when you open it. Build it adds rooms, sound clips and film walls.</span><div class="btn-row cg-choice3" role="group" aria-label="Pop-up, Permanent or Build it">${['free', 'celebration', 'plus'].map(k => { const T = S.TIERS[k]; return `<button class="btn outline choice small" aria-pressed="${now === k}" data-act="cg-tier" data-id="${g.id}" data-to="${k}" ${big && k !== 'plus' ? 'disabled' : ''}>${esc(T.name)}<span style="display:block;font-weight:400;font-size:12px">${T.pence ? cgPrice(T.pence) : 'free'}</span></button>`; }).join('')}</div>${big ? '<span class="small muted">The Pop-up and Permanent have three rooms, so more rooms means adding a wing.</span>' : ''}`;
}

async function screenCelebrateEdit(id, query) {
  if (!loggedIn()) return cgNeedLogin();
  const S = await loadShapes();
  let d = await api('/api/celebrations/' + id);
  if (query && query.get('grown') === '1') toast('Thank you. It\u2019s growing: give it a moment, then reload to see the new rooms.');
  if (query && query.get('paid') === '1' && d.gallery.status === 'draft') {
    mount(`<div class="body"><p class="muted">Payment received. Opening your gallery…</p></div>`);
    for (let i = 0; i < 6 && (d.gallery.status === 'draft' || d.gallery.status === 'paid'); i++) { await new Promise(r => setTimeout(r, 1500)); d = await api('/api/celebrations/' + id); }
  }
  if (query && query.get && query.get('cancelled') === '1') { toast('Payment cancelled. Your gallery is saved, just as you left it.'); history.replaceState(null, '', '#/celebrate/' + id); }
  const g = d.gallery, admin = d.admin, st = g.status;
  const pub = g.visibility === 'public';
  let book = { entries: [], hearts: {} };
  try { book = await api('/api/celebrations/' + id + '/book'); } catch (e) { /* the book can wait */ }
  const hearts = book.hearts || {};
  state.cg = g;
  const canEdit = g.editable || admin, names = g.roomList.map(r => r.name);
  const top = `<div class="topbar">${backBtn(admin ? '#/celebrations-admin' : '#/celebrate', 'Back')}</div>`;
  const walk = true ? `<div class="card pad section" style="gap:6px;margin-top:12px"><b>${st === 'live' ? 'Walk through it' : 'See it as they will'}</b><span class="small muted">${st === 'live' ? 'Open the gallery as a visitor sees it.' : 'Walk through your gallery exactly as it will look, as often as you like. Only you can see it until it opens.'}</span><a class="btn primary small" href="/celebration/${esc(g.slug)}" target="_blank" rel="noopener" data-act="cg-walk">Walk through it</a></div>` : '';
  const head = `<div class="lesson-hero"><div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><span class="small muted">${esc(g.shapeName)} · ${g.rooms} rooms</span><span class="cg-pill${st === 'live' ? ' live' : ''}">${esc(g.statusText)}</span></div><h1>${esc(g.recipient ? 'A gallery for ' + g.recipient : 'Your gallery')}</h1></div>${cgPlan(S, g.shape, g.rooms, names, -1)}`;
  const dis = canEdit ? '' : 'disabled';
  const coverKey = g.cover || ((g.roomList.find(r => r.pieces.length) || { pieces: [{}] }).pieces[0].key);
  const pic = (p, ri, i, n) => `<div class="cg-pic" data-key="${esc(p.key)}" ${canEdit ? 'draggable="true"' : ''}><span class="cg-imgwrap"><img src="${esc(p.thumb)}" alt="" loading="lazy" draggable="false">${hearts[p.key] ? `<span class="cg-hearts" title="${esc((hearts[p.key].names || []).join(', '))}">♥ ${hearts[p.key].n}</span>` : ''}${p.key === coverKey ? '<span class="cg-onposter">On the poster</span>' : ''}${p.small ? '<span class="cg-small" title="This picture is small, so it may look soft on a big screen or in a print">Small</span>' : ''}</span>${pub && (canEdit || st === 'live') ? (p.sale && p.sale.sold ? '<span class="small" style="color:#7A1F24;font-weight:600">\u25cf Sold</span>' : `<span class="cg-sale"><input class="input" type="number" inputmode="decimal" min="1" step="1" placeholder="Price \u00a3" value="${p.sale ? (p.sale.pence / 100) : ''}" data-sale-price="${esc(p.key)}" aria-label="Price in pounds" ${member() ? '' : 'disabled'}><button class="btn outline small" type="button" data-act="cg-sale" data-key="${esc(p.key)}" ${member() ? '' : 'disabled'}>${p.sale ? 'Save' : 'Sell'}</button></span>`) : ''}<input class="input" data-cg-title value="${esc(p.title)}" placeholder="Title" maxlength="80" aria-label="Title for this picture" ${dis}>${canEdit ? `<span class="cg-tools">
      <button type="button" class="cg-tool" data-act="cg-move" data-key="${esc(p.key)}" data-d="-1" aria-label="Move earlier" ${i === 0 && ri === 0 ? 'disabled' : ''}>${icon('back')}</button>
      <button type="button" class="cg-tool" data-act="cg-cover" data-key="${esc(p.key)}" aria-pressed="${p.key === coverKey}" aria-label="Use on the welcome poster" title="Use on the welcome poster"><svg viewBox="0 0 24 24" width="16" height="16" fill="${p.key === coverKey ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z"/></svg></button>
      <button type="button" class="cg-tool" data-act="cg-move" data-key="${esc(p.key)}" data-d="1" aria-label="Move later" ${i === n - 1 && ri === g.roomList.length - 1 ? 'disabled' : ''}><span style="display:inline-flex;transform:scaleX(-1)">${icon('back')}</span></button></span>
      <select class="input cg-moveto" data-change="cg-moveto" data-key="${esc(p.key)}" aria-label="Move to another room">${g.roomList.map((r, k) => `<option value="${k}" ${k === ri ? 'selected' : ''} ${k !== ri && r.pieces.length >= r.most ? 'disabled' : ''}>${k === ri ? 'In ' : 'Move to '}${esc(r.name)}</option>`).join('')}</select>
      <button class="link-btn small" type="button" data-act="cg-remove" data-key="${esc(p.key)}">Remove</button>` : ''}</div>`;
  const room = (r, ri) => `<div class="card pad section cg-room" data-room="${ri}" style="gap:8px">
      <div style="display:flex;gap:8px;align-items:center"><span class="small muted" style="white-space:nowrap">Room ${ri + 1}</span><input class="input" data-cg-room value="${esc(r.name)}" maxlength="40" aria-label="Name of room ${ri + 1}" ${dis}></div>
      <span class="small muted">${r.walls.length} walls, holding ${r.walls.map(w => w.film ? 'a film' : ['one', 'two', 'three'][(w.layout || 1) - 1]).join(', ')}. ${canEdit ? (g.kind === 'multimedia' ? 'In the walk-through, choose one, two or three pictures for each wall, or a film. Open any picture there to add a sound clip.' : 'Choose one, two or three pictures for each wall in the walk-through.') : ''}${r.pieces.some(p => p.sound) ? ` ${r.pieces.filter(p => p.sound).length} with sound.` : ''}</span>
      <div class="cg-pics" data-drop="${ri}">${r.pieces.map((p, i) => pic(p, ri, i, r.pieces.length)).join('') || (canEdit ? '<p class="small muted" style="grid-column:1/-1;margin:0">No pictures yet. Add some, or drag one here.</p>' : '')}</div>
      ${canEdit && r.pieces.length < r.capacity ? `<label class="btn outline small" style="align-self:flex-start">Add pictures (${r.capacity - r.pieces.length} more)<input type="file" accept="image/*" multiple hidden data-change="cg-upload" data-room="${ri}"></label>` : ''}
      <div class="small muted" data-cg-progress hidden></div></div>`;
  const live = st === 'live' ? `<div class="card pad section" style="gap:6px"><b>It's open</b><span class="small">${pub ? 'Open to everyone. Share this link anywhere:' : `Send this link with the door code <b>${esc(g.door_code)}</b>:`}</span><a href="${esc(g.link)}" target="_blank" rel="noopener" style="word-break:break-all">${esc(g.link)}</a><div class="btn-row"><button class="btn outline small" data-act="cg-copy" data-link="${esc(g.link)}">Copy the link</button><a class="btn outline small" href="${esc(g.link)}" target="_blank" rel="noopener">Visit it</a></div><span class="small muted">${g.free ? 'A free gallery, open' : 'Open'} until ${esc(new Date(g.expires_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }))}.</span>${cgGrowBox(S, g)}</div>` : '';
  const sent = st === 'submitted' && !admin ? `<div class="card pad section"><b>Thank you</b><span class="small muted">We're finishing your gallery now: hanging, lighting and a last check. We'll email you the link as soon as the door is open.</span></div>` : '';
  const adminBox = admin && st !== 'paid' ? `<div class="card pad section" style="gap:8px;border:2px dashed var(--line,#E5DED0)"><b>UAH</b>
      ${pub && st === 'live' ? `<button class="btn ${g.pick ? 'primary' : 'outline'} small" data-act="cg-pick" data-on="${g.pick ? 0 : 1}" style="align-self:flex-start">${g.pick ? '\u2605 A UAH pick in the showcase' : 'Make it a UAH pick in the showcase'}</button>` : ''}
      ${st === 'submitted' ? `<span class="small"><b>Before you open it:</b></span>
      <span class="small">${g.small ? `⚠️ ${g.small} picture${g.small === 1 ? ' is' : 's are'} small (marked below) and may look soft. Ask for a bigger copy, or open it anyway.` : '✓ Every picture is big enough to look sharp.'}</span>
      <span class="small">${pub ? '\u2139\ufe0f A public gallery: anyone can walk in once it\u2019s open. Check every picture and title.' : g.recipient && g.door_code ? '\u2713 It has a recipient and a door code.' : '\u26a0\ufe0f It still needs a recipient and a door code.'}</span>
      <a class="btn outline small" href="/celebration/${esc(g.slug)}" target="_blank" rel="noopener">Walk through it</a>` : ''}
      ${st === 'submitted' ? `<button class="btn primary small" data-act="cg-publish" data-id="${g.id}">Open the gallery and email the customer</button><button class="btn outline small" data-act="cg-return" data-id="${g.id}">Send back for changes</button>` : ''}
      ${st === 'live' ? `<button class="btn outline small" data-act="cg-unpublish" data-id="${g.id}">Close it again (for changes)</button>` : ''}
      <span class="small muted">You can change any of it before opening. Originals are kept for prints.</span></div>` : '';
  const localDT = (v) => { if (!v) return ''; const d = new Date(v); const z = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}T${z(d.getHours())}:${z(d.getMinutes())}`; };
  const kindBox = `<div class="card pad section" style="gap:6px;margin-top:12px"><b>${esc(cgTier(S, g).name)}${g.packageName ? ' · ' + esc(g.packageName) + ' offer' : ''}</b><span class="small muted">${esc(cgTier(S, g).online)}.${g.free ? ' Three rooms, the Art House look. Make it Permanent for every look and a mount for each picture; build it for more rooms, sound and film.' : ''}${g.growing ? ' It\u2019s open, and you can keep adding to it.' : ''}</span>${cgTierSwitch(S, g, st)}</div>`;
  const inviteBox = canEdit ? `<div class="card pad section" style="gap:8px;margin-top:12px"><b>Group pictures</b>
      ${g.invite ? `<span class="small muted">Anyone with this link can add up to three pictures and a message. Pictures wait in your tray below until you hang them.</span><input class="input" readonly value="${esc(g.invite)}" onclick="this.select()"><div class="btn-row"><button class="btn outline small" data-act="cg-copy" data-link="${esc(g.invite)}">Copy the link</button><button class="btn outline small" data-act="cg-invite" data-on="0">Stop the invitations</button></div>`
        : `<span class="small muted">Invite family and friends to add their own pictures and a message for the visitors' book. You choose what gets hung.</span><button class="btn outline small" data-act="cg-invite" data-on="1" style="align-self:flex-start">Make an invitation link</button>`}
      ${g.tray.length ? `<b style="margin-top:6px">In your tray · ${g.tray.length}</b><div class="cg-pics">${g.tray.map(t => `<div class="cg-pic"><span class="cg-imgwrap"><img src="${esc(t.thumb)}" alt="" loading="lazy">${t.small ? '<span class="cg-small">Small</span>' : ''}</span><span class="small">${esc(t.by ? 'From ' + t.by : '')}</span><select class="input cg-moveto" data-tray-room="${esc(t.key)}" aria-label="Which room">${g.roomList.map((r, k) => `<option value="${k}" ${r.pieces.length >= r.most ? 'disabled' : ''}>${esc(r.name)}</option>`).join('')}</select><button class="btn primary small" data-act="cg-hang" data-key="${esc(t.key)}">Hang it</button><button class="link-btn small" type="button" data-act="cg-remove" data-key="${esc(t.key)}">Remove</button></div>`).join('')}</div>` : ''}
    </div>` : '';
  const CARD_DESIGNS = [['key', 'The key'], ['birthday', 'Birthday'], ['love', 'With love'], ['celebration', 'Celebration']];
  const pick = state.cgCard && state.cgCard.id === g.id ? state.cgCard : { id: g.id, design: g.package === 'valentine' ? 'love' : g.package === 'birthday' ? 'birthday' : 'key' };
  state.cgCard = pick;
  const cardBox = st === 'live' ? `<div class="card pad section" style="gap:10px;margin-top:12px" id="cgCardBox"><b>Send them a gift card</b>
      <span class="small muted">A card with your message, the link and the key. We can email it to them, or save it as a picture to send yourself or print.</span>
      <div class="cg-cards" role="radiogroup" aria-label="Card design">${CARD_DESIGNS.map(([k, n]) => `<button type="button" class="cg-card${pick.design === k ? ' on' : ''}" role="radio" aria-checked="${pick.design === k}" data-act="cg-card-design" data-design="${k}"><img src="/celebration-cards/${k}.jpg" alt="" loading="lazy"><span>${n}</span></button>`).join('')}</div>
      <form class="section" data-form="cg-card" style="gap:8px">
        <input class="input" name="to_name" value="${esc(pick.to_name != null ? pick.to_name : (g.recipient || ''))}" placeholder="Their name" maxlength="60" aria-label="Their name">
        <input class="input" name="to_email" type="email" value="${esc(pick.to_email || '')}" placeholder="Their email address (to send it by email)" maxlength="200" aria-label="Their email address">
        <textarea class="input" name="message" rows="4" maxlength="800" aria-label="Your message">${esc(pick.message != null ? pick.message : 'I’ve made you something. Here’s your key: open the door and have a wander.')}</textarea>
        <input class="input" name="from" value="${esc(pick.from != null ? pick.from : (g.from_name || ''))}" placeholder="From" maxlength="60" aria-label="From">
        <div class="btn-row"><button class="btn primary small" type="submit">Email the card</button><button class="btn outline small" type="button" data-act="cg-card-save">Save it as a picture</button></div>
        <span class="small muted">The card holds the door code, so only send it to them.</span>
      </form>
      ${g.cards && g.cards.length ? `<span class="small">${g.cards.slice().reverse().slice(0, 5).map(c => `Sent to ${esc(c.name || c.to)} on ${esc(new Date(c.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }))}`).join('<br>')}</span>` : ''}
    </div>` : '';
  const inv = g.invitation || {}, invQty = (state.cgInvQty && state.cgInvQty.id === g.id) ? state.cgInvQty.n : 25;
  const printBox = st === 'closed' || !g.invitation ? '' : `<details class="card pad section cg-printbox" style="gap:10px;margin-top:12px" ${state.cgInvOpen === g.id ? 'open' : ''} data-inv-open="${g.id}"><summary><b>Printed invitation cards</b><span class="small muted" style="display:block;font-weight:400">A folded card to hand out or post, printed for you by Ulverston Art House.</span></summary>
      <span class="small muted">Your poster picture and title on the front. Inside: your message, the details, a QR code${inv.code ? ' and the door code' : ''}. Change the words and the preview follows.</span>
      <iframe class="cg-inv-pv" title="Invitation card preview" src="/celebration-print/${g.id}/invitation?preview=1&amp;v=${cgHash(JSON.stringify([inv, g.cover, g.title, g.recipient, g.door_code, g.visibility]))}" loading="lazy"></iframe>
      <form class="section" data-form="cg-invitation" style="gap:8px">
        <label class="small">The heading inside<input class="input" name="heading" value="${esc(inv.heading || '')}" maxlength="40"></label>
        <label class="small">When<input class="input" name="when" value="${esc(inv.when || '')}" maxlength="90" placeholder="e.g. Saturday 14 June, from 7pm"></label>
        <label class="small">Where (if there\u2019s a real event too)<input class="input" name="where" value="${esc(inv.where || '')}" maxlength="90" placeholder="e.g. The Swan, Ulverston, or online only"></label>
        <label class="small">Your message<textarea class="input" name="message" rows="3" maxlength="400" placeholder="A few words for the left-hand page inside">${esc(inv.message || '')}</textarea></label>
        <label class="small">From<input class="input" name="from" value="${esc(inv.from || '')}" maxlength="60" placeholder="e.g. With love, Jo and Sam"></label>
        ${pub ? '' : `<label class="small" style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="code" ${inv.code ? 'checked' : ''} style="width:20px;height:20px"> Print the door code inside (the card becomes a key)</label>${g.door_code ? '' : '<span class="small" style="color:#8A2E22">Add a door code in the welcome section first.</span>'}`}
        <button class="btn outline small" type="submit" style="align-self:flex-start">Update the card</button>
      </form>
      <div class="cg-inv-order"><b>Printed at the Art House</b><span class="small muted">On heavy card, folded and ready to hand out, to collect or post. We\u2019ll check them and confirm the price before we print.</span>
        <div class="btn-row cg-qty" role="group" aria-label="How many cards">${[10, 25, 50, 100].map(n => `<button type="button" class="btn outline choice small" aria-pressed="${invQty === n}" data-act="cg-inv-qty" data-n="${n}">${n}</button>`).join('')}</div>
        <button class="btn primary small" data-act="cg-inv-order" style="align-self:flex-start">Order ${invQty} cards</button></div>
      ${state.me.isAdmin ? `<a class="btn outline small" href="/celebration-print/${g.id}/invitation" target="_blank" rel="noopener" style="align-self:flex-start">Open the print sheet (UAH)</a>` : ''}
      ${inv.orders && inv.orders.length ? `<span class="small">${inv.orders.slice().reverse().slice(0, 3).map(o => `Ordered ${o.qty} cards on ${esc(new Date(o.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }))}`).join('<br>')}</span>` : ''}
    </details>`;
  const lk = g.look || { skin: 'arthouse' };
  const LOOKS = [['arthouse', 'Art House', 'Our own: light walls, drawn with a light hand.'], ['masters', 'Period', 'Painted walls, panelling, gilt frames and picture lights.'], ['contemporary', 'Contemporary', 'Freestanding white walls and tall windows onto the real sky.']];
  const lookBox = canEdit ? `<div class="card pad section" style="gap:10px;margin-top:12px"><b>The look</b>
      <div class="cg-looks" role="radiogroup" aria-label="The look of the rooms">${LOOKS.map(([k, n, line]) => { const locked = g.free && k !== 'arthouse'; return `<button type="button" class="cg-look lk-${k}${lk.skin === k ? ' on' : ''}" role="radio" aria-checked="${lk.skin === k}" data-act="cg-look" data-skin="${k}" ${locked ? 'disabled' : ''}><span class="lk-pic" aria-hidden="true"><i></i></span><b>${n}</b><span class="small">${locked ? 'With paid galleries' : line}</span></button>`; }).join('')}</div>
      ${lk.skin === 'masters' ? `<div class="btn-row" role="group" aria-label="Wall colour">${[['blue', 'Blue-grey'], ['red', 'Deep red'], ['green', 'Green']].map(([t, n]) => `<button class="btn outline choice small" aria-pressed="${lk.tone === t}" data-act="cg-look" data-skin="masters" data-tone="${t}">${n}</button>`).join('')}</div>
      <div class="btn-row" role="group" aria-label="Lighting">${[['day', 'Daylight'], ['evening', 'Evening, picture lights']].map(([t, n]) => `<button class="btn outline choice small" aria-pressed="${lk.light === t}" data-act="cg-look" data-skin="masters" data-tone="${lk.tone}" data-light="${t}">${n}</button>`).join('')}</div>` : ''}
      <span class="small muted">Walk through it to see the look. The weather over Ulverston lights every look.</span>
    </div>` : '';
  // while it's being built, the page reads as three steps: the look, the welcome, then the walk-through
  const building = st === 'draft' || (st === 'paid' && !admin);
  const step = (n, t) => `<b class="cg-steph"><span class="cg-step">${n}</span>${t}</b>`;
  const stepLook = lookBox.replace('<b>The look</b>', step(1, 'The look')).replace(/<\/div>\s*$/, '') + cgTierSwitch(S, g, st) + '</div>';
  // before the first walk-through: one picture for the welcome poster (it also hangs in the first room)
  const posterBox = canEdit && !g.cover ? `<div class="cg-poster-pick"><b>First, the poster picture</b><span class="small muted">Choose one picture for the welcome poster, the first thing visitors see. It also hangs in ${esc((g.roomList[0] || {}).name || 'the first room')}, and you can change it later.</span>
    <label class="btn primary small" style="align-self:flex-start">Choose the poster picture<input type="file" accept="image/*" hidden data-change="cg-poster"></label><div class="small" data-cg-poster-msg hidden></div></div>` : '';
  const posterDone = canEdit && g.cover ? (() => { const cp = g.roomList.flatMap(r => r.pieces).find(p => p.key === g.cover); return cp ? `<div class="cg-poster-pick done"><img src="${esc(cp.thumb)}" alt=""><span class="small"><b>On the poster:</b> ${esc(cp.title || 'your picture')}. To change it, tap the star on another picture.</span></div>` : ''; })() : '';
  const stepWalk = `<div class="card pad section" style="gap:8px;margin-top:12px">${step(3, 'Walk through and hang your pictures')}${posterBox || posterDone}<span class="small muted">Go in and put your pictures straight onto the walls: choose one, two or three for each wall${g.kind === 'multimedia' ? ', add sound clips and films' : ''}. Only you can see it until it opens.</span><a class="btn primary" href="/celebration/${esc(g.slug)}" target="_blank" rel="noopener" data-act="cg-walk">Walk through it</a></div>`;
  mount(`${CG_CSS}${top}<div class="body">${head}${building ? '' : walk + kindBox + lookBox}${live}${cardBox}${sent}${adminBox}${building ? stepLook : inviteBox}
    <form class="card pad section" data-form="cg-save" style="gap:8px;margin-top:12px">${building ? step(2, 'The welcome') + '<span class="small muted">Who it\u2019s for, and what they read on the poster as they arrive.</span>' : '<b>The welcome</b>'}
      ${building && !g.package ? `<div class="btn-row" role="group" aria-label="Who can visit">${[['private', 'Private, with a door code'], ['public', 'Public, open to everyone']].map(([v, n]) => `<button type="button" class="btn outline choice small" aria-pressed="${pub === (v === 'public')}" data-act="cg-vis-now" data-vis="${v}">${n}</button>`).join('')}</div>` : ''}
      <label class="small">${pub ? 'Whose work it is (shown as \u201cBy \u2026\u201d)' : 'Who it is for'}<input class="input" name="recipient" value="${esc(g.recipient || '')}" maxlength="60" placeholder="${pub ? 'e.g. Jo Smith' : 'e.g. Mum'}" ${dis}></label>
      <label class="small">${pub ? 'Exhibition title' : 'Title on the poster'}<input class="input" name="title" value="${esc(g.title || '')}" maxlength="80" placeholder="${pub ? 'e.g. Light on the Bay' : 'e.g. Sixty years of Mum'}" ${dis}></label>
      <label class="small">${pub ? 'A few words about the exhibition' : 'Dedication'}<textarea class="input" name="dedication" rows="3" maxlength="400" placeholder="${pub ? 'What visitors read as they arrive' : 'A few words they\u2019ll read as they arrive'}" ${dis}>${esc(g.dedication || '')}</textarea></label>
      <label class="small">${pub ? 'A line under the title' : 'Handwritten note on the poster'}<input class="input" name="note" value="${esc(g.note || '')}" maxlength="60" placeholder="${pub ? 'e.g. A look beyond 35mm' : 'e.g. Happy 60th, Mum'}" ${dis}></label>
      ${pub ? '' : `<label class="small">From<input class="input" name="from_name" value="${esc(g.from_name || '')}" maxlength="60" placeholder="e.g. With love from all of us" ${dis}></label>`}
      ${pub ? '' : `<label class="small">Door code (numbers only, 3 to 8)<input class="input" name="door_code" value="${esc(g.door_code || '')}" inputmode="numeric" pattern="[0-9]{3,8}" maxlength="8" placeholder="e.g. a birthday, 1406" ${dis}></label>`}
      <details class="cg-opts"><summary class="small">More options: an opening date, sharing</summary><div class="section" style="gap:8px;margin-top:8px">
      <label class="small">Opening date (optional: the door stays locked until then)<input class="input" type="datetime-local" name="opens_at" value="${esc(localDT(g.opens_at))}" ${dis}></label>
      <label class="small" style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="share" ${g.share ? 'checked' : ''} ${dis} style="width:20px;height:20px"> Let visitors share a picture as a card (it shows the picture and Ulverston Art House, never the gallery's link or code)</label>
      </div></details>
      ${canEdit ? '<button class="btn outline small" type="submit">Save</button><div class="small" data-msg></div>' : ''}
    </form>
    ${building ? stepWalk + inviteBox : ''}
    ${printBox}
    ${book.entries && book.entries.length ? `<div class="card pad section" style="gap:10px;margin-top:12px"><b>The visitors' book · ${book.entries.length}</b>${book.entries.map(e => `<div class="cg-entry${e.hidden ? ' hid' : ''}"><span class="cg-entry-m">${esc(e.message)}</span><span class="small"><b>${esc(e.name)}</b> · ${esc(new Date(e.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }))}${e.hidden ? ' · hidden' : ''} · <button class="link-btn small" data-act="cg-hide" data-entry="${e.id}" data-to="${!e.hidden}">${e.hidden ? 'Show it again' : 'Hide from visitors'}</button></span></div>`).join('')}</div>` : ''}
    <details class="cg-more" ${building && !g.pictures ? '' : 'open'}><summary>Pictures, room by room${g.pictures ? ' \u00b7 ' + g.pictures : ''}</summary>
    ${pub ? (shopPlus() ? '<p class="small muted" style="margin:0 0 8px">Give any picture a price to sell it. Sales go through Ulverston Art House at the usual shop commission; we arrange delivery and pay you your share.</p>' : '<p class="small" style="margin:0 0 8px">To sell pictures from your gallery you need Shop plus, \u00a32.50 a month. <a href="#/shop-plus">See Shop plus</a></p>') : ''}
    ${canEdit ? '<p class="small muted" style="margin:0 0 8px">Rename rooms, change the order, or choose the picture on the welcome poster with the star. You can do all of this in the walk-through too.</p>' : ''}
    ${g.roomList.map(room).join('')}</details>
    ${st === 'draft' && g.free ? `<div class="card pad section" style="gap:8px"><b>All done?</b>${pub ? `<span class="small muted">Send it to us to check. We look it over and open it to everyone, usually within a day. You can\u2019t change it once it\u2019s sent, so walk through it first.</span><button class="btn primary" data-act="cg-open-free" data-id="${g.id}" data-public="1">Send it to UAH to check</button>` : `<span class="small muted">When you\u2019re happy with it, open the door. It opens straight away and stays open for three weeks. You can\u2019t change it once it\u2019s open, so walk through it first.</span><button class="btn primary" data-act="cg-open-free" data-id="${g.id}">Open the gallery</button>`}</div>
    <p class="small" style="margin-top:4px"><button class="link-btn small" data-act="cg-discard" data-id="${g.id}">Remove this gallery</button></p>` : ''}
    ${st === 'draft' && !g.free ? `<div class="card pad section" style="gap:8px"><b>All done?</b><span class="small muted">${pub ? 'When you\u2019re happy with it, pay and send it to us to check. We look it over and open it to everyone, usually within a day.' : 'When you\u2019re happy with it, pay and the door opens straight away. We\u2019ll email you the link.'} ${esc(cgTier(S, g).online)}. You can\u2019t change it once it\u2019s open, so walk through it first.</span><button class="btn primary" data-act="cg-pay" data-id="${g.id}">Pay ${cgPrice(S.priceFor(g))} and ${pub ? 'send it to UAH to check' : 'open it'}</button>${g.packageName ? `<span class="small muted">${esc(g.packageName)} offer price.</span>` : ''}</div>
    <p class="small" style="margin-top:4px"><button class="link-btn small" data-act="cg-discard" data-id="${g.id}">Remove this gallery</button></p>` : ''}
    ${st === 'paid' ? `<div class="card pad section" style="gap:8px"><b>All done?</b><span class="small muted">${pub ? 'Send it to us to check. We look it over and open it to everyone.' : 'When you\u2019re happy with it, open the door.'} You can\u2019t change it once it\u2019s open, so walk through it first.</span><button class="btn primary" data-act="cg-submit" data-id="${g.id}" data-label="${pub ? 'Send it to UAH to check' : 'Open the gallery'}">${pub ? 'Send it to UAH to check' : 'Open the gallery'}</button></div>` : ''}
    ${st === 'live' && !admin ? `<p class="small" style="margin-top:4px"><button class="link-btn small" data-act="cg-delete-all" data-id="${g.id}">Delete this gallery and everything in it</button></p>` : ''}
    <p class="small muted">${pub ? 'This gallery is open to everyone once UAH has checked it.' : 'Your pictures stay private. Only someone with the link and the door code can see them.'}</p></div>`, { title: 'Your gallery' });
}

function cgSync() {
  // copy what's typed on the screen into the gallery we hold, before moving anything
  const g = state.cg; if (!g) return;
  const f = app.querySelector('[data-form="cg-save"]');
  if (f) ['recipient', 'title', 'dedication', 'note', 'from_name', 'door_code'].forEach(k => { if (f[k]) g[k] = f[k].value; });
  if (f && f.share) g.share = f.share.checked;
  if (f && f.opens_at) g.opens_at = f.opens_at.value ? new Date(f.opens_at.value).toISOString() : '';
  app.querySelectorAll('.cg-room').forEach(r => { const room = g.roomList[+r.dataset.room]; if (!room) return; room.name = r.querySelector('[data-cg-room]').value;
    r.querySelectorAll('.cg-pic').forEach(el => { const p = room.pieces.find(x => x.key === el.dataset.key); if (p) p.title = el.querySelector('[data-cg-title]').value; }); });
}
function cgBody() {
  const g = state.cg, b = {};
  ['recipient', 'title', 'dedication', 'note', 'from_name', 'door_code'].forEach(k => { if (g[k] != null) b[k] = g[k]; });
  b.rooms = g.roomList.map(r => ({ name: r.name, pieces: r.pieces.map(p => ({ key: p.key, title: p.title })) }));
  if (g.cover !== undefined) b.cover = g.cover;
  if (g.share !== undefined) b.share = g.share;
  if (g.opens_at !== undefined) b.opens_at = g.opens_at || '';
  return b;
}
async function cgSave(quiet) {
  const g = state.cg; if (!g) return null;
  cgSync();
  const r = await api('/api/celebrations/' + g.id, { method: 'PATCH', body: cgBody() });
  state.cg = r.gallery; if (!quiet) toast('Saved.');
  return r.gallery;
}
function cgFind(key) { const g = state.cg; for (let ri = 0; ri < g.roomList.length; ri++) { const i = g.roomList[ri].pieces.findIndex(p => p.key === key); if (i >= 0) return { ri, i }; } return null; }
async function cgPlace(key, toRoom, toIndex) {
  // move a picture to a room (and a place in it), then save and redraw
  cgSync();
  const g = state.cg, at = cgFind(key); if (!at) return;
  const dest = g.roomList[toRoom]; if (!dest) return;
  if (toRoom !== at.ri && dest.pieces.length >= dest.most) { toast('That room is full: it holds up to ' + dest.most + ' pictures.'); return render(); }
  const [p] = g.roomList[at.ri].pieces.splice(at.i, 1);
  const idx = Math.max(0, Math.min(dest.pieces.length, toIndex == null ? dest.pieces.length : toIndex));
  dest.pieces.splice(idx, 0, p);
  try { const r = await api('/api/celebrations/' + g.id, { method: 'PATCH', body: cgBody() }); state.cg = r.gallery; } catch (e) { toast(e.message); }
  render();
}
// the poster picture: it goes into the first room with space, then onto the poster
async function cgPoster(input) {
  const f = (input.files || [])[0], g = state.cg; if (!f || !g) return;
  const msg = app.querySelector('[data-cg-poster-msg]'); if (msg) { msg.hidden = false; msg.textContent = 'Adding it\u2026'; }
  try { await cgSave(true); } catch (e) { toast(e.message); return; }
  const ri = Math.max(0, g.roomList.findIndex(r => r.pieces.length < r.capacity));
  try {
    const res = await fetch(`/api/celebrations/${g.id}/rooms/${ri}/pictures`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': f.type || 'image/jpeg', 'X-Title': encodeURIComponent(f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 80)) }, body: f });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) { toast(j.error || 'That picture didn\u2019t go in.'); if (msg) msg.hidden = true; return; }
    state.cg = j.gallery; state.cg.cover = j.key;
    const r = await api('/api/celebrations/' + g.id, { method: 'PATCH', body: cgBody() }); state.cg = r.gallery;
    if (j.small) toast('It\u2019s on the poster. It\u2019s a little small, so it may look soft when printed large.');
  } catch (e) { toast('The upload stopped. Please check your connection.'); }
  render();
}

async function cgUpload(input) {
  const files = [...(input.files || [])], ri = input.dataset.room, g = state.cg; if (!files.length || !g) return;
  const box = input.closest('.cg-room'), prog = box.querySelector('[data-cg-progress]');
  try { await cgSave(true); } catch (e) { toast(e.message); return; }
  prog.hidden = false;
  let done = 0;
  for (const f of files) {
    prog.textContent = `Adding ${done + 1} of ${files.length}…`;
    try {
      const res = await fetch(`/api/celebrations/${g.id}/rooms/${ri}/pictures`, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': f.type || 'image/jpeg', 'X-Title': encodeURIComponent(f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 80)) }, body: f });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { toast(j.error || 'That picture didn\u2019t go in.'); if (res.status === 400 && /full|holds up/.test(j.error || '')) break; continue; }
      done++;
    } catch (e) { toast('The upload stopped. Please check your connection.'); break; }
  }
  render();
}


function cgCardKeep() {
  const f = app.querySelector('[data-form="cg-card"]'); if (!f || !state.cgCard) return;
  ['to_name', 'to_email', 'message', 'from'].forEach(k => { state.cgCard[k] = f[k].value; });
}
// the gift card as a picture: the design, the message, the key and the link
async function cgCardPicture(g, c) {
  const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = '/celebration-cards/' + (c.design || 'key') + '.jpg'; });
  const W = 1080, H = 1500, cv = document.createElement('canvas'); cv.width = W; cv.height = H; const x = cv.getContext('2d');
  x.fillStyle = '#FBF8F2'; x.fillRect(0, 0, W, H); x.drawImage(img, 0, 0, W, 810);
  const serif = 'Georgia, \'Times New Roman\', serif', sans = '-apple-system, \'Segoe UI\', Roboto, Arial, sans-serif';
  const wrap = (t, maxW, font, lh, y0, maxLines) => { x.font = font; const out = []; String(t || '').split(/\n/).forEach(par => { let line = ''; par.split(/\s+/).forEach(w => { const tr = line ? line + ' ' + w : w; if (x.measureText(tr).width > maxW && line) { out.push(line); line = w; } else line = tr; }); out.push(line); }); out.slice(0, maxLines).forEach((l, i) => x.fillText(l, 80, y0 + i * lh)); return y0 + Math.min(out.length, maxLines) * lh; };
  x.fillStyle = '#1B2740'; x.font = '54px ' + serif; x.fillText(c.to_name ? 'Dear ' + c.to_name + ',' : 'Hello,', 80, 900);
  x.fillStyle = '#14181F'; let y = wrap(c.message, W - 160, '34px ' + sans, 46, 960, 5);
  if (c.from) { x.fillStyle = '#4E473E'; x.font = 'italic 38px ' + serif; x.fillText(c.from, 80, y + 20); y += 60; }
  const ky = Math.max(y + 40, 1190);
  x.fillStyle = '#1B2740'; x.beginPath(); x.roundRect ? x.roundRect(80, ky, 400, 150, 18) : x.rect(80, ky, 400, 150); x.fill();
  x.fillStyle = '#F5EFE3'; x.font = '600 24px ' + sans; x.fillText('DOOR CODE', 110, ky + 46);
  x.fillStyle = '#E7C27A'; x.font = '64px ' + serif; x.fillText(String(g.door_code || '').split('').join(' '), 110, ky + 118);
  const u = (g.link || '').replace(/^https?:\/\//, ''), cut = u.indexOf('/');
  x.fillStyle = '#1B2740'; x.font = '600 30px ' + sans; x.fillText('Open the door at', 520, ky + 48);
  x.fillStyle = '#4E473E'; x.font = '26px ' + sans; x.fillText(cut > 0 ? u.slice(0, cut) : u, 520, ky + 92); if (cut > 0) x.fillText(u.slice(cut), 520, ky + 126);
  x.fillStyle = '#8A8172'; x.font = '22px ' + sans; x.fillText('Ulverston Art House \u00b7 Celebration galleries', 80, H - 50);
  return cv;
}
async function screenCelebrationsAdmin() {
  if (!loggedIn() || !state.me.isAdmin) return go('/account');
  mount(`<div class="topbar">${backBtn('#/account', 'Back')}</div><div class="body"><p class="muted">Loading…</p></div>`, { title: 'Celebration galleries' });
  const d = await api('/api/admin/celebrations');
  const order = { submitted: 0, paid: 1, live: 2, draft: 3, closed: 4 };
  const gs = d.galleries.slice().sort((a, b) => (order[a.status] - order[b.status]));
  const row = (g) => `<a class="row" href="#/celebrate/${g.id}"><span class="grow"><span class="title">${esc(g.recipient ? 'For ' + g.recipient : (g.title || 'Not named yet'))}</span><span class="sub">${esc(g.owner_email || '')} · ${esc(g.shapeName)}, ${g.rooms} rooms · ${g.pictures} picture${g.pictures === 1 ? '' : 's'}${g.small ? ' · ' + g.small + ' small' : ''}${g.comp ? ' · made by UAH' : g.price_pence ? ' · ' + cgPrice(g.price_pence) : ''}</span></span><span class="cg-pill${g.status === 'live' ? ' live' : ''}">${esc(g.statusText)}</span></a>`;
  const waiting = gs.filter(g => g.status === 'submitted').length;
  mount(`${CG_CSS}<div class="topbar">${backBtn('#/account', 'Back')}</div>
    <div class="body"><div class="lesson-hero"><h1>Celebration galleries</h1><p class="muted">${waiting ? waiting + ' waiting for you to finish and open.' : 'Nothing waiting to be finished.'}</p></div>
    <a class="btn outline small" href="#/celebrate-new">Make one yourself</a>
    ${gs.length ? `<section class="list" style="margin-top:12px">${gs.map(row).join('')}</section>` : '<p class="small muted">None yet.</p>'}</div>`, { title: 'Celebration galleries' });
}
async function screenPreviewInvites() {
  if (!loggedIn() || !state.me.isAdmin) return go('/account');
  mount(`<div class="topbar"><a class="icon-btn" href="#/account" aria-label="Back">${icon('back')}</a></div><div class="body"><p class="muted">Loading…</p></div>`, { title: 'Share the preview' });
  let d; try { d = await api('/api/admin/preview-invites'); } catch (e) { return mount(`<div class="body"><p>${esc(e.message)}</p></div>`); }
  const when = (t) => t ? new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
  const day = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  const live = (i) => i.status === 'opened' || i.status === 'not opened yet';
  const row = (i) => `<div class="card pad section" style="gap:4px">
      <div style="display:flex;justify-content:space-between;gap:8px"><b>${esc(i.name)}</b><span class="small" style="font-weight:600;${live(i) ? '' : 'color:var(--ink-soft)'}">${esc(i.status.charAt(0).toUpperCase() + i.status.slice(1))}</span></div>
      <span class="small muted">${esc(i.email)} · ${i.emailed_at ? 'emailed' : 'not emailed'} ${esc(day(i.created_at))} · ${i.status === 'cancelled' ? 'cancelled ' + esc(day(i.revoked_at)) : (i.status === 'expired' ? 'ended ' : 'works until ') + esc(day(i.expires_at))}</span>
      ${i.first_used_at ? `<span class="small">First opened ${esc(when(i.first_used_at))} · last seen ${esc(when(i.last_used_at))} · ${i.uses} visit${i.uses === 1 ? '' : 's'}</span>` : ''}
      ${live(i) ? `<div class="btn-row"><button class="btn outline small" data-act="pi-cancel" data-id="${i.id}">Switch off this link</button></div>` : ''}</div>`;
  mount(`<div class="topbar"><a class="icon-btn" href="#/account" aria-label="Back">${icon('back')}</a></div>
    <div class="body"><div class="lesson-hero"><h1>Share the preview</h1><p class="muted">Send someone a private link to the exhibition preview. They need no account, they see the rooms as a visitor would, and the Preview menu's controls stay with you.</p></div>
    <form class="card pad section" data-form="pi-new" style="gap:8px"><b>Invite someone</b>
      <input class="input" name="name" placeholder="Their name" autocomplete="off" required maxlength="60">
      <input class="input" name="email" type="email" placeholder="Their email address" autocomplete="off" required maxlength="200">
      <textarea class="input" name="note" rows="3" maxlength="600" placeholder="A note from you (optional), shown in the email"></textarea>
      <label class="small" style="display:flex;gap:8px;align-items:center">Link works for <select class="input" name="days" style="width:auto"><option value="7">7 days</option><option value="14" selected>14 days</option><option value="30">30 days</option></select></label>
      <input class="input" name="from" value="${esc((state.me && state.me.artistName) || '')}" placeholder="Your name, as it appears in the email" maxlength="60">
      <button class="btn primary small" type="submit">Email the link</button><div class="small" data-msg style="word-break:break-all"></div></form>
    <h2 class="small" style="margin:18px 0 6px;text-transform:uppercase;letter-spacing:.08em">Links sent</h2>
    ${d.invites.length ? d.invites.map(row).join('') : '<p class="small muted">None yet.</p>'}
    <p class="small muted" style="margin-top:14px">Guests can like pieces, save their list and try frames. Their likes show alongside yours in the preview. Every link stops working on its end date, or as soon as you switch it off.</p></div>`, { title: 'Share the preview' });
}
async function screenPostcardsAdmin() {
  if (!loggedIn() || !state.me.isAdmin) return go('/account');
  mount(`<div class="topbar"><a class="icon-btn" href="#/account" aria-label="Back">${icon('back')}</a></div><div class="body"><p class="muted">Loading…</p></div>`, { title: 'Postcards' });
  let d; try { d = await api('/api/admin/postcards'); } catch (e) { return mount(`<div class="body"><p>${esc(e.message)}</p></div>`); }
  state.pcAdmin = d;
  const st = d.settings;
  const tick = (ok, yes, no) => `<li>${ok ? '✓' : '✗'} ${ok ? yes : no}</li>`;
  const addr = (r) => r ? esc([r.name, r.line1, r.line2, r.town, r.postcode].filter(Boolean).join(', ')) : '';
  const order = (o) => `<div class="card pad section" style="gap:6px">
      <div style="display:flex;justify-content:space-between;gap:8px"><b>${esc(o.title)}</b><span class="small" style="font-weight:600">${esc(PC_STATUS[o.status] || o.status)}${o.test ? ' · test' : ''}</span></div>
      <span class="small muted">${esc(o.artist)} · ${o.copies} × postcard · ${esc(o.amount)} · artist earns ${esc(o.royalty)}</span>
      <span class="small">${o.gift ? 'Gift to: ' : 'To: '}${addr(o.recipient)}${o.buyer ? ` · buyer ${esc(o.buyer)}` : ''}</span>
      ${o.message ? `<span class="small">Message: “${esc(o.message)}”</span>` : ''}
      ${o.error ? `<span class="small" style="color:var(--oxblood)">${esc(o.error)}</span>` : ''}
      ${o.tracking && o.tracking[0] && o.tracking[0].url ? `<a class="small" href="${esc(o.tracking[0].url)}" target="_blank" rel="noopener">Tracking</a>` : ''}
      ${o.printUrl ? `<a class="small" href="${esc(o.printUrl)}" target="_blank" rel="noopener">See the card's print file (front and back)</a>` : ''}
      ${o.payload ? `<details><summary class="small">What would go to Prodigi</summary><pre style="white-space:pre-wrap;font-size:11px;max-height:240px;overflow:auto">${esc(JSON.stringify(o.payload, null, 2))}</pre></details>` : ''}
      <div class="btn-row">${o.status === 'prepared' && !o.error ? `<button class="btn primary small" data-act="pc-send" data-id="${o.id}">Send to Prodigi for real</button>` : ''}
        ${o.prodigiId ? `<button class="btn outline small" data-act="pc-refresh" data-id="${o.id}">Check progress</button>` : ''}
        ${!o.prodigiId && o.status !== 'cancelled' ? `<button class="btn outline small" data-act="pc-cancel" data-id="${o.id}">Cancel</button>` : ''}</div></div>`;
  mount(`<div class="topbar"><a class="icon-btn" href="#/account" aria-label="Back">${icon('back')}</a></div>
    <div class="body"><div class="lesson-hero"><h1>Postcards</h1><p class="muted">Postcards of members' pieces, printed and posted by Prodigi.</p></div>
    <div class="card pad section"><b>Settings</b><ul class="small" style="margin:6px 0 0;padding-left:18px;display:grid;gap:4px">
      ${tick(st.keySet, `Prodigi key is set (${esc(st.keyKind)})`, 'Add PRODIGI_API_KEY in Render')}
      ${tick(!!st.sku, `Product: ${esc(st.sku || '')}`, 'Add PRODIGI_POSTCARD_SKU in Render')}
      <li>${st.live ? '<b>Live</b>: paid orders go straight to Prodigi.' : '<b>Test mode</b>: orders stop before Prodigi, and only admin accounts can buy. Set PRODIGI_MODE=live when you\'re happy.'}</li>
      <li>${esc(st.price)} each · artist earns ${esc(st.royalty)} · ${esc(st.shipping)} postage</li></ul></div>
    <form class="card pad section" data-form="pc-product" style="gap:8px"><b>Check a product with Prodigi</b><span class="small muted">Shows what Prodigi needs for it and what it costs to a UK address. Nothing is ordered.</span>
      <input class="input" name="sku" value="${esc(st.sku || '')}" placeholder="Product code, e.g. from Prodigi's dashboard" autocapitalize="characters">
      <button class="btn outline small" type="submit">Check it</button><div class="small" data-msg style="white-space:pre-wrap"></div></form>
    <form class="card pad section" data-form="pc-test" style="gap:8px"><b>Make a test order</b><span class="small muted">Prepared exactly like a real order, then stopped, so you can check it. No payment is taken and nothing is printed unless you press "Send to Prodigi for real".</span>
      <select class="input" name="pieceId">${d.pieces.map(p => `<option value="${p.id}">${esc(p.title || 'Untitled')}, ${esc(p.artist)}</option>`).join('') || '<option value="">No pieces offer postcards yet</option>'}</select>
      <input class="input" name="name" placeholder="Name" autocomplete="name"><input class="input" name="line1" placeholder="Address line 1" autocomplete="address-line1"><input class="input" name="line2" placeholder="Address line 2 (optional)" autocomplete="address-line2">
      <input class="input" name="town" placeholder="Town" autocomplete="address-level2"><input class="input" name="postcode" placeholder="Postcode" autocomplete="postal-code">
      <label class="small" style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="gift"> It's a gift, with a message</label><textarea class="input" name="message" rows="2" maxlength="300" placeholder="Message (for a gift)"></textarea>
      <button class="btn primary small" type="submit">Prepare a test order</button><div class="small" data-msg></div></form>
    <h2 style="font-size:17px">Pieces offering postcards (${d.pieces.length})</h2>
    ${d.pieces.map(p => `<p class="small" style="margin:0">${esc(p.title || 'Untitled')}, ${esc(p.artist)}${p.public ? ` · <a href="${esc(p.link)}" target="_blank" rel="noopener">postcard page</a>` : ' · not shared in the community yet'}</p>`).join('') || '<p class="muted small">None yet. Artists switch it on under a piece\'s print file.</p>'}
    <h2 style="font-size:17px">Orders</h2>${d.orders.map(order).join('') || '<p class="muted">No orders yet.</p>'}</div>`, { title: 'Postcards' });
}

// ---------- The UAH shop ----------
function drawShopRow(p, on) {
  const row = document.querySelector('[data-shop-row]'); if (!row) return;
  const sale = p.sale || {}, shop = sale.shop, status = shop && shop.status;
  if (!on) { row.innerHTML = ''; return; }
  let html;
  if (status === 'requested') html = `<div class="shop-state wait">${icon('clock')}<span class="grow"><b>Waiting for UAH to approve</b><span class="small muted">It goes live on the shop at ${money(sale.original)} once approved. We'll email you.</span></span><button class="link-btn small" data-act="shop-withdraw" data-id="${p.id}">Cancel</button></div>`;
  else if (status === 'listed') html = `<div class="shop-state live">${icon('check')}<span class="grow"><b>Live on the UAH shop</b><span class="small muted">${sale.shopUrl ? `<a href="${esc(sale.shopUrl)}" target="_blank" rel="noopener">See it on the shop</a> · ` : ''}Change the price here and the shop follows.</span></span><button class="link-btn small" data-act="shop-withdraw" data-id="${p.id}">Take it off</button></div>`;
  else if (status === 'sold') html = `<div class="shop-state live">${icon('check')}<span class="grow"><b>Sold through UAH</b><span class="small muted">Congratulations. It shows as sold in the community.</span></span></div>`;
  else if (!sale.original) html = `<p class="small muted" style="margin:0">Set a price for the original and you can send it to the UAH shop from here.</p>`;
  else html = `${status === 'declined' ? `<div class="shop-state">${icon('info')}<span class="grow"><b>Not put live last time</b>${shop.note ? `<span class="small muted">${esc(shop.note)}</span>` : ''}</span></div>` : ''}
    <button class="btn primary small" data-act="shop-send" data-id="${p.id}">${icon('tag')}Send to the UAH shop</button>`;
  row.innerHTML = html;
}
function shopSendSheet(id) {
  const p = state.piece && state.piece.data; if (!p || String(p.id) !== String(id)) return;
  const shop = (p.sale && p.sale.shop) || {};
  const size = state.lastSize && state.lastSize.piece === p.id ? state.lastSize : {};
  const w = shop.widthCm || size.w || '', h = shop.heightCm || size.h || '';
  openSheet(`<div class="head"><h2>Send to the UAH shop</h2><button class="icon-btn" data-act="close-sheet" aria-label="Close">${icon('close')}</button></div>
    <p class="muted"><b>${esc(p.title)}</b> goes into your store on the UAH shop at <b>${money(p.sale.original)}</b>, with this photo. UAH checks each piece before it goes live.</p>
    <form class="section" data-form="shop-request" data-id="${p.id}">
      <div class="btn-row"><div class="field"><label for="shW">Width (cm)</label><input id="shW" name="w" inputmode="decimal" required value="${esc(String(w))}"></div>
        <div class="field"><label for="shH">Height (cm)</label><input id="shH" name="h" inputmode="decimal" required value="${esc(String(h))}"></div>${is3D(p.medium) ? `
        <div class="field"><label for="shDp">Depth (cm)</label><input id="shDp" name="depth" inputmode="decimal" required value="${esc(String(shop.depthCm || ''))}"></div>` : ''}</div>
      ${is3D(p.medium) ? `<p class="small muted" style="margin:0">Your shop shows it as a window to your work: delivery or collection is arranged with UAH for each buyer.</p>` : `<label class="check"><input type="checkbox" name="framed"${shop.framed ? ' checked' : ''}> It's framed</label>`}
      <div class="field"><label for="shD">A few words for buyers <span style="font-weight:400">(optional)</span></label>
        <textarea id="shD" name="description" rows="4" maxlength="1500" placeholder="Where it was painted, what drew you to it, the paper or board…">${esc(shop.description || '')}</textarea></div>
      <div class="note" data-open-shop hidden><span><b>First, your shop.</b> You don't have a shop on the UAH website yet. We'll open one for you now, using your app email, so you only ever sign in once.
        <span class="field" style="display:flex;margin-top:8px"><label for="shN">Shop name</label><input id="shN" name="storeName" maxlength="80" value="${esc((state.me && state.me.artistName) || '')}"></span></span></div>
      <p class="small muted">${shopPlus() ? 'No commission with Shop plus: only the card fee, at cost, when it sells.' : 'Commission of 7% is taken when it sells. With Shop plus there\u2019s none.'}</p>
      <p class="small muted" role="alert" data-msg></p>
      <button class="btn primary block" type="submit">Send for approval</button>
    </form>`, { label: 'Send to the UAH shop' });
}
async function submitShopRequest(form) {
  const msg = form.querySelector('[data-msg]'); const btn = form.querySelector('button[type=submit]');
  btn.disabled = true; msg.textContent = '';
  try {
    const openBox = form.querySelector('[data-open-shop]');
    if (openBox && !openBox.hidden) { await api('/api/shop/open', { body: { storeName: form.storeName.value } }); openBox.hidden = true; toast('Your shop is open.'); }
    const r = await api('/api/shop/request/' + form.dataset.id, { body: { widthCm: form.w.value.replace(',', '.'), heightCm: form.h.value.replace(',', '.'), depthCm: form.depth ? form.depth.value.replace(',', '.') : '', framed: !!(form.framed && form.framed.checked), description: form.description.value } });
    const p = state.piece.data; p.sale = { ...(p.sale || {}), shop: r.shop };
    closeSheet(); toast('Sent. UAH will check it and put it live.');
    drawShopRow(p, true);
  } catch (e) {
    if (e.data && e.data.needsSeller) {
      form.querySelector('[data-open-shop]').hidden = false; btn.textContent = 'Open my shop and send it'; form.storeName.focus();
    } else msg.textContent = e.message;
    btn.disabled = false;
  }
}
async function shopWithdraw(el) {
  const listed = state.piece && state.piece.data.sale && state.piece.data.sale.shop && state.piece.data.sale.shop.status === 'listed';
  if (!confirmTwice(el, listed ? 'Tap again to take it off' : 'Tap again to cancel')) return;
  try {
    const r = await api('/api/shop/withdraw/' + el.dataset.id, { body: {} });
    const p = state.piece.data; p.sale = { ...(p.sale || {}), shop: r.shop };
    if (listed) p.sale.shopUrl = null;
    state.community = null; toast(listed ? 'Taken off the shop.' : 'Request cancelled.');
    drawShopRow(p, true);
  } catch (e) { toast(e.message); }
}
// ---------- Card orders: print them yourself, with Prodigi as the back-up ----------
// The Card Studio's file is four panels side by side (back, front, inside left, inside right),
// each with bleed. "Print it myself" turns it into a two-page PDF for double-sided printing:
// the outside on page 1 and the inside on page 2, with bleed and crop marks, ready to trim to A4
// and fold. Everything is done here in the browser; nothing extra is stored.
const CARD_PANEL = {
  portrait: { w: 150, h: 214, bx: 1, by: 2 },   // mm, with bleed: bx each side, by top and bottom
  landscape: { w: 214, h: 150, bx: 2, by: 1 }
};
function makePdf(images, pages) {
  // images: [{ jpeg: Uint8Array, wPx, hPx }]; pages: [{ img: index into images, wMm, hMm }].
  // A plain PDF with one full-page JPEG per page. Pages can share an image, so many copies stay small.
  const enc = new TextEncoder(), parts = [], offsets = [];
  let length = 0;
  const push = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); length += b.length; };
  const obj = (n, body) => { offsets[n] = length; push(`${n} 0 obj\n`); body(); push('\nendobj\n'); };
  const pt = (mm) => (mm * 72 / 25.4).toFixed(2);
  push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const imgObj = (k) => 3 + k, pageObj = (i) => 3 + images.length + i * 2;
  const n = pages.length, kids = pages.map((_, i) => `${pageObj(i)} 0 R`).join(' ');
  obj(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => push(`<< /Type /Pages /Kids [${kids}] /Count ${n} >>`));
  images.forEach((m, k) => obj(imgObj(k), () => { push(`<< /Type /XObject /Subtype /Image /Width ${m.wPx} /Height ${m.hPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${m.jpeg.length} >>\nstream\n`); push(m.jpeg); push('\nendstream'); }));
  pages.forEach((p, i) => {
    const pg = pageObj(i), ct = pg + 1, w = pt(p.wMm), h = pt(p.hMm);
    const stream = `q ${w} 0 0 ${h} 0 0 cm /Im${p.img} Do Q`;
    obj(pg, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im${p.img} ${imgObj(p.img)} 0 R >> >> /Contents ${ct} 0 R >>`));
    obj(ct, () => push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`));
  });
  const xref = length, total = 3 + images.length + n * 2;
  push(`xref\n0 ${total}\n0000000000 65535 f \n`);
  for (let k = 1; k < total; k++) push(String(offsets[k]).padStart(10, '0') + ' 00000 n \n');
  push(`trailer\n<< /Size ${total} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  return new Blob(parts, { type: 'application/pdf' });
}
// A4 card on the Epson: the card's flat sheet exactly fills an A4 page (no bleed, no marks), for
// borderless printing on A4 card. The PDF holds every outside first, then every inside, so the whole
// pack can be printed on one side, turned over as a stack, and printed on the other.
async function selfPrintA4(order) {
  const blob = await (await fetch(order.file, { credentials: 'same-origin' })).blob();
  const img = await createImageBitmap(blob);
  const land = order.orientation === 'landscape', P = CARD_PANEL[order.orientation];
  const spx = img.width / 4 / P.w;                 // source pixels per mm
  const ppm = 300 / 25.4;
  const tw = P.w - 2 * P.bx, th = P.h - 2 * P.by;  // the finished panel, without bleed
  const pageW = land ? 210 : 297, pageH = land ? 297 : 210;
  const dw = land ? 210 : 148.5, dh = land ? 148.5 : 210;   // each half of the A4 sheet
  const panel = (k) => ['back', 'front', 'insideLeft', 'inside'].indexOf(k);
  function place(c, key, dx, dy, flip) {
    const sx = (panel(key) * P.w + P.bx) * spx, sy = P.by * spx;
    c.save();
    if (flip) { c.translate((dx + dw) * ppm, (dy + dh) * ppm); c.rotate(Math.PI); c.drawImage(img, sx, sy, tw * spx, th * spx, 0, 0, dw * ppm, dh * ppm); }
    else c.drawImage(img, sx, sy, tw * spx, th * spx, dx * ppm, dy * ppm, dw * ppm, dh * ppm);
    c.restore();
  }
  const sheet = (draw) => {
    const cv = document.createElement('canvas'); cv.width = Math.round(pageW * ppm); cv.height = Math.round(pageH * ppm);
    const c = cv.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height); draw(c); return cv;
  };
  const outside = sheet(c => land ? (place(c, 'back', 0, 0, true), place(c, 'front', 0, dh)) : (place(c, 'back', 0, 0), place(c, 'front', dw, 0)));
  const inside = sheet(c => land ? (place(c, 'inside', 0, 0, true), place(c, 'insideLeft', 0, dh, true)) : (place(c, 'insideLeft', 0, 0), place(c, 'inside', dw, 0)));
  const jpeg = (cv) => new Promise(r => cv.toBlob(b => b.arrayBuffer().then(a => r(new Uint8Array(a))), 'image/jpeg', 0.92));
  const images = [];
  for (const cv of [outside, inside]) images.push({ jpeg: await jpeg(cv), wPx: cv.width, hPx: cv.height });
  const copies = Math.max(1, Math.min(50, Number(order.packSize) || 10));
  const pages = [...Array(copies).fill(0), ...Array(copies).fill(1)].map(k => ({ img: k, wMm: pageW, hMm: pageH }));
  return { pdf: makePdf(images, pages), copies, flipHow: land ? 'long edge' : 'short edge' };
}
async function selfPrintPdf(order) {
  const blob = await (await fetch(order.file, { credentials: 'same-origin' })).blob();
  const img = await createImageBitmap(blob);
  const land = order.orientation === 'landscape', P = CARD_PANEL[order.orientation];
  const spx = img.width / 4 / P.w;                 // source pixels per mm
  const DPI = 300, ppm = DPI / 25.4, M = 12;       // 12 mm margin for crop marks
  const tw = P.w - 2 * P.bx, th = P.h - 2 * P.by;  // trimmed panel size
  // The flat sheet, with bleed: side by side for a portrait card, one above the other for landscape.
  const sw = land ? P.w : 2 * tw + 2 * P.bx, sh = land ? 2 * th + 2 * P.by : P.h;
  const panel = (k) => ['back', 'front', 'insideLeft', 'inside'].indexOf(k);
  // Draw one panel, cutting away the bleed on its fold side, at (dx, dy) mm on the sheet.
  function place(c, key, crop, dx, dy, flip) {
    const i = panel(key), sx = (i * P.w + crop.l) * spx, sy = crop.t * spx;
    const w = P.w - crop.l - crop.r, h = P.h - crop.t - crop.b;
    c.save();
    if (flip) { c.translate((M + dx + w) * ppm, (M + dy + h) * ppm); c.rotate(Math.PI); c.drawImage(img, sx, sy, w * spx, h * spx, 0, 0, w * ppm, h * ppm); }
    else c.drawImage(img, sx, sy, w * spx, h * spx, (M + dx) * ppm, (M + dy) * ppm, w * ppm, h * ppm);
    c.restore();
  }
  function marks(c, label) {
    c.strokeStyle = '#000'; c.lineWidth = 0.25 * ppm;
    const xs = land ? [P.bx, P.bx + tw] : [P.bx, P.bx + 2 * tw], ys = land ? [P.by, P.by + 2 * th] : [P.by, P.by + th];
    const line = (x1, y1, x2, y2) => { c.beginPath(); c.moveTo(x1 * ppm, y1 * ppm); c.lineTo(x2 * ppm, y2 * ppm); c.stroke(); };
    xs.forEach(x => { line(M + x, 1, M + x, M - 3); line(M + x, M + sh + 3, M + x, 2 * M + sh - 1); });
    ys.forEach(y => { line(1, M + y, M - 3, M + y); line(M + sw + 3, M + y, 2 * M + sw - 1, M + y); });
    c.setLineDash([1.5 * ppm, 1.5 * ppm]);   // the fold
    if (land) { const y = M + P.by + th; line(1, y, M - 3, y); line(M + sw + 3, y, 2 * M + sw - 1, y); }
    else { const x = M + P.bx + tw; line(x, 1, x, M - 3); line(x, M + sh + 3, x, 2 * M + sh - 1); }
    c.setLineDash([]);
    c.fillStyle = '#555'; c.font = `${2.6 * ppm}px sans-serif`; c.fillText(label, (M + 2) * ppm, (2 * M + sh - 3.5) * ppm);
  }
  const pageW = sw + 2 * M, pageH = sh + 2 * M;
  const sheet = (draw, label) => {
    const cv = document.createElement('canvas'); cv.width = Math.round(pageW * ppm); cv.height = Math.round(pageH * ppm);
    const c = cv.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height);
    draw(c); marks(c, label); return cv;
  };
  const flipHow = land ? 'flip on long edge' : 'flip on short edge';
  const outside = sheet(c => {
    if (land) { place(c, 'back', { l: 0, r: 0, t: P.by, b: 0 }, 0, 0, true); place(c, 'front', { l: 0, r: 0, t: P.by, b: 0 }, 0, P.by + th); }
    else { place(c, 'back', { l: 0, r: P.bx, t: 0, b: 0 }, 0, 0); place(c, 'front', { l: P.bx, r: 0, t: 0, b: 0 }, P.bx + tw, 0); }
  }, `UAH card order #${order.id} · page 1, outside · print double-sided, ${flipHow} · trim to the marks, fold on the dashed line`);
  const inside = sheet(c => {
    if (land) {
      // Read open, the message is on the lower panel; on the sheet the whole inside turns round.
      place(c, 'inside', { l: 0, r: 0, t: 0, b: P.by }, 0, 0, true);
      place(c, 'insideLeft', { l: 0, r: 0, t: 0, b: P.by }, 0, P.by + th, true);
    } else { place(c, 'insideLeft', { l: 0, r: P.bx, t: 0, b: 0 }, 0, 0); place(c, 'inside', { l: P.bx, r: 0, t: 0, b: 0 }, P.bx + tw, 0); }
  }, `UAH card order #${order.id} · page 2, inside`);
  const jpeg = (cv) => new Promise(r => cv.toBlob(b => b.arrayBuffer().then(a => r(new Uint8Array(a))), 'image/jpeg', 0.92));
  const pages = [];
  for (const cv of [outside, inside]) pages.push({ jpeg: await jpeg(cv), wPx: cv.width, hPx: cv.height });
  return { pdf: makePdf(pages, [{ img: 0, wMm: pageW, hMm: pageH }, { img: 1, wMm: pageW, hMm: pageH }]), sizeMm: [Math.round(pageW), Math.round(pageH)], flipHow };
}
async function cardPrintMyself(el) {
  const o = (state.cardOrders || []).find(x => String(x.id) === el.dataset.id); if (!o) return;
  const was = el.innerHTML, a3 = el.dataset.size === 'a3'; el.disabled = true; el.textContent = 'Making the PDF…';
  try {
    const r = a3 ? await selfPrintPdf(o) : await selfPrintA4(o);
    const url = URL.createObjectURL(r.pdf), a = document.createElement('a');
    a.href = url; a.download = `uah-card-order-${o.id}-${a3 ? 'a3-trim' : 'a4'}.pdf`; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    toast(a3 ? `PDF ready: ${r.sizeMm[0]} × ${r.sizeMm[1]} mm pages. Print double-sided, ${r.flipHow}.`
      : `PDF ready: ${r.copies} outsides, then ${r.copies} insides, on A4. Print pages 1–${r.copies}, turn the stack over, then print ${r.copies + 1}–${r.copies * 2}.`);
    if (!o.fulfilment) { await api('/api/admin/card-orders/' + o.id, { body: { fulfilment: 'self', sent: !!o.sentAt } }); o.fulfilment = 'self'; }
  } catch (e) { toast('Could not make the PDF: ' + e.message); }
  el.disabled = false; el.innerHTML = was;
}
async function screenCardOrders(query, seq) {
  if (!loggedIn() || !state.me.isAdmin) return go('/account');
  loading('studio');
  const r = await api('/api/admin/card-orders');
  if (seq !== renderSeq) return;
  state.cardOrders = r.orders;
  const addr = (s) => [s.name, s.line1, s.line2, s.city, s.postcode].filter(Boolean).map(esc).join(', ');
  const card = (o) => `<article class="card pad shop-req">
      <div class="shop-req-top">${o.preview ? `<img src="${esc(o.preview)}" alt="Front of the card" style="${o.orientation === 'landscape' ? 'width:96px;height:68px' : ''}">` : ''}
        <div class="grow"><b>Order #${o.id}</b><span class="small muted">${fmtDate(o.paidAt)} · ${o.packSize} cards · ${o.orientation === 'landscape' ? 'landscape, folds at the top' : 'portrait, folds at the left'}${o.studio ? '' : ' · photo upload'}</span>
          <span class="small">${addr(o.shipping)}</span><span class="small muted">${esc(o.email || '')}</span></div></div>
      ${o.sentAt ? `<div class="btn-row"><span class="tag navy">Sent${o.fulfilment === 'prodigi' ? ' by Prodigi' : o.fulfilment === 'self' ? ', printed by UAH' : ''} · ${fmtDate(o.sentAt)}</span><button class="link-btn small" data-act="card-unsent" data-id="${o.id}">Undo</button></div>`
        : `<div class="btn-row">
          ${o.studio ? `<button class="btn primary small" data-act="card-self" data-id="${o.id}">${icon('download')}Print it myself: A4 card</button><button class="link-btn small" data-act="card-self" data-id="${o.id}" data-size="a3">A3 with crop marks</button>` : ''}
          <a class="btn outline small" href="${esc(o.file)}" download="card-order-${o.id}-prodigi.jpg" data-act="card-prodigi-file" data-id="${o.id}">Prodigi file</a>
        </div>
        <div class="btn-row"><button class="btn outline small" data-act="card-sent" data-id="${o.id}" data-how="self">${icon('check')}Printed and posted</button><button class="btn outline small" data-act="card-sent" data-id="${o.id}" data-how="prodigi">Sent to Prodigi</button></div>`}
    </article>`;
  const todo = r.orders.filter(o => !o.sentAt), done = r.orders.filter(o => o.sentAt);
  mount(`<div class="topbar">${backBtn('#/account', 'Back to your account')}<span class="crumb">Card orders</span></div>
    <div class="body">
      <div class="lesson-hero"><h1>Card orders</h1><p class="muted">Print them yourself, or send them to Prodigi as a back-up.</p></div>
      <details class="note" open><summary><b>Printing yourself on the Epson, A4 card</b></summary>
        <p class="small">The PDF is exactly A4 with no margins: one outside page for every card in the pack, then one inside page for each.</p>
        <ol class="small" style="padding-left:18px;margin:6px 0">
          <li>Load A4 card in the <b>rear feed</b> (up to 20 sheets).</li>
          <li>In the print window: paper size <b>A4</b>, <b>Borderless</b> on, expansion at the lowest setting, paper type matching the card (e.g. Matte), and <b>2-sided off</b>. Don't choose "Fit to page".</li>
          <li>Print the outsides (the first half of the pages). Let them dry.</li>
          <li>Turn the stack over and print the insides (the second half). Portrait cards turn over on the <b>short edge</b>, landscape cards on the <b>long edge</b>.</li>
          <li>Fold in half: portrait cards fold at the left, landscape cards at the top.</li>
        </ol>
        <p class="small" style="margin:0">Before a full run, print one outside and one inside on plain paper and hold it to the light to check the way round. Borderless printing trims a hair off each edge, so nothing important sits right at the edge.</p>
        <p class="small" style="margin:6px 0 0"><b>Prodigi:</b> the Prodigi file is unchanged. Upload it to your Prodigi dashboard as an A5 greeting card.</p></details>
      <section class="section"><div class="section-head"><h2 style="font-size:17px">To send (${todo.length})</h2></div>
        ${todo.length ? todo.map(card).join('') : '<p class="small muted">Nothing waiting.</p>'}</section>
      ${done.length ? `<section class="section"><div class="section-head"><h2 style="font-size:17px">Sent</h2></div>${done.map(card).join('')}</section>` : ''}
    </div>`, { nav: 'studio', title: 'Card orders' });
}
async function screenShopRequests(query, seq) {
  if (!loggedIn() || !state.me.isAdmin) return go('/account');
  loading('studio');
  const r = await api('/api/admin/shop');
  if (seq !== renderSeq) return;
  const waiting = r.requests.filter(x => x.shop.status === 'requested'), done = r.requests.filter(x => x.shop.status !== 'requested');
  const size = (s) => s.widthCm && s.heightCm ? `${s.widthCm} × ${s.heightCm} cm` : '';
  const card = (x) => `<article class="card pad shop-req" data-req="${x.id}">
      <div class="shop-req-top">${x.thumb ? `<a href="${esc(x.full)}" target="_blank" rel="noopener"><img src="${esc(x.thumb)}" alt="${esc(x.title)}"></a>` : ''}
        <div class="grow"><b>${esc(x.title)}</b><span class="small muted">${esc(x.artist)} · ${esc(x.email)}</span>
          <span class="small">${[money(x.price), esc(x.medium || ''), size(x.shop), x.shop.framed ? 'framed' : 'unframed'].filter(Boolean).join(' · ')}</span></div></div>
      ${x.shop.description ? `<p class="small" style="margin:0;white-space:pre-line">${esc(x.shop.description)}</p>` : ''}
      ${x.shop.status === 'requested' ? `<div class="btn-row"><button class="btn primary small" data-act="shop-approve" data-id="${x.id}">${icon('check')}Approve and list</button>
        <button class="btn outline small" data-act="shop-decline" data-id="${x.id}">Decline</button></div>
        <form class="section" data-form="shop-decline" data-id="${x.id}" hidden><div class="field"><label for="dn${x.id}">A short note for the artist <span style="font-weight:400">(optional)</span></label><textarea id="dn${x.id}" name="note" rows="2" maxlength="300"></textarea></div>
        <button class="btn outline small" type="submit">Send decline</button></form>`
      : `<span class="tag ${x.shop.status === 'declined' ? '' : 'navy'}">${{ listed: 'Listed', sold: 'Sold', declined: 'Declined' }[x.shop.status] || x.shop.status}</span>${x.shopUrl && x.shop.status === 'listed' ? ` <a class="small" href="${esc(x.shopUrl)}" target="_blank" rel="noopener">On the shop</a>` : ''}`}
    </article>`;
  mount(`<div class="topbar">${backBtn('#/account', 'Back to your account')}<span class="crumb">Shop requests</span></div>
    <div class="body">
      <div class="lesson-hero"><h1>Shop requests</h1><p class="muted">Approving puts the piece live in the artist's store on the UAH shop, with its photo, price and size.</p></div>
      ${r.on ? '' : '<div class="note">The shop link is not switched on yet: set SHOP_URL and SHOP_SECRET in Render, and the same secret in the UAH Academy Shop plugin.</div>'}
      <section class="section"><div class="section-head"><h2 style="font-size:17px">Waiting (${waiting.length})</h2></div>
        ${waiting.length ? waiting.map(card).join('') : '<p class="small muted">Nothing waiting.</p>'}</section>
      ${done.length ? `<section class="section"><div class="section-head"><h2 style="font-size:17px">Recent</h2></div>${done.map(card).join('')}</section>` : ''}
    </div>`, { nav: 'studio', title: 'Shop requests' });
}
async function shopApprove(el) {
  el.disabled = true; const was = el.innerHTML; el.textContent = 'Listing…';
  try { await api('/api/admin/shop/' + el.dataset.id, { body: { approve: true } }); toast('Listed on the UAH shop.'); render(); }
  catch (e) { toast(e.message); el.disabled = false; el.innerHTML = was; }
}
async function submitShopDecline(form) {
  try { await api('/api/admin/shop/' + form.dataset.id, { body: { approve: false, note: form.note.value } }); toast('Declined. The artist has been emailed.'); render(); }
  catch (e) { toast(e.message); }
}
// Community status on my own piece page.
async function drawMyCommunity(p) {
  const box = document.querySelector('[data-community]'); if (!box) return;
  let m;
  try { m = await api('/api/community/mine/' + p.id); } catch (e) { return; }
  state.mine = m;
  if (!document.body.contains(box)) return;
  drawShopRow(p, m.shopOn);
  const total = Object.values(m.reactions).reduce((a, b) => a + b, 0);
  let sub;
  if (m.hidden) sub = 'Ulverston Art House has taken this piece down from the community. Get in touch if you think that\'s a mistake.';
  else if (p.visibility === 'public' && m.inCommunity) sub = total
    ? `In the community: ${m.reactionTypes.filter(t => m.reactions[t.key]).map(t => `${t.emoji} ${m.reactions[t.key]}`).join('  ')}${m.pick ? ' · Gallery pick' : ''}${m.choice ? ' · Community choice' : ''}${m.screens ? ', on the screens at UAH' : ''}. <a href="#/c/${p.id}">See it</a>`
    : `In the community, as ${esc(m.artistName)}. <a href="#/c/${p.id}">See it</a>`;
  else if (p.visibility === 'public' && !m.canPost) sub = m.open ? 'Shared. Join to show it in the community.' : 'Shared. It will appear in the community when it opens to every member.';
  else if (p.visibility === 'public' && !m.artistName) sub = 'Shared. Choose your community name to show it there. <button class="link-btn" data-act="artist-name">Choose a name</button>';
  else sub = m.canPost ? 'Other members can see it and react, and anyone with its link can view it.' : m.open ? 'Members can share pieces in the community.' : 'The community opens to every member soon. Shared pieces will appear there then.';
  box.innerHTML = sub;
  // "I'd buy this" with no price yet: nudge the artist to price it.
  const nudge = document.querySelector('[data-buy-nudge]');
  if (nudge) {
    const buyers = m.reactions.buy || 0, priced = !!m.priced;
    nudge.hidden = !(m.buyNudge && buyers >= m.buyNudge && !priced && !(p.sale && p.sale.sold));
    if (!nudge.hidden) nudge.innerHTML = `${icon('tag')}<span><b>${plural(buyers, 'member says', 'members say')} they'd buy this.</b> Set your price below and send it to the UAH shop: they'll get a note when it's there.</span>`;
  }
  const row = document.querySelector('[data-comments-row]');
  if (row) {
    row.hidden = !(p.visibility === 'public' && (m.inCommunity || m.canPost));
    row.querySelector('input').checked = !!m.commentsOpen;
    row.querySelector('[data-comments-sub]').innerHTML = m.commentsOpen
      ? (m.commentCount ? `${plural(m.commentCount, 'comment')} so far. <a href="#/c/${p.id}?comments=1">Read them</a>` : 'Open to comments. None yet.')
      : 'For the brave: other members can write what they think. You can delete any comment.';
  }
}
function screenStudio() {
  const tool = (href, ic, title, sub, ext) => `<a class="row" href="${href}"${ext ? ' target="_blank" rel="noopener"' : ''}>${icon(ic).replace('<svg', '<svg style="width:24px;height:24px;color:var(--navy);flex-shrink:0"')}<span class="grow"><span class="title">${title}</span><span class="sub">${sub}</span></span>${icon('chev', 'chev')}</a>`;
  mount(`<header class="topbar titled"><h1>Studio</h1>${topChip()}</header>
    <div class="body">
      <p class="muted">Tools for making, finishing and sharing your work.</p>
      <a class="expert-cta" href="#/expert">${EXPERT_ICON}<span class="grow"><b>Art Expert</b><span>Feedback on your own work in progress, from first marks to the last touches</span></span>${icon('chev').replace('<svg', '<svg style="width:18px;height:18px;flex-shrink:0"')}</a>
      <button class="banner" data-act="framing" style="text-align:left;width:100%">${icon('image').replace('<svg', '<svg style="width:28px;height:28px;color:var(--navy);flex-shrink:0"')}<span class="grow"><b>Framing at UAH</b><span>${rewards() && rewards().active ? `${rewards().discount}% off framing your own artwork` : 'Members get 10% off framing their own artwork'}, with no limit</span></span>${icon('chev').replace('<svg', '<svg style="width:18px;height:18px;color:var(--ink-mute);flex-shrink:0"')}</button>
      <div class="list">
        ${FRAME_STUDIO ? tool(FRAME_STUDIO, 'image', 'Frame Studio', 'Plan a frame for a piece from your portfolio: mouldings, mounts and a preview on your wall') : ''}
        ${area() === 'shop' ? tool('#/pricing', 'tag', 'Pricing your work', 'A guide to what to ask, and a calculator for your own pieces') : ''}
        ${tool('/card-studio.html', 'card', 'Card Studio', 'Design your own cards and order a printed pack')}
        ${tool('/colour-companion.html?from=studio', 'palette', 'Colour Companion', 'Find colours that sit well together')}
        ${area() === 'academy' ? tool(ARTWAY, 'bag', 'Art kits at Artway', 'Materials for every lesson and side-shoot', true) : ''}
      </div>
    </div>`, { nav: 'studio', title: 'Studio' });
}

// ---------- events ----------
const ACTIONS = {
  'area': (el) => { setArea(el.dataset.to); if (el.dataset.to === 'shop' && !shopPlus() && !betaOn()) return go('/shop-plus'); go(HOME); render(); },
  'cg-login': () => askLogin('We\u2019ll email you a code. Your gallery is saved to this account.', () => render()),
  'cg-hide': async (el) => { try { await api(`/api/celebrations/${state.cg.id}/book/${el.dataset.entry}`, { body: { hidden: el.dataset.to === 'true' } }); render(); } catch (e) { toast(e.message); } },
  'cg-move': (el) => {
    const g = state.cg, at = cgFind(el.dataset.key); if (!at) return;
    const d = Number(el.dataset.d), room = g.roomList[at.ri];
    if (at.i + d >= 0 && at.i + d < room.pieces.length) return cgPlace(el.dataset.key, at.ri, at.i + d);
    // past the end of the room: into the next (or previous) room that has space
    for (let k = at.ri + d; k >= 0 && k < g.roomList.length; k += d) if (g.roomList[k].pieces.length < g.roomList[k].most) return cgPlace(el.dataset.key, k, d > 0 ? 0 : g.roomList[k].pieces.length);
    toast('The rooms that way are full.');
  },
  'cg-cover': async (el) => { cgSync(); state.cg.cover = el.dataset.key; try { const r = await api('/api/celebrations/' + state.cg.id, { method: 'PATCH', body: cgBody() }); state.cg = r.gallery; toast('That one goes on the welcome poster.'); } catch (e) { toast(e.message); } render(); },
  'cg-walk': async () => { try { await cgSave(true); } catch (e) { /* the walk shows what was last saved */ } },
  'cg-shape': (el) => { state.cgPick.shape = el.dataset.shape; state.cgPick.styleSet = true; screenCelebrateNew(); },
  'cg-inv-qty': (el) => { state.cgInvQty = { id: state.cg.id, n: Number(el.dataset.n) }; state.cgInvOpen = state.cg.id; render(); },
  'cg-inv-order': async (el) => {
    const n = (state.cgInvQty && state.cgInvQty.id === state.cg.id) ? state.cgInvQty.n : 25;
    if (!confirm(`Order ${n} printed invitation cards? We\u2019ll check them and confirm the price with you before printing.`)) return;
    el.disabled = true;
    try { const r = await api(`/api/celebrations/${state.cg.id}/invitation/order`, { body: { qty: n } }); state.cg = r.gallery; state.cgInvOpen = state.cg.id; render(); toast('Thank you. We\u2019ll be in touch about your cards.'); }
    catch (e) { el.disabled = false; toast(e.message); }
  },
  'cg-style-open': () => { state.cgPick.styleSet = false; screenCelebrateNew(); },
  'cg-size': (el) => { const p = state.cgPick; p.rooms = Number(el.dataset.rooms); if (p.rooms > 3) p.kind = 'multimedia'; screenCelebrateNew(); },
  'cg-kind': (el) => { const p = state.cgPick; p.kind = el.dataset.kind; p.rooms = p.kind === 'multimedia' ? Math.max.apply(null, (window.UAHShapes && window.UAHShapes.SHAPES[p.shape] || { sizes: [3] }).sizes) : 3; screenCelebrateNew(); },
  'cg-vis': (el) => { state.cgPick.vis = el.dataset.vis; screenCelebrateNew(); },
  'cg-vis-now': async (el) => {
    if (el.getAttribute('aria-pressed') === 'true') return;
    if (el.dataset.vis === 'public' && !confirm('Make it public? Anyone will be able to walk in, without a code, once UAH has checked it.')) return;
    try { await cgSave(true); const r = await api('/api/celebrations/' + state.cg.id, { method: 'PATCH', body: { visibility: el.dataset.vis } }); state.cg = r.gallery; render(); } catch (e) { toast(e.message); }
  },
  'cg-sale': async (el) => {
    const inp = app.querySelector(`[data-sale-price="${el.dataset.key}"]`), v = inp.value.trim();
    try { const r = await api(`/api/celebrations/${state.cg.id}/pictures/${el.dataset.key}/sale`, { body: { pence: v === '' ? null : Math.round(parseFloat(v) * 100) } }); state.cg = r.gallery; toast(v === '' ? 'No longer for sale.' : 'For sale at \u00a3' + v + '.'); render(); }
    catch (e) { toast(e.message); }
  },
  'cg-delete-all': async (el) => {
    if (!confirm('Delete this gallery for good? Its pictures, visitors\u2019 book and hearts are all removed, and the link stops working. This can\u2019t be undone.')) return;
    try { await api(`/api/celebrations/${el.dataset.id}?everything=1`, { method: 'DELETE' }); toast('Deleted.'); go('/celebrate'); } catch (e) { toast(e.message); }
  },
  'cg-tier': async (el) => {
    if (el.getAttribute('aria-pressed') === 'true') return;
    el.disabled = true;
    try { const r = await api(`/api/celebrations/${el.dataset.id}/tier`, { body: { to: el.dataset.to } }); if (r.url) { location.href = r.url; return; } state.cg = r.gallery; toast('It\u2019s now ' + (window.UAHShapes ? window.UAHShapes.TIERS[el.dataset.to].name : 'changed') + '.'); render(); }
    catch (e) { toast(e.message); el.disabled = false; }
  },
  'cg-pick': async (el) => { try { const r = await api(`/api/admin/celebrations/${state.cg.id}/pick`, { body: { on: el.dataset.on === '1' } }); state.cg = r.gallery; render(); } catch (e) { toast(e.message); } },
  'cg-kind-now': async (el) => { try { await cgSave(true); const r = await api('/api/celebrations/' + state.cg.id, { method: 'PATCH', body: { kind: el.dataset.kind } }); state.cg = r.gallery; render(); } catch (e) { toast(e.message); } },
  'cg-invite': async (el) => { try { const r = await api(`/api/celebrations/${state.cg.id}/invite`, { body: { on: el.dataset.on === '1' } }); state.cg = r.gallery; render(); } catch (e) { toast(e.message); } },
  'cg-hang': async (el) => {
    const sel = app.querySelector(`[data-tray-room="${el.dataset.key}"]`);
    try { await cgSave(true); await api(`/api/celebrations/${state.cg.id}/tray/${el.dataset.key}/hang`, { body: { room: Number(sel.value) } }); toast('Hung.'); render(); } catch (e) { toast(e.message); }
  },
  'cg-package': (el) => { go('/celebrate-new?package=' + encodeURIComponent(el.dataset.pkg)); },
  'cg-discard': async (el) => {
    if (el.dataset.sure !== '1') { el.dataset.sure = '1'; el.textContent = 'Tap again: the gallery and its pictures will be removed'; return; }
    try { await api('/api/celebrations/' + el.dataset.id, { method: 'DELETE' }); toast('Removed.'); go('/celebrate'); } catch (e) { toast(e.message); }
  },
  'cg-create': async (el) => {
    el.disabled = true;
    try {
      const S = await loadShapes(), p = state.cgPick;
      const body = p.pkg && el.dataset.comp !== '1' ? { package: p.pkg } : p.kind === 'free' && el.dataset.comp !== '1' ? { shape: p.shape, free: true } : { shape: p.shape, level: S.levelFor(p.rooms), kind: p.kind === 'multimedia' || p.rooms > 3 ? 'multimedia' : 'picture', comp: el.dataset.comp === '1' };
      if (!p.pkg && p.vis === 'public') body.visibility = 'public';
      const r = await api('/api/celebrations', { body });
      go('/celebrate/' + r.gallery.id);
    } catch (e) { toast(e.message); el.disabled = false; }
  },
  'cg-open-free': async (el) => {
    if (!confirm(el.dataset.public ? 'Send it to UAH to check? You can\u2019t change it after sending.' : 'Open the gallery now? You can\u2019t change it once it\u2019s open.')) return;
    el.disabled = true;
    try { await cgSave(true); const r = await api(`/api/celebrations/${el.dataset.id}/open-free`, { body: {} }); state.cg = r.gallery; toast(r.checking ? 'Sent. We\u2019ll email you when it\u2019s open.' : 'It\u2019s open. Send them the link and the code, or a gift card.'); render(); }
    catch (e) { toast(e.message); el.disabled = false; }
  },
  'cg-extend': async (el) => { el.disabled = true; try { const c = await api(`/api/celebrations/${el.dataset.id}/extend`, { body: {} }); location.href = c.url; } catch (e) { toast(e.message); el.disabled = false; } },
  'cg-pay': async (el) => { el.disabled = true; try { await cgSave(true); const c = await api(`/api/celebrations/${el.dataset.id}/checkout`, { body: {} }); location.href = c.url; } catch (e) { toast(e.message); el.disabled = false; } },
  'cg-remove': async (el) => {
    if (el.dataset.sure !== '1') { el.dataset.sure = '1'; el.textContent = 'Tap again to remove'; return; }
    try { await cgSave(true); await api(`/api/celebrations/${state.cg.id}/pictures/${el.dataset.key}`, { method: 'DELETE' }); render(); } catch (e) { toast(e.message); }
  },
  'cg-submit': async (el) => {
    if (el.dataset.sure !== '1') { el.dataset.sure = '1'; el.textContent = 'Tap again to be sure'; return; }
    el.disabled = true;
    try { await cgSave(true); const r = await api(`/api/celebrations/${el.dataset.id}/submit`, { body: {} }); toast(r.opened ? 'It\u2019s open. Send them the link and the code, or a gift card.' : 'Sent. We\u2019ll email you when it\u2019s open.'); render(); } catch (e) { toast(e.message); el.disabled = false; el.dataset.sure = ''; el.textContent = el.dataset.label || 'Open the gallery'; }
  },
  'cg-publish': async (el) => { el.disabled = true; try { await cgSave(true); await api(`/api/admin/celebrations/${el.dataset.id}/publish`, { body: {} }); toast('Open, and the customer has been emailed.'); render(); } catch (e) { toast(e.message); el.disabled = false; } },
  'cg-return': async (el) => { el.disabled = true; try { await api(`/api/admin/celebrations/${el.dataset.id}/return`, { body: {} }); toast('Sent back: the customer can change it again.'); render(); } catch (e) { toast(e.message); el.disabled = false; } },
  'cg-unpublish': async (el) => {
    if (el.dataset.sure !== '1') { el.dataset.sure = '1'; el.textContent = 'Tap again: the link will stop working until reopened'; return; }
    el.disabled = true; try { await api(`/api/admin/celebrations/${el.dataset.id}/unpublish`, { body: {} }); render(); } catch (e) { toast(e.message); el.disabled = false; }
  },
  'cg-look': async (el) => {
    try { await cgSave(true); const r = await api('/api/celebrations/' + state.cg.id, { method: 'PATCH', body: { look: { skin: el.dataset.skin, tone: el.dataset.tone, light: el.dataset.light } } }); state.cg = r.gallery; render(); } catch (e) { toast(e.message); }
  },
  'cg-card-design': (el) => { cgCardKeep(); state.cgCard.design = el.dataset.design; app.querySelectorAll('.cg-card').forEach(b => { const on = b.dataset.design === el.dataset.design; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); }); },
  'cg-card-save': async () => {
    cgCardKeep(); const g = state.cg, c = state.cgCard;
    try {
      const canvas = await cgCardPicture(g, c);
      const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', .9)), file = new File([blob], 'gift-card.jpg', { type: 'image/jpeg' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: 'Your gallery' }); return; } catch (e) { if (e && e.name === 'AbortError') return; } }
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'gift-card.jpg'; document.body.appendChild(a); a.click(); a.remove();
    } catch (e) { toast('The card couldn’t be made here. Please try again.'); }
  },
  'cg-copy': async (el) => { try { await navigator.clipboard.writeText(el.dataset.link); toast('Link copied.'); } catch (e) { toast(el.dataset.link); } },
  'pc-send': async (el) => {
    if (el.dataset.sure !== '1') { el.dataset.sure = '1'; el.textContent = 'Tap again: it will be printed, posted and charged'; return; }
    el.disabled = true;
    try { await api(`/api/admin/postcards/${el.dataset.id}/send`, { body: { confirm: true } }); toast('Sent to Prodigi.'); screenPostcardsAdmin(); }
    catch (e) { toast(e.message); el.disabled = false; }
  },
  'pi-cancel': async (el) => {
    if (el.dataset.sure !== '1') { el.dataset.sure = '1'; el.textContent = 'Tap again: the link will stop working'; return; }
    el.disabled = true;
    try { await api(`/api/admin/preview-invites/${el.dataset.id}/cancel`, { body: {} }); toast('Link switched off.'); screenPreviewInvites(); }
    catch (e) { toast(e.message); el.disabled = false; }
  },
  'pc-refresh': async (el) => { el.disabled = true; try { await api(`/api/admin/postcards/${el.dataset.id}/refresh`, { body: {} }); screenPostcardsAdmin(); } catch (e) { toast(e.message); el.disabled = false; } },
  'pc-cancel': async (el) => {
    if (el.dataset.sure !== '1') { el.dataset.sure = '1'; el.textContent = 'Tap again to cancel'; return; }
    try { await api(`/api/admin/postcards/${el.dataset.id}/cancel`, { body: {} }); screenPostcardsAdmin(); } catch (e) { toast(e.message); }
  },
  'close-sheet': () => closeSheet(),
  reload: () => location.reload(),
  install: () => doInstall(),
  'dismiss-install': () => { store.set('install-dismissed', '1'); render(); },
  tier: (el) => { state.pathwayTier = el.dataset.tier; const y = window.scrollY; screenLearn(); window.scrollTo(0, y); },
  'login-then': (el) => { const to = el.dataset.to; askLogin('', () => { if (route().path === to) render(); else go(to); }); },
  'login-resend': async () => {
    try { await api('/api/auth/request-login', { body: { email: loginCtx.email, from: 'app' } }); toast('A new code is on its way.'); }
    catch (e) { toast(e.message); }
  },
  'login-restart': () => { loginCtx.step = 'email'; drawLogin(); },
  't-pick': () => { const s = currentTutorSession(); if (s) tutorPick(s); },
  't-send-photo': () => { const s = currentTutorSession(); if (s) tutorSendPhoto(s); },
  't-revise': () => { const s = currentTutorSession(); if (s) tutorRevise(s); },
  't-detail': () => { const s = currentTutorSession(); if (s) tutorDetail(s); },
  't-pass': () => { const s = currentTutorSession(); if (s) tutorPass(s); },
  't-save': () => { const s = currentTutorSession(); if (s) saveFromTutor(s); },
  upload: () => uploadPiece(),
  'pf-enlarge': (el) => enlargeSheet(el.dataset.piece, el.dataset.size),
  'jr-draft': async (el) => {
    const voice = el.dataset.voice, sel = document.getElementById('jrPiece');
    document.querySelectorAll('[data-act=jr-draft]').forEach(b => { b.disabled = true; });
    const note = document.querySelector('[data-jr-note]'); if (note) note.textContent = `${voice === 'umber' ? 'Umber is looking closely' : voice === 'both' ? 'Sienna and Umber are talking it over' : 'Sienna is writing'}… this takes about half a minute.`;
    try { await api('/api/admin/journal/draft', { body: { voice, pieceId: sel && sel.value ? Number(sel.value) : null } }); toast('A new draft is ready.'); render(); }
    catch (e) { toast(e.message); if (note) note.textContent = ''; document.querySelectorAll('[data-act=jr-draft]').forEach(b => { b.disabled = false; }); }
  },
  'jr-status': async (el) => {
    const a = el.dataset.action;
    if (a === 'discard' && el.dataset.sure !== '1') { el.dataset.sure = '1'; el.textContent = 'Tap again to discard'; return; }
    el.disabled = true;
    try { await api(`/api/admin/journal/${el.dataset.id}/status`, { body: { action: a } }); toast(a === 'publish' ? 'Published. The artist has been emailed.' : a === 'unpublish' ? 'Back to drafts.' : 'Discarded.'); render(); }
    catch (e) { toast(e.message); el.disabled = false; }
  },
  'admin-bio-load': async (el) => {
    const f = el.closest('form'), msg = f.querySelector('[data-msg]'); msg.textContent = '';
    try { const r = await api('/api/admin/shop/bio?email=' + encodeURIComponent(f.email.value.trim())); f.bio.value = r.bio || ''; msg.style.color = 'var(--green)'; msg.textContent = `Loaded ${r.storeName || 'their shop'}.`; }
    catch (e) { msg.style.color = 'var(--rust)'; msg.textContent = e.message; }
  },
  'pf-enlarge-go': async (el) => {
    el.disabled = true;
    try { await api(`/api/portfolio/pieces/${el.dataset.piece}/print-file/enlarge`, { body: { size: el.dataset.size } }); closeSheet(); toast("Asked. We'll be in touch before we start."); drawPrintFile(state.piece.data); }
    catch (e) { toast(e.message); el.disabled = false; }
  },
  'pf-remove': async (el) => {
    if (el.dataset.sure !== '1') { el.dataset.sure = '1'; el.textContent = 'Tap again to remove'; return; }
    try { await api(`/api/portfolio/pieces/${el.dataset.piece}/print-file`, { method: 'DELETE' }); toast('Print file removed.'); drawPrintFile(state.piece.data); }
    catch (e) { toast(e.message); }
  },
  filter: (el) => { state.filter = el.dataset.id ? Number(el.dataset.id) === state.filter ? null : Number(el.dataset.id) : null; const y = window.scrollY; render().then(() => window.scrollTo(0, y)); },
  'new-collection': (el) => newCollection(el.dataset.piece),
  'toggle-collection': async (el) => {
    const cid = Number(el.dataset.id); const on = el.getAttribute('aria-pressed') !== 'true';
    el.setAttribute('aria-pressed', String(on));
    try {
      await api(`/api/portfolio/collections/${cid}/pieces/${state.piece.id}`, { method: on ? 'PUT' : 'DELETE', body: {} });
      const p = state.piece.data; p.collections = on ? [...p.collections, cid] : p.collections.filter(x => x !== cid);
      state.portfolio = null;
    } catch (e) { el.setAttribute('aria-pressed', String(!on)); toast(e.message); }
  },
  version: (el) => { state.piece.sel = Number(el.dataset.i); const y = window.scrollY; drawPiece(state.portfolio); window.scrollTo(0, y); },
  'piece-more': () => pieceMore(),
  'edit-piece': () => editPiece(),
  'add-version': () => addVersion(),
  'delete-piece': () => deletePiece(),
  'confirm-delete-piece': async () => {
    try { await api('/api/portfolio/pieces/' + state.piece.id, { method: 'DELETE' }); state.portfolio = null; state.piece = null; closeSheet(); toast('Piece deleted.'); go('/portfolio'); }
    catch (e) { toast(e.message); }
  },
  billing: () => openBilling(),
  'join-beta': (el) => joinBeta(el),
  framing: (el) => framingSheet(el && el.dataset.piece),
  'code-check': () => codeCheckSheet(),
  react: (el) => react(el),
  'more-community': (el) => moreCommunity(el),
  'artist-name': () => artistNameSheet(),
  report: (el) => reportSheet(el.dataset.id),
  'card-self': (el) => cardPrintMyself(el),
  'card-prodigi-file': (el) => { const o = (state.cardOrders || []).find(x => String(x.id) === el.dataset.id); if (o && !o.fulfilment) api('/api/admin/card-orders/' + o.id, { body: { fulfilment: 'prodigi', sent: false } }).then(() => { o.fulfilment = 'prodigi'; }).catch(() => {}); return 'default'; },
  'card-sent': (el) => api('/api/admin/card-orders/' + el.dataset.id, { body: { fulfilment: el.dataset.how, sent: true } }).then(() => { toast('Marked as sent.'); render(); }).catch(e => toast(e.message)),
  'card-unsent': (el) => api('/api/admin/card-orders/' + el.dataset.id, { body: { sent: false } }).then(() => render()).catch(e => toast(e.message)),
  'bd-suggest': () => buyerSuggest(),
  'bd-edit': () => buyerEditSheet(),
  'cat-offer': () => loadCounties().catch(() => {}).then(() => catalogueSheet()),
  'cat-withdraw': (el) => catalogueWithdraw(el),
  'shop-bio': () => bioSheet(null),
  'admin-bio': () => bioSheet(''),
  'open-shop': () => openSheet(`<div class="head"><h2>Open your UAH shop</h2><button class="icon-btn" data-act="close-sheet" aria-label="Close">${icon('close')}</button></div>
    <p class="muted">Your own shop on ulverstonarthouse.co.uk, opened with your app email. Price a piece in the app, send it to your shop, and UAH puts it live. If you already have an account on the UAH website with this email, we'll link it instead.</p>
    <form class="section" data-form="open-shop"><div class="field"><label for="osN">Shop name</label><input id="osN" name="storeName" maxlength="80" required value="${esc((state.me && state.me.artistName) || '')}"></div>
      <p class="small muted" role="alert" data-msg></p><button class="btn primary block" type="submit">Open my shop</button></form>`, { label: 'Open your UAH shop' }),
  'cat-lodge': (el) => { el.disabled = true; api('/api/admin/catalogue/' + el.dataset.id + '/lodge', { body: { held: el.dataset.v === '1' } }).then(() => { toast(el.dataset.v === '1' ? 'Marked as at the gallery. The artist has been told.' : 'Marked as back with the artist.'); render(); }).catch(e => { toast(e.message); el.disabled = false; }); },
  'order-start': (el) => { el.disabled = true; el.textContent = 'Starting…'; api('/api/admin/hotel-orders', { body: { enquiryId: Number(el.dataset.id) }, timeout: 60000 }).then(r => { const asked = r.order.items.filter(i => i.status === 'asked').length; toast(asked ? `Order started. ${plural(asked, 'artist request')} sent.` : 'Order started.'); render(); }).catch(e => { toast(e.message); el.disabled = false; el.textContent = 'Start the order'; }); },
  'order-item': (el) => { el.disabled = true; api('/api/admin/hotel-orders/item/' + el.dataset.id, { body: { status: el.dataset.v } }).then(() => render()).catch(e => { toast(e.message); el.disabled = false; }); },
  'order-close': (el) => { if (!confirmTwice(el, el.dataset.v === 'cancelled' ? 'Tap again to cancel the order' : 'Tap again: delivered?')) return; api('/api/admin/hotel-orders/' + el.dataset.id, { body: { status: el.dataset.v } }).then(() => { toast(el.dataset.v === 'cancelled' ? 'Order cancelled. Held pieces are released.' : 'Marked as delivered.'); render(); }).catch(e => toast(e.message)); },
  'hr-no': (el) => { const f = el.closest('form'); if (!confirmTwice(el, 'Tap again: you can\'t send it')) return; api('/api/hotel-requests/' + f.dataset.id, { body: { yes: false, note: f.note.value } }).then(() => { toast('Thanks for letting us know.'); render(); }).catch(e => toast(e.message)); },
  'cat-include': (el) => { el.disabled = true; api('/api/admin/catalogue/' + el.dataset.id, { body: { include: true } }).then(() => { toast('Included.'); render(); }).catch(e => { toast(e.message); el.disabled = false; }); },
  'cat-sold': (el) => soldSheet(el.dataset.id),
  'community-view': (el) => { if (state.communityView === el.dataset.v) return; state.communityView = el.dataset.v; document.querySelectorAll('[data-act=community-view]').forEach(b => b.setAttribute('aria-pressed', String(b === el))); reloadCommunity(); },
  'choice-screens': (el) => { el.disabled = true; api('/api/admin/ripple/choice/' + el.dataset.id, { body: { screens: el.dataset.v === '1' } }).then(() => { toast(el.dataset.v === '1' ? 'Marked as on the screens. The artist has been told.' : 'Marked as off the screens.'); render(); }).catch(e => { toast(e.message); el.disabled = false; }); },
  'weekly-preview': (el) => { el.disabled = true; api('/api/admin/ripple/weekly', { body: { preview: true }, timeout: 120000 }).then(r => { toast(r.sent ? 'Preview sent to your email.' : 'Nothing to preview: you need a community name.'); el.disabled = false; }).catch(e => { toast(e.message); el.disabled = false; }); },
  'weekly-send': (el) => { if (!confirm('Send the weekly note to every artist with activity this week?')) return; el.disabled = true; api('/api/admin/ripple/weekly', { body: { preview: false }, timeout: 120000 }).then(r => { toast(`Sent to ${plural(r.sent, 'artist')}.`); render(); }).catch(e => { toast(e.message); el.disabled = false; }); },
  'hotel-sync': (el) => { el.disabled = true; el.textContent = 'Checking…'; api('/api/admin/hospitality/sync', { body: {}, timeout: 120000 }).then(r => { toast(r.sync.ok ? `${r.sync.count} approved work${r.sync.count === 1 ? '' : 's'} in WordPress.` : (r.sync.error || 'Could not check.')); render(); }).catch(e => { toast(e.message); el.disabled = false; }); },
  'wp-letin': (el) => { el.disabled = true; api('/api/admin/hospitality/wp-work', { body: { wpId: el.dataset.id, letIn: true } }).then(() => { toast('Let in. It\u2019s on the hotel page now.'); render(); }).catch(e => { toast(e.message); el.disabled = false; }); },
  'hotel-flag': (el) => { el.disabled = true; api('/api/admin/hospitality/showcase', { body: { key: el.dataset.key, [el.dataset.f]: el.dataset.v === '1' } }).then(() => render()).catch(e => { toast(e.message); el.disabled = false; }); },
  'enq-handled': (el) => { el.disabled = true; api('/api/admin/hospitality/enquiry/' + el.dataset.id, { body: { handled: el.dataset.v === '1' } }).then(() => render()).catch(e => { toast(e.message); el.disabled = false; }); },
  'enq-founding': (el) => { el.disabled = true; api('/api/admin/hospitality/enquiry/' + el.dataset.id, { body: { foundingConfirmed: el.dataset.v === '1' } }).then(() => { toast(el.dataset.v === '1' ? 'Founding Hotel confirmed. The page shows one place fewer.' : 'Undone.'); render(); }).catch(e => { toast(e.message); el.disabled = false; }); },
  tiers: () => tiersSheet(),
  'ev-add': (el) => eventSheet(el.dataset.id),
  'ev-del': (el) => { if (!confirmTwice(el, 'Tap again to remove')) return; api('/api/admin/artists/event/' + el.dataset.id + '/delete', { body: {} }).then(() => { toast('Removed.'); render(); }).catch(e => toast(e.message)); },
  'make-landmark': (el) => { if (!confirmTwice(el, 'Tap again to confirm Landmark')) return; el.disabled = true; api('/api/admin/artists/' + el.dataset.id + '/landmark', { body: {} }).then(() => { toast('Now a Landmark artist. They have been emailed.'); render(); }).catch(e => { toast(e.message); el.disabled = false; }); },
  'cat-decline': (el) => { const f = document.querySelector(`form[data-form=cat-decline][data-id="${el.dataset.id}"]`); if (f) { f.hidden = false; f.note.focus(); } },
  'ex-stage': (el) => { const e = state.expert; if (!e) return; const n = document.getElementById('exNote'); if (n) e.note = n.value; e.stage = e.stage === el.dataset.k ? null : el.dataset.k; drawExpert(false); },
  'ex-focus': (el) => { const e = state.expert; if (!e) return; const n = document.getElementById('exNote'); if (n) e.note = n.value; const k = el.dataset.k; e.focus = e.focus.includes(k) ? e.focus.filter(x => x !== k) : (e.focus.length >= 4 ? e.focus : e.focus.concat(k)); drawExpert(false); },
  'ex-ask': () => { const e = state.expert; if (e) expertCall('ask', { stage: e.stage, focus: e.focus, note: (document.getElementById('exNote') || {}).value || '' }); },
  'ex-compare': () => expertCall('compare', {}),
  'ex-fresh': () => { const e = state.expert; if (e) { e.fresh = true; drawExpert(); } },
  'ex-cancel-fresh': () => { const e = state.expert; if (e) { e.fresh = false; drawExpert(); } },
  'ex-new-photo': () => expertNewPhoto(),
  'ex-more': () => expertMore(),
  'ex-clear': (el) => { if (!confirmTwice(el, 'Tap again to clear it')) return; closeSheet(); const e = state.expert; if (e) api(`/api/expert/${e.id}/clear`, { body: {} }).then(r => { Object.assign(e, r); drawExpert(false); toast('Cleared.'); }).catch(err => toast(err.message)); },
  'shop-send': (el) => shopSendSheet(el.dataset.id),
  'shop-withdraw': (el) => shopWithdraw(el),
  'shop-approve': (el) => shopApprove(el),
  'shop-decline': (el) => { const f = document.querySelector(`form[data-form=shop-decline][data-id="${el.dataset.id}"]`); if (f) { f.hidden = false; f.note.focus(); } },
  'use-price': (el) => { const f = document.getElementById(el.dataset.field); if (f) { f.value = el.dataset.value; f.focus(); f.scrollIntoView({ block: 'center' }); } },
  'del-comment': (el) => deleteComment(el),
  'report-comment': (el) => reportCommentSheet(el.dataset.cid),
  'pick-sheet': (el) => pickSheet(el.dataset.id),
  unpick: (el) => adminPiece(el.dataset.id, { pick: false }, 'Pick removed.'),
  'take-down': (el) => { if (confirmTwice(el, 'Tap again to take it down')) adminPiece(el.dataset.id, { hidden: true }, 'Taken down from the community.').then(() => go('/community')); },
  'toggle-featured': (el) => toggleFeatured(el),
  'beta-admin': () => betaAdmin(),
  'copy-beta': async (el) => { try { await navigator.clipboard.writeText(el.dataset.emails); toast('Emails copied.'); } catch (e) { toast("Couldn't copy here. Long-press to select them instead."); } },
  topup: () => topUp(),
  help: () => helpSheet(),
  'delete-account': () => deleteAccountSheet(),
  logout: () => logout()
};
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true') return;
  const fn = ACTIONS[el.dataset.act];
  if (!fn) return;
  if (el.tagName !== 'A' || !el.getAttribute('href')) e.preventDefault();
  fn(el, e);
});
// dragging pictures between places and rooms (mouse and trackpad; the arrows and room menu do the same on a phone)
document.addEventListener('dragstart', (e) => { const p = e.target.closest && e.target.closest('.cg-pic[draggable=true]'); if (!p) return; e.dataTransfer.setData('text/plain', p.dataset.key); e.dataTransfer.effectAllowed = 'move'; p.classList.add('dragging'); });
document.addEventListener('dragend', (e) => { document.querySelectorAll('.cg-pic.dragging').forEach(x => x.classList.remove('dragging')); document.querySelectorAll('.cg-pics.over').forEach(x => x.classList.remove('over')); });
document.addEventListener('dragover', (e) => { const z = e.target.closest && e.target.closest('[data-drop]'); if (!z || !document.querySelector('.cg-pic.dragging')) return; e.preventDefault(); document.querySelectorAll('.cg-pics.over').forEach(x => x !== z && x.classList.remove('over')); z.classList.add('over'); });
document.addEventListener('drop', (e) => {
  const z = e.target.closest && e.target.closest('[data-drop]'); if (!z) return; e.preventDefault();
  const key = e.dataTransfer.getData('text/plain'); if (!key) return;
  const before = e.target.closest('.cg-pic'); let idx = null;
  if (before && before.dataset.key !== key) { const r = before.getBoundingClientRect(); idx = [...z.querySelectorAll('.cg-pic')].filter(x => x.dataset.key !== key).indexOf(before) + (e.clientX > r.left + r.width / 2 ? 1 : 0); }
  else if (before) return render();
  cgPlace(key, Number(z.dataset.drop), idx);
});
const FORMS = {
  'cg-card': async (form) => {
    cgCardKeep(); const c = state.cgCard, b = form.querySelector('[type=submit]');
    if (!c.to_email) return toast('Add their email address to send it, or save it as a picture instead.');
    b.disabled = true; b.textContent = 'Sending\u2026';
    try { const r = await api(`/api/celebrations/${state.cg.id}/card`, { body: { design: c.design, to_name: c.to_name, to_email: c.to_email, message: c.message, from: c.from } }); state.cg = r.gallery; toast('Sent. It\u2019s on its way to ' + (c.to_name || c.to_email) + '.'); c.to_email = ''; render(); }
    catch (e) { b.disabled = false; b.textContent = 'Email the card'; toast(e.message); }
  },
  'cg-invitation': async (form) => {
    const f = new FormData(form), b = form.querySelector('[type=submit]'); b.disabled = true;
    try { const r = await api(`/api/celebrations/${state.cg.id}/invitation`, { body: { heading: f.get('heading'), when: f.get('when'), where: f.get('where'), message: f.get('message'), from: f.get('from'), code: form.querySelector('[name=code]') ? !!form.querySelector('[name=code]').checked : false } }); state.cg = r.gallery; state.cgInvOpen = state.cg.id; render(); toast('The card is updated.'); }
    catch (e) { b.disabled = false; toast(e.message); }
  },
  'cg-save': async (form) => {
    const msg = form.querySelector('[data-msg]'); if (msg) msg.textContent = '';
    try { await cgSave(); } catch (e) { if (msg) msg.textContent = e.message; else toast(e.message); }
  },
  'pc-product': async (form) => {
    const msg = form.querySelector('[data-msg]'), btn = form.querySelector('button'); btn.disabled = true; msg.textContent = 'Asking Prodigi…';
    try {
      const sku = form.sku.value.trim();
      const p = await api('/api/admin/postcards/product', { body: { sku } });
      let q = null; try { q = (await api('/api/admin/postcards/quote', { body: { sku } })).quote; } catch (e) { q = { error: e.message }; }
      const areas = p.printAreas ? Object.entries(p.printAreas).map(([k, v]) => `${k}: ${v.horizontalResolution} × ${v.verticalResolution} px`).join(', ') : 'not given';
      const cost = q && q.total ? `${q.total.amount} ${q.total.currency} in all (printing ${q.items ? q.items.amount : '?'}, postage ${q.shipping ? q.shipping.amount : '?'})` : (q && q.error ? q.error : 'no quote');
      msg.textContent = `${p.description || p.sku}\nPrint areas: ${areas}\nShips to the UK: ${p.shipsToGB ? 'yes' : 'no'}\nOne to a UK address: ${cost}`;
    } catch (e) { msg.textContent = e.message; }
    btn.disabled = false;
  },
  'pi-new': async (form) => {
    const msg = form.querySelector('[data-msg]'), btn = form.querySelector('button[type=submit]'); btn.disabled = true; msg.textContent = '';
    try {
      const r = await api('/api/admin/preview-invites', { body: { name: form.name.value, email: form.email.value, note: form.note.value, days: form.days.value, from: form.from.value } });
      if (r.emailed) { toast('Sent to ' + r.invite.email + '.'); return screenPreviewInvites(); }
      msg.innerHTML = `${esc(r.emailError || 'The link was made.')}<br><b>Copy this link now</b> (it is shown only once):<br><a href="${esc(r.link)}">${esc(r.link)}</a>`;
      btn.disabled = false;
    } catch (e) { msg.textContent = e.message; btn.disabled = false; }
  },
  'pc-test': async (form) => {
    const msg = form.querySelector('[data-msg]'), btn = form.querySelector('button[type=submit]'); btn.disabled = true; msg.textContent = '';
    try {
      const r = await api('/api/admin/postcards/test', { body: { pieceId: form.pieceId.value, name: form.name.value, line1: form.line1.value, line2: form.line2.value, town: form.town.value, postcode: form.postcode.value, gift: form.gift.checked, message: form.message.value } });
      toast(r.error ? 'Prepared, with a problem to fix: ' + r.error : 'Test order prepared. Check it below.'); screenPostcardsAdmin();
    } catch (e) { msg.textContent = e.message; btn.disabled = false; }
  },
  'login-email': submitLoginEmail, 'login-code': submitLoginCode,
  't-chat': (f) => { const s = currentTutorSession(); if (s) tutorChat(s, f); },
  reward: submitReward, save: submitSave, 'edit-piece': submitEditPiece,
  'new-collection': submitNewCollection, plan: submitPlan, 'shop-plan': submitShopPlan, 'delete-account': submitDeleteAccount, 'ripple-settings': submitRippleSettings, 'hr-yes': submitHotelYes,
  'jr-save': async (form) => {
    const msg = form.querySelector('[data-msg]'), btn = form.querySelector('button[type=submit]'); btn.disabled = true; msg.textContent = '';
    const paragraphs = [...form.querySelectorAll('[data-para]')].map(t => ({ who: t.dataset.who, text: t.value }));
    try { await api(`/api/admin/journal/${form.dataset.id}`, { body: { title: form.title.value, summary: form.summary.value, paragraphs } }); toast('Saved.'); btn.disabled = false; }
    catch (e) { msg.textContent = e.message; btn.disabled = false; }
  },
  'shop-bio': async (form) => {
    const msg = form.querySelector('[data-msg]'), btn = form.querySelector('button[type=submit]'); btn.disabled = true; msg.textContent = '';
    const admin = form.dataset.admin === '1';
    try {
      if (admin) await api('/api/admin/shop/bio', { body: { email: form.email.value, bio: form.bio.value } });
      else await api('/api/shop/bio', { body: { bio: form.bio.value } });
      closeSheet(); toast(admin ? 'Bio saved on their shop page.' : 'Saved. It shows on your shop page.'); if (!admin) render();
    } catch (e) { msg.textContent = e.message; btn.disabled = false; }
  },
  'open-shop': async (form) => { const msg = form.querySelector('[data-msg]'), btn = form.querySelector('button'); btn.disabled = true; try { const r = await api('/api/shop/open', { body: { storeName: form.storeName.value } }); closeSheet(); toast(r.created ? 'Your shop is open.' : 'Your existing shop account is now linked.'); render(); } catch (e) { msg.textContent = e.message; btn.disabled = false; } }, 'code-check': submitCodeCheck, 'artist-name': submitArtistName, report: submitReport, comment: submitComment, 'report-comment': submitReportComment, pick: (f) => adminPiece(f.dataset.id, { pick: true, note: f.note.value }, 'Now the Gallery pick.'), pricing: (f) => updatePrice(f), sale: submitSale,
  'bd-tags': submitBuyerTags, 'cat-offer': submitCatalogue,
  'cat-decline': (f) => api('/api/admin/catalogue/' + f.dataset.id, { body: { include: false, note: f.note.value } }).then(() => { toast('Declined. The artist has been emailed.'); render(); }).catch(e => toast(e.message)),
  'cat-sold': (f) => { const m = f.querySelector('[data-msg]'); api('/api/admin/catalogue/' + f.dataset.id + '/sold', { body: { client: f.client.value } }).then(r => { closeSheet(); toast(r.shopNote || 'Marked sold, taken off the shop, and counted as a placement.'); render(); }).catch(e => { m.textContent = e.message; }); },
  'ev-add': (f) => { const m = f.querySelector('[data-msg]'); const kind = f.querySelector('input[name=kind]:checked').value; api('/api/admin/artists/' + f.dataset.id + '/event', { body: { kind, client: f.client.value, amount: f.amount.value, note: f.note.value } }).then(r => { closeSheet(); toast(`Recorded. ${r.standing.points} points, ${r.standing.tierName}.`); render(); }).catch(e => { m.textContent = e.message; }); },
  'cat-search': (f) => go('/catalogue-admin' + (f.q.value.trim() ? '?q=' + encodeURIComponent(f.q.value.trim()) : '')),
  'ex-chat': (f) => { const t = f.querySelector('textarea'); const text = t.value.trim(); if (!text) return; t.value = ''; const e = state.expert; if (e) { e.messages = e.messages.concat({ id: 0, role: 'artist', kind: 'chat', body: { text } }); expertCall('chat', { text }).then(() => {}); } }, 'shop-request': submitShopRequest, 'shop-decline': submitShopDecline
};
document.addEventListener('submit', (e) => {
  const f = e.target.closest('form[data-form]');
  if (!f || !FORMS[f.dataset.form]) return;
  e.preventDefault();
  FORMS[f.dataset.form](f);
});
document.addEventListener('keydown', (e) => {
  // Enter sends a chat message; Shift+Enter makes a new line.
  if (e.key === 'Enter' && !e.shiftKey && e.target.id === 'tReply') { e.preventDefault(); e.target.form.requestSubmit(); }
});
document.addEventListener('input', (e) => {
  if (e.target.form && e.target.form.dataset.form === 'pricing') updatePrice(e.target.form);
  if (e.target.id === 'tReply') { e.target.style.height = 'auto'; e.target.style.height = Math.min(e.target.scrollHeight, 140) + 'px'; }
  if (e.target.id === 'tExplain') { const s = currentTutorSession(); if (s) s.explanation = e.target.value; }
  if (e.target.id === 'loginCode' && e.target.value.replace(/\D/g, '').length === 6) e.target.form.requestSubmit();
});
document.addEventListener('change', async (e) => {
  const el = e.target;
  if (el.form && el.form.dataset.form === 'pricing') { updatePrice(el.form); return; }
  if (el.name === 'target' && el.form && el.form.dataset.form === 'save') {
    // Adding to an existing piece keeps that piece's title unless it's changed here.
    const opts = el.closest('.sheet')._save;
    const p = el.value === 'new' ? null : (state.portfolio && state.portfolio.pieces.find(x => String(x.id) === el.value));
    el.form.title.value = p ? p.title : (opts.title || '');
    if (p && p.medium) el.form.medium.value = p.medium;
    else if (!p && opts.medium) el.form.medium.value = opts.medium;
    return;
  }
  if (el.dataset.change === 'community-medium') { state.communityMedium = el.value || null; reloadCommunity(); return; }
  if (el.dataset.change === 'journal-ok') {
    const on = el.checked;
    try { await api('/api/me/journal', { body: { on } }); state.me.journalOk = on; toast(on ? 'Thank you. Sienna and Umber may feature your shared work.' : 'Done. They won\u2019t feature your work.'); }
    catch (e) { el.checked = !on; toast(e.message); }
    return;
  }
  if (el.dataset.change === 'community-emails') {
    const on = el.checked;
    try { await api('/api/community/emails', { body: { on } }); state.me.communityEmails = on; toast(on ? 'Community emails on.' : 'Community emails off.'); }
    catch (e) { el.checked = !on; toast(e.message); }
    return;
  }
  if (el.dataset.change === 'comments') {
    const on = el.checked;
    try {
      await api(`/api/community/mine/${state.piece.id}/comments`, { body: { open: on } });
      state.community = null;
      toast(on ? 'Comments are open on this piece.' : 'Comments are off. Earlier ones are kept but hidden.');
      drawMyCommunity(state.piece.data);
    } catch (err) { el.checked = !on; toast(err.message); }
    return;
  }
  if (el.dataset.change === 'cg-upload') { cgUpload(el); return; }
  if (el.dataset.change === 'cg-poster') { cgPoster(el); return; }
  if (el.dataset.change === 'cg-moveto') { cgPlace(el.dataset.key, Number(el.value)); return; }
  if (el.dataset.change === 'print-file') { uploadPrintFile(el, el.dataset.admin === '1'); return; }
  if (el.dataset.change === 'postcards') {
    try { const q = await api(`/api/portfolio/pieces/${el.dataset.piece}/postcards`, { body: { on: el.checked } }); toast(q.on ? `Postcards switched on. You earn ${q.royalty} on each one.` : 'Postcards switched off.'); const box = el.closest('[data-postcards]'); if (box && state.piece) box.innerHTML = postcardsHtml(state.piece.data, q); }
    catch (e) { el.checked = !el.checked; toast(e.message); }
    return;
  }
  if (el.dataset.change === 'visibility') {
    const on = el.checked;
    const apply = async () => {
      try {
        await api('/api/portfolio/pieces/' + state.piece.id, { method: 'PATCH', body: { visibility: on ? 'public' : 'private' } });
        state.piece.data.visibility = on ? 'public' : 'private'; state.portfolio = null; state.community = null;
        toast(on ? 'This piece is shared.' : 'This piece is private again.');
        drawMyCommunity(state.piece.data);
      } catch (err) { el.checked = !on; toast(err.message); }
    };
    if (on && state.mine && state.mine.canPost && !state.mine.artistName) { el.checked = false; return artistNameSheet(() => { el.checked = true; apply(); }); }
    apply();
  }
});
// Drag a photo onto the tutor on a computer.
document.addEventListener('dragover', (e) => { const d = e.target.closest && e.target.closest('[data-drop]'); if (d) { e.preventDefault(); d.classList.add('over'); } });
document.addEventListener('dragleave', (e) => { const d = e.target.closest && e.target.closest('[data-drop]'); if (d) d.classList.remove('over'); });
document.addEventListener('drop', async (e) => {
  const d = e.target.closest && e.target.closest('[data-drop]');
  if (!d) return;
  e.preventDefault();
  const s = currentTutorSession(); const f = e.dataTransfer.files && e.dataTransfer.files[0];
  if (!s || !f) return;
  try { s.pending = await readPhoto(f); drawTutor(s, false); } catch (err) { toast(err.message); }
});
// Coming back to the app (after paying, or from another app) refreshes the account.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !loggedIn()) return;
  const before = JSON.stringify([state.me.plan, state.me.allowance, state.me.conversationCredits]);
  loadMe().then(() => {
    const after = JSON.stringify([state.me.plan, state.me.allowance, state.me.conversationCredits]);
    if (before !== after && /^\/(learn|account|plan)$/.test(route().path)) render();
  });
});

// ---------- start ----------
async function start() {
  app.innerHTML = '<div class="screen"><div class="body" style="justify-content:center;align-items:center"><div class="skeleton" style="width:64px;height:64px;border-radius:16px"></div></div></div>';
  const [lessons, themes] = await Promise.all([
    fetch('lessons.json').then(r => r.json()),
    fetch('sideshoots.json').then(r => r.json()),
    loadMe(),

    api('/api/beta').then(r => { state.beta = r; }).catch(() => { /* no beta info: normal wording */ })
  ]);
  state.lessons = lessons; state.themes = themes;
  // Links from the website use /app/?install to open the install steps straight away.
  const wantsInstall = new URLSearchParams(location.search).has('install');
  if (wantsInstall) history.replaceState(null, '', location.pathname + location.hash);
  await render();
  if (wantsInstall && canInstall()) setTimeout(doInstall, 500);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => { /* works without it */ });
}
start().catch((e) => {
  console.error(e);
  app.innerHTML = `<div class="screen"><div class="body"><div class="empty"><h2>UAH Academy couldn't start</h2><p>Please check your connection and try again.</p><button class="btn primary" onclick="location.reload()">Try again</button></div></div></div>`;
});
})();
