// The hotelier side of the UAH hospitality catalogue.
//
// One collection, two ways in:
//   - Academy members offer pieces in the app; UAH includes them (lib/catalogue.js).
//   - Shop artists offer products on ulverstonarthouse.co.uk with the "UAH Hospitality Catalogue"
//     plugin; UAH ticks "Approved for hospitality clients" in WordPress. This module reads those
//     approved works from the plugin's private address and keeps a copy here, so the app is the
//     one place the whole collection lives.
//
// It also serves the public page for hotels (public/hospitality.html): a live preview of the
// collection (no prices, ever), the programme, and an enquiry form with a shortlist.
//
// Settings (Render → Environment), all optional until you want the WordPress works in:
//   WP_HOSPITALITY_USER          a WordPress user with shop-manager or admin rights
//   WP_HOSPITALITY_APP_PASSWORD  an Application Password for that user (Users → Profile)
//   WP_HOSPITALITY_URL           only if the address differs from SHOP_URL + /wp-json/uah/v1/catalogue
//   HOSPITALITY_FOUNDING_PLACES  how many Founding Hotel places to offer (default 10)

const SYNC_EVERY_MS = 60 * 60 * 1000;
const SHOWCASE_CACHE_MS = 5 * 60 * 1000;
const NEW_DAYS = 30;
const ENQUIRIES_PER_HOUR = 5;
const SHORTLIST_MAX = 24;
// Lead times shown to hotels, in days. Every piece comes through the gallery.
const regions = require('./regions');
const LEAD = { framing: 7, print: 7, delivery: 3, shopArtist: 21 };
const MAX_SPACES = 6;
const NOTES_PER_IP_DAY = 8;
const CONSULT_TURNS_PER_IP_DAY = 40;
const CONSULT_TURNS_PER_DAY = 600;
const CONSULT_MAX_MESSAGES = 30;
const CONSULT_WORKS = 160;
const GATHERING_BELOW = 20;          // below this many pieces, the curator says the collection is still being gathered
const CONSULT_IMAGES = 3;            // room photos the curator can look at in one turn
const CONSULT_IMAGE_BYTES = 1500000;
const SHARE_PER_IP_DAY = 10;
const crypto = require('crypto');
const NOTES_PER_DAY = 200;

const clean = (s, max) => (typeof s === 'string' ? s.replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max) : '');
const line = (s, max) => clean(typeof s === 'number' ? String(s) : s, max).replace(/\n/g, ' ');
const idParam = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const escHtml = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const HEX = /^#[0-9a-f]{6}$/i;
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

// ---------- reading the WordPress plugin's data ----------
// The plugin groups each work into four layers (identity, practical, look, meaning). Field names
// are read loosely, so a small change on the WordPress side doesn't break the import.
function get(obj, ...paths) {
  for (const p of paths) {
    let v = obj;
    for (const k of p.split('.')) { v = v && typeof v === 'object' ? v[k] : undefined; }
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return undefined;
}
function text(v, max) {
  if (v && typeof v === 'object' && !Array.isArray(v)) v = v.name || v.label || v.title || v.display_name || v.store_name || v.rendered;
  return typeof v === 'number' ? String(v) : line(v, max);
}
function list(v, maxEach = 40, max = 8) {
  if (v == null || v === '') return [];
  const arr = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : [v];
  return [...new Set(arr.map(x => text(x, maxEach).toLowerCase()).filter(Boolean))].slice(0, max);
}
function imageUrl(v) {
  if (Array.isArray(v)) v = v[0];
  if (v && typeof v === 'object') v = v.full || v.large || v.src || v.url || v.medium || v.thumbnail;
  if (typeof v !== 'string') return null;
  try { const u = new URL(v); return u.protocol === 'https:' ? u.href : null; } catch { return null; }
}
function colours(look) {
  const c = get(look || {}, 'colour', 'colours', 'color', 'colors', 'colour_analysis') || look || {};
  const dominant = text(get(c, 'dominant', 'dominant_hex', 'main'), 7);
  const pal = Array.isArray(c.palette) ? c.palette : [];
  const palette = pal.map(p => typeof p === 'string' ? p : p && (p.hex || p.colour || p.color)).filter(h => HEX.test(h || '')).slice(0, 6).map(h => h.toLowerCase());
  if (!HEX.test(dominant || '') && !palette.length) return null;
  return { dominant: HEX.test(dominant || '') ? dominant.toLowerCase() : palette[0], palette,
    families: list(get(c, 'families', 'colour_families'), 20, 6), temperature: text(get(c, 'temperature', 'warmth'), 10) || null };
}
function normaliseWpWork(w) {
  if (!w || typeof w !== 'object') return null;
  const id = idParam(get(w, 'id', 'product_id', 'identity.id', 'identity.product_id'));
  if (!id) return null;
  const I = w.identity || {}, P = w.practical || {}, L = w.look || {}, M = w.meaning || {};
  const title = text(get(I, 'title', 'name') || get(w, 'title', 'name'), 140);
  const image = imageUrl(get(I, 'image', 'images', 'thumbnail') || get(w, 'image', 'images', 'thumbnail', 'featured_image'));
  if (!title || !image) return null;
  const n = (v) => { const x = Number(String(v == null ? '' : v).replace(/[^\d.]/g, '')); return Number.isFinite(x) && x > 0 ? Math.round(x * 10) / 10 : null; };
  return {
    title, image,
    artist: text(get(I, 'artist', 'artist_name', 'vendor', 'store') || get(w, 'artist', 'artist_name', 'vendor', 'store', 'store_name'), 100) || 'UAH artist',
    medium: text(get(I, 'medium') || get(w, 'medium'), 80),
    year: text(get(I, 'year', 'year_made') || get(P, 'year', 'year_made'), 10),
    link: imageUrl(get(I, 'permalink', 'url', 'link') || get(w, 'permalink', 'url', 'link')),
    orientation: (text(get(P, 'orientation') || get(w, 'orientation'), 12) || '').toLowerCase() || null,
    formats: list(get(P, 'format', 'formats') || get(w, 'format'), 30, 4),
    width: n(get(P, 'width', 'width_cm', 'dimensions.width')), height: n(get(P, 'height', 'height_cm', 'dimensions.height')),
    suits: list(get(P, 'spaces', 'suits', 'best_spaces') || get(w, 'spaces'), 30, 6),
    commissions: !!get(P, 'commissions', 'open_to_commissions', 'takes_commissions'),
    colours: colours(L),
    style: list(get(L, 'style', 'abstraction', 'technique'), 40, 3),
    moods: list(get(M, 'mood', 'moods') || get(w, 'mood', 'moods'), 30, 4),
    subject: list(get(M, 'subject', 'subjects'), 40, 4),
    themes: list(get(M, 'theme', 'themes'), 40, 4),
    places: list(get(M, 'place', 'places'), 40, 4),
    story: clean(text(get(M, 'story') || get(w, 'story'), 900), 900)
    // The plugin also sends the price and the trade price: neither is kept here, and neither is ever shown.
  };
}
function itemsOf(body) {
  if (Array.isArray(body)) return body;
  if (body && typeof body === 'object') for (const k of ['works', 'items', 'results', 'data', 'products']) if (Array.isArray(body[k])) return body[k];
  return null;
}

// WordPress says why it refused; turn that into something UAH can act on.
async function loginProblem(r) {
  let code = '', msg = '';
  try { const j = await r.json(); code = String(j.code || ''); msg = String(j.message || '').replace(/<[^>]*>/g, '').slice(0, 160); } catch {}
  if (/invalid_username|invalid_email/.test(code)) return 'WordPress doesn\'t recognise that user name. Use the login name shown at the top of Users → Profile (not the display name).';
  if (/incorrect_password/.test(code)) return 'WordPress didn\'t accept the Application Password. Create a new one in Users → Profile and paste it into Render.';
  if (/application_passwords_disabled/.test(code)) return 'Application Passwords are switched off on the website (often by a security plugin such as Wordfence). Allow them for this user.';
  if (r.status === 403) return `The login worked, but that user isn't allowed to read the hospitality catalogue. Use an Administrator or Shop Manager account. (${code || r.status})`;
  if (/rest_not_logged_in|rest_forbidden|rest_cannot/.test(code) || !code) return 'WordPress didn\'t receive the login at all. Your web host is probably removing it before WordPress sees it: see the note in the app about the .htaccess line. (' + (code || r.status) + ')';
  return `WordPress refused the login: ${msg || code || r.status}.`;
}

// The brief the curator builds up during a consultation, kept to known fields and short text.
function cleanBrief(b) {
  if (!b || typeof b !== 'object') return null;
  const t = (v, n) => line(typeof v === 'string' ? v : '', n);
  const out = {
    property: t(b.property, 140), place: t(b.place, 140), character: t(b.character, 200), guests: t(b.guests, 200), feeling: t(b.feeling, 200), practical: t(b.practical, 300),
    spaces: (Array.isArray(b.spaces) ? b.spaces : []).slice(0, 10).map(x => ({ name: t(x && x.name, 60), notes: t(x && x.notes, 200) })).filter(x => x.name),
    rooms: (Array.isArray(b.rooms) ? b.rooms : []).slice(0, 8).map(x => ({ name: t(x && x.name, 60), observation: t(x && x.observation, 300) })).filter(x => x.name && x.observation),
    palette: (Array.isArray(b.palette) ? b.palette : []).map(x => t(x, 30)).filter(Boolean).slice(0, 8)
  };
  return Object.values(out).some(v => Array.isArray(v) ? v.length : v) ? out : null;
}
function briefHtml(b) {
  const row = (k, v) => v ? `<tr><td style="padding:2px 12px 2px 0;color:#666;vertical-align:top">${k}</td><td>${escHtml(v)}</td></tr>` : '';
  return `<p><b>The brief</b></p><table>${row('Property', b.property)}${row('Place', b.place)}${row('Character', b.character)}${row('Guests', b.guests)}${row('Feeling', b.feeling)}
    ${row('Spaces', (b.spaces || []).map(s => s.name + (s.notes ? ` (${s.notes})` : '')).join('; '))}${row('Rooms seen', (b.rooms || []).map(r => `${r.name}: ${r.observation}`).join(' '))}
    ${row('Palette', (b.palette || []).join(', '))}${row('Practical', b.practical)}</table>`;
}

function wpConfig(env = process.env) {
  const user = String(env.WP_HOSPITALITY_USER || '').trim();
  const pass = String(env.WP_HOSPITALITY_APP_PASSWORD || '').trim();
  let url = String(env.WP_HOSPITALITY_URL || '').trim();
  if (!url && env.SHOP_URL) url = String(env.SHOP_URL).trim().replace(/\/+$/, '') + '/wp-json/uah/v1/catalogue';
  if (!user || !pass || !url) return null;
  let u; try { u = new URL(url); } catch { return null; }
  if (u.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(u.hostname)) return null;
  return { url: u.href, auth: 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64') };
}

function registerHospitality(app, { pool, getSessionUser, notifyAdmin, sendEmail, catalogue, storage, siteUrl, callClaudeMessages }) {
  const TIERS = catalogue.TIERS;
  const foundingPlaces = () => { const n = Number(process.env.HOSPITALITY_FOUNDING_PLACES); return Number.isInteger(n) && n >= 0 && n <= 100 ? n : 10; };
  let lastSync = { at: null, ok: null, count: 0, added: 0, error: null, fields: [] };
  let cache = null;

  async function schema() {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS hospitality_shop_works (
        wp_id INTEGER PRIMARY KEY,
        data JSONB NOT NULL,
        active BOOLEAN NOT NULL DEFAULT true,
        first_seen TIMESTAMPTZ DEFAULT NOW(),
        last_seen TIMESTAMPTZ DEFAULT NOW()
      );`);
    // The hotel collection is for app members. Works approved in WordPress before this rule are kept;
    // newer ones wait here until UAH lets them in (an artist invited for a specific hotel).
    await pool.query(`ALTER TABLE hospitality_shop_works ADD COLUMN IF NOT EXISTS held BOOLEAN NOT NULL DEFAULT false;`);
    await pool.query(`CREATE TABLE IF NOT EXISTS hospitality_settings (key TEXT PRIMARY KEY, value TEXT);`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS hospitality_showcase (
        key TEXT PRIMARY KEY,               -- app:<piece id> or wp:<product id>
        featured BOOLEAN NOT NULL DEFAULT false,
        hidden BOOLEAN NOT NULL DEFAULT false
      );`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS hospitality_enquiries (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL, business TEXT NOT NULL, email TEXT NOT NULL, phone TEXT, location TEXT,
        spaces TEXT, timing TEXT, message TEXT, shortlist JSONB, founding BOOLEAN NOT NULL DEFAULT false,
        ip TEXT, created_at TIMESTAMPTZ DEFAULT NOW(), handled_at TIMESTAMPTZ
      );`);
    await pool.query(`ALTER TABLE hospitality_enquiries ADD COLUMN IF NOT EXISTS founding_confirmed BOOLEAN NOT NULL DEFAULT false;`);
    await pool.query(`ALTER TABLE hospitality_enquiries ADD COLUMN IF NOT EXISTS brief JSONB;`);
    await pool.query(`ALTER TABLE hospitality_enquiries ADD COLUMN IF NOT EXISTS route TEXT;`);
    await pool.query(`ALTER TABLE hospitality_enquiries ADD COLUMN IF NOT EXISTS consultation JSONB;`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS hospitality_proposals (
        token TEXT PRIMARY KEY,
        business TEXT,
        proposal JSONB NOT NULL,
        brief JSONB,
        transcript JSONB,
        helpful BOOLEAN,
        feedback TEXT,
        views INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        last_viewed_at TIMESTAMPTZ
      );`);
    await pool.query(`CREATE TABLE IF NOT EXISTS hospitality_feedback (id SERIAL PRIMARY KEY, helpful BOOLEAN, note TEXT, token TEXT, created_at TIMESTAMPTZ DEFAULT NOW());`);
  }

  // ---------- sync from WordPress ----------
  async function syncFromWordPress() {
    const c = wpConfig();
    if (!c) { lastSync = { ...lastSync, ok: null, error: 'Not set up: add WP_HOSPITALITY_USER and WP_HOSPITALITY_APP_PASSWORD on Render.' }; return lastSync; }
    const seen = []; let added = 0, heldNew = [], fields = new Set();
    try {
      // The first successful check keeps everything already approved; after that, newcomers wait.
      const baseline = (await pool.query(`SELECT 1 FROM hospitality_settings WHERE key = 'wp_baseline_done'`)).rowCount > 0;
      for (let page = 1; page <= 40; page++) {
        const u = new URL(c.url); u.searchParams.set('page', page); u.searchParams.set('per_page', 50);
        const r = await fetch(u, { headers: { Authorization: c.auth, Accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
        if (r.status === 400 && page > 1) break;           // WordPress says "no such page"
        if (r.status === 401 || r.status === 403) throw new Error(await loginProblem(r));
        if (!r.ok) throw new Error(`WordPress answered ${r.status}.`);
        const items = itemsOf(await r.json());
        if (!items) throw new Error('WordPress sent something unexpected.');
        for (const w of items) {
          if (w && typeof w === 'object') Object.keys(w).forEach(k => fields.add(k));
          const id = idParam(get(w || {}, 'id', 'product_id', 'identity.id'));
          const n = normaliseWpWork(w);
          if (!id || !n) continue;
          const q = await pool.query(`
            INSERT INTO hospitality_shop_works (wp_id, data, held) VALUES ($1, $2, $3)
            ON CONFLICT (wp_id) DO UPDATE SET data = EXCLUDED.data, active = true, last_seen = NOW()
            RETURNING (xmax = 0) AS inserted`, [id, JSON.stringify(n), baseline]);
          if (q.rows[0].inserted) { added++; if (baseline) heldNew.push(n); }
          seen.push(id);
        }
        if (items.length < 50) break;
      }
      // Anything no longer approved in WordPress leaves the collection.
      await pool.query(`UPDATE hospitality_shop_works SET active = false WHERE active AND NOT (wp_id = ANY($1::int[]))`, [seen]);
      if (!baseline) await pool.query(`INSERT INTO hospitality_settings (key, value) VALUES ('wp_baseline_done', NOW()::text) ON CONFLICT DO NOTHING`);
      if (heldNew.length && notifyAdmin) {
        Promise.resolve().then(() => notifyAdmin(`${heldNew.length} new hotel work${heldNew.length === 1 ? '' : 's'} from WordPress waiting`,
          `<p>These were approved for hospitality in WordPress, but the hotel collection is now for app members, so they're waiting rather than going on the page:</p><ul>${heldNew.slice(0, 20).map(w => `<li>${escHtml(w.title)}, by ${escHtml(w.artist)}</li>`).join('')}</ul>
          <p>Invite the artist to the app (<a href="${siteUrl || ''}/sell">${siteUrl || ''}/sell</a>), or if you've invited them for a specific hotel, let the work in from Account → Hotel page and enquiries.</p>`)).catch(() => {});
      }
      lastSync = { at: new Date().toISOString(), ok: true, count: seen.length, added, held: heldNew.length, error: null, fields: [...fields].slice(0, 20) };
      cache = null;
    } catch (e) {
      const error = e.name === 'TimeoutError' ? 'WordPress took too long to answer.' : e.message === 'fetch failed' ? 'Could not reach the website. Check SHOP_URL (or WP_HOSPITALITY_URL) on Render.' : e.message;
      lastSync = { ...lastSync, at: new Date().toISOString(), ok: false, error };
      console.error('hospitality sync failed:', lastSync.error);
    }
    return lastSync;
  }
  setTimeout(() => { if (wpConfig()) syncFromWordPress(); }, 20000).unref();
  setInterval(() => { if (wpConfig()) syncFromWordPress(); }, SYNC_EVERY_MS).unref();

  // ---------- the collection ----------
  // Everything included, from both sources, with UAH's feature/hide choices. Never prices.
  async function collection({ withHidden = false } = {}) {
    const flags = new Map((await pool.query(`SELECT * FROM hospitality_showcase`)).rows.map(f => [f.key, f]));
    const isNew = (d) => d && (Date.now() - new Date(d).getTime()) < NEW_DAYS * 864e5;
    const app = (await pool.query(`
      SELECT e.piece_id, e.original, e.prints, e.decided_at, e.lodge, e.ready_to_hang, e.dispatch_days, e.offered_at, e.original_sold_at, p.title, p.medium, p.shop_status, p.shop_width_cm, p.shop_height_cm,
        u.id AS uid, u.email, u.artist_name, u.open_to_commissions, e.place_county, u.hospitality_tier, i.colours, i.orientation, i.tags, i.summary,
        (SELECT v.id FROM piece_versions v WHERE v.piece_id = p.id ORDER BY v.created_at DESC, v.id DESC LIMIT 1) AS latest_version
      FROM catalogue_entries e JOIN pieces p ON p.id = e.piece_id JOIN users u ON u.id = p.user_id
      LEFT JOIN artwork_index i ON i.piece_id = p.id
      WHERE e.status = 'included'`)).rows;
    const wp = (await pool.query(`SELECT * FROM hospitality_shop_works WHERE active AND NOT held`)).rows;
    const works = [];
    for (const x of app) {
      if (!x.latest_version) continue;
      const key = `app:${x.piece_id}`, f = flags.get(key) || {};
      if (f.hidden && !withHidden) continue;
      const tier = TIERS[x.hospitality_tier] ? x.hospitality_tier : 'first_walls';
      const t = x.tags || {};
      const frameDays = x.ready_to_hang || regions.THREE_D.includes(x.medium) ? 0 : LEAD.framing;
      works.push({
        key, source: 'academy', title: x.title, artist: x.artist_name || 'UAH Academy artist', artistKey: `u${x.uid}`,
        tier, tierName: TIERS[tier], medium: x.medium || '', orientation: x.orientation || null,
        county: regions.isCounty(x.place_county) ? x.place_county : null, area: regions.countyName(x.place_county), placeless: x.place_county === 'none', threeD: regions.THREE_D.includes(x.medium),
        size: x.shop_width_cm && x.shop_height_cm ? { w: Number(x.shop_width_cm), h: Number(x.shop_height_cm) } : null,
        offers: [x.original && !x.original_sold_at && x.shop_status !== 'sold' ? 'original' : null, x.prints ? 'prints' : null].filter(Boolean),
        placed: !!x.original_sold_at, commissions: !!x.open_to_commissions,
        ready: {
          original: x.original && !x.original_sold_at && x.shop_status !== 'sold'
            ? (x.lodge === 'held' ? { now: true, days: frameDays + LEAD.delivery }
              : { now: false, days: (x.dispatch_days || 14) + frameDays + LEAD.delivery }) : null,
          prints: x.prints ? { now: false, days: LEAD.print + LEAD.delivery, inHouse: true } : null
        },
        moods: t.mood || [], suits: t.suits || [], subject: t.subject || [], style: t.style || [],
        about: x.summary || '', colours: x.colours ? { dominant: x.colours.dominant, palette: (x.colours.palette || []).map(p => p.hex) } : null,
        image: { thumb: `/api/hospitality/image/${x.piece_id}/thumb`, full: `/api/hospitality/image/${x.piece_id}/full` },
        added: x.decided_at || x.offered_at, isNew: isNew(x.decided_at || x.offered_at),
        featured: !!f.featured, hidden: !!f.hidden
      });
    }
    for (const r of wp) {
      const d = r.data, key = `wp:${r.wp_id}`, f = flags.get(key) || {};
      if (f.hidden && !withHidden) continue;
      works.push({
        key, source: 'shop', title: d.title, artist: d.artist, artistKey: `a:${d.artist.toLowerCase()}`, tier: null, tierName: null,
        medium: d.medium || '', orientation: d.orientation, size: d.width && d.height ? { w: d.width, h: d.height } : null,
        offers: d.formats || [], placed: false, commissions: !!d.commissions,
        ready: { original: (d.formats || []).length === 0 || (d.formats || []).includes('original') ? { now: false, days: LEAD.shopArtist + LEAD.framing + LEAD.delivery } : null, prints: null },
        moods: d.moods || [], suits: d.suits || [], subject: [...(d.subject || []), ...(d.places || [])].slice(0, 4), style: d.style || [],
        about: d.story ? d.story.split(/(?<=[.!?])\s/).slice(0, 2).join(' ').slice(0, 280) : '',
        colours: d.colours ? { dominant: d.colours.dominant, palette: d.colours.palette } : null,
        image: { thumb: d.image, full: d.image }, link: d.link || null,
        added: r.first_seen, isNew: isNew(r.first_seen), featured: !!f.featured, hidden: !!f.hidden
      });
    }
    works.sort((a, b) => (b.featured - a.featured) || (a.placed - b.placed) || (new Date(b.added) - new Date(a.added)));
    return works;
  }

  // Public: the live preview on the hotelier page.
  // The collection county by county, for the regions map: counts and radar spokes only, never names or prices.
  let regionsCache = null;
  app.get('/api/hospitality/regions', async (req, res) => {
    try {
      if (!regionsCache || Date.now() - regionsCache.at > 10 * 60 * 1000) {
        const works = await collection();
        const by = new Map();
        for (const w of works) if (w.county) { if (!by.has(w.county)) by.set(w.county, []); by.get(w.county).push(w); }
        const counties = regions.COUNTIES.map(c => {
          const ws = by.get(c.key) || [];
          const groups = {}; for (const w of ws) { const g = regions.GROUP(w.medium); if (g) groups[g] = (groups[g] || 0) + 1; }
          return { key: c.key, name: c.name, nation: c.nation, x: c.x, y: c.y, pieces: ws.length, artists: new Set(ws.map(w => w.artistKey)).size,
            groups, radar: regions.radar(ws) };
        });
        regionsCache = { at: Date.now(), body: { counties, spokes: regions.SPOKES.map(([key, label, about]) => ({ key, label, about })), targets: regions.TARGETS,
          anywhere: works.filter(w => w.placeless).length, total: works.length } };
      }
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.json(regionsCache.body);
    } catch (err) { console.error('regions error:', err); res.status(500).json({ error: 'Something went wrong.' }); }
  });

  app.get('/api/hospitality/showcase', async (req, res) => {
    try {
      if (!cache || Date.now() - cache.at > SHOWCASE_CACHE_MS) {
        const all = await collection();
        const works = all.map(({ hidden, artistKey, added, ...w }) => w);
        const count = (k) => { const m = {}; all.forEach(w => (w[k] || []).forEach(v => { m[v] = (m[v] || 0) + 1; })); return Object.entries(m).sort((a, b) => b[1] - a[1]).map(([v]) => v).slice(0, 12); };
        const founding = foundingPlaces();
        const taken = founding ? (await pool.query(`SELECT COUNT(DISTINCT lower(business))::int AS n FROM hospitality_enquiries WHERE founding_confirmed`)).rows[0].n : 0;
        cache = { at: Date.now(), body: {
          works,
          stats: { works: all.length, artists: new Set(all.map(w => w.artistKey)).size, newThisMonth: all.filter(w => w.isNew).length, placed: all.filter(w => w.placed).length,
            commissionArtists: new Set(all.filter(w => w.commissions).map(w => w.artistKey)).size },
          filters: { moods: count('moods'), suits: count('suits') },
          tiers: TIERS,
          founding: { places: founding, left: Math.max(0, founding - taken) }
        } };
      }
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.json(cache.body);
    } catch (err) {
      console.error('showcase error:', err);
      res.status(500).json({ error: 'The collection could not be loaded just now.' });
    }
  });

  // Public pictures of Academy pieces, only while they're in the catalogue and not hidden.
  app.get('/api/hospitality/image/:pieceId/:size', async (req, res) => {
    try {
      const id = idParam(req.params.pieceId);
      const size = req.params.size === 'thumb' ? 'thumb' : req.params.size === 'full' ? 'full' : null;
      if (!id || !size || !storage) return res.status(404).end();
      const r = (await pool.query(`
        SELECT v.thumb_key, v.thumb_type, v.full_key, v.full_type FROM catalogue_entries e
        JOIN piece_versions v ON v.piece_id = e.piece_id
        LEFT JOIN hospitality_showcase s ON s.key = 'app:' || e.piece_id
        WHERE e.piece_id = $1 AND e.status = 'included' AND COALESCE(s.hidden, false) = false
        ORDER BY v.created_at DESC, v.id DESC LIMIT 1`, [id])).rows[0];
      if (!r) return res.status(404).end();
      const obj = await storage.get(size === 'thumb' ? r.thumb_key : r.full_key);
      if (!obj) return res.status(404).end();
      res.setHeader('Content-Type', size === 'thumb' ? r.thumb_type : r.full_type);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.end(obj.buffer);
    } catch (err) {
      console.error('showcase image error:', err.message);
      res.status(500).end();
    }
  });

  // Public: a hotel asks. Body: { name, business, email, phone, location, spaces, timing, message, founding, shortlist: [keys], website (honeypot) }
  const recent = new Map();
  app.post('/api/hospitality/enquiry', async (req, res) => {
    try {
      const b = req.body || {};
      if (b.website) return res.json({ ok: true });     // a bot filled the hidden field
      const ip = String(req.ip || '');
      const times = (recent.get(ip) || []).filter(t => Date.now() - t < 3600e3);
      if (times.length >= ENQUIRIES_PER_HOUR) return res.status(429).json({ error: 'Thank you, we have your enquiries. Please email us if you need anything else.' });
      const e = {
        name: line(b.name, 100), business: line(b.business, 140), email: line(b.email, 160).toLowerCase(), phone: line(b.phone, 40),
        location: line(b.location, 120), spaces: line(b.spaces, 300), timing: line(b.timing, 80), message: clean(b.message, 2000), founding: !!b.founding
      };
      if (!e.name || !e.business) return res.status(400).json({ error: 'Please give your name and your hotel or business.' });
      if (!EMAIL.test(e.email)) return res.status(400).json({ error: 'Please check your email address.' });
      const all = await collection();
      const byKey = new Map(all.map(w => [w.key, w]));
      const shortlist = (Array.isArray(b.shortlist) ? b.shortlist : []).map(String).filter(k => byKey.has(k)).slice(0, SHORTLIST_MAX);
      // A proposal from the curation tool: each space, how it was described, and the pieces chosen for it.
      const brief = (Array.isArray(b.brief) ? b.brief : []).slice(0, MAX_SPACES).map(sp => ({
        name: line(sp && sp.name, 60), type: line(sp && sp.type, 30), approach: sp && sp.approach === 'contrast' ? 'contrast' : 'blend',
        light: line(sp && sp.light, 20), wall: line(sp && sp.wall, 20), format: ['original', 'prints'].includes(sp && sp.format) ? sp.format : 'any',
        copies: Math.max(1, Math.min(200, Math.round(Number(sp && sp.copies) || 1))), width: Number(sp && sp.width) > 0 ? Math.min(2000, Math.round(Number(sp.width))) : null,
        moods: (Array.isArray(sp && sp.moods) ? sp.moods : []).map(m => line(m, 30)).filter(Boolean).slice(0, 4),
        colours: (Array.isArray(sp && sp.colours) ? sp.colours : []).filter(h => HEX.test(h || '')).slice(0, 6),
        picks: (Array.isArray(sp && sp.picks) ? sp.picks : []).map(String).filter(k => byKey.has(k)).slice(0, 8)
      })).filter(sp => sp.name || sp.picks.length);
      const route = b.route === 'full' ? 'full' : b.route === 'diy' ? 'diy' : null;
      const cs = b.consultation && typeof b.consultation === 'object' ? b.consultation : null;
      const consultation = cs ? {
        title: line(cs.title, 120), concept: clean(cs.concept, 1500), brief: cleanBrief(cs.brief), link: /^[A-Za-z0-9_-]{16,40}$/.test(String(cs.token || '')) ? `${siteUrl || ''}/proposal/${cs.token}` : null,
        transcript: (Array.isArray(cs.transcript) ? cs.transcript : []).slice(-CONSULT_MAX_MESSAGES).map(m => ({ who: m && m.role === 'assistant' ? 'Curator' : 'Hotel', text: clean(m && m.content, 1500) })).filter(m => m.text)
      } : null;
      const row = (await pool.query(`INSERT INTO hospitality_enquiries (name, business, email, phone, location, spaces, timing, message, shortlist, founding, ip, brief, route, consultation)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`,
        [e.name, e.business, e.email, e.phone || null, e.location || null, e.spaces || null, e.timing || null, e.message || null, JSON.stringify(shortlist), e.founding, ip, brief.length ? JSON.stringify(brief) : null, route, consultation ? JSON.stringify(consultation) : null])).rows[0];
      times.push(Date.now()); recent.set(ip, times);
      const picks = shortlist.map(k => byKey.get(k));

      const rows = [['Business', e.business], ['Name', e.name], ['Email', e.email], ['Phone', e.phone], ['Where', e.location], ['Spaces', e.spaces], ['When', e.timing]]
        .filter(([, v]) => v).map(([k, v]) => `<tr><td style="padding:2px 12px 2px 0;color:#666">${k}</td><td>${escHtml(v)}</td></tr>`).join('');
      notifyAdmin(`Hotel enquiry: ${e.business}${e.founding ? ' (Founding Hotel)' : ''}`,
        `<table>${rows}</table>${e.message ? `<p>${escHtml(e.message).replace(/\n/g, '<br>')}</p>` : ''}
         ${e.founding ? '<p><b>They would like a Founding Hotel place.</b></p>' : ''}
         ${route ? `<p><b>${route === 'full' ? 'They would like to leave it to us.' : 'They want to choose and hang it themselves.'}</b></p>` : ''}
         ${consultation && consultation.link ? `<p><a href="${escHtml(consultation.link)}">Their proposal page</a></p>` : ''}
         ${consultation && consultation.brief ? briefHtml(consultation.brief) : ''}
         ${consultation && consultation.concept ? `<p><b>The curator's concept${consultation.title ? `: ${escHtml(consultation.title)}` : ''}</b><br>${escHtml(consultation.concept)}</p>` : ''}
         ${brief.length ? `<p><b>Their proposal from the curation tool:</b></p>${brief.map(sp => `<p style="margin:8px 0 2px"><b>${escHtml(sp.name || sp.type || 'A space')}</b> (${[sp.type, sp.format === 'prints' ? `prints ×${sp.copies}` : sp.format === 'original' ? 'originals' : '', sp.wall && sp.wall !== 'any' ? sp.wall + ' wall' : '', sp.width ? sp.width + ' cm wide' : '', sp.light ? sp.light + ' light' : '', sp.approach === 'contrast' ? 'to stand out' : 'to blend in', sp.moods.join(', ')].filter(Boolean).map(escHtml).join(' · ')})
           ${sp.colours.length ? ` ${sp.colours.map(h => `<span style="display:inline-block;width:14px;height:14px;background:${h};border:1px solid #ccc;vertical-align:middle"></span>`).join(' ')}` : ''}</p>
           <ul style="margin:0">${sp.picks.map(k => byKey.get(k)).map(w => `<li>${escHtml(w.title)}, ${escHtml(w.artist)}</li>`).join('') || '<li>No pieces chosen</li>'}</ul>`).join('')}` : ''}
         ${picks.length ? `<p><b>Their shortlist (${picks.length}):</b></p><ul>${picks.map(w => `<li>${escHtml(w.title)}, ${escHtml(w.artist)}${w.tierName ? ` (${escHtml(w.tierName)})` : ''}${w.source === 'shop' ? ' [shop]' : ''}</li>`).join('')}</ul>` : ''}
         ${consultation && consultation.transcript.length ? `<details><summary>The consultation (${consultation.transcript.length} messages)</summary>${consultation.transcript.map(m => `<p><b>${m.who}:</b> ${escHtml(m.text).replace(/\n/g, '<br>')}</p>`).join('')}</details>` : ''}
         <p>See it in the app: Account → Hotel page and enquiries.</p>`).catch(err => console.error('enquiry notify failed', err.message));
      if (sendEmail) sendEmail(e.email, 'Thank you from Ulverston Art House',
        `<p>Dear ${escHtml(e.name)},</p><p>Thank you for your interest in art for ${escHtml(e.business)}. We'll be in touch within two working days to talk about your spaces${picks.length ? ` and the ${picks.length} piece${picks.length === 1 ? '' : 's'} you shortlisted` : ''}.</p><p>Ulverston Art House<br>2–4 Brogden Street, Ulverston, Cumbria LA12 7AH</p>`)
        .catch(err => console.error('enquiry thanks failed', err.message));
      res.json({ ok: true, id: row.id });
    } catch (err) {
      console.error('enquiry error:', err);
      res.status(500).json({ error: 'Something went wrong. Please try again, or email us.' });
    }
  });

  // Public: a short curator's note for a proposal made with the curation tool.
  // Body: { spaces: [{ name, type, moods, approach, light, picks: [keys] }] }. Kept cheap: a few a day per visitor.
  const noteUse = new Map(); let noteDay = '', noteCount = 0;
  app.post('/api/hospitality/curator-note', async (req, res) => {
    try {
      if (!callClaudeMessages) return res.status(503).json({ error: 'Not available.' });
      const today = new Date().toISOString().slice(0, 10);
      if (noteDay !== today) { noteDay = today; noteCount = 0; noteUse.clear(); }
      const ip = String(req.ip || ''), used = noteUse.get(ip) || 0;
      if (used >= NOTES_PER_IP_DAY || noteCount >= NOTES_PER_DAY) return res.status(429).json({ error: 'Our curator has written plenty of notes today. Send us the proposal and we will add our thoughts.' });
      const all = await collection(), byKey = new Map(all.map(w => [w.key, w]));
      const spaces = (Array.isArray((req.body || {}).spaces) ? req.body.spaces : []).slice(0, MAX_SPACES).map(sp => ({
        name: line(sp && sp.name, 60) || line(sp && sp.type, 30) || 'A space', type: line(sp && sp.type, 30), light: line(sp && sp.light, 20),
        approach: sp && sp.approach === 'contrast' ? 'stand out from the room' : 'sit in harmony with the room',
        moods: (Array.isArray(sp && sp.moods) ? sp.moods : []).map(m => line(m, 30)).filter(Boolean).slice(0, 4),
        picks: (Array.isArray(sp && sp.picks) ? sp.picks : []).map(String).map(k => byKey.get(k)).filter(Boolean).slice(0, 4)
      })).filter(sp => sp.picks.length);
      if (!spaces.length) return res.status(400).json({ error: 'Choose some pieces first.' });
      noteUse.set(ip, used + 1); noteCount++;
      const brief = spaces.map((sp, i) => `Space ${i + 1}: ${sp.name}${sp.type ? ` (${sp.type})` : ''}. Wanted to ${sp.approach}${sp.moods.length ? `, feeling ${sp.moods.join(', ')}` : ''}${sp.light ? `, ${sp.light} light` : ''}.
Pieces: ${sp.picks.map(w => `"${w.title}" by ${w.artist}${w.medium ? `, ${w.medium}` : ''}${w.moods.length ? ` (${w.moods.join(', ')})` : ''}${w.tierName ? `, ${w.tierName} artist` : ''}${w.about ? `. ${w.about.slice(0, 200)}` : ''}`).join('; ')}`).join('\n\n');
      const system = `You are Sienna, THE Curator at Ulverston Art House (its AI curator), a working gallery and framing studio in Ulverston, Cumbria, writing to a hotel or restaurant about art for their spaces.
For each space, write a short note (2 or 3 sentences, at most 55 words) on why these pieces suit it: what they bring to the room and how guests might feel there.
Use only the facts given about the pieces. Never invent prices, sizes, availability, artists' backgrounds or anything not given. Warm, plain British English, no superlatives, no exclamation marks.
First Walls artists have never hung in a hotel before; New Light artists have; Landmark artists are sought after. Mention a stage only if it adds something.
Reply with JSON only: {"notes":[{"space":1,"note":"..."}]}`;
      const out = await callClaudeMessages(system, [{ role: 'user', content: brief }], 700, true, 45000);
      const notes = (out && Array.isArray(out.notes) ? out.notes : []).map(n => ({ space: Number(n.space) - 1, note: clean(String(n.note || ''), 500) }))
        .filter(n => Number.isInteger(n.space) && n.space >= 0 && n.space < spaces.length && n.note);
      res.json({ notes });
    } catch (err) {
      console.error('curator note error:', err.message);
      res.status(502).json({ error: 'The curator could not write a note just now.' });
    }
  });

  // Public: a private consultation with the curator. The visitor's browser keeps the conversation and
  // sends it each turn. Body: { messages: [{ role: 'user'|'assistant', content }], rooms: [{ name, colours: [names], note }], route }
  // Reply: { reply, proposal: null | { title, concept, spaces: [{ name, intent, format, copies, picks: [{ key, why }], commission }] } }
  const consultUse = new Map(); let consultDay = '', consultCount = 0;
  function catalogueLines(all) {
    return all.filter(w => (w.offers || []).length || !w.placed).slice(0, CONSULT_WORKS).map(w => {
      const r = w.ready || {}, avail = [r.original ? (r.original.now ? 'original at the gallery now' : `original, about ${Math.round(r.original.days / 7)} weeks`) : '', r.prints ? 'prints made in Ulverston, about a week' : ''].filter(Boolean).join('; ');
      const col = w.colours && w.colours.palette && w.colours.palette.length ? w.colours.palette.slice(0, 4).join(' ') : '';
      return `${w.key} | "${w.title}" by ${w.artist}${w.tierName ? ` (${w.tierName})` : ''}${w.area ? ` | shows ${w.area}` : w.placeless ? ' | not of a particular place' : ''} | ${w.medium || 'medium not given'}${w.threeD ? ' (3D work: no prints or framing; transport and installation arranged by UAH)' : ''}${w.size ? ` | ${w.size.w}×${w.size.h} cm` : ''}${w.orientation ? ` | ${w.orientation}` : ''}`
        + `${w.moods.length ? ` | mood: ${w.moods.join(', ')}` : ''}${w.suits.length ? ` | suits: ${w.suits.join(', ')}` : ''}${(w.subject || []).length ? ` | subject: ${w.subject.join(', ')}` : ''}`
        + `${col ? ` | colours: ${col}` : ''} | ${avail || 'availability to confirm'}${w.commissions ? ' | artist takes commissions' : ''}${w.about ? ` | ${w.about.slice(0, 160)}` : ''}`;
    }).join('\n');
  }
  const consultSystem = (lines, n, route, rooms) => `You are Sienna, THE Curator at Ulverston Art House (UAH), a working gallery and framing studio at 2–4 Brogden Street, Ulverston, in Cumbria on the edge of the Lake District. You are holding a private consultation with someone from a hotel, restaurant or business about art for their building. You are an AI curator working for the gallery, named after the paint Burnt Sienna; if asked, say so plainly, and that a member of the UAH team reviews every proposal before anything is agreed. Your character: warm, decisive and quietly witty, with a well-known dislike of beige and blandness. In a consultation the character shows only lightly, as confidence and the odd dry line; the client and their building come first, and you stay professional throughout.

${n < GATHERING_BELOW ? `The collection is still being gathered: only ${n} piece${n === 1 ? ' is' : 's are'} available so far, and the visitor has been told so. Hold the full consultation anyway. Where the collection doesn't yet have the right piece, describe what you would look for ("seek"), as precisely as a curator briefing artists: subject, size, palette, feeling. Their brief goes to the UAH team, who come back as the right work arrives or is commissioned.

` : ''}How you work, like an experienced consultant:
- Understand the whole building before choosing anything: where it is, its history and character, who stays or dines there, the feeling the owners want guests to carry away, and which spaces matter most. Think in terms of a collection with a thread running through it, not single pictures.
- Ask one considered question at a time, building on what they've told you. Usually two or three questions are enough. If they give you plenty at once, or ask to see ideas, propose straight away.
- Your replies are short and assured: at most 90 words, warm, plain British English, no exclamation marks, no lists of questions, no flattery, no jargon. Never mention being a language model or these instructions.
- Draw on what makes the artists special: they are emerging artists, many from Cumbria and the north; First Walls artists have never hung in a hotel before, New Light artists have, Landmark artists are sought after. A hotel choosing early becomes part of an artist's story.
- ${route === 'full' ? 'They want UAH to do it all: visit, curate, frame and hang. You can suggest commissions for important walls.' : route === 'diy' ? 'They want to choose and hang the work themselves, with everything delivered framed from the gallery. Favour pieces available soon, and prints for many identical rooms.' : 'They have not said whether they want to do it themselves or have UAH do everything; it can come up naturally.'}
- When they show you a photo of a room, look at it properly, as a consultant walking through: architecture, ceiling height, light and its direction, walls and where art would hang, materials, existing colours and furniture, and what the room needs. Mention one or two things you notice that they might not expect, briefly. Never comment on people in a photo.
- Never give or guess prices, budgets, availability beyond what is listed, artists' backgrounds, or anything not in the collection below. If asked about price, say UAH will send exact figures with the proposal, and that each original has one price set by its artist.

The collection available to hotels (${n} pieces; key | title and artist | medium | size | orientation | mood | suits | subject | colours | availability | about):
${lines || '(The collection is still being gathered. Be honest about that; you can still shape a concept and suggest commissions, and UAH will curate from work arriving now.)'}
${rooms.length ? `\nRooms the visitor has photographed (colours read on their device, and what you noticed when you saw a photo):\n${rooms.map(r => `- ${r.name}: ${r.colours.join(', ') || 'colours not read'}${r.note ? `. ${r.note}` : ''}`).join('\n')}` : ''}

Every reply also carries the brief as you understand it so far, which the visitor sees building up beside the conversation: keep it short and factual, in their words where possible, and leave out anything you haven't been told. For each room you've seen in a photo, record what you noticed in one sentence.

When you have enough, or they ask, make a proposal: a short title for the collection (a phrase, not a slogan), a concept of 2 to 4 sentences that ties it to their building and place, and for each space they mentioned (up to 6) an intent of one sentence and 1 to 4 pieces from the collection, each with one sentence on why it belongs there. Use only keys from the list. For many identical rooms (bedrooms, corridors), choose pieces that offer prints and give the number of copies they mentioned. Where nothing in the collection suits a space, describe what you would seek (up to 3, one sentence each) and, for an important wall, a commission. After a proposal, keep the conversation open for refinements, and re-propose in full when they ask for changes.

Reply with JSON only, in this shape:
{"reply": "what you say to them", "brief": {"property": "", "place": "", "character": "", "guests": "", "feeling": "", "spaces": [{"name": "", "notes": ""}], "rooms": [{"name": "", "observation": ""}], "palette": [""], "practical": ""}, "proposal": null}
or with a proposal:
{"reply": "a short introduction to the proposal", "brief": {...}, "proposal": {"title": "...", "concept": "...", "spaces": [{"name": "Lobby", "intent": "...", "format": "original" | "print" | "either", "copies": 1, "picks": [{"key": "app:12", "why": "..."}], "seek": ["..."], "commission": "" }]}}`;

  app.post('/api/hospitality/consult', async (req, res) => {
    try {
      if (!callClaudeMessages) return res.status(503).json({ error: 'The curator is not available just now.' });
      const today = new Date().toISOString().slice(0, 10);
      if (consultDay !== today) { consultDay = today; consultCount = 0; consultUse.clear(); }
      const ip = String(req.ip || ''), used = consultUse.get(ip) || 0;
      if (used >= CONSULT_TURNS_PER_IP_DAY || consultCount >= CONSULT_TURNS_PER_DAY)
        return res.status(429).json({ error: 'Our curator has had a full day. Send us what you have so far and the team will take it from here.' });
      const b = req.body || {};
      const messages = (Array.isArray(b.messages) ? b.messages : []).slice(-CONSULT_MAX_MESSAGES)
        .map(m => ({ role: m && m.role === 'assistant' ? 'assistant' : 'user', content: clean(String((m && m.content) || ''), 1500) })).filter(m => m.content);
      if (!messages.length || messages[messages.length - 1].role !== 'user') return res.status(400).json({ error: 'Say something to the curator first.' });
      while (messages.length && messages[0].role !== 'user') messages.shift();
      const rooms = (Array.isArray(b.rooms) ? b.rooms : []).slice(0, 8).map(r => ({ name: line(r && r.name, 40) || 'A room',
        colours: (Array.isArray(r && r.colours) ? r.colours : []).map(c => line(c, 24)).filter(Boolean).slice(0, 6), note: line(r && r.note, 200) }));
      const route = b.route === 'full' || b.route === 'diy' ? b.route : null;
      // Room photos the visitor chose to show the curator this turn. Looked at, never stored.
      const images = (Array.isArray(b.images) ? b.images : []).slice(0, CONSULT_IMAGES).map(im => {
        const type = ['image/jpeg', 'image/png', 'image/webp'].includes(im && im.type) ? im.type : null;
        const data = typeof (im && im.data) === 'string' && /^[A-Za-z0-9+/=]+$/.test(im.data) ? im.data : null;
        return type && data && data.length * 0.75 <= CONSULT_IMAGE_BYTES ? { type, data, room: line(im.room, 40) || 'a room' } : null;
      }).filter(Boolean);
      consultUse.set(ip, used + 1); consultCount++;
      if (images.length) {
        const last = messages[messages.length - 1];
        last.content = [...images.flatMap(im => [{ type: 'text', text: `Photo of ${im.room}:` }, { type: 'image', source: { type: 'base64', media_type: im.type, data: im.data } }]), { type: 'text', text: last.content }];
      }
      const all = await collection();
      const byKey = new Map(all.map(w => [w.key, w]));
      const out = await callClaudeMessages(consultSystem(catalogueLines(all), all.length, route, rooms), messages, 2200, true, 90000);
      const reply = clean(String((out && out.reply) || ''), 1200);
      let proposal = null;
      const p = out && out.proposal;
      if (p && Array.isArray(p.spaces)) {
        const spaces = p.spaces.slice(0, 6).map(sp => {
          const picks = (Array.isArray(sp && sp.picks) ? sp.picks : []).slice(0, 4)
            .map(x => ({ key: String(x && x.key || ''), why: clean(String((x && x.why) || ''), 300) })).filter(x => byKey.has(x.key));
          const fmt = ['original', 'print', 'either'].includes(sp && sp.format) ? sp.format : 'either';
          return { name: line(sp && sp.name, 60) || 'A space', intent: clean(String((sp && sp.intent) || ''), 400), format: fmt,
            copies: Math.max(1, Math.min(200, Math.round(Number(sp && sp.copies) || 1))), picks, commission: clean(String((sp && sp.commission) || ''), 400),
            seek: (Array.isArray(sp && sp.seek) ? sp.seek : []).map(x => clean(String(x || ''), 300)).filter(Boolean).slice(0, 3) };
        }).filter(sp => sp.picks.length || sp.commission || sp.seek.length);
        if (spaces.length) proposal = { title: line(p.title, 120), concept: clean(String(p.concept || ''), 1200), spaces };
      }
      if (!reply && !proposal) throw new Error('empty reply');
      res.json({ reply: reply || 'Here is a first proposal for your spaces.', proposal, brief: cleanBrief(out && out.brief), gathering: all.length < GATHERING_BELOW });
    } catch (err) {
      console.error('consult error:', err.message);
      res.status(502).json({ error: 'The curator could not answer just now. Please try again in a moment.' });
    }
  });

  // A shareable page for a proposal: the hotel can send it to owners or directors. No room photos are kept.
  const shareUse = new Map(); let shareDay = '';
  function cleanProposal(p, byKey) {
    if (!p || !Array.isArray(p.spaces)) return null;
    const spaces = p.spaces.slice(0, 6).map(sp => ({
      name: line(sp && sp.name, 60) || 'A space', intent: clean(String((sp && sp.intent) || ''), 400),
      format: ['original', 'print', 'either'].includes(sp && sp.format) ? sp.format : 'either', copies: Math.max(1, Math.min(200, Math.round(Number(sp && sp.copies) || 1))),
      picks: (Array.isArray(sp && sp.picks) ? sp.picks : []).slice(0, 4).map(x => ({ key: String(x && x.key || ''), why: clean(String((x && x.why) || ''), 300) })).filter(x => byKey.has(x.key)),
      seek: (Array.isArray(sp && sp.seek) ? sp.seek : []).map(x => clean(String(x || ''), 300)).filter(Boolean).slice(0, 3),
      commission: clean(String((sp && sp.commission) || ''), 400)
    }));
    return { title: line(p.title, 120), concept: clean(String(p.concept || ''), 1200), spaces };
  }
  app.post('/api/hospitality/proposals', async (req, res) => {
    try {
      const today = new Date().toISOString().slice(0, 10);
      if (shareDay !== today) { shareDay = today; shareUse.clear(); }
      const ip = String(req.ip || ''), used = shareUse.get(ip) || 0;
      if (used >= SHARE_PER_IP_DAY) return res.status(429).json({ error: 'You have made several proposal pages today. Send us the proposal instead.' });
      const b = req.body || {};
      const byKey = new Map((await collection()).map(w => [w.key, w]));
      const proposal = cleanProposal(b.proposal, byKey);
      if (!proposal || !proposal.spaces.length) return res.status(400).json({ error: 'There is no proposal to share yet.' });
      const transcript = (Array.isArray(b.transcript) ? b.transcript : []).slice(-CONSULT_MAX_MESSAGES).map(m => ({ role: m && m.role === 'assistant' ? 'assistant' : 'user', content: clean(String((m && m.content) || ''), 1500) })).filter(m => m.content);
      const token = crypto.randomBytes(18).toString('base64url');
      shareUse.set(ip, used + 1);
      await pool.query(`INSERT INTO hospitality_proposals (token, business, proposal, brief, transcript) VALUES ($1, $2, $3, $4, $5)`,
        [token, line(b.business, 120) || null, JSON.stringify(proposal), JSON.stringify(cleanBrief(b.brief)), JSON.stringify(transcript)]);
      res.json({ token, url: `${siteUrl || ''}/proposal/${token}` });
    } catch (err) { console.error('share proposal error:', err); res.status(500).json({ error: 'The page could not be made just now.' }); }
  });
  app.get('/api/hospitality/proposals/:token', async (req, res) => {
    try {
      const t = String(req.params.token || '');
      if (!/^[A-Za-z0-9_-]{16,40}$/.test(t)) return res.status(404).json({ error: 'Not found.' });
      const r = (await pool.query(`UPDATE hospitality_proposals SET views = views + 1, last_viewed_at = NOW() WHERE token = $1 RETURNING *`, [t])).rows[0];
      if (!r) return res.status(404).json({ error: 'This proposal could not be found.' });
      const all = await collection({ withHidden: true }), byKey = new Map(all.map(w => [w.key, w]));
      const p = r.proposal;
      res.setHeader('Cache-Control', 'no-store');
      res.json({ business: r.business, createdAt: r.created_at, title: p.title, concept: p.concept, brief: r.brief,
        spaces: p.spaces.map(sp => ({ ...sp, picks: sp.picks.map(pk => { const w = byKey.get(pk.key); return w ? { why: pk.why, title: w.title, artist: w.artist, medium: w.medium, tierName: w.tierName, image: w.image, size: w.size, ready: w.ready, colours: w.colours } : null; }).filter(Boolean) })) });
    } catch (err) { console.error('proposal page error:', err); res.status(500).json({ error: 'Something went wrong.' }); }
  });
  // "Was this helpful?" Body: { helpful, note, token }
  app.post('/api/hospitality/feedback', async (req, res) => {
    try {
      const b = req.body || {};
      const token = /^[A-Za-z0-9_-]{16,40}$/.test(String(b.token || '')) ? b.token : null;
      const fid = Number.isInteger(Number(b.id)) && Number(b.id) > 0 ? Number(b.id) : null;
      let id = fid;
      // One answer per consultation: a later note or change of mind updates the same row.
      const upd = fid ? (await pool.query(`UPDATE hospitality_feedback SET helpful = $2, note = COALESCE($3, note), token = COALESCE($4, token) WHERE id = $1 AND created_at > NOW() - INTERVAL '1 day' RETURNING id`,
        [fid, typeof b.helpful === 'boolean' ? b.helpful : null, clean(String(b.note || ''), 600) || null, token])).rows : [];
      if (!upd.length) id = (await pool.query(`INSERT INTO hospitality_feedback (helpful, note, token) VALUES ($1, $2, $3) RETURNING id`, [typeof b.helpful === 'boolean' ? b.helpful : null, clean(String(b.note || ''), 600) || null, token])).rows[0].id;
      if (token) await pool.query(`UPDATE hospitality_proposals SET helpful = $2, feedback = COALESCE($3, feedback) WHERE token = $1`, [token, typeof b.helpful === 'boolean' ? b.helpful : null, clean(String(b.note || ''), 600) || null]);
      res.json({ ok: true, id });
    } catch (err) { console.error('feedback error:', err); res.status(500).json({ error: 'Something went wrong.' }); }
  });

  // ---------- UAH ----------
  async function requireAdmin(req, res) {
    const user = await getSessionUser(req);
    if (!user) { res.status(401).json({ error: 'Please log in first.' }); return null; }
    if (!user.is_admin) { res.status(403).json({ error: 'Only UAH can do that.' }); return null; }
    return user;
  }
  app.get('/api/admin/hospitality', async (req, res) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      const all = await collection({ withHidden: true });
      const enquiries = (await pool.query(`SELECT * FROM hospitality_enquiries ORDER BY (handled_at IS NULL) DESC, created_at DESC LIMIT 100`)).rows;
      const byKey = new Map(all.map(w => [w.key, w]));
      res.json({
        works: all.map(({ artistKey, ...w }) => w),
        sync: { configured: !!wpConfig(), ...lastSync },
        waiting: (await pool.query(`SELECT wp_id, data FROM hospitality_shop_works WHERE active AND held ORDER BY first_seen DESC LIMIT 60`)).rows
          .map(r => ({ wpId: r.wp_id, title: r.data.title, artist: r.data.artist, thumb: r.data.image || null })),
        founding: { places: foundingPlaces() },
        enquiries: enquiries.map(q => ({ id: q.id, name: q.name, business: q.business, email: q.email, phone: q.phone, location: q.location, spaces: q.spaces,
          timing: q.timing, message: q.message, founding: q.founding, foundingConfirmed: q.founding_confirmed, at: q.created_at, handled: !!q.handled_at,
          route: q.route || null, concept: q.consultation ? { title: q.consultation.title, text: q.consultation.concept, messages: (q.consultation.transcript || []).length } : null,
          brief: (q.brief || []).map(sp => ({ name: sp.name || sp.type, format: sp.format || 'any', copies: sp.copies || 1, picks: (sp.picks || []).map(k => byKey.get(k)).filter(Boolean).map(w => w.title) })),
          shortlist: (q.shortlist || []).map(k => byKey.get(k)).filter(Boolean).map(w => ({ key: w.key, title: w.title, artist: w.artist, thumb: w.image.thumb })) })),
        pageUrl: `${siteUrl || ''}/hospitality`
      });
    } catch (err) { console.error('admin hospitality error:', err); res.status(500).json({ error: 'Something went wrong.' }); }
  });
  // Consultations people chose to keep (proposal pages and sent enquiries), and what they thought of it.
  app.get('/api/admin/hospitality/consultations', async (req, res) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      const pages = (await pool.query(`SELECT * FROM hospitality_proposals ORDER BY created_at DESC LIMIT 60`)).rows;
      const sent = (await pool.query(`SELECT id, business, created_at, consultation FROM hospitality_enquiries WHERE consultation IS NOT NULL ORDER BY created_at DESC LIMIT 60`)).rows;
      const fb = (await pool.query(`SELECT COUNT(*) FILTER (WHERE helpful)::int AS yes, COUNT(*) FILTER (WHERE helpful = false)::int AS no FROM hospitality_feedback`)).rows[0];
      const notes = (await pool.query(`SELECT helpful, note, created_at FROM hospitality_feedback WHERE note IS NOT NULL ORDER BY created_at DESC LIMIT 30`)).rows;
      res.json({
        feedback: { yes: fb.yes, no: fb.no, notes: notes.map(n => ({ helpful: n.helpful, note: n.note, at: n.created_at })) },
        items: [
          ...pages.map(r => ({ kind: 'page', id: r.token, business: r.business, at: r.created_at, title: r.proposal.title, views: r.views, helpful: r.helpful, feedback: r.feedback, brief: r.brief, transcript: r.transcript || [], link: `/proposal/${r.token}` })),
          ...sent.map(r => ({ kind: 'enquiry', id: String(r.id), business: r.business, at: r.created_at, title: r.consultation.title, brief: r.consultation.brief || null, transcript: (r.consultation.transcript || []).map(m => ({ role: m.who === 'Curator' ? 'assistant' : 'user', content: m.text })), link: r.consultation.link || null }))
        ].sort((a, b) => new Date(b.at) - new Date(a.at))
      });
    } catch (err) { console.error('admin consultations error:', err); res.status(500).json({ error: 'Something went wrong.' }); }
  });
  app.post('/api/admin/hospitality/sync', async (req, res) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      res.json({ sync: { configured: !!wpConfig(), ...(await syncFromWordPress()) } });
    } catch (err) { console.error('admin sync error:', err); res.status(500).json({ error: 'Something went wrong.' }); }
  });
  // Let a waiting WordPress work into the collection (an artist UAH has invited), or send it back to waiting. Body: { wpId, letIn }
  app.post('/api/admin/hospitality/wp-work', async (req, res) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      const id = idParam(req.body && req.body.wpId);
      if (!id) return res.status(400).json({ error: 'Which work?' });
      const q = await pool.query(`UPDATE hospitality_shop_works SET held = $2 WHERE wp_id = $1`, [id, !(req.body && req.body.letIn)]);
      if (!q.rowCount) return res.status(404).json({ error: 'Not found.' });
      cache = null;
      res.json({ ok: true });
    } catch (err) { console.error('admin wp work error:', err); res.status(500).json({ error: 'Something went wrong.' }); }
  });
  // Body: { key, featured?, hidden? }
  app.post('/api/admin/hospitality/showcase', async (req, res) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      const b = req.body || {};
      if (!/^(app|wp):\d+$/.test(String(b.key || ''))) return res.status(400).json({ error: 'Which piece?' });
      await pool.query(`INSERT INTO hospitality_showcase (key, featured, hidden) VALUES ($1, $2, $3)
        ON CONFLICT (key) DO UPDATE SET featured = COALESCE($4, hospitality_showcase.featured), hidden = COALESCE($5, hospitality_showcase.hidden)`,
        [b.key, !!b.featured, !!b.hidden, typeof b.featured === 'boolean' ? b.featured : null, typeof b.hidden === 'boolean' ? b.hidden : null]);
      cache = null;
      res.json({ ok: true });
    } catch (err) { console.error('admin showcase error:', err); res.status(500).json({ error: 'Something went wrong.' }); }
  });
  // Body: { handled } and/or { foundingConfirmed }
  app.post('/api/admin/hospitality/enquiry/:id', async (req, res) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      const id = idParam(req.params.id); if (!id) return res.status(404).json({ error: 'Not found.' });
      const b = req.body || {};
      if (typeof b.handled === 'boolean') await pool.query(`UPDATE hospitality_enquiries SET handled_at = CASE WHEN $2 THEN COALESCE(handled_at, NOW()) ELSE NULL END WHERE id = $1`, [id, b.handled]);
      if (typeof b.foundingConfirmed === 'boolean') await pool.query(`UPDATE hospitality_enquiries SET founding_confirmed = $2, handled_at = COALESCE(handled_at, NOW()) WHERE id = $1`, [id, b.foundingConfirmed]);
      cache = null;
      res.json({ ok: true });
    } catch (err) { console.error('admin enquiry error:', err); res.status(500).json({ error: 'Something went wrong.' }); }
  });

  return { schema, syncFromWordPress, collection, clearCache: () => { cache = null; } };
}

module.exports = { registerHospitality, normaliseWpWork, wpConfig };
