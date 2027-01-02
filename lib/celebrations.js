// Celebration galleries: private online exhibitions made for one person.
// A customer chooses a size (level) and a shape, pays, adds up to five pictures a room, writes the
// dedication and a door code, and submits. UAH checks and finishes it, then opens it. The recipient
// visits /celebration/<id>, enters the code at the door, and walks the rooms.
//
// Privacy: pictures live in private storage under celebrations/<id>/ and are served only with a
// per-gallery token handed out after the right code. Originals are kept for prints; only the owner
// and UAH can reach them.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const SH = require('../public/exhibition/shapes.js');

let sharp = null;
try { sharp = require('sharp'); } catch (e) { sharp = null; }

const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clean = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, n);
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const J = (v) => JSON.stringify(v);
const newSlug = () => crypto.randomBytes(8).toString('base64url').replace(/[-_]/g, '').slice(0, 10).toLowerCase() + crypto.randomBytes(2).toString('hex');
const EDITABLE = ['draft', 'paid', 'submitted'];
// what the maker can still change: anything being built, and a private Build it gallery while it's open
// (public galleries stay as UAH checked them)
const changeable = (r) => !!r && (['draft', 'paid'].indexOf(r.status) >= 0 || (r.status === 'live' && !r.free && r.visibility !== 'public' && SH.tierOf(r) === 'plus'));
const STATUS_WORDS = { draft: 'Building', paid: 'Building (paid)', submitted: 'With UAH for finishing', live: 'Open', closed: 'Closed' };

// Walls: each room has walls set by its shape; each wall holds one, two or three pictures.
// room.walls = [{ layout: 1 | 2 | 3, slots: [key | null, ...] }]; room.pieces keeps the pictures, in walk order.
function arrange(content, shape, n) {
  (content.rooms || []).forEach((room, ri) => {
    const nw = SH.wallsFor(shape, n, ri);
    let walls = (Array.isArray(room.walls) ? room.walls : []).slice(0, nw);
    while (walls.length < nw) walls.push({ layout: 1, slots: [null] });
    walls = walls.map(w => {
      const L = w && [1, 2, 3].indexOf(w.layout) >= 0 ? w.layout : 1;
      if (w && w.film && w.film.embed) return { layout: L, slots: [], film: w.film };   // a wall that plays a film holds no pictures
      const sl = ((w && w.slots) || []).slice(0, L); while (sl.length < L) sl.push(null); return { layout: L, slots: sl };
    });
    const pieces = room.pieces || [], keys = new Set(pieces.map(p => p.key)), seen = new Set();
    walls.forEach(w => { w.slots = w.slots.map(k => (k && keys.has(k) && !seen.has(k)) ? (seen.add(k), k) : null); });
    // hang anything not yet on a wall: the first empty space, or turn a one-picture wall into three
    pieces.forEach(p => {
      if (seen.has(p.key)) return;
      let w = walls.find(x => x.slots.indexOf(null) >= 0);
      if (!w) { w = walls.find(x => !x.film && x.layout < 3); if (w) { w.layout++; w.slots.push(null); } }
      if (w) { w.slots[w.slots.indexOf(null)] = p.key; seen.add(p.key); }
    });
    room.walls = walls;
    // keep the pictures in the order they are walked past
    const order = walls.flatMap(w => w.slots.filter(Boolean));
    room.pieces = order.map(k => pieces.find(p => p.key === k)).concat(pieces.filter(p => !seen.has(p.key)));
  });
  return content;
}
// a picture's longest side as it came in; under SHARP_PX it may look soft on a big screen or in a print
const SHARP_PX = 1200;
const pxOf = (p) => p.px || Math.max(p.w || 0, p.h || 0);
// the look of the rooms: Art House for everyone; Period (stored as 'masters') and Contemporary come with paid galleries
const SKINS = { arthouse: ['house'], masters: ['blue', 'red', 'green'], contemporary: ['day'] };
const mountOk = (m) => m && SH.MOUNTS.colours[m.colour] ? { colour: m.colour, width: SH.MOUNTS.widths[m.width] ? m.width : 'standard' } : null;
const mountOf = (r) => { const m = mountOk((r.content || {}).mount); if (m && r.free) m.width = 'standard'; return m; };
const lookOf = (r) => { const l = (r.content || {}).look || {}, skin = SKINS[l.skin] && !(r.free && l.skin !== 'arthouse') ? l.skin : 'arthouse'; return { skin, tone: SKINS[skin].indexOf(l.tone) >= 0 ? l.tone : SKINS[skin][0], light: l.light === 'evening' ? 'evening' : 'day' }; };
const capacityOf = (room) => (room.walls || []).reduce((t, w) => t + (w.film ? 0 : (w.layout || 1)), 0);
const mostOf = (room) => (room.walls || []).filter(w => !w.film).length * SH.PER_WALL;
const hasMedia = (content) => ((content || {}).rooms || []).some(room => (room.walls || []).some(w => w.film) || (room.pieces || []).some(p => p.sound));

// A film wall plays a film the customer has put on YouTube, Vimeo or Rumble. We keep only the link.
async function filmFrom(raw) {
  let u; try { u = new URL(String(raw || '').trim()); } catch (e) { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.replace(/^(www\.|m\.)/, ''), parts = u.pathname.split('/').filter(Boolean);
  let m;
  if (host === 'youtu.be' || host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const id = host === 'youtu.be' ? parts[0] : (parts[0] === 'watch' || !parts.length) ? u.searchParams.get('v') : ['shorts', 'embed', 'live', 'v'].indexOf(parts[0]) >= 0 ? parts[1] : null;
    if (!id || !/^[\w-]{11}$/.test(id)) return null;
    return { src: 'youtube', id, embed: 'https://www.youtube-nocookie.com/embed/' + id + '?rel=0&playsinline=1', link: 'https://www.youtube.com/watch?v=' + id };
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const nums = parts.filter(x => /^\d{5,12}$/.test(x)), id = nums[0]; if (!id) return null;
    const after = parts[parts.indexOf(id) + 1], h = u.searchParams.get('h') || (after && /^[a-f0-9]{6,20}$/.test(after) ? after : '');
    return { src: 'vimeo', id, embed: 'https://player.vimeo.com/video/' + id + '?dnt=1' + (h ? '&h=' + h : ''), link: 'https://vimeo.com/' + id + (h ? '/' + h : '') };
  }
  if (host === 'rumble.com') {
    if (parts[0] === 'embed' && /^v[\w]{3,14}$/.test(parts[1] || '')) return { src: 'rumble', id: parts[1], embed: 'https://rumble.com/embed/' + parts[1] + '/', link: 'https://rumble.com/embed/' + parts[1] + '/' };
    // a Rumble page address: ask Rumble for its player address
    if (!/^v[\w]+-[\w-]+\.html$/.test(parts[0] || '')) return null;
    try {
      const r = await fetch('https://rumble.com/api/Media/oembed.json?url=' + encodeURIComponent('https://rumble.com/' + parts[0]), { signal: AbortSignal.timeout(6000) });
      const j = r.ok ? await r.json() : null, mm = j && /rumble\.com\/embed\/(v[\w]{3,14})/.exec(j.html || '');
      if (mm) return { src: 'rumble', id: mm[1], embed: 'https://rumble.com/embed/' + mm[1] + '/', link: 'https://rumble.com/' + parts[0] };
    } catch (e) {}
    return { error: 'Rumble didn\u2019t give us a player for that film. On Rumble, tap Share, then Embed, and paste the link from there.' };
  }
  return null;
}
const SOUND_TYPES = ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/x-m4a', 'audio/m4a', 'audio/aac', 'audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/x-wav', 'audio/wave'];
// sound files are sent in parts when asked (Safari won't play them otherwise)
function sendMedia(req, res, obj) {
  const buf = obj.buffer, len = buf.length, m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
  res.setHeader('Content-Type', obj.contentType || 'audio/mpeg'); res.setHeader('Accept-Ranges', 'bytes'); res.setHeader('Cache-Control', 'private, max-age=86400'); res.setHeader('X-Content-Type-Options', 'nosniff');
  if (m && (m[1] || m[2])) {
    let a = m[1] ? parseInt(m[1], 10) : len - parseInt(m[2], 10), b = m[1] && m[2] ? parseInt(m[2], 10) : len - 1;
    a = Math.max(0, a); b = Math.min(len - 1, b);
    if (a > b) { res.statusCode = 416; res.setHeader('Content-Range', 'bytes */' + len); return res.end(); }
    res.statusCode = 206; res.setHeader('Content-Range', 'bytes ' + a + '-' + b + '/' + len); res.setHeader('Content-Length', b - a + 1);
    return res.end(buf.subarray(a, b + 1));
  }
  res.setHeader('Content-Length', len); res.end(buf);
}

function registerCelebrations(app, { pool, express, getSessionUser, storage, stripeClient, sendEmail, notifyAdmin, siteUrl, galleriesUrl, isGalleriesHost, hasActivePlan }) {
  const canSell = (u) => !!(u && (u.is_admin || (hasActivePlan && hasActivePlan(u))));
  const site = () => siteUrl || '';
  // links for customers and their guests use the galleries' own address, once it is set up
  const gsite = () => galleriesUrl || siteUrl || '';
  const here = (req) => (isGalleriesHost && isGalleriesHost(req) && galleriesUrl) ? galleriesUrl : site();

  async function schema() {
    await pool.query(`CREATE TABLE IF NOT EXISTS celebrations (
      id SERIAL PRIMARY KEY,
      slug TEXT UNIQUE NOT NULL,
      user_id INTEGER,
      status TEXT NOT NULL DEFAULT 'draft',
      level TEXT NOT NULL,
      shape TEXT NOT NULL,
      rooms INTEGER NOT NULL,
      title TEXT, recipient TEXT, dedication TEXT, note TEXT, door_code TEXT, from_name TEXT,
      img_secret TEXT NOT NULL,
      content JSONB NOT NULL DEFAULT '{}'::jsonb,
      price_pence INTEGER NOT NULL DEFAULT 0,
      stripe_session_id TEXT,
      comp BOOLEAN NOT NULL DEFAULT false,
      paid_at TIMESTAMPTZ, submitted_at TIMESTAMPTZ, published_at TIMESTAMPTZ, expires_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW()
    )`);
    await pool.query(`CREATE INDEX IF NOT EXISTS celebrations_user ON celebrations (user_id)`);
    await pool.query(`ALTER TABLE celebrations ADD COLUMN IF NOT EXISTS package TEXT`);
    await pool.query(`ALTER TABLE celebrations ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'picture'`);
    await pool.query(`ALTER TABLE celebrations ADD COLUMN IF NOT EXISTS opens_at TIMESTAMPTZ`);
    await pool.query(`ALTER TABLE celebrations ADD COLUMN IF NOT EXISTS invite_token TEXT`);
    await pool.query(`ALTER TABLE celebrations ADD COLUMN IF NOT EXISTS free BOOLEAN NOT NULL DEFAULT false`);
    // private galleries open with a door code; public ones are open to everyone, checked by UAH first, and can sell
    await pool.query(`ALTER TABLE celebrations ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'private'`);
    await pool.query(`ALTER TABLE celebrations ADD COLUMN IF NOT EXISTS pick BOOLEAN NOT NULL DEFAULT false`);
    await pool.query(`CREATE TABLE IF NOT EXISTS celebration_visits (celebration_id INTEGER NOT NULL, day DATE NOT NULL, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (celebration_id, day))`);
    await pool.query(`CREATE TABLE IF NOT EXISTS celebration_requests (
      id SERIAL PRIMARY KEY, celebration_id INTEGER NOT NULL, piece_key TEXT NOT NULL, kind TEXT, size TEXT, paper TEXT, frame TEXT,
      name TEXT, email TEXT, note TEXT, created_at TIMESTAMPTZ DEFAULT NOW())`);
    await pool.query(`CREATE TABLE IF NOT EXISTS celebration_book (
      id SERIAL PRIMARY KEY, celebration_id INTEGER NOT NULL, visitor TEXT, name TEXT NOT NULL, message TEXT NOT NULL, favourite TEXT,
      hidden BOOLEAN NOT NULL DEFAULT false, created_at TIMESTAMPTZ DEFAULT NOW())`);
    await pool.query(`CREATE INDEX IF NOT EXISTS celebration_book_g ON celebration_book (celebration_id, created_at)`);
    await pool.query(`CREATE TABLE IF NOT EXISTS celebration_hearts (
      celebration_id INTEGER NOT NULL, piece_key TEXT NOT NULL, visitor TEXT NOT NULL, name TEXT, created_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (celebration_id, piece_key, visitor))`);
  }

  const view = (r, full) => {
    const c = arrange(r.content || { rooms: [] }, r.shape, r.rooms), rooms = c.rooms || [];
    const pics = rooms.reduce((n, x) => n + (x.pieces || []).length, 0);
    const out = { kind: r.kind || 'picture', kindName: (SH.KINDS[r.kind] || SH.KINDS.picture).name, opens_at: r.opens_at || null, id: r.id, slug: r.slug, status: r.status, statusText: STATUS_WORDS[r.status] || r.status, level: r.level, levelName: (SH.LEVELS[r.level] || {}).name, shape: r.shape, shapeName: (SH.SHAPES[r.shape] || {}).name,
      rooms: r.rooms, pictures: pics, small: ((r.content || {}).rooms || []).reduce((t, x) => t + (x.pieces || []).filter(p => pxOf(p) < SHARP_PX).length, 0), package: r.package || null, packageName: r.package && SH.PACKAGES[r.package] ? SH.PACKAGES[r.package].name : null, title: r.title, recipient: r.recipient, price_pence: r.price_pence, comp: r.comp,
      free: !!r.free, visibility: r.visibility || 'private', pick: !!r.pick, extendPence: SH.FREE.extendPence, created_at: r.created_at, paid_at: r.paid_at, submitted_at: r.submitted_at, published_at: r.published_at, expires_at: r.expires_at,
      link: r.status === 'live' ? gsite() + '/celebration/' + r.slug : null, look: lookOf(r) };
    if (full) Object.assign(out, { dedication: r.dedication, note: r.note, door_code: r.door_code, from_name: r.from_name, cards: ((r.content || {}).cards || []).map(c => ({ to: c.to, name: c.name, design: c.design, at: c.at })), perWall: SH.PER_WALL,
      invite: r.invite_token && changeable(r) ? gsite() + '/celebration-invite/' + r.invite_token : null,
      tray: (c.tray || []).map(p => ({ key: p.key, title: p.title || '', by: p.by || '', small: pxOf(p) < SHARP_PX, w: p.w, h: p.h, thumb: '/api/celebrations/' + r.id + '/pic/' + p.key + '-w' })), cover: c.cover || null, share: c.share !== false, invitation: inviteOf(r),
      editable: changeable(r), growing: r.status === 'live' && changeable(r),
      roomList: rooms.map((x, i) => ({ name: x.name, capacity: capacityOf(x), most: mostOf(x), walls: (x.walls || []).map(w => ({ layout: w.layout, slots: w.slots, film: w.film ? { src: w.film.src, link: w.film.link } : null })), pieces: (x.pieces || []).map(p => ({ key: p.key, title: p.title || '', caption: p.caption || '', sound: !!p.sound, sale: p.sale || null, small: pxOf(p) < SHARP_PX, w: p.w, h: p.h, thumb: '/api/celebrations/' + r.id + '/pic/' + p.key + '-w' })) })),
 });
    return out;
  };

  async function me(req, res) {
    const u = await getSessionUser(req);
    if (!u) { res.status(401).json({ error: 'Please log in first.' }); return null; }
    return u;
  }
  async function mine(req, res, id) {
    const u = await me(req, res); if (!u) return null;
    const r = (await pool.query(`SELECT * FROM celebrations WHERE id = $1`, [parseInt(id, 10) || 0])).rows[0];
    if (!r || (r.user_id !== u.id && !u.is_admin)) { res.status(404).json({ error: 'Not found' }); return null; }
    return { u, r };
  }

  // --- choosing and paying
  app.get('/api/celebrations/options', (req, res) => {
    res.json({ packages: Object.fromEntries(Object.entries(SH.PACKAGES).filter(([k]) => SH.packageOpen(k))), levels: SH.LEVELS, shapes: Object.fromEntries(Object.entries(SH.SHAPES).map(([k, s]) => [k, { name: s.name, kind: s.kind, line: s.line, sizes: s.sizes, names: s.names }])), perRoom: SH.PER_ROOM });
  });

  app.get('/api/celebrations/mine', async (req, res) => {
    const u = await me(req, res); if (!u) return;
    const r = await pool.query(`SELECT * FROM celebrations WHERE user_id = $1 ORDER BY created_at DESC`, [u.id]);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ galleries: r.rows.map(x => view(x, false)) });
  });

  app.post('/api/celebrations', express.json(), async (req, res) => {
    try {
      const u = await me(req, res); if (!u) return;
      const b = req.body || {};
      let shape = String(b.shape || ''), level = String(b.level || ''), pkg = null;
      if (b.package) {
        pkg = String(b.package);
        if (!SH.packageOpen(pkg)) return res.status(400).json({ error: 'That offer has ended. The usual sizes and prices are still here.' });
        shape = SH.PACKAGES[pkg].shape; level = SH.levelFor(SH.PACKAGES[pkg].rooms);
      }
      const free = !pkg && (b.free === true || b.kind === 'free');
      if (free) {
        level = SH.levelFor(SH.FREE.rooms);
        if (SH.FREE.notShapes.indexOf(shape) >= 0) return res.status(400).json({ error: 'That shape comes with its own offer, so it isn\u2019t one of the free galleries.' });
        const nf = await pool.query(`SELECT COUNT(*)::int AS n FROM celebrations WHERE user_id = $1 AND free AND (status = 'draft' OR (status = 'live' AND (expires_at IS NULL OR expires_at > NOW())))`, [u.id]);
        if (nf.rows[0].n >= 3) return res.status(429).json({ error: 'You have three free galleries already. Let one finish, or make a paid one.' });
      }
      const L = SH.LEVELS[level], S = SH.SHAPES[shape];
      if (!L || !S || S.sizes.indexOf(L.rooms) < 0) return res.status(400).json({ error: 'That shape doesn\u2019t come in that size.' });
      const open = await pool.query(`SELECT COUNT(*)::int AS n FROM celebrations WHERE user_id = $1 AND status = 'draft'`, [u.id]);
      if (open.rows[0].n >= 5) return res.status(429).json({ error: 'You have five galleries on the go already. Finish or remove one first.' });
      const comp = !!b.comp && !!u.is_admin;   // UAH can make one without payment (a gift of its own)
      const names = (S.names[L.rooms] || []).slice(0, L.rooms);
      const content = arrange({ rooms: names.map(n => ({ name: n, pieces: [] })) }, shape, L.rooms);
      // Every gallery starts free to build. Payment comes when it is sent to UAH (UAH's own are free).
      const kind = free ? 'picture' : pkg || b.kind === 'multimedia' || L.rooms > 3 ? 'multimedia' : 'picture';
      const price = SH.priceFor({ free, comp, package: pkg, level, kind });
      const r = (await pool.query(`INSERT INTO celebrations (slug, user_id, status, level, shape, rooms, img_secret, content, price_pence, comp, paid_at, title, package, kind, free)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
        [newSlug(), u.id, comp ? 'paid' : 'draft', level, shape, L.rooms, crypto.randomBytes(24).toString('hex'), J(content), price, comp, comp ? new Date() : null, clean(b.title, 80) || null, pkg, kind, free && !comp])).rows[0];
      if (b.visibility === 'public' && !pkg) { r.visibility = 'public'; await pool.query(`UPDATE celebrations SET visibility = 'public' WHERE id = $1`, [r.id]); }
      res.json({ gallery: view(r, true) });
    } catch (e) { console.error('celebration create', e); res.status(500).json({ error: 'Something went wrong.' }); }
  });

  app.post('/api/celebrations/:id/checkout', express.json(), async (req, res) => {
    try {
      const x = await mine(req, res, req.params.id); if (!x) return;
      const r = x.r;
      if (r.status !== 'draft') return res.status(400).json({ error: 'This gallery is already paid for.' });
      if (r.free) return res.status(400).json({ error: 'This is a free gallery: open it from the app when it\u2019s ready.' });
      const missing = notReady(r); if (missing) return res.status(400).json({ error: missing });
      if (!stripeClient) return res.status(503).json({ error: 'Payments aren\u2019t set up yet.' });
      const L = SH.LEVELS[r.level], S = SH.SHAPES[r.shape], T = SH.TIERS[SH.tierOf(r)];
      const now = SH.priceFor(r); if (now !== r.price_pence) { r.price_pence = now; await pool.query(`UPDATE celebrations SET price_pence = $2 WHERE id = $1`, [r.id, now]); }
      const back = here(req) + '/app/#/celebrate/' + r.id;
      const session = await stripeClient.checkout.sessions.create({
        mode: 'payment',
        line_items: [{ price_data: { currency: 'gbp', unit_amount: r.price_pence, product_data: { name: (r.package && SH.PACKAGES[r.package] ? SH.PACKAGES[r.package].name + ' gallery' : T.name + ' gallery') + ', ' + T.online.toLowerCase(), description: S.name + '. Up to ' + (L.rooms * SH.PER_ROOM) + ' pictures, built and hosted by Ulverston Art House for ' + L.months + ' months.' } }, quantity: 1 }],
        customer_email: x.u.email || undefined,
        success_url: back + '?paid=1', cancel_url: back + '?cancelled=1',
        metadata: { celebrationId: String(r.id) }
      });
      await pool.query(`UPDATE celebrations SET stripe_session_id = $2, updated_at = NOW() WHERE id = $1`, [r.id, session.id]);
      res.json({ url: session.url });
    } catch (e) { console.error('celebration checkout', e); res.status(500).json({ error: 'Could not start the payment. Please try again.' }); }
  });

  // move a gallery to a tier: Keep it (a year, every look) or Grow it (as many rooms as its shape allows,
  // sound and film). An open gallery's time starts again from today at the new tier's length.
  async function setTier(r, to) {
    const c = r.content || { rooms: [] };
    let level = r.level, kind = 'picture', n = SH.LEVELS[r.level].rooms;
    if (to === 'plus') {
      kind = 'multimedia'; n = Math.max.apply(null, SH.sizesFor(r.shape)); level = SH.levelFor(n);
      const names = (SH.SHAPES[r.shape].names || {})[n] || [];
      while (c.rooms.length < n) c.rooms.push({ name: names[c.rooms.length] || 'Room ' + (c.rooms.length + 1), pieces: [] });
      arrange(c, r.shape, n);
    }
    const price = to === 'free' ? 0 : SH.TIERS[to].pence, months = SH.TIERS[to].months, days = SH.TIERS[to].days || 0;
    const upd = await pool.query(`UPDATE celebrations SET free = $2, kind = $3, level = $4, rooms = $5, price_pence = CASE WHEN comp THEN 0 ELSE $6 END, content = $7,
      expires_at = CASE WHEN status = 'live' AND NOT (visibility = 'public' AND expires_at IS NULL) THEN NOW() + make_interval(months => $8, days => $9) ELSE expires_at END, updated_at = NOW() WHERE id = $1 RETURNING *`,
      [r.id, to === 'free', kind, level, n, price, J(c), months, days]);
    return upd.rows[0];
  }

  // choose a tier while building (paid when it opens), or move an open gallery up (paid now, the difference)
  app.post('/api/celebrations/:id/tier', express.json({ limit: '1kb' }), async (req, res) => {
    try {
      const x = await mine(req, res, req.params.id); if (!x) return;
      const r = x.r, to = String((req.body || {}).to || '');
      if (!SH.TIERS[to]) return res.status(400).json({ error: 'Choose Pop-up, Permanent or Build it.' });
      if (r.package) return res.status(400).json({ error: 'This gallery is an offer, so its size is set.' });
      if (r.status === 'draft') {
        if (to === 'free') {
          if (SH.LEVELS[r.level].rooms !== SH.FREE.rooms || SH.sizesFor(r.shape).indexOf(SH.FREE.rooms) < 0) return res.status(400).json({ error: 'The Pop-up is three rooms, and this gallery is bigger.' });
          const n = (await pool.query(`SELECT COUNT(*)::int AS n FROM celebrations WHERE user_id = $1 AND free AND status <> 'closed' AND id <> $2`, [r.user_id, r.id])).rows[0].n;
          if (n >= 3 && !x.u.is_admin) return res.status(400).json({ error: 'You already have three free galleries.' });
        } else if (to === 'celebration' && SH.LEVELS[r.level].rooms > 3) return res.status(400).json({ error: 'Permanent is three rooms, and this gallery is bigger: choose Build it instead.' });
        return res.json({ gallery: view(await setTier(r, to), true) });
      }
      if (r.status !== 'live') return res.status(400).json({ error: 'This gallery can\u2019t change now.' });
      const pence = SH.upgradePence(r, to);
      if (pence === null) return res.status(400).json({ error: 'This gallery is already ' + SH.TIERS[SH.tierOf(r)].name + '.' });
      if (pence === 0 || x.u.is_admin) return res.json({ gallery: view(await setTier(r, to), true) });
      if (!stripeClient) return res.status(503).json({ error: 'Payments aren\u2019t set up yet.' });
      const back = here(req) + '/app/#/celebrate/' + r.id, T = SH.TIERS[to];
      const session = await stripeClient.checkout.sessions.create({
        mode: 'payment',
        line_items: [{ price_data: { currency: 'gbp', unit_amount: pence, product_data: { name: T.name + ': ' + T.online.toLowerCase(), description: to === 'plus' ? 'Up to five rooms, sound clips and film walls, for the gallery for ' + (r.recipient || r.title || 'your gallery') : 'Every look, for the gallery for ' + (r.recipient || r.title || 'your gallery') } }, quantity: 1 }],
        customer_email: x.u.email || undefined,
        success_url: back + '?grown=1', cancel_url: back + '?cancelled=1',
        metadata: { celebrationUpgrade: String(r.id), to }
      });
      res.json({ url: session.url });
    } catch (e) { console.error('celebration tier', e); res.status(500).json({ error: 'Something went wrong. Please try again.' }); }
  });

  async function onPaid(session) {
    if (session.metadata && session.metadata.celebrationSale) return onSold(session);
    const up = parseInt(session.metadata && session.metadata.celebrationUpgrade, 10);
    if (up) {
      const r = (await pool.query(`SELECT * FROM celebrations WHERE id = $1`, [up])).rows[0], to = session.metadata.to;
      if (!r || !SH.TIERS[to] || SH.upgradePence(r, to) === null) return;
      const g = await setTier(r, to);
      notifyAdmin('Celebration gallery moved up: #' + g.id, `<p>The gallery for ${esc(g.recipient || g.title)} is now ${esc(SH.TIERS[to].name)}, open until ${esc(new Date(g.expires_at).toLocaleDateString('en-GB'))}.</p>`);
      return;
    }
    const ext = parseInt(session.metadata && session.metadata.celebrationExtend, 10);
    if (ext) {
      // another year online, from today or from when it was due to close, whichever is later
      const r = (await pool.query(`UPDATE celebrations SET expires_at = GREATEST(COALESCE(expires_at, NOW()), NOW()) + INTERVAL '12 months', content = (content - 'reminded') || '{"extended": true}'::jsonb, updated_at = NOW() WHERE id = $1 RETURNING *`, [ext])).rows[0];
      if (r) notifyAdmin('Celebration gallery kept open: #' + r.id, `<p>The gallery for ${esc(r.recipient)} was kept open for another year (${r.free ? 'a free gallery' : 'paid'}). It now closes on ${esc(new Date(r.expires_at).toLocaleDateString('en-GB'))}.</p>`);
      return;
    }
    const id = parseInt(session.metadata && session.metadata.celebrationId, 10); if (!id) return;
    // paying is the last step: a private gallery opens straight away; a public one comes to UAH to check
    const p = (await pool.query(`UPDATE celebrations SET status = 'paid', paid_at = COALESCE(paid_at, NOW()), updated_at = NOW() WHERE id = $1 AND status = 'draft' RETURNING *`, [id])).rows[0];
    if (!p) return;
    if (p.visibility !== 'public') return openNow(p);
    const r = (await pool.query(`UPDATE celebrations SET status = 'submitted', submitted_at = NOW(), updated_at = NOW() WHERE id = $1 RETURNING *`, [id])).rows[0];
    const owner = (await pool.query(`SELECT email FROM users WHERE id = $1`, [r.user_id]).catch(() => ({ rows: [] }))).rows[0];
    if (owner && owner.email) sendEmail(owner.email, 'Thank you: your gallery is with us', `<div style="font-family:Arial,sans-serif;max-width:560px;color:#14181F;line-height:1.5"><h1 style="font-family:Georgia,serif;font-weight:normal;color:#1B2740">Thank you</h1><p>Your gallery for ${esc(r.recipient || 'them')} is paid for and with us now. We'll check every picture, set the lighting and open the door, then email you the link to send them.</p><p style="font-size:13px;color:#4E473E">Ulverston Art House, 2–4 Brogden Street, Ulverston LA12 7AH</p></div>`).catch(() => {});
    announce(r);
  }
  // the email a maker gets when their gallery opens
  async function openedEmail(g) {
    const owner = (await pool.query(`SELECT email FROM users WHERE id = $1`, [g.user_id]).catch(() => ({ rows: [] }))).rows[0];
    if (owner && owner.email && !g.comp) sendEmail(owner.email, g.visibility === 'public' ? 'Your gallery is open' : 'Your celebration gallery is open', `<div style="font-family:Arial,sans-serif;max-width:560px;color:#14181F;line-height:1.5"><h1 style="font-family:Georgia,serif;font-weight:normal;color:#1B2740">It's open</h1>${g.visibility === 'public' ? `<p>Your public gallery, \u201c${esc(g.title || g.recipient)}\u201d, has been checked and is open to everyone. Share this link anywhere:</p><p style="font-size:18px"><a href="${esc(gsite() + '/celebration/' + g.slug)}">${esc(gsite() + '/celebration/' + g.slug)}</a></p><p>It will also appear in the Ulverston Art House showcase.</p>` : `<p>The gallery for ${esc(g.recipient)} is open. Send them this link with the door code when the moment is right:</p><p style="font-size:18px"><a href="${esc(gsite() + '/celebration/' + g.slug)}">${esc(gsite() + '/celebration/' + g.slug)}</a></p><p>The door code is the one you chose. You can see it in the app.</p>`}${g.opens_at && new Date(g.opens_at) > new Date() ? `<p>The door stays locked until ${esc(new Date(g.opens_at).toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', timeZone: 'Europe/London' }))}, as you asked.</p>` : ''}<p style="font-size:13px;color:#4E473E">Ulverston Art House, 2–4 Brogden Street, Ulverston LA12 7AH</p></div>`).catch(() => {});
  }
  // open a private paid gallery now, for its tier's time, and tell the maker (and UAH, for the record)
  async function openNow(r) {
    const upd = await pool.query(`UPDATE celebrations SET status = 'live', published_at = COALESCE(published_at, NOW()), expires_at = COALESCE(expires_at, NOW() + make_interval(months => $2, days => $3)), updated_at = NOW() WHERE id = $1 RETURNING *`, [r.id, SH.monthsFor(r), SH.daysFor(r)]);
    const g = upd.rows[0];
    await openedEmail(g);
    notifyAdmin('Celebration gallery opened: #' + g.id, `<p>The ${esc(g.package && SH.PACKAGES[g.package] ? SH.PACKAGES[g.package].name + ' offer' : SH.TIERS[SH.tierOf(g)].name)} gallery for ${esc(g.recipient)} is paid for and open (${((g.content || {}).rooms || []).reduce((n, y) => n + (y.pieces || []).length, 0)} pictures). It closes on ${esc(new Date(g.expires_at).toLocaleDateString('en-GB'))}. <a href="${esc(site() + '/app/#/celebrate/' + g.id)}">See it</a>, and close it from there if anything is wrong.</p>`);
    return g;
  }
  function notReady(r) {
    const pics = ((r.content || {}).rooms || []).reduce((n, y) => n + (y.pieces || []).length, 0), missing = [];
    if (!pics) missing.push('at least one picture');
    if (r.visibility === 'public') { if (!r.title && !r.recipient) missing.push('a title'); }
    else { if (!r.recipient) missing.push('who it is for'); if (!r.door_code) missing.push('a door code'); }
    return missing.length ? 'Before sending, please add ' + missing.join(', ') + '.' : null;
  }
  function announce(r) {
    const pics = ((r.content || {}).rooms || []).reduce((n, y) => n + (y.pieces || []).length, 0);
    notifyAdmin('Celebration gallery ready to finish: #' + r.id, `<p>The ${esc((SH.SHAPES[r.shape] || {}).name)} gallery for ${esc(r.recipient)}${r.package ? ' (' + esc((SH.PACKAGES[r.package] || {}).name || r.package) + ' package)' : ''} has ${pics} picture${pics === 1 ? '' : 's'}${r.comp ? '' : ' and is paid for'}. It's ready for you to check and open.</p><p><a href="${esc(site() + '/app/#/celebrate/' + r.id)}">Open it in the app</a></p>`).catch(() => {});
  }

  // --- selling from a public gallery: needs the UAH app subscription; sales go through UAH
  const pieceAt = (content, key) => { for (const room of (content.rooms || [])) { const p = (room.pieces || []).find(q => q.key === key); if (p) return p; } return null; };
  app.post('/api/celebrations/:id/pictures/:key/sale', express.json({ limit: '2kb' }), async (req, res) => {
    try {
      const x = await mine(req, res, req.params.id); if (!x) return;
      const r = x.r, b = req.body || {};
      if (r.visibility !== 'public') return res.status(400).json({ error: 'Only pictures in a public gallery can be for sale.' });
      if (!canSell(x.u)) return res.status(402).json({ error: 'Selling from a gallery needs Shop plus.', plan: true });
      const content = r.content || { rooms: [] }, p = pieceAt(content, String(req.params.key));
      if (!p) return res.status(404).json({ error: 'Not found' });
      if (b.pence === null || b.pence === '' || b.pence === undefined) delete p.sale;
      else {
        const pence = Math.round(Number(b.pence));
        if (!(pence >= 100 && pence <= 5000000)) return res.status(400).json({ error: 'Please give a price between \u00a31 and \u00a350,000.' });
        if (p.sale && p.sale.sold) return res.status(400).json({ error: 'That picture has sold.' });
        p.sale = { pence, note: clean(b.note, 120), sold: false };
      }
      const upd = await pool.query(`UPDATE celebrations SET content = $2, updated_at = NOW() WHERE id = $1 RETURNING *`, [r.id, J(content)]);
      res.json({ gallery: view(upd.rows[0], true) });
    } catch (e) { console.error('celebration sale', e); res.status(500).json({ error: 'Something went wrong.' }); }
  });
  app.post('/api/c/:slug/buy', express.json({ limit: '1kb' }), async (req, res) => {
    try {
      const r = (await pool.query(`SELECT * FROM celebrations WHERE slug = $1`, [String(req.params.slug)])).rows[0];
      if (!r || r.status !== 'live' || r.visibility !== 'public' || (r.expires_at && new Date(r.expires_at) < new Date())) return res.status(404).json({ error: 'Not found' });
      const key = String((req.body || {}).key || ''), p = pieceAt(r.content || {}, key);
      if (!p || !p.sale) return res.status(404).json({ error: 'That picture isn\u2019t for sale.' });
      if (p.sale.sold) return res.status(409).json({ error: 'Sorry, that picture has just sold.' });
      if (!stripeClient) return res.status(503).json({ error: 'Payments aren\u2019t set up yet.' });
      const back = here(req) + '/celebration/' + r.slug;
      const session = await stripeClient.checkout.sessions.create({
        mode: 'payment',
        line_items: [{ price_data: { currency: 'gbp', unit_amount: p.sale.pence, product_data: { name: (p.title || 'Original artwork') + (r.recipient ? ' by ' + r.recipient : ''), description: (p.sale.note || 'Sold through Ulverston Art House').slice(0, 200) } }, quantity: 1 }],
        shipping_address_collection: { allowed_countries: ['GB'] }, phone_number_collection: { enabled: true },
        success_url: back + '?bought=1', cancel_url: back,
        metadata: { celebrationSale: r.id + ':' + key }
      });
      res.json({ url: session.url });
    } catch (e) { console.error('celebration buy', e); res.status(500).json({ error: 'Could not start the payment. Please try again.' }); }
  });
  async function onSold(session) {
    const [id, key] = String(session.metadata.celebrationSale).split(':');
    const r = (await pool.query(`SELECT * FROM celebrations WHERE id = $1`, [parseInt(id, 10) || 0])).rows[0]; if (!r) return;
    const content = r.content || {}, p = pieceAt(content, key); if (!p || !p.sale) return;
    p.sale.sold = true; p.sale.soldAt = new Date().toISOString();
    await pool.query(`UPDATE celebrations SET content = $2, updated_at = NOW() WHERE id = $1`, [r.id, J(content)]);
    const c = session.customer_details || {}, sh = (session.shipping_details || session.collected_information && session.collected_information.shipping_details || {}), a = sh.address || {};
    const addr = [sh.name, a.line1, a.line2, a.city, a.postal_code].filter(Boolean).map(esc).join('<br>');
    notifyAdmin('Sold from a gallery: ' + (p.title || 'a picture'), `<p><b>${esc(p.title || 'A picture')}</b> sold for \u00a3${(p.sale.pence / 100).toFixed(2)} from the public gallery \u201c${esc(r.title || r.recipient)}\u201d (#${r.id}).</p><p>Buyer: ${esc(c.name || '')} ${esc(c.email || '')} ${esc(c.phone || '')}</p><p>Deliver to:<br>${addr || '(no address given)'}</p><p>Pay the artist their share after your usual shop commission.</p>`);
    const owner = (await pool.query(`SELECT email FROM users WHERE id = $1`, [r.user_id]).catch(() => ({ rows: [] }))).rows[0];
    if (owner && owner.email) sendEmail(owner.email, 'Sold: ' + (p.title || 'one of your pictures'), `<div style="font-family:Arial,sans-serif;max-width:560px;color:#14181F;line-height:1.5"><h1 style="font-family:Georgia,serif;font-weight:normal;color:#1B2740">It\u2019s sold</h1><p><b>${esc(p.title || 'Your picture')}</b> has sold from your gallery for \u00a3${(p.sale.pence / 100).toFixed(2)}. Ulverston Art House will be in touch about getting it to the buyer and paying you your share.</p><p style="font-size:13px;color:#4E473E">Ulverston Art House, 2\u20134 Brogden Street, Ulverston LA12 7AH</p></div>`).catch(() => {});
  }
  // the public showcase: most visited and hearted lately first, UAH's picks at the top
  app.get('/api/showcase', async (req, res) => {
    try {
      const rows = (await pool.query(`SELECT c.*,
          COALESCE((SELECT SUM(n) FROM celebration_visits v WHERE v.celebration_id = c.id AND v.day > CURRENT_DATE - 30), 0)::int AS visits,
          COALESCE((SELECT COUNT(*) FROM celebration_hearts h WHERE h.celebration_id = c.id AND h.created_at > NOW() - INTERVAL '30 days'), 0)::int AS hearts,
          COALESCE((SELECT COUNT(*) FROM celebration_book b WHERE b.celebration_id = c.id AND b.created_at > NOW() - INTERVAL '30 days' AND NOT b.hidden), 0)::int AS signed
        FROM celebrations c WHERE c.visibility = 'public' AND c.status = 'live' AND (c.expires_at IS NULL OR c.expires_at > NOW())`)).rows;
      const list = rows.map(r => {
        const content = r.content || {}, all = (content.rooms || []).flatMap(y => y.pieces || []), cover = all.find(p => p.key === content.cover) || all[0];
        return { slug: r.slug, title: r.title || '', by: r.recipient || '', pictures: all.length, forSale: all.filter(p => p.sale && !p.sale.sold).length, pick: !!r.pick,
          score: r.visits + 3 * r.hearts + 5 * r.signed, cover: cover ? '/api/c/' + r.slug + '/img/' + cover.key + '-w.webp?k=' + token(r) : null, opened: r.published_at };
      }).sort((a, b) => (b.pick - a.pick) || (b.score - a.score) || (new Date(b.opened) - new Date(a.opened)));
      res.setHeader('Cache-Control', 'public, max-age=300');
      res.json({ galleries: list.slice(0, 60).map(({ score, opened, ...g }) => g) });
    } catch (e) { console.error('showcase', e); res.status(500).json({ error: 'Something went wrong.' }); }
  });
  app.get('/showcase', (req, res) => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Cache-Control', 'public, max-age=300'); res.end(fs.readFileSync(path.join(__dirname, 'pages', 'showcase.html'))); });
  app.post('/api/admin/celebrations/:id/pick', express.json({ limit: '1kb' }), async (req, res) => {
    if (!(await admin(req, res))) return;
    const upd = await pool.query(`UPDATE celebrations SET pick = $2 WHERE id = $1 RETURNING *`, [parseInt(req.params.id, 10) || 0, !!(req.body || {}).on]);
    if (!upd.rows[0]) return res.status(404).json({ error: 'Not found' });
    res.json({ gallery: view(upd.rows[0], true) });
  });

  // --- free galleries open straight away, without UAH's check
  app.post('/api/celebrations/:id/open-free', async (req, res) => {
    try {
      const x = await mine(req, res, req.params.id); if (!x) return;
      const r = x.r;
      if (!r.free || r.status !== 'draft') return res.status(400).json({ error: 'Only a free gallery that isn\u2019t open yet can be opened like this.' });
      const missing = notReady(r); if (missing) return res.status(400).json({ error: missing.replace('Before sending', 'Before opening') });
      if (r.visibility === 'public') {
        const sub = await pool.query(`UPDATE celebrations SET status = 'submitted', submitted_at = NOW(), updated_at = NOW() WHERE id = $1 RETURNING *`, [r.id]).catch(() => pool.query(`UPDATE celebrations SET status = 'submitted', updated_at = NOW() WHERE id = $1 RETURNING *`, [r.id]));
        notifyAdmin('A public gallery to check: #' + r.id, `<p>A free public gallery, \u201c${esc(r.title || r.recipient)}\u201d, is waiting for your check before it opens to everyone. <a href="${esc(site() + '/app/#/celebrate/' + r.id)}">Look at it and open it</a>.</p>`);
        return res.json({ gallery: view(sub.rows[0], true), checking: true });
      }
      const upd = await pool.query(`UPDATE celebrations SET status = 'live', published_at = NOW(), expires_at = NOW() + make_interval(days => $2), updated_at = NOW() WHERE id = $1 RETURNING *`, [r.id, SH.FREE.days]);
      const g = upd.rows[0];
      notifyAdmin('Free celebration gallery opened: #' + g.id, `<p>A free gallery for ${esc(g.recipient)} has opened (${((g.content || {}).rooms || []).reduce((n, y) => n + (y.pieces || []).length, 0)} pictures). It closes on ${esc(new Date(g.expires_at).toLocaleDateString('en-GB'))}. <a href="${esc(site() + '/app/#/celebrate/' + g.id)}">See it</a>, and close it from there if anything is wrong.</p>`);
      res.json({ gallery: view(g, true) });
    } catch (e) { console.error('celebration open free', e); res.status(500).json({ error: 'Something went wrong.' }); }
  });
  // another year online, for any open gallery (and for a closed free one, while it is still kept)
  app.post('/api/celebrations/:id/extend', async (req, res) => {
    try {
      const x = await mine(req, res, req.params.id); if (!x) return;
      const r = x.r;
      if (r.status !== 'live') return res.status(400).json({ error: 'Only an open gallery can be kept open for longer.' });
      if (!stripeClient) return res.status(503).json({ error: 'Payments aren\u2019t set up yet.' });
      const back = here(req) + '/app/#/celebrate/' + r.id;
      const session = await stripeClient.checkout.sessions.create({
        mode: 'payment',
        line_items: [{ price_data: { currency: 'gbp', unit_amount: SH.FREE.extendPence, product_data: { name: 'Celebration gallery: another year online', description: 'For ' + (r.recipient || 'your gallery') } }, quantity: 1 }],
        customer_email: x.u.email || undefined,
        success_url: back + '?kept=1', cancel_url: back,
        metadata: { celebrationExtend: String(r.id) }
      });
      res.json({ url: session.url });
    } catch (e) { console.error('celebration extend', e); res.status(500).json({ error: 'Could not start the payment. Please try again.' }); }
  });
  // a visitor can tell UAH something is wrong with a gallery
  const reports = new Map();
  app.post('/api/c/:slug/report', express.json({ limit: '2kb' }), async (req, res) => {
    try {
      const r = (await pool.query(`SELECT * FROM celebrations WHERE slug = $1`, [String(req.params.slug)])).rows[0];
      if (!r || r.status !== 'live') return res.status(404).json({ error: 'Not found' });
      const who = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
      const n = (reports.get(who) || 0) + 1; reports.set(who, n); if (reports.size > 5000) reports.clear();
      if (n > 5) return res.status(429).json({ error: 'Thank you: we have your report.' });
      const why = clean((req.body || {}).why, 600);
      notifyAdmin('A celebration gallery was reported: #' + r.id, `<p>Someone reported the ${r.free ? 'free ' : ''}gallery for ${esc(r.recipient)}.</p><p>${esc(why) || '(No reason given.)'}</p><p><a href="${esc(site() + '/app/#/celebrate/' + r.id)}">Open it in the app</a> to look, and close it if needed.</p>`);
      res.json({ ok: true });
    } catch (e) { res.status(500).json({ error: 'Something went wrong.' }); }
  });
  // reminders before a gallery closes, and tidying away free galleries a month after they close
  const LAPSE_DAYS = 30;
  async function sweep() {
    // a seller's public gallery has no end date while they subscribe. If the subscription ends, it stays
    // open (prices and all) for LAPSE_DAYS, then closes as usual; subscribing again puts it back.
    const sellers = (await pool.query(`SELECT c.*, row_to_json(u.*) AS owner FROM celebrations c JOIN users u ON u.id = c.user_id
      WHERE c.visibility = 'public' AND c.status = 'live' AND (c.expires_at IS NULL OR (c.content ? 'lapsed'))`)).rows;
    for (const r of sellers) {
      const c = r.content || {}, active = canSell(r.owner);
      if (r.expires_at === null && !active) {
        c.lapsed = new Date().toISOString();
        // 30 days' grace, or the time they paid for if that's longer
        let until = new Date(Date.now() + LAPSE_DAYS * 86400000);
        if (!r.free && r.published_at) { const paid = new Date(r.published_at); paid.setMonth(paid.getMonth() + SH.monthsFor(r)); paid.setDate(paid.getDate() + SH.daysFor(r)); if (paid > until) until = paid; }
        await pool.query(`UPDATE celebrations SET expires_at = $2, content = $3 WHERE id = $1`, [r.id, until, J(c)]);
        if (r.owner && r.owner.email) await sendEmail(r.owner.email, 'Your gallery stays open until ' + until.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'Europe/London' }), `<div style="font-family:Arial,sans-serif;max-width:560px;color:#14181F;line-height:1.5"><h1 style="font-family:Georgia,serif;font-weight:normal;color:#1B2740">Your Shop plus has ended</h1><p>Your public gallery, \u201c${esc(r.title || r.recipient)}\u201d, and its prices stay as they are until ${esc(until.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/London' }))}. Rejoin Shop plus before then and it carries on as if nothing happened.</p><p>After that it closes, and a month later it\u2019s removed. If you\u2019d rather everything went now, you can delete it from the app.</p><p><a href="${esc(gsite() + '/app/#/celebrate/' + r.id)}" style="background:#1B2740;color:#fff;text-decoration:none;padding:12px 20px;border-radius:24px;display:inline-block">Open it in the app</a></p><p style="font-size:13px;color:#4E473E">Ulverston Art House, 2\u20134 Brogden Street, Ulverston LA12 7AH</p></div>`).catch(() => {});
      } else if (c.lapsed && active && (!r.expires_at || new Date(r.expires_at) > new Date(Date.now() - SH.FREE.graceDays * 86400000))) {
        delete c.lapsed; delete c.reminded;
        await pool.query(`UPDATE celebrations SET expires_at = NULL, content = $2 WHERE id = $1`, [r.id, J(c)]);
      }
    }
    const soon = (await pool.query(`SELECT c.*, u.email AS owner_email FROM celebrations c LEFT JOIN users u ON u.id = c.user_id
      WHERE c.status = 'live' AND c.expires_at IS NOT NULL AND c.expires_at > NOW() AND c.expires_at < NOW() + INTERVAL '30 days' AND NOT c.comp AND NOT (c.content ? 'lapsed')`)).rows;
    for (const r of soon) {
      const days = Math.ceil((new Date(r.expires_at) - Date.now()) / 86400000), mark = days <= 7 ? 'week' : 'month', done = ((r.content || {}).reminded || []);
      if (done.indexOf(mark) >= 0 || !r.owner_email || (r.free && mark === 'month' && !(r.content || {}).extended)) continue;   // a three-week Pop-up only needs the week's notice
      const when = new Date(r.expires_at).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/London' });
      await sendEmail(r.owner_email, `The gallery for ${r.recipient || 'your celebration'} closes ${days <= 7 ? 'next week' : 'next month'}`, `<div style="font-family:Arial,sans-serif;max-width:560px;color:#14181F;line-height:1.5"><h1 style="font-family:Georgia,serif;font-weight:normal;color:#1B2740">It closes on ${esc(when)}</h1><p>The gallery you made for ${esc(r.recipient)} is open until ${esc(when)}. To keep it open for another year, it\u2019s ${'\u00a3' + (SH.FREE.extendPence / 100).toFixed(0)}:</p><p><a href="${esc(gsite() + '/app/#/celebrate/' + r.id)}" style="background:#1B2740;color:#fff;text-decoration:none;padding:12px 20px;border-radius:24px;display:inline-block">Keep it open</a></p>${r.free ? `<p>If it closes, we keep it for ${SH.FREE.graceDays} days in case you change your mind, then it\u2019s removed for good.</p>` : ''}<p style="font-size:13px;color:#4E473E">Ulverston Art House, 2\u20134 Brogden Street, Ulverston LA12 7AH</p></div>`).catch(() => {});
      const c = r.content || {}; c.reminded = done.concat([mark]);
      await pool.query(`UPDATE celebrations SET content = $2 WHERE id = $1`, [r.id, J(c)]);
    }
    const gone = (await pool.query(`SELECT * FROM celebrations WHERE free AND NOT comp AND status = 'live' AND expires_at < NOW() - make_interval(days => $1)`, [SH.FREE.graceDays])).rows;
    for (const r of gone) {
      const c = r.content || {}, keys = (c.rooms || []).flatMap(y => (y.pieces || []).map(p => p.key)).concat((c.tray || []).map(p => p.key));
      if (storage) await Promise.all(keys.flatMap(k => ['-l.webp', '-w.webp', '-o', '-s'].map(sfx => storage.remove('celebrations/' + r.id + '/' + k + sfx).catch(() => {}))));
      await pool.query(`DELETE FROM celebration_hearts WHERE celebration_id = $1`, [r.id]).catch(() => {});
      await pool.query(`DELETE FROM celebration_book WHERE celebration_id = $1`, [r.id]).catch(() => {});
      await pool.query(`DELETE FROM celebration_requests WHERE celebration_id = $1`, [r.id]).catch(() => {});
      await pool.query(`DELETE FROM celebrations WHERE id = $1`, [r.id]);
    }
    return { reminded: soon.length, removed: gone.length };
  }
  setTimeout(() => sweep().catch(e => console.error('celebration sweep', e)), 60000);
  setInterval(() => sweep().catch(e => console.error('celebration sweep', e)), 6 * 3600 * 1000).unref();
  app.post('/api/admin/celebrations/sweep', async (req, res) => {
    const u = await getSessionUser(req).catch(() => null); if (!u || !u.is_admin) return res.status(404).json({ error: 'Not found' });
    res.json(await sweep());
  });

  // --- editing
  app.get('/api/celebrations/:id', async (req, res) => {
    const x = await mine(req, res, req.params.id); if (!x) return;
    res.setHeader('Cache-Control', 'no-store');
    res.json({ gallery: view(x.r, true), admin: !!x.u.is_admin });
  });

  app.patch('/api/celebrations/:id', express.json({ limit: '64kb' }), async (req, res) => {
    try {
      const x = await mine(req, res, req.params.id); if (!x) return;
      const r = x.r, b = req.body || {};
      if (!x.u.is_admin && !changeable(r)) return res.status(400).json({ error: 'This gallery is with UAH now. Get in touch if something needs changing.' });
      const code = b.door_code != null ? String(b.door_code).replace(/\D/g, '').slice(0, 8) : r.door_code;
      if (b.door_code != null && code && code.length < 3) return res.status(400).json({ error: 'The door code needs at least three numbers.' });
      const content = r.content || { rooms: [] };
      if (Array.isArray(b.rooms)) {
        // Pictures can be reordered and moved between rooms; any not mentioned stay where they were.
        arrange(content, r.shape, r.rooms);
        const all = {}; content.rooms.forEach((room, i) => (room.pieces || []).forEach(p => { all[p.key] = { p, from: i }; }));
        const placed = new Set();
        const next = content.rooms.map((room, i) => {
          const nb = b.rooms[i] || {};
          const name = clean(nb.name, 40) || room.name;
          const pieces = [];
          (Array.isArray(nb.pieces) ? nb.pieces : (room.pieces || [])).forEach(q => {
            const hit = q && all[q.key]; if (!hit || placed.has(q.key)) return;
            placed.add(q.key);
            pieces.push(Object.assign({}, hit.p, { title: q.title != null ? clean(q.title, 80) : hit.p.title, caption: q.caption != null ? clean(q.caption, 200) : hit.p.caption }));
          });
          return { name, pieces, walls: room.walls.map(w => Object.assign({ layout: w.layout, slots: w.slots.slice() }, w.film ? { film: w.film } : {})) };
        });
        Object.keys(all).forEach(k => { if (!placed.has(k)) next[all[k].from].pieces.push(all[k].p); });
        for (let i = 0; i < next.length; i++) {
          const room = next[i], most = SH.wallsFor(r.shape, r.rooms, i) * SH.PER_WALL;
          if (room.pieces.length > most) return res.status(400).json({ error: 'That room is full: it holds up to ' + most + ' pictures.' });
          // the pictures that stay in this room keep the spaces they hang in, in the new order; newcomers take empty spaces
          const keep = new Set(room.pieces.map(p => p.key)), spots = [];
          (room.walls || []).forEach((w, wi) => w.slots.forEach((k, si) => { if (k && keep.has(k)) spots.push([wi, si]); }));
          (room.walls || []).forEach(w => { w.slots = w.slots.map(() => null); });
          const stay = room.pieces.filter(p => (content.rooms[i].pieces || []).some(q => q.key === p.key));
          stay.slice(0, spots.length).forEach((p, j) => { room.walls[spots[j][0]].slots[spots[j][1]] = p.key; });
        }
        content.rooms = next;
        arrange(content, r.shape, r.rooms);
      }
      if (b.share !== undefined) content.share = !!b.share;
      if ((b.visibility === 'private' || b.visibility === 'public') && ['draft', 'paid'].indexOf(r.status) >= 0 && !r.package && b.visibility !== (r.visibility || 'private')) {
        await pool.query(`UPDATE celebrations SET visibility = $2 WHERE id = $1`, [r.id, b.visibility]); r.visibility = b.visibility;
      }
      if (b.look && typeof b.look === 'object') {
        const skin = SKINS[b.look.skin] ? b.look.skin : 'arthouse';
        if (r.free && skin !== 'arthouse') return res.status(400).json({ error: 'The Period and Contemporary looks come with paid galleries.' });
        content.look = { skin, tone: SKINS[skin].indexOf(b.look.tone) >= 0 ? b.look.tone : SKINS[skin][0], light: b.look.light === 'evening' ? 'evening' : 'day' };
      }
      if (b.cover !== undefined) {
        const keys = content.rooms.flatMap(room => (room.pieces || []).map(p => p.key));
        content.cover = keys.indexOf(String(b.cover)) >= 0 ? String(b.cover) : null;
      }
      let kind = r.kind || 'picture', price = r.price_pence;
      if (b.kind === 'picture' && r.kind === 'multimedia' && hasMedia(r.content)) return res.status(400).json({ error: 'Take off the sound clips and films first, then it can be a picture gallery.' });
      if (b.kind !== undefined && r.status === 'draft' && !r.package && !r.comp && !r.free && SH.KINDS[b.kind]) { kind = SH.LEVELS[r.level].rooms > 3 ? 'multimedia' : b.kind; price = SH.priceFor({ level: r.level, kind }); }
      let opens = r.opens_at;
      if (b.opens_at !== undefined) {
        if (!b.opens_at) opens = null;
        else { const d = new Date(String(b.opens_at)); if (isNaN(d)) return res.status(400).json({ error: 'That opening date doesn\u2019t look right.' }); opens = d; }
      }
      const upd = await pool.query(`UPDATE celebrations SET title = $2, recipient = $3, dedication = $4, note = $5, door_code = $6, from_name = $7, content = $8, kind = $9, price_pence = $10, opens_at = $11, updated_at = NOW() WHERE id = $1 RETURNING *`,
        [r.id, b.title != null ? clean(b.title, 80) : r.title, b.recipient != null ? clean(b.recipient, 60) : r.recipient, b.dedication != null ? clean(b.dedication, 400) : r.dedication,
          b.note != null ? clean(b.note, 60) : r.note, code || null, b.from_name != null ? clean(b.from_name, 60) : r.from_name, J(content), kind, price, opens]);
      res.json({ gallery: view(upd.rows[0], true) });
    } catch (e) { console.error('celebration save', e); res.status(500).json({ error: 'Something went wrong.' }); }
  });

  app.post('/api/celebrations/:id/rooms/:ri/pictures', express.raw({ type: ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'image/tiff'], limit: '30mb' }), async (req, res) => {
    try {
      const x = await mine(req, res, req.params.id); if (!x) return;
      const r = x.r, ri = parseInt(req.params.ri, 10);
      if (!storage) return res.status(503).json({ error: 'Picture storage isn\u2019t set up yet.' });
      if (!sharp) return res.status(503).json({ error: 'Pictures can\u2019t be prepared on this server yet.' });
      if (!x.u.is_admin && !changeable(r)) return res.status(400).json({ error: 'This gallery is with UAH now.' });
      const content = arrange(r.content || { rooms: [] }, r.shape, r.rooms), room = content.rooms[ri];
      if (!room) return res.status(404).json({ error: 'No such room.' });
      const most = mostOf(room);
      const wi = req.query.wall != null ? parseInt(req.query.wall, 10) : null, si = req.query.slot != null ? parseInt(req.query.slot, 10) : null;
      if (wi != null && !(room.walls[wi] && room.walls[wi].slots[si] === null)) return res.status(400).json({ error: 'That space already has a picture. Take it down first.' });
      if ((room.pieces || []).length >= most) return res.status(400).json({ error: 'This room is full: it holds up to ' + most + ' pictures.' });
      if (!req.body || !req.body.length) return res.status(400).json({ error: 'That picture didn\u2019t arrive. Please try again.' });
      let img;
      let px = 0;
      try { img = sharp(req.body, { failOn: 'none' }).rotate(); const meta = await img.metadata(); px = Math.max(meta.width || 0, meta.height || 0); if (!meta.width || meta.width < 300 || meta.height < 300) return res.status(400).json({ error: 'That picture is too small to show well. Please use one at least 300 pixels across.' }); }
      catch (e) { return res.status(400).json({ error: 'That file doesn\u2019t look like a picture we can use.' }); }
      const key = crypto.randomBytes(6).toString('hex'), base = 'celebrations/' + r.id + '/' + key;
      const l = await sharp(req.body, { failOn: 'none' }).rotate().toColourspace('srgb').resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).webp({ quality: 86 }).toBuffer({ resolveWithObject: true });
      const w = await sharp(req.body, { failOn: 'none' }).rotate().toColourspace('srgb').resize({ width: 900, height: 900, fit: 'inside', withoutEnlargement: true }).webp({ quality: 84 }).toBuffer();
      await storage.put(base + '-l.webp', l.data, 'image/webp');
      await storage.put(base + '-w.webp', w, 'image/webp');
      await storage.put(base + '-o', req.body, req.headers['content-type'] || 'application/octet-stream');   // the original, for prints
      const fresh = arrange((await pool.query(`SELECT content FROM celebrations WHERE id = $1`, [r.id])).rows[0].content, r.shape, r.rooms);
      const fr = fresh.rooms[ri]; fr.pieces = fr.pieces || [];
      if (fr.pieces.length >= mostOf(fr)) return res.status(400).json({ error: 'That room is full.' });
      if (fr.pieces.length >= most) return res.status(400).json({ error: 'That room is full.' });
      const title = clean(await photoTitle(req.body, req.headers['x-title'] ? decodeURIComponent(String(req.headers['x-title'])) : ''), 80);
      fr.pieces.push({ key, title, caption: '', w: l.info.width, h: l.info.height, px });
      if (wi != null && fr.walls[wi] && fr.walls[wi].slots[si] === null) fr.walls[wi].slots[si] = key;
      arrange(fresh, r.shape, r.rooms);
      const upd = await pool.query(`UPDATE celebrations SET content = $2, updated_at = NOW() WHERE id = $1 RETURNING *`, [r.id, J(fresh)]);
      res.json({ gallery: view(upd.rows[0], true), small: px < SHARP_PX, key });
    } catch (e) { console.error('celebration upload', e); res.status(500).json({ error: 'Something went wrong with that picture. Please try again.' }); }
  });

  app.delete('/api/celebrations/:id/pictures/:key', async (req, res) => {
    try {
      const x = await mine(req, res, req.params.id); if (!x) return;
      const r = x.r;
      if (!x.u.is_admin && !changeable(r)) return res.status(400).json({ error: 'This gallery can\u2019t be changed now.' });
      const key = String(req.params.key); if (!/^[a-f0-9]{12}$/.test(key)) return res.status(404).json({ error: 'Not found' });
      const content = r.content; let found = false;
      content.rooms.forEach(room => { const n = (room.pieces || []).length; room.pieces = (room.pieces || []).filter(p => p.key !== key); if (room.pieces.length !== n) found = true; });
      const tn = (content.tray || []).length; content.tray = (content.tray || []).filter(p => p.key !== key); if (content.tray.length !== tn) found = true;
      if (!found) return res.status(404).json({ error: 'Not found' });
      arrange(content, r.shape, r.rooms);
      if (content.cover === key) content.cover = null;
      await Promise.all(['-l.webp', '-w.webp', '-o', '-s'].map(s => storage.remove('celebrations/' + r.id + '/' + key + s).catch(() => {})));
      const upd = await pool.query(`UPDATE celebrations SET content = $2, updated_at = NOW() WHERE id = $1 RETURNING *`, [r.id, J(content)]);
      res.json({ gallery: view(upd.rows[0], true) });
    } catch (e) { console.error('celebration remove', e); res.status(500).json({ error: 'Something went wrong.' }); }
  });

  // One, two or three pictures on a wall.
  // the curator's panel, while building: the mount's colour and width (null puts back the look's own)

  // ---- a picture's title, from the photo itself ----
  // Many phones and cameras store a title or description inside the file (XMP, IPTC or EXIF). Use that
  // if there is one; otherwise the file name, unless it's just a camera number (IMG_4567), then Untitled.
  const CAMERA_JUNK = /^(olympus digital camera|sony dsc|digital camera|default|untitled|image|photo|picture|camera|exif_jpeg_picture|samsung camera pictures|lg digital camera|kodak.*|nikon.*|canon.*|\s*)$/i;
  const CAMERA_NAME = /^(img|dsc[nf]?|dscf|dcim|pxl|mvimg|p\d|photo|image|pic|screenshot|screen shot|whatsapp image|signal|snapchat|fb img|received|gopr|dji|sam|wp|edit|cimg|imag|hdr|pano|burst)?[\s_\-.]*[\d\s_\-.:()@]+(?:\s?(?:at|am|pm|edited|copy|[a-z]{1,3})(?![a-z])[\d\s_\-.:()@]*)*$/i;
  function tidyTitle(t) {
    t = String(t || '').replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!t || CAMERA_JUNK.test(t)) return '';
    return t.slice(0, 80);
  }
  function fromFileName(n) {
    n = String(n || '').replace(/\.[a-z][a-z0-9]{1,4}$/i, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!n || CAMERA_NAME.test(n) || /^[\da-f\-]{16,}$/i.test(n.replace(/\s/g, ''))) return '';
    n = n.replace(/\s*-\s*/g, ' - ').replace(/\s+/g, ' ').trim();
    return tidyTitle(n.charAt(0).toUpperCase() + n.slice(1));
  }
  function xmpTitle(buf) {
    if (!buf) return '';
    const x = buf.toString('utf8');
    const pick = (tag) => { const m = x.match(new RegExp('<' + tag + '[^>]*>([\\s\\S]*?)</' + tag + '>')); if (!m) return ''; const li = m[1].match(/<rdf:li[^>]*>([\s\S]*?)<\/rdf:li>/); return (li ? li[1] : m[1]).replace(/<[^>]+>/g, ''); };
    const attr = (name) => { const m = x.match(new RegExp(name + '="([^"]*)"')); return m ? m[1] : ''; };
    const un = (t) => t.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'");
    for (const t of [pick('dc:title'), attr('photoshop:Headline'), pick('photoshop:Headline'), pick('dc:description')]) { const v = tidyTitle(un(t)); if (v) return v; }
    return '';
  }
  function iptcTitle(buf) {
    // IPTC-IIM records: 0x1C, record 2, dataset 5 (Object Name) or 105 (Headline) or 120 (Caption)
    if (!buf) return '';
    const found = {};
    for (let i = 0; i + 5 <= buf.length; i++) {
      if (buf[i] !== 0x1c || buf[i + 1] !== 2) continue;
      const ds = buf[i + 2], len = buf.readUInt16BE(i + 3);
      if (len > 2000 || i + 5 + len > buf.length) continue;
      if ([5, 105, 120].indexOf(ds) >= 0 && !found[ds]) found[ds] = buf.slice(i + 5, i + 5 + len).toString('utf8');
      i += 4 + len;
    }
    for (const ds of [5, 105, 120]) { const v = tidyTitle(found[ds]); if (v) return v; }
    return '';
  }
  function exifTitle(buf) {
    // EXIF: IFD0 tags XPTitle (0x9C9B, UTF-16LE) and ImageDescription (0x010E)
    if (!buf || buf.length < 14) return '';
    let o = buf.indexOf('Exif\0\0') === 0 ? 6 : 0;
    const le = buf.toString('ascii', o, o + 2) === 'II'; if (!le && buf.toString('ascii', o, o + 2) !== 'MM') return '';
    const u16 = (p) => le ? buf.readUInt16LE(p) : buf.readUInt16BE(p), u32 = (p) => le ? buf.readUInt32LE(p) : buf.readUInt32BE(p);
    try {
      const ifd = o + u32(o + 4), n = u16(ifd), tags = {};
      for (let k = 0; k < n && k < 200; k++) {
        const e = ifd + 2 + k * 12, tag = u16(e), type = u16(e + 2), count = u32(e + 4);
        const size = type === 1 || type === 2 || type === 7 ? count : 0; if (!size) continue;
        const at = size <= 4 ? e + 8 : o + u32(e + 8); if (at + size > buf.length) continue;
        tags[tag] = buf.slice(at, at + size);
      }
      if (tags[0x9c9b]) { const v = tidyTitle(tags[0x9c9b].toString('utf16le').replace(/\u0000+$/, '')); if (v) return v; }
      if (tags[0x010e]) { const v = tidyTitle(tags[0x010e].toString('utf8').replace(/\u0000+$/, '')); if (v) return v; }
    } catch (e) {}
    return '';
  }
  async function photoTitle(buf, fileName) {
    try {
      const m = await sharp(buf, { failOn: 'none' }).metadata();
      const t = xmpTitle(m.xmp) || iptcTitle(m.iptc) || exifTitle(m.exif);
      if (t) return t;
    } catch (e) {}
    return fromFileName(fileName);
  }

  app.post('/api/celebrations/:id/curate', express.json({ limit: '1kb' }), async (req, res) => {
    try {
      const x = await mine(req, res, req.params.id); if (!x) return;
      const r = x.r, b = req.body || {};
      if (!x.u.is_admin && !changeable(r)) return res.status(400).json({ error: 'This gallery can\u2019t be changed now.' });
      const content = r.content || { rooms: [] }, all = (content.rooms || []).flatMap(y => y.pieces || []);
      // a picture's title and the line under it: any gallery can fix these, even a free one
      if (b.key && (b.title !== undefined || b.caption !== undefined) && b.mount === undefined) {
        const pc = all.find(p => p.key === String(b.key)); if (!pc) return res.status(404).json({ error: 'That picture isn\u2019t here.' });
        if (b.title !== undefined) pc.title = clean(b.title, 80);
        if (b.caption !== undefined) pc.caption = clean(b.caption, 200);
        await pool.query(`UPDATE celebrations SET content = $2, updated_at = NOW() WHERE id = $1`, [r.id, J(content)]);
        return res.json({ ok: true, title: pc.title, caption: pc.caption });
      }
      if (b.mount !== null && !mountOk(b.mount)) return res.status(400).json({ error: 'Choose a mount.' });
      if (r.free && !x.u.is_admin && (b.key || (b.mount && b.mount.width && b.mount.width !== 'standard'))) return res.status(402).json({ error: 'A mount for each picture, and the mount\u2019s width, come with a paid gallery.', paid: true });
      let piece = null;
      if (b.key) {
        // one picture's own mount (null: it follows the gallery's again)
        piece = all.find(p => p.key === String(b.key)); if (!piece) return res.status(404).json({ error: 'That picture isn\u2019t here.' });
        if (b.mount === null) delete piece.mount; else piece.mount = mountOk(b.mount);
      } else {
        if (b.mount === null) delete content.mount; else content.mount = mountOk(b.mount);
        if (b.everyPicture) all.forEach(p => { delete p.mount; });
      }
      await pool.query(`UPDATE celebrations SET content = $2, updated_at = NOW() WHERE id = $1`, [r.id, J(content)]);
      res.json({ ok: true, mount: piece ? mountOk(piece.mount) : mountOf({ content }) });
    } catch (e) { console.error('celebration curate', e); res.status(500).json({ error: 'Something went wrong. Please try again.' }); }
  });

  app.post('/api/celebrations/:id/rooms/:ri/walls/:wi', express.json({ limit: '2kb' }), async (req, res) => {
    try {
      const x = await mine(req, res, req.params.id); if (!x) return;
      const r = x.r, ri = parseInt(req.params.ri, 10), wi = parseInt(req.params.wi, 10), b = req.body || {};
      if (!x.u.is_admin && !changeable(r)) return res.status(400).json({ error: 'This gallery can\u2019t be changed now.' });
      const L = [1, 2, 3].indexOf(b.layout) >= 0 ? b.layout : 1;
      const content = arrange(r.content || { rooms: [] }, r.shape, r.rooms), room = content.rooms[ri];
      if (!room || !room.walls[wi]) return res.status(404).json({ error: 'No such wall.' });
      const targets = b.all ? room.walls.map((w, i) => i) : [wi];
      const before = room.walls.map(w => ({ layout: w.layout, slots: w.slots.slice() }));
      const loose = [];
      targets.forEach(i => {
        const w = room.walls[i], hung = w.slots.filter(Boolean);
        delete w.film; w.layout = L; w.slots = hung.slice(0, L).concat([null, null, null]).slice(0, L); loose.push(...hung.slice(L));
      });
      // pictures that no longer fit move to the next empty spaces in the room
      for (const k of loose) {
        const w = room.walls.find(x => x.slots.indexOf(null) >= 0);
        if (!w) { room.walls = before; return res.status(400).json({ error: 'There isn\u2019t room for those pictures elsewhere in this room. Take one down first, or move it to another room.' }); }
        w.slots[w.slots.indexOf(null)] = k;
      }
      arrange(content, r.shape, r.rooms);
      const upd = await pool.query(`UPDATE celebrations SET content = $2, updated_at = NOW() WHERE id = $1 RETURNING *`, [r.id, J(content)]);
      res.json({ gallery: view(upd.rows[0], true) });
    } catch (e) { console.error('celebration wall', e); res.status(500).json({ error: 'Something went wrong.' }); }
  });

  // ---- multimedia: a wall that plays a film, and a sound clip on a picture
  const mediaOK = (x, res) => {
    if (!x.u.is_admin && !changeable(x.r)) { res.status(400).json({ error: 'This gallery can\u2019t be changed now.' }); return false; }
    if (x.r.kind !== 'multimedia') { res.status(400).json({ error: 'Films and sound clips come with a multimedia gallery.' }); return false; }
    return true;
  };
  app.post('/api/celebrations/:id/rooms/:ri/walls/:wi/film', express.json({ limit: '2kb' }), async (req, res) => {
    try {
      const x = await mine(req, res, req.params.id); if (!x) return;
      if (!mediaOK(x, res)) return;
      const r = x.r, ri = parseInt(req.params.ri, 10), wi = parseInt(req.params.wi, 10), url = String((req.body || {}).url || '').trim();
      const content = arrange(r.content || { rooms: [] }, r.shape, r.rooms), room = content.rooms[ri];
      if (!room || !room.walls[wi]) return res.status(404).json({ error: 'No such wall.' });
      const w = room.walls[wi];
      if (!url) { delete w.film; w.layout = 1; w.slots = [null]; }
      else {
        const f = await filmFrom(url);
        if (!f) return res.status(400).json({ error: 'That doesn\u2019t look like a YouTube, Vimeo or Rumble link. Copy the address of the film and paste it here.' });
        if (f.error) return res.status(400).json({ error: f.error });
        if (room.walls.filter(y => y.film).length >= 1 && !w.film) return res.status(400).json({ error: 'Each room can have one film wall.' });
        // pictures on this wall move to the room's other walls
        const hung = w.slots.filter(Boolean), others = room.walls.filter(y => y !== w && !y.film);
        const free = others.reduce((t, y) => t + (3 - y.slots.filter(Boolean).length), 0);
        if (hung.length > free) return res.status(400).json({ error: 'The pictures on this wall have nowhere else to go in this room. Move or take one down first.' });
        for (const k of hung) { let y = others.find(z => z.slots.indexOf(null) >= 0); if (!y) { y = others.find(z => z.layout < 3); y.layout++; y.slots.push(null); } y.slots[y.slots.indexOf(null)] = k; }
        w.film = { src: f.src, id: f.id, embed: f.embed, link: f.link }; w.slots = [];
      }
      arrange(content, r.shape, r.rooms);
      const upd = await pool.query(`UPDATE celebrations SET content = $2, updated_at = NOW() WHERE id = $1 RETURNING *`, [r.id, J(content)]);
      res.json({ gallery: view(upd.rows[0], true) });
    } catch (e) { console.error('celebration film', e); res.status(500).json({ error: 'Something went wrong.' }); }
  });
  const pieceIn = (content, key) => { for (const room of (content.rooms || [])) { const p = (room.pieces || []).find(q => q.key === key); if (p) return p; } return null; };
  app.post('/api/celebrations/:id/pictures/:key/sound', express.raw({ type: SOUND_TYPES.concat(['video/webm', 'video/mp4']), limit: '8mb' }), async (req, res) => {
    try {
      const x = await mine(req, res, req.params.id); if (!x) return;
      if (!mediaOK(x, res)) return;
      if (!storage) return res.status(503).json({ error: 'Sound storage isn\u2019t set up yet.' });
      const r = x.r, key = String(req.params.key); if (!/^[a-f0-9]{12}$/.test(key)) return res.status(404).json({ error: 'Not found' });
      if (!req.body || !Buffer.isBuffer(req.body) || req.body.length < 500) return res.status(400).json({ error: 'That sound didn\u2019t arrive. Please try again.' });
      const type = String(req.headers['content-type'] || '').split(';')[0].trim().replace(/^video\//, 'audio/');
      const secs = Math.max(1, Math.min(150, parseInt(req.headers['x-secs'], 10) || 0)) || null;
      if (parseInt(req.headers['x-secs'], 10) > 150) return res.status(400).json({ error: 'Sound clips can be up to two minutes long.' });
      const content = r.content || { rooms: [] }, p = pieceIn(content, key);
      if (!p) return res.status(404).json({ error: 'Not found' });
      await storage.put('celebrations/' + r.id + '/' + key + '-s', req.body, type);
      p.sound = { type, secs, at: Date.now() };
      const upd = await pool.query(`UPDATE celebrations SET content = $2, updated_at = NOW() WHERE id = $1 RETURNING *`, [r.id, J(content)]);
      res.json({ gallery: view(upd.rows[0], true) });
    } catch (e) { console.error('celebration sound', e); res.status(500).json({ error: 'Something went wrong with that sound. Please try again.' }); }
  });
  app.delete('/api/celebrations/:id/pictures/:key/sound', async (req, res) => {
    try {
      const x = await mine(req, res, req.params.id); if (!x) return;
      if (!x.u.is_admin && !changeable(x.r)) return res.status(400).json({ error: 'This gallery can\u2019t be changed now.' });
      const content = x.r.content || { rooms: [] }, p = pieceIn(content, String(req.params.key));
      if (!p || !p.sound) return res.status(404).json({ error: 'Not found' });
      delete p.sound; if (storage) await storage.remove('celebrations/' + x.r.id + '/' + p.key + '-s').catch(() => {});
      const upd = await pool.query(`UPDATE celebrations SET content = $2, updated_at = NOW() WHERE id = $1 RETURNING *`, [x.r.id, J(content)]);
      res.json({ gallery: view(upd.rows[0], true) });
    } catch (e) { console.error('celebration sound off', e); res.status(500).json({ error: 'Something went wrong.' }); }
  });
  app.get('/api/c/:slug/snd/:key', async (req, res) => {
    const v = await visit(req, req.params.slug).catch(() => null); if (!v || !storage) return res.status(404).end();
    const key = String(req.params.key);
    if (!/^[a-f0-9]{12}$/.test(key) || !same(String(req.query.k || ''), token(v.r))) return res.status(404).end();
    const p = pieceIn(v.r.content || {}, key); if (!p || !p.sound) return res.status(404).end();
    const obj = await storage.get('celebrations/' + v.r.id + '/' + key + '-s').catch(() => null);
    if (!obj) return res.status(404).end();
    sendMedia(req, res, obj);
  });

  app.get('/api/celebrations/:id/pic/:file', async (req, res) => {
    const x = await mine(req, res, req.params.id); if (!x) return;
    const m = /^([a-f0-9]{12})-(w|l|o)$/.exec(String(req.params.file)); if (!m || !storage) return res.status(404).end();
    if (m[2] === 'o' && !x.u.is_admin && x.r.user_id !== x.u.id) return res.status(404).end();
    const obj = await storage.get('celebrations/' + x.r.id + '/' + m[1] + (m[2] === 'o' ? '-o' : '-' + m[2] + '.webp')).catch(() => null);
    if (!obj) return res.status(404).end();
    res.setHeader('Content-Type', m[2] === 'o' ? obj.contentType : 'image/webp'); res.setHeader('Cache-Control', 'private, max-age=3600'); res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(obj.buffer);
  });

  app.post('/api/celebrations/:id/submit', async (req, res) => {
    const x = await mine(req, res, req.params.id); if (!x) return;
    const r = x.r;
    if (r.status === 'draft') return res.status(402).json({ error: 'Sending it goes through payment.', pay: true });
    if (r.status !== 'paid') return res.status(400).json({ error: 'This gallery has already been sent.' });
    const missing = notReady(r); if (missing) return res.status(400).json({ error: missing });
    if (r.visibility !== 'public') return res.json({ gallery: view(await openNow(r), true), opened: true });
    const upd = await pool.query(`UPDATE celebrations SET status = 'submitted', submitted_at = NOW(), updated_at = NOW() WHERE id = $1 RETURNING *`, [r.id]);
    announce(upd.rows[0]);
    res.json({ gallery: view(upd.rows[0], true) });
  });
  app.delete('/api/celebrations/:id', async (req, res) => {
    // a gallery still being built (and not paid for) can be thrown away, pictures and all
    const x = await mine(req, res, req.params.id); if (!x) return;
    // an open gallery can be deleted too, by its maker, when they ask for everything to go
    const everything = req.query.everything === '1';
    if (x.r.status !== 'draft' && !everything) return res.status(400).json({ error: 'Only a gallery that hasn\u2019t been sent can be removed.' });
    if (everything && x.r.status === 'submitted' && !x.u.is_admin) return res.status(400).json({ error: 'We\u2019re finishing this gallery now. Please email us if you want it removed.' });
    await removeGallery(x.r);
    res.json({ ok: true });
  });

  async function removeGallery(r) {
    const c = r.content || {}, keys = (c.rooms || []).flatMap(y => (y.pieces || []).map(p => p.key)).concat((c.tray || []).map(p => p.key));
    if (storage) await Promise.all(keys.flatMap(k => ['-l.webp', '-w.webp', '-o', '-s'].map(sfx => storage.remove('celebrations/' + r.id + '/' + k + sfx).catch(() => {}))));
    for (const t of ['celebration_hearts', 'celebration_book', 'celebration_requests', 'celebration_visits']) await pool.query(`DELETE FROM ${t} WHERE celebration_id = $1`, [r.id]).catch(() => {});
    await pool.query(`DELETE FROM celebrations WHERE id = $1`, [r.id]);
  }

  // --- UAH
  async function admin(req, res) {
    const u = await getSessionUser(req);
    if (!u || !u.is_admin) { res.status(404).json({ error: 'Not found' }); return null; }
    return u;
  }
  app.get('/api/admin/celebrations', async (req, res) => {
    if (!(await admin(req, res))) return;
    const r = await pool.query(`SELECT c.*, u.email AS owner_email FROM celebrations c LEFT JOIN users u ON u.id = c.user_id ORDER BY c.updated_at DESC LIMIT 300`);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ galleries: r.rows.map(x => Object.assign(view(x, false), { owner_email: x.owner_email })) });
  });
  app.post('/api/admin/celebrations/:id/publish', async (req, res) => {
    if (!(await admin(req, res))) return;
    const r = (await pool.query(`SELECT * FROM celebrations WHERE id = $1`, [parseInt(req.params.id, 10) || 0])).rows[0];
    if (!r) return res.status(404).json({ error: 'Not found' });
    const missing = notReady(r); if (missing) return res.status(400).json({ error: missing.replace('Before sending', 'Before opening') });
    let months = SH.monthsFor(r), days = SH.daysFor(r);
    if (r.visibility === 'public') {
      const owner = (await pool.query(`SELECT * FROM users WHERE id = $1`, [r.user_id]).catch(() => ({ rows: [] }))).rows[0];
      if (canSell(owner)) months = days = 0;   // a seller's public gallery stays up while they subscribe
    }
    const upd = await pool.query(`UPDATE celebrations SET status = 'live', published_at = COALESCE(published_at, NOW()), expires_at = CASE WHEN $2 = 0 AND $3 = 0 THEN NULL ELSE COALESCE(expires_at, NOW() + make_interval(months => $2, days => $3)) END, updated_at = NOW() WHERE id = $1 RETURNING *`, [r.id, months, days]);
    const g = upd.rows[0];
    await openedEmail(g);
    res.json({ gallery: view(g, true) });
  });
  app.post('/api/admin/celebrations/:id/unpublish', async (req, res) => {
    if (!(await admin(req, res))) return;
    const upd = await pool.query(`UPDATE celebrations SET status = 'submitted', updated_at = NOW() WHERE id = $1 AND status = 'live' RETURNING *`, [parseInt(req.params.id, 10) || 0]);
    if (!upd.rows[0]) return res.status(404).json({ error: 'Not found' });
    res.json({ gallery: view(upd.rows[0], true) });
  });
  app.post('/api/admin/celebrations/:id/return', async (req, res) => {
    if (!(await admin(req, res))) return;
    const upd = await pool.query(`UPDATE celebrations SET status = 'paid', updated_at = NOW() WHERE id = $1 AND status = 'submitted' RETURNING *`, [parseInt(req.params.id, 10) || 0]);
    if (!upd.rows[0]) return res.status(404).json({ error: 'Not found' });
    res.json({ gallery: view(upd.rows[0], true) });
  });

  // --- the gallery itself, for its visitor
  // The owner (and UAH) can walk through a gallery before it opens, without the code.
  async function visit(req, slug) {
    if (!/^[a-z0-9]{6,20}$/.test(String(slug))) return null;
    const r = (await pool.query(`SELECT * FROM celebrations WHERE slug = $1`, [slug])).rows[0];
    if (!r) return null;
    const open = r.status === 'live' && !(r.expires_at && new Date(r.expires_at) < new Date());
    let u = null; try { u = await getSessionUser(req); } catch (e) { u = null; }
    const own = !!(u && (u.id === r.user_id || u.is_admin));
    if (!open && !own) return null;
    return { r, open, own };
  }
  const token = (r) => crypto.createHmac('sha256', r.img_secret).update('pictures').digest('hex').slice(0, 32);
  const tries = new Map();
  const allowTry = (key) => { const now = Date.now(), t = tries.get(key) || { n: 0, at: now }; if (now - t.at > 600000) { t.n = 0; t.at = now; } t.n++; tries.set(key, t); if (tries.size > 5000) tries.clear(); return t.n <= 20; };

  // The gallery page borrows the exhibition's own room styles and sky code, so both stay the same.
  let PAGE_HTML = null;
  function page() {
    if (PAGE_HTML) return PAGE_HTML;
    const tpl = fs.readFileSync(path.join(__dirname, 'pages', 'celebration.html'), 'utf8');
    const ex = fs.readFileSync(path.join(__dirname, 'pages', 'exhibition-preview.html'), 'utf8');
    const css = (/<style>([\s\S]*?)<\/style>/.exec(ex) || [])[1] || '';
    const a = ex.indexOf('var SKY = { elevation'), b = ex.indexOf('function openSkyCard(){');
    const js = a > 0 && b > a ? ex.slice(a, b) : 'var SKY={elevation:20,azimuth:180};function phaseOf(){return "high"}function applySky(){}function paintSkyWindows(){}function skyLine(){return ""}function skyCardHTML(){return ""}';
    PAGE_HTML = tpl.replace('/*ROOM_CSS*/', () => css).replace('/*SKY_JS*/', () => js);
    return PAGE_HTML;
  }
  app.get('/celebration/:slug', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Robots-Tag', 'noindex, nofollow'); res.setHeader('Referrer-Policy', 'no-referrer');
    const v = await visit(req, req.params.slug).catch(() => null);
    if (!v) {
      res.status(404).setHeader('Content-Type', 'text/html; charset=utf-8');
      return res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Gallery not open</title><body style="font-family:Arial,sans-serif;max-width:520px;margin:15vh auto;padding:0 24px;color:#14181F;line-height:1.5"><p style="font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:#6B2737;font-weight:bold">Ulverston Art House</p><h1 style="font-family:Georgia,serif;font-weight:normal;color:#1B2740">This gallery isn't open</h1><p>It may not be finished yet, or its time online has ended. Please check the link with whoever sent it to you. If you made it, log in to the app to keep it open.</p></body>`);
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(page());
  });
  app.get('/api/c/:slug', async (req, res) => {
    const v = await visit(req, req.params.slug).catch(() => null); if (!v) return res.status(404).json({ error: 'Not found' });
    const r = v.r;
    res.setHeader('Cache-Control', 'no-store');
    const waiting = r.opens_at && new Date(r.opens_at) > new Date() && !v.own;
    res.json({ opensAt: waiting ? r.opens_at : null, preview: !v.open, own: v.own, free: !!r.free, public: r.visibility === 'public', title: r.visibility === 'public' ? r.title : undefined, door: 'A gallery for ' + (r.recipient || 'you'), recipient: r.recipient, shape: r.shape, rooms: r.rooms });
  });
  app.post('/api/c/:slug/open', express.json({ limit: '2kb' }), async (req, res) => {
    const v = await visit(req, req.params.slug).catch(() => null); if (!v) return res.status(404).json({ error: 'Not found' });
    const r = v.r;
    const who = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim() + '|' + r.id;
    if (!allowTry(who)) return res.status(429).json({ error: 'Too many tries. Please wait a few minutes.' });
    const code = String((req.body && req.body.code) || '').replace(/\D/g, '').slice(0, 8);
    if (!v.own && r.opens_at && new Date(r.opens_at) > new Date()) return res.status(423).json({ error: 'This gallery isn\u2019t open yet.', opensAt: r.opens_at });
    const isPublic = r.visibility === 'public';
    if (!v.own && !isPublic && (!r.door_code || !same(code, r.door_code))) return res.status(403).json({ error: 'That isn\u2019t the code.' });
    if (!v.own && v.open) pool.query(`INSERT INTO celebration_visits (celebration_id, day, n) VALUES ($1, CURRENT_DATE, 1) ON CONFLICT (celebration_id, day) DO UPDATE SET n = celebration_visits.n + 1`, [r.id]).catch(() => {});
    const k = token(r), base = '/api/c/' + r.slug + '/img/';
    const media = r.kind === 'multimedia', snd = '/api/c/' + r.slug + '/snd/';
    const rooms = (arrange(r.content || { rooms: [] }, r.shape, r.rooms).rooms || []).map(room => ({ name: room.name, walls: (room.walls || []).map(w => ({ layout: w.layout, film: media && w.film ? { src: w.film.src, embed: w.film.embed, link: w.film.link } : null, slots: w.slots.map(k => k ? (room.pieces || []).findIndex(p => p.key === k) : null) })), pieces: (room.pieces || []).map(p => ({ key: p.key, title: p.title || '', caption: p.caption || '', w: p.w, h: p.h, img: base + p.key + '-w.webp?k=' + k, big: base + p.key + '-l.webp?k=' + k, sale: isPublic && p.sale ? { pence: p.sale.pence, note: p.sale.note || '', sold: !!p.sale.sold } : null, sound: media && p.sound ? snd + p.key + '?k=' + k + '&v=' + (p.sound.at || 0) : null, secs: p.sound ? p.sound.secs : null, mount: r.free ? null : mountOk(p.mount) })) }));
    res.setHeader('Cache-Control', 'no-store');
    const hearts = {}; (await pool.query(`SELECT piece_key, COUNT(*)::int AS n FROM celebration_hearts WHERE celebration_id = $1 GROUP BY piece_key`, [r.id])).rows.forEach(h => { hearts[h.piece_key] = h.n; });
    res.json({ kind: r.kind || 'picture', free: !!r.free, public: isPublic, look: lookOf(r), mount: mountOf(r), hearts, share: (r.content || {}).share !== false, preview: !v.open, building: v.own && changeable(r), id: v.own ? r.id : null, manage: v.own ? '/app/#/celebrate/' + r.id : null, k, cover: (r.content || {}).cover || null, title: r.title || 'A gallery for ' + (r.recipient || 'you'), recipient: r.recipient, dedication: r.dedication, note: r.note, from: r.from_name, shape: r.shape, size: r.rooms, rooms });
  });
  app.get('/api/c/:slug/img/:file', async (req, res) => {
    const v = await visit(req, req.params.slug).catch(() => null); if (!v || !storage) return res.status(404).end();
    const r = v.r;
    const m = /^([a-f0-9]{12})-(w|l)\.webp$/.exec(String(req.params.file));
    if (!m || !same(String(req.query.k || ''), token(r))) return res.status(404).end();
    const obj = await storage.get('celebrations/' + r.id + '/' + m[1] + '-' + m[2] + '.webp').catch(() => null);
    if (!obj) return res.status(404).end();
    res.setHeader('Content-Type', 'image/webp'); res.setHeader('Cache-Control', 'private, max-age=86400'); res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(obj.buffer);
  });

  // ---- group pictures: a private invite link lets family and friends add pictures and a message.
  // Pictures land in the maker's tray; nothing is hung until the maker hangs it. Messages go into the visitors' book.
  // ---- a gift card: the maker sends the recipient the link and the key, with a message
  const CARDS = { key: 'The key', birthday: 'Birthday', love: 'With love', celebration: 'Celebration' };
  app.post('/api/celebrations/:id/card', express.json({ limit: '4kb' }), async (req, res) => {
    try {
      const x = await mine(req, res, req.params.id); if (!x) return;
      const r = x.r, b = req.body || {};
      if (r.status !== 'live') return res.status(400).json({ error: 'Gift cards can be sent once the gallery is open.' });
      const design = CARDS[b.design] ? b.design : 'key';
      const to = String(b.to_email || '').trim().toLowerCase();
      if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(to) || to.length > 200) return res.status(400).json({ error: 'Please check their email address.' });
      const toName = clean(b.to_name, 60) || r.recipient || '', from = clean(b.from, 60) || r.from_name || '', msg = clean(b.message, 800);
      const content = r.content || { rooms: [] }; content.cards = content.cards || [];
      const today = content.cards.filter(c => Date.now() - new Date(c.at).getTime() < 86400000).length;
      if (today >= 10 && !x.u.is_admin) return res.status(429).json({ error: 'That\u2019s ten cards today, the most for one gallery. Try again tomorrow.' });
      const link = gsite() + '/celebration/' + r.slug, art = gsite() + '/celebration-cards/' + design + '.jpg';
      const opens = r.opens_at && new Date(r.opens_at) > new Date() ? new Date(r.opens_at).toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', timeZone: 'Europe/London' }) : '';
      const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#14181F;line-height:1.5;background:#FBF8F2">
        <img src="${esc(art)}" width="560" alt="" style="display:block;width:100%;height:auto;border:0">
        <div style="padding:24px 28px 8px">
          <p style="font-family:Georgia,serif;font-size:26px;color:#1B2740;margin:0 0 6px">${toName ? 'Dear ' + esc(toName) + ',' : 'Hello,'}</p>
          ${msg ? `<p style="font-size:16px;white-space:pre-line;margin:8px 0 18px">${esc(msg)}</p>` : ''}
          ${from ? `<p style="font-family:Georgia,serif;font-style:italic;font-size:18px;margin:0 0 20px">${esc(from)}</p>` : ''}
          <p style="font-size:15px;margin:0 0 12px">${esc(r.title || 'A gallery')} has been made for you at Ulverston Art House. Here is your key:</p>
          <table role="presentation" style="border-collapse:collapse;margin:0 0 18px"><tr><td style="background:#1B2740;color:#F5EFE3;padding:14px 22px;border-radius:10px;font-size:13px;letter-spacing:.12em;text-transform:uppercase">Door code<br><span style="font-size:30px;letter-spacing:.3em;color:#E7C27A;font-family:Georgia,serif">${esc(r.door_code)}</span></td></tr></table>
          ${opens ? `<p style="font-size:15px;margin:0 0 14px">The door opens on <b>${esc(opens)}</b>.</p>` : ''}
          <p style="margin:0 0 22px"><a href="${esc(link)}" style="background:#C9A563;color:#1B2740;text-decoration:none;font-weight:bold;padding:13px 24px;border-radius:24px;display:inline-block">Open the door</a></p>
          <p style="font-size:13px;color:#4E473E">This gallery is private: please keep the code to yourself. Ulverston Art House, 2\u20134 Brogden Street, Ulverston LA12 7AH</p>
        </div></div>`;
      const owner = (await pool.query(`SELECT email FROM users WHERE id = $1`, [r.user_id]).catch(() => ({ rows: [] }))).rows[0];
      await sendEmail(to, (from ? from + ' has' : 'Someone has') + ' made you a gallery', html, owner && owner.email ? { replyTo: owner.email } : {});
      content.cards.push({ to, name: toName, design, at: new Date().toISOString() });
      const upd = await pool.query(`UPDATE celebrations SET content = $2, updated_at = NOW() WHERE id = $1 RETURNING *`, [r.id, J(content)]);
      res.json({ gallery: view(upd.rows[0], true) });
    } catch (e) { console.error('celebration card', e); res.status(500).json({ error: 'The card didn\u2019t send. Please try again.' }); }
  });

  // ---- printed invitation cards: an A6 folded card, two to a sheet of A4 card, printed both sides.
  // Outside: the poster picture and title (front) and Ulverston Art House (back). Inside: a message, and the details with a QR code and the door code.
  // The card is a key: the door code is only ever printed inside.
  const INVITE_QTY = [10, 25, 50, 100];
  const inviteOf = (r) => {
    const v = (r.content || {}).invitation || {}, priv = (r.visibility || 'private') !== 'public';
    const opens = r.opens_at ? new Date(r.opens_at).toLocaleString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', timeZone: 'Europe/London' }).replace(' at ', ', ') : '';
    return { heading: v.heading || (priv ? 'You\u2019re invited' : 'Join us'), message: v.message || '', when: v.when != null ? v.when : (opens ? 'The doors open ' + opens : ''), where: v.where || '',
      from: v.from != null ? v.from : (r.from_name || ''), code: priv && v.code !== false, orders: (v.orders || []).map(o => ({ qty: o.qty, at: o.at })) };
  };
  app.post('/api/celebrations/:id/invitation', express.json({ limit: '4kb' }), async (req, res) => {
    try {
      const x = await mine(req, res, req.params.id); if (!x) return;
      const r = x.r, b = req.body || {}, content = r.content || { rooms: [] }, was = content.invitation || {};
      content.invitation = Object.assign({}, was, { heading: clean(b.heading, 40), message: clean(b.message, 400), when: clean(b.when, 90), where: clean(b.where, 90), from: clean(b.from, 60), code: b.code !== false });
      const upd = await pool.query(`UPDATE celebrations SET content = $2, updated_at = NOW() WHERE id = $1 RETURNING *`, [r.id, J(content)]);
      res.json({ gallery: view(upd.rows[0], true) });
    } catch (e) { console.error('celebration invitation', e); res.status(500).json({ error: 'That didn\u2019t save. Please try again.' }); }
  });
  app.post('/api/celebrations/:id/invitation/order', express.json({ limit: '2kb' }), async (req, res) => {
    try {
      const x = await mine(req, res, req.params.id); if (!x) return;
      const r = x.r, qty = parseInt((req.body || {}).qty, 10), note = clean((req.body || {}).note, 400);
      if (INVITE_QTY.indexOf(qty) < 0) return res.status(400).json({ error: 'Please choose how many cards.' });
      if (r.status === 'closed') return res.status(400).json({ error: 'This gallery has closed.' });
      const content = r.content || { rooms: [] }; content.invitation = content.invitation || {};
      const orders = content.invitation.orders = content.invitation.orders || [];
      if (orders.filter(o => Date.now() - new Date(o.at).getTime() < 86400000).length >= 3 && !x.u.is_admin) return res.status(429).json({ error: 'We already have your order. We\u2019ll be in touch soon.' });
      orders.push({ qty, note, at: new Date().toISOString() });
      const upd = await pool.query(`UPDATE celebrations SET content = $2, updated_at = NOW() WHERE id = $1 RETURNING *`, [r.id, J(content)]);
      const owner = (await pool.query(`SELECT email, artist_name AS name FROM users WHERE id = $1`, [r.user_id]).catch(() => ({ rows: [] }))).rows[0] || {};
      const sheet = (siteUrl || gsite()) + '/celebration-print/' + r.id + '/invitation';
      notifyAdmin('Invitation cards to print: ' + qty + ' for gallery #' + r.id, `<p><b>${qty} invitation cards</b> (A6 folded, ${Math.ceil(qty / 2)} sheets of A4 card, printed both sides)</p><p>For "${esc(r.title || 'a gallery')}"${r.recipient ? ' for ' + esc(r.recipient) : ''}. From ${esc(owner.name || owner.email || 'the maker')}${owner.name && owner.email ? ' &lt;' + esc(owner.email) + '&gt;' : ''}.</p>${note ? `<p>Their note: ${esc(note)}</p>` : ''}<p><a href="${esc(sheet)}">Open the print sheet</a> (log in as UAH). We'll confirm the price with them.</p>`);
      if (owner.email) sendEmail(owner.email, 'Your invitation cards, from Ulverston Art House', `<div style="font-family:Arial,sans-serif;max-width:560px;color:#14181F;line-height:1.5"><h1 style="font-family:Georgia,serif;font-weight:normal;color:#1B2740">Thank you</h1><p>We have your order for <b>${qty} printed invitation cards</b> for ${esc(r.title || 'your gallery')}. We\u2019ll check them, confirm the price and let you know when they\u2019re ready to collect or post.</p><p style="font-size:13px;color:#4E473E">Ulverston Art House, 2\u20134 Brogden Street, Ulverston LA12 7AH</p></div>`);
      res.json({ gallery: view(upd.rows[0], true) });
    } catch (e) { console.error('celebration invitation order', e); res.status(500).json({ error: 'The order didn\u2019t go through. Please try again.' }); }
  });
  app.get('/celebration-print/:id/invitation', async (req, res) => {
    const u = await getSessionUser(req).catch(() => null);
    const r = u && (await pool.query(`SELECT * FROM celebrations WHERE id = $1`, [parseInt(req.params.id, 10) || 0])).rows[0];
    res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Cache-Control', 'private, no-store'); res.setHeader('X-Robots-Tag', 'noindex');
    // the owner sees a screen preview only; the print sheet is for UAH, who print and sell the cards
    const preview = req.query.preview === '1';
    if (!r || (r.user_id !== u.id && !u.is_admin) || (!preview && !u.is_admin)) return res.status(404).send('<!DOCTYPE html><title>Not found</title><p style="font-family:sans-serif">Not found.</p>');
    res.send(invitationPage(r, preview));
  });
  function invitationPage(r, preview) {
    const v = inviteOf(r), c = r.content || {}, pieces = (c.rooms || []).flatMap(x => x.pieces || []);
    const cover = pieces.find(p => p.key === c.cover) || pieces[0];
    const link = gsite() + '/celebration/' + r.slug, short = link.replace(/^https?:\/\//, '');
    const by = r.visibility === 'public' ? (r.recipient ? 'by ' + r.recipient : '') : (r.recipient ? 'for ' + r.recipient : '');
    const pic = cover ? `<div class="mount"><img src="/api/celebrations/${r.id}/pic/${esc(cover.key)}-${preview ? 'w' : 'l'}" alt=""></div>` : `<div class="mount blank"><span>${esc(SH.SHAPES[r.shape] ? SH.SHAPES[r.shape].name : 'A gallery')}</span></div>`;
    const outside = `<div class="half back"><div class="bk"><p class="bk-t">An online exhibition</p><p class="bk-s">made at Ulverston Art House</p><p class="bk-a">2\u20134 Brogden Street, Ulverston LA12 7AH<br>ulverstonarthouse.co.uk</p></div></div>
      <div class="half front">${pic}<p class="t">${esc(r.title || 'A gallery')}</p>${by ? `<p class="by">${esc(by)}</p>` : ''}</div>`;
    const inside = `<div class="half in-l">${v.message ? `<p class="msg">${esc(v.message)}</p>` : ''}${v.from ? `<p class="from">${esc(v.from)}</p>` : ''}</div>
      <div class="half in-r"><p class="h">${esc(v.heading)}</p><p class="it">${esc(r.title || 'A gallery')}</p>${v.when ? `<p class="d">${esc(v.when)}</p>` : ''}${v.where ? `<p class="d">${esc(v.where)}</p>` : ''}
        <div class="key"><div class="qr" data-qr="${esc(link)}"></div><div>${v.code && r.door_code ? `<p class="kl">Door code</p><p class="kc">${esc(r.door_code)}</p>` : `<p class="kl">Open to everyone</p>`}<p class="ku">Scan, or visit<br>${esc(short)}</p></div></div>
        ${v.code && r.door_code ? '<p class="keep">This card is your key: please keep the code to yourself.</p>' : ''}</div>`;
    const card = (side) => `<div class="card">${side}<i class="fold t"></i><i class="fold b"></i></div>`;
    const css = `@page{size:A4 portrait;margin:0}*{box-sizing:border-box;margin:0}body{font-family:'Work Sans',Arial,sans-serif;color:#14181F;background:#8a8f99}
      .sheet{width:210mm;height:297mm;background:#fff;margin:10mm auto;position:relative;display:flex;flex-direction:column;overflow:hidden}
      .card{width:210mm;height:148.5mm;display:flex;position:relative}
      .half{width:105mm;height:148.5mm;padding:9mm 9mm;display:flex;flex-direction:column}
      .front{background:#fff;align-items:center;justify-content:center;text-align:center;gap:3mm}
      .mount{background:#fff;padding:0;max-width:100%}.mount img{outline:.25mm solid #CFC8BA;outline-offset:2.5mm}
      .mount img{display:block;max-width:77mm;max-height:82mm;width:auto;height:auto}
      .mount.blank{width:70mm;height:60mm;display:grid;place-items:center;background:#1B4F86;color:#F2F7FF;font:600 4mm 'Work Sans',Arial}
      .t{font:400 7mm/1.15 Georgia,serif;color:#1B2740;margin-top:3mm}.by{font:italic 3.6mm Georgia,serif;color:#4E473E}
      .back{background:#fff;color:#1B2740;justify-content:flex-end}.bk{border-top:.5mm solid #1B2740;padding-top:3mm}.bk-t{font:400 5mm Georgia,serif}.bk-s{font:italic 3.4mm Georgia,serif;color:#8A6A2F;margin:1mm 0 4mm}.bk-a{font-size:2.6mm;line-height:1.5;color:#4E473E}
      .in-l{justify-content:center;text-align:center;border-right:.2mm dashed transparent}.msg{font:italic 4.4mm/1.5 Georgia,serif;white-space:pre-line}.from{font:italic 4.6mm Georgia,serif;color:#1B2740;margin-top:5mm}
      .in-r{justify-content:center;gap:2mm}.h{font-size:2.8mm;letter-spacing:.16em;text-transform:uppercase;color:#8A6A2F;font-weight:600}.it{font:400 6.2mm/1.15 Georgia,serif;color:#1B2740;margin-bottom:1mm}.d{font-size:3.3mm;line-height:1.4}
      .key{display:flex;gap:4mm;align-items:center;background:#1B2740;color:#F5EFE3;border-radius:2.5mm;padding:3.5mm;margin-top:4mm}
      .qr{background:#fff;padding:1.5mm;border-radius:1mm;width:27mm;height:27mm;flex:0 0 auto}.qr img,.qr canvas{width:100%!important;height:100%!important;display:block}
      .kl{font-size:2.4mm;letter-spacing:.14em;text-transform:uppercase;color:#C9D2E3}.kc{font:400 8mm Georgia,serif;letter-spacing:.2em;color:#E7C27A;margin:.5mm 0 1.5mm}.ku{font-size:2.3mm;line-height:1.35;color:#C9D2E3;word-break:break-all}
      .keep{font-size:2.3mm;color:#6B6152;margin-top:1.5mm}
      .fold{position:absolute;left:105mm;width:0;height:4mm;border-left:.2mm solid #999}.fold.t{top:0}.fold.b{bottom:0}
      .cut{position:absolute;top:148.5mm;height:0;width:5mm;border-top:.2mm solid #999}.cut.l{left:0}.cut.r{right:0}
      .bar{max-width:210mm;margin:10mm auto 0;background:#fff;border-radius:3mm;padding:5mm 6mm;font-size:14px;line-height:1.5}.bar h1{font:400 22px Georgia,serif;color:#1B2740;margin-bottom:6px}.bar ol{padding-left:20px;margin:6px 0 10px}.bar button{background:#1B2740;color:#fff;border:0;border-radius:20px;padding:9px 18px;font:600 14px Arial;cursor:pointer}
      .pv{background:transparent}.pv .sheet{width:auto;height:auto;margin:0;background:none;gap:4mm;overflow:visible}.pv .card{box-shadow:0 1mm 4mm rgba(0,0,0,.18);background:#fff}.pv .fold{border-color:#ddd}
      .pv-l{font:600 11px Arial;color:#6B6152;letter-spacing:.08em;text-transform:uppercase;margin:0 0 -2mm}
      @media print{body{background:#fff}.bar{display:none}.sheet{margin:0;page-break-after:always;break-after:page}}`;
    const qrjs = `<script src="https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js"></script><script>document.querySelectorAll('[data-qr]').forEach(function(q){ try { new QRCode(q, { text: q.dataset.qr, width: 480, height: 480, colorDark: '#14181F', colorLight: '#ffffff', correctLevel: QRCode.CorrectLevel.M }); } catch (e) {} });</script>`;
    if (preview) return `<!DOCTYPE html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Invitation card</title><style>${css}html,body{background:transparent}body{zoom:var(--z,1)}@media print{body{display:none}}</style></head><body class="pv"><div class="sheet"><p class="pv-l">Outside</p>${card(outside)}<p class="pv-l">Inside</p>${card(inside)}</div>${qrjs}<script>function fit(){ document.body.style.zoom = Math.min(1, (innerWidth - 2) / (210 * 96 / 25.4)); parent.postMessage({ cgInviteH: document.body.scrollHeight * (parseFloat(document.body.style.zoom) || 1) }, location.origin); } addEventListener('resize', fit); addEventListener('load', fit); fit();</script></body></html>`;
    return `<!DOCTYPE html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Invitation cards: ${esc(r.title || 'gallery')}</title><style>${css}</style></head><body>
      <div class="bar"><h1>Invitation cards, ready to print</h1><ol><li>Load A4 card (about 300gsm). Print at <b>actual size, 100%</b>. Nothing runs to the edge, so ordinary margins are fine.</li><li>Print <b>both sides</b>, flipping on the long edge. Page 1 is the outside, page 2 the inside.</li><li>Cut across the middle at the two small marks, then fold each card at the marks top and bottom.</li></ol><button onclick="print()">Print</button> <span style="color:#6B6152">Each sheet makes two cards.</span></div>
      <div class="sheet">${card(outside)}${card(outside)}<i class="cut l"></i><i class="cut r"></i></div>
      <div class="sheet">${card(inside)}${card(inside)}<i class="cut l"></i><i class="cut r"></i></div>${qrjs}</body></html>`;
  }

  app.post('/api/celebrations/:id/invite', express.json({ limit: '1kb' }), async (req, res) => {
    const x = await mine(req, res, req.params.id); if (!x) return;
    if (!changeable(x.r)) return res.status(400).json({ error: 'Invites close once the gallery is sent.' });
    const on = !!(req.body || {}).on;
    const upd = await pool.query(`UPDATE celebrations SET invite_token = $2, updated_at = NOW() WHERE id = $1 RETURNING *`, [x.r.id, on ? crypto.randomBytes(12).toString('base64url') : null]);
    res.json({ gallery: view(upd.rows[0], true) });
  });
  app.post('/api/celebrations/:id/tray/:key/hang', express.json({ limit: '1kb' }), async (req, res) => {
    try {
      const x = await mine(req, res, req.params.id); if (!x) return;
      const r = x.r, ri = parseInt((req.body || {}).room, 10);
      if (!x.u.is_admin && !changeable(r)) return res.status(400).json({ error: 'This gallery can\u2019t be changed now.' });
      const content = arrange(r.content || { rooms: [] }, r.shape, r.rooms), room = content.rooms[ri];
      const item = (content.tray || []).find(p => p.key === String(req.params.key));
      if (!room || !item) return res.status(404).json({ error: 'Not found' });
      const most = mostOf(room);
      if ((room.pieces || []).length >= most) return res.status(400).json({ error: 'That room is full: it holds up to ' + most + ' pictures.' });
      content.tray = content.tray.filter(p => p !== item);
      room.pieces.push({ key: item.key, title: item.title || '', caption: item.by ? 'From ' + item.by : '', w: item.w, h: item.h, px: item.px });
      arrange(content, r.shape, r.rooms);
      const upd = await pool.query(`UPDATE celebrations SET content = $2, updated_at = NOW() WHERE id = $1 RETURNING *`, [r.id, J(content)]);
      res.json({ gallery: view(upd.rows[0], true) });
    } catch (e) { console.error('celebration hang', e); res.status(500).json({ error: 'Something went wrong.' }); }
  });
  const byInvite = async (token) => {
    if (!/^[A-Za-z0-9_-]{12,40}$/.test(String(token || ''))) return null;
    const r = (await pool.query(`SELECT * FROM celebrations WHERE invite_token = $1`, [String(token)])).rows[0];
    return r && changeable(r) ? r : null;
  };
  const gifts = new Map();
  const giftOk = (who) => { const now = Date.now(), t = gifts.get(who) || { n: 0, at: now }; if (now - t.at > 3600000) { t.n = 0; t.at = now; } t.n++; gifts.set(who, t); if (gifts.size > 5000) gifts.clear(); return t.n <= 12; };
  app.get('/celebration-invite/:token', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Robots-Tag', 'noindex, nofollow'); res.setHeader('Referrer-Policy', 'no-referrer');
    const r = await byInvite(req.params.token).catch(() => null);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (!r) return res.status(404).end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Invitation closed</title><body style="font-family:Arial,sans-serif;max-width:520px;margin:15vh auto;padding:0 24px;color:#14181F;line-height:1.5"><p style="font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:#6B2737;font-weight:bold">Ulverston Art House</p><h1 style="font-family:Georgia,serif;font-weight:normal;color:#1B2740">This invitation has closed</h1><p>The gallery may already be finished. Please check with whoever sent you the link.</p></body>`);
    res.end(fs.readFileSync(path.join(__dirname, 'pages', 'celebration-invite.html'), 'utf8'));
  });
  app.get('/api/invite/:token', async (req, res) => {
    const r = await byInvite(req.params.token).catch(() => null); if (!r) return res.status(404).json({ error: 'This invitation has closed.' });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ recipient: r.recipient || '', title: r.title || '', from: r.from_name || '', each: 3 });
  });
  app.post('/api/invite/:token/pictures', express.raw({ type: ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'image/tiff'], limit: '30mb' }), async (req, res) => {
    try {
      const r = await byInvite(req.params.token).catch(() => null); if (!r) return res.status(404).json({ error: 'This invitation has closed.' });
      if (!storage || !sharp) return res.status(503).json({ error: 'Pictures can\u2019t be added just now.' });
      const who = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim() + '|' + r.id;
      if (!giftOk(who)) return res.status(429).json({ error: 'That\u2019s a lot of pictures. Please try again later.' });
      const vid = /^[a-z0-9]{8,32}$/.test(String(req.headers['x-visitor'] || '')) ? String(req.headers['x-visitor']) : null;
      const by = clean(req.headers['x-name'] ? decodeURIComponent(String(req.headers['x-name'])) : '', 60);
      if (!by) return res.status(400).json({ error: 'Please add your name.' });
      const content = r.content || { rooms: [] }; content.tray = content.tray || [];
      if (content.tray.length >= 60) return res.status(400).json({ error: 'The gallery has all the pictures it can take for now.' });
      if (vid && content.tray.filter(p => p.vid === vid).length >= 3) return res.status(400).json({ error: 'You\u2019ve added three pictures, the most for each person. Thank you!' });
      let px = 0;
      try { const meta = await sharp(req.body, { failOn: 'none' }).metadata(); px = Math.max(meta.width || 0, meta.height || 0); if (!meta.width || meta.width < 300 || meta.height < 300) return res.status(400).json({ error: 'That picture is too small to show well.' }); }
      catch (e) { return res.status(400).json({ error: 'That file doesn\u2019t look like a picture we can use.' }); }
      const key = crypto.randomBytes(6).toString('hex'), base = 'celebrations/' + r.id + '/' + key;
      const l = await sharp(req.body, { failOn: 'none' }).rotate().toColourspace('srgb').resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).webp({ quality: 86 }).toBuffer({ resolveWithObject: true });
      const w = await sharp(req.body, { failOn: 'none' }).rotate().toColourspace('srgb').resize({ width: 900, height: 900, fit: 'inside', withoutEnlargement: true }).webp({ quality: 84 }).toBuffer();
      await storage.put(base + '-l.webp', l.data, 'image/webp'); await storage.put(base + '-w.webp', w, 'image/webp'); await storage.put(base + '-o', req.body, req.headers['content-type'] || 'application/octet-stream');
      const fresh = (await pool.query(`SELECT content FROM celebrations WHERE id = $1`, [r.id])).rows[0].content || { rooms: [] };
      fresh.tray = fresh.tray || [];
      const first = vid && !fresh.tray.some(p => p.vid === vid);
      fresh.tray.push({ key, title: clean(req.headers['x-title'] ? decodeURIComponent(String(req.headers['x-title'])) : '', 80), by, vid, w: l.info.width, h: l.info.height, px, at: new Date().toISOString() });
      await pool.query(`UPDATE celebrations SET content = $2, updated_at = NOW() WHERE id = $1`, [r.id, J(fresh)]);
      if (first) {
        const owner = (await pool.query(`SELECT email FROM users WHERE id = $1`, [r.user_id]).catch(() => ({ rows: [] }))).rows[0];
        if (owner && owner.email) sendEmail(owner.email, by + ' added pictures to your gallery', `<div style="font-family:Arial,sans-serif;max-width:560px;color:#14181F;line-height:1.5"><h1 style="font-family:Georgia,serif;font-weight:normal;color:#1B2740">${esc(by)} has added pictures</h1><p>They're waiting in your tray for the gallery for ${esc(r.recipient || '')}. Nothing goes on the walls until you hang it.</p><p><a href="${esc(gsite() + '/app/#/celebrate/' + r.id)}" style="background:#1B2740;color:#F5EFE3;text-decoration:none;padding:12px 20px;border-radius:22px;font-weight:bold">See the tray</a></p></div>`).catch(() => {});
      }
      res.json({ ok: true, mine: fresh.tray.filter(p => vid && p.vid === vid).length });
    } catch (e) { console.error('invite picture', e); res.status(500).json({ error: 'Something went wrong with that picture. Please try again.' }); }
  });
  app.post('/api/invite/:token/message', express.json({ limit: '4kb' }), async (req, res) => {
    try {
      const r = await byInvite(req.params.token).catch(() => null); if (!r) return res.status(404).json({ error: 'This invitation has closed.' });
      const b = req.body || {}, name = clean(b.name, 60), message = clean(b.message, 800);
      const vid = /^[a-z0-9]{8,32}$/.test(String(b.visitor || '')) ? String(b.visitor) : null;
      if (!name || !message) return res.status(400).json({ error: 'Please add your name and a few words.' });
      const who = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim() + '|' + r.id;
      if (!giftOk(who)) return res.status(429).json({ error: 'Please try again later.' });
      if (vid) await pool.query(`DELETE FROM celebration_book WHERE celebration_id = $1 AND visitor = $2 AND created_at > NOW() - INTERVAL '1 day' AND message = $3`, [r.id, vid, message]).catch(() => {});
      await pool.query(`INSERT INTO celebration_book (celebration_id, visitor, name, message) VALUES ($1,$2,$3,$4)`, [r.id, vid, name, message]);
      res.json({ ok: true });
    } catch (e) { console.error('invite message', e); res.status(500).json({ error: 'Something went wrong. Please try again.' }); }
  });

  // ---- the visitors' book and hearts. Anyone who has opened the door (and holds its key) can read and sign.
  const visitorId = (v) => /^[a-z0-9]{8,32}$/.test(String(v || '')) ? String(v) : null;
  const signs = new Map();
  const bookRow = (e, own) => ({ id: e.id, name: e.name, message: e.message, favourite: e.favourite, at: e.created_at, hidden: own ? e.hidden : undefined });
  app.get('/api/c/:slug/book', async (req, res) => {
    const v = await visit(req, req.params.slug).catch(() => null); if (!v) return res.status(404).json({ error: 'Not found' });
    if (!same(String(req.query.k || ''), token(v.r))) return res.status(403).json({ error: 'Please open the gallery again.' });
    const rows = (await pool.query(`SELECT * FROM celebration_book WHERE celebration_id = $1 ${v.own ? '' : 'AND hidden = false'} ORDER BY created_at ASC LIMIT 500`, [v.r.id])).rows;
    res.setHeader('Cache-Control', 'no-store');
    res.json({ entries: rows.map(e => bookRow(e, v.own)), own: v.own });
  });
  app.post('/api/c/:slug/book', express.json({ limit: '4kb' }), async (req, res) => {
    try {
      const v = await visit(req, req.params.slug).catch(() => null); if (!v) return res.status(404).json({ error: 'Not found' });
      const r = v.r, b = req.body || {};
      if (!same(String(b.k || ''), token(r))) return res.status(403).json({ error: 'Please open the gallery again.' });
      const name = clean(b.name, 60), message = clean(b.message, 800), vid = visitorId(b.visitor);
      if (!name) return res.status(400).json({ error: 'Please add your name.' });
      if (!message) return res.status(400).json({ error: 'Please write a few words.' });
      const who = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim() + '|' + r.id;
      const now = Date.now(), t = signs.get(who) || { n: 0, at: now }; if (now - t.at > 3600000) { t.n = 0; t.at = now; } t.n++; signs.set(who, t); if (signs.size > 5000) signs.clear();
      if (t.n > 6) return res.status(429).json({ error: 'That\u2019s a lot of messages. Please try again later.' });
      const keys = ((r.content || {}).rooms || []).flatMap(room => (room.pieces || []).map(p => p.key));
      const fav = keys.indexOf(String(b.favourite || '')) >= 0 ? String(b.favourite) : null;
      const row = (await pool.query(`INSERT INTO celebration_book (celebration_id, visitor, name, message, favourite) VALUES ($1,$2,$3,$4,$5) RETURNING *`, [r.id, vid, name, message, fav])).rows[0];
      if (vid) await pool.query(`UPDATE celebration_hearts SET name = $3 WHERE celebration_id = $1 AND visitor = $2`, [r.id, vid, name]).catch(() => {});
      // tell the maker, unless it's the maker signing
      if (!v.own) {
        const owner = (await pool.query(`SELECT email FROM users WHERE id = $1`, [r.user_id]).catch(() => ({ rows: [] }))).rows[0];
        const n = vid ? (await pool.query(`SELECT COUNT(*)::int AS n FROM celebration_hearts WHERE celebration_id = $1 AND visitor = $2`, [r.id, vid])).rows[0].n : 0;
        if (owner && owner.email) sendEmail(owner.email, name + ' signed the visitors\u2019 book', `<div style="font-family:Arial,sans-serif;max-width:560px;color:#14181F;line-height:1.5"><p style="font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:#6B2737;font-weight:bold">The gallery for ${esc(r.recipient || '')}</p><h1 style="font-family:Georgia,serif;font-weight:normal;color:#1B2740">${esc(name)} signed the visitors' book</h1><blockquote style="font-family:Georgia,serif;font-size:18px;border-left:3px solid #B9923F;margin:0;padding:4px 0 4px 16px">${esc(message)}</blockquote>${n ? `<p>They hearted ${n} picture${n === 1 ? '' : 's'}.</p>` : ''}<p style="font-size:13px;color:#4E473E">You can hide any message from the gallery in the app. Ulverston Art House, 2–4 Brogden Street, Ulverston LA12 7AH</p></div>`).catch(() => {});
      }
      res.json({ entry: bookRow(row, v.own) });
    } catch (e) { console.error('celebration book', e); res.status(500).json({ error: 'Something went wrong. Please try again.' }); }
  });
  app.post('/api/c/:slug/heart', express.json({ limit: '2kb' }), async (req, res) => {
    try {
      const v = await visit(req, req.params.slug).catch(() => null); if (!v) return res.status(404).json({ error: 'Not found' });
      const r = v.r, b = req.body || {}, vid = visitorId(b.visitor);
      if (!same(String(b.k || ''), token(r))) return res.status(403).json({ error: 'Please open the gallery again.' });
      if (!vid) return res.status(400).json({ error: 'Not found' });
      const keys = ((r.content || {}).rooms || []).flatMap(room => (room.pieces || []).map(p => p.key));
      if (keys.indexOf(String(b.key)) < 0) return res.status(404).json({ error: 'Not found' });
      if (b.on) await pool.query(`INSERT INTO celebration_hearts (celebration_id, piece_key, visitor, name) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [r.id, String(b.key), vid, clean(b.name, 60) || null]);
      else await pool.query(`DELETE FROM celebration_hearts WHERE celebration_id = $1 AND piece_key = $2 AND visitor = $3`, [r.id, String(b.key), vid]);
      const n = (await pool.query(`SELECT COUNT(*)::int AS n FROM celebration_hearts WHERE celebration_id = $1 AND piece_key = $2`, [r.id, String(b.key)])).rows[0].n;
      res.json({ key: b.key, hearts: n });
    } catch (e) { console.error('celebration heart', e); res.status(500).json({ error: 'Something went wrong.' }); }
  });
  // the maker's view: every message (hidden ones too) and who hearted what
  app.get('/api/celebrations/:id/book', async (req, res) => {
    const x = await mine(req, res, req.params.id); if (!x) return;
    const rows = (await pool.query(`SELECT * FROM celebration_book WHERE celebration_id = $1 ORDER BY created_at DESC LIMIT 500`, [x.r.id])).rows;
    const hearts = (await pool.query(`SELECT piece_key, COUNT(*)::int AS n, ARRAY_REMOVE(ARRAY_AGG(DISTINCT name), NULL) AS names FROM celebration_hearts WHERE celebration_id = $1 GROUP BY piece_key`, [x.r.id])).rows;
    res.setHeader('Cache-Control', 'no-store');
    res.json({ entries: rows.map(e => bookRow(e, true)), hearts: Object.fromEntries(hearts.map(h => [h.piece_key, { n: h.n, names: h.names }])) });
  });
  app.post('/api/celebrations/:id/book/:entry', express.json({ limit: '1kb' }), async (req, res) => {
    const x = await mine(req, res, req.params.id); if (!x) return;
    const upd = await pool.query(`UPDATE celebration_book SET hidden = $3 WHERE id = $2 AND celebration_id = $1 RETURNING *`, [x.r.id, parseInt(req.params.entry, 10) || 0, !!(req.body || {}).hidden]);
    if (!upd.rows[0]) return res.status(404).json({ error: 'Not found' });
    res.json({ entry: bookRow(upd.rows[0], true) });
  });

  // A visitor asks for a print, a framed print, a canvas or postcards of a picture. UAH prints from the
  // original it keeps, and replies with the price.
  const asks = new Map();
  app.post('/api/c/:slug/request', express.json({ limit: '4kb' }), async (req, res) => {
    try {
      const v = await visit(req, req.params.slug).catch(() => null); if (!v) return res.status(404).json({ error: 'Not found' });
      const r = v.r, b = req.body || {};
      if (!same(String(b.k || ''), token(r))) return res.status(403).json({ error: 'Please open the gallery again.' });
      const piece = ((r.content || {}).rooms || []).flatMap(room => (room.pieces || []).map(p => Object.assign({ room: room.name }, p))).find(p => p.key === String(b.key));
      if (!piece) return res.status(404).json({ error: 'That picture isn\u2019t here.' });
      const email = clean(b.email, 200), name = clean(b.name, 80);
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'Please give an email address so we can reply.' });
      const who = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
      const now = Date.now(), t = asks.get(who) || { n: 0, at: now }; if (now - t.at > 3600000) { t.n = 0; t.at = now; } t.n++; asks.set(who, t); if (asks.size > 5000) asks.clear();
      if (t.n > 10) return res.status(429).json({ error: 'That\u2019s a lot of requests. Please get in touch with the gallery directly.' });
      const KINDS = { print: 'Giclée print', framed: 'Framed print', canvas: 'Canvas', postcards: 'Postcards' };
      const kind = KINDS[b.kind] ? b.kind : 'print', size = clean(b.size, 20), paper = clean(b.paper, 60), frame = clean(b.frame, 80), note = clean(b.note, 600);
      await pool.query(`INSERT INTO celebration_requests (celebration_id, piece_key, kind, size, paper, frame, name, email, note) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [r.id, piece.key, kind, size, paper, frame, name, email, note]);
      const pence = kind === 'print' ? SH.printPence(paper, size) : null;
      const what = KINDS[kind] + (size ? ', ' + size : '') + (paper ? ', ' + paper : '') + (frame ? ', framed in ' + frame : '');
      const forUs = what + (pence ? ' \u00b7 \u00a3' + (pence / 100) + ' (the website price + ' + SH.PRINT.markupPct + '%)' : '');
      notifyAdmin('Print request from a celebration gallery: #' + r.id, `<p><b>${esc(forUs)}</b></p><p>Of "${esc(piece.title || 'untitled')}" in ${esc(piece.room)}, from the gallery for ${esc(r.recipient || '')}.</p><p>From ${esc(name || 'a visitor')} &lt;${esc(email)}&gt;</p>${note ? `<p>${esc(note)}</p>` : ''}<p>The original is in the app: <a href="${esc(site() + '/api/celebrations/' + r.id + '/pic/' + piece.key + '-o')}">download it</a> (while logged in as UAH).</p>`).catch(() => {});
      sendEmail(email, 'Your print request, from Ulverston Art House', `<div style="font-family:Arial,sans-serif;max-width:560px;color:#14181F;line-height:1.5"><h1 style="font-family:Georgia,serif;font-weight:normal;color:#1B2740">Thank you${name ? ', ' + esc(name) : ''}</h1><p>We've got your request for a ${esc(what.toLowerCase())} of "${esc(piece.title || 'the picture')}"${pence ? ', at \u00a3' + (pence / 100) : ''}. We print from the original file, here in Ulverston, and we'll ${pence ? 'confirm delivery and timing' : 'reply with the price and timing'} before anything is made.</p><p style="font-size:13px;color:#4E473E">Ulverston Art House, 2–4 Brogden Street, Ulverston LA12 7AH</p></div>`).catch(() => {});
      res.json({ ok: true });
    } catch (e) { console.error('celebration request', e); res.status(500).json({ error: 'Something went wrong. Please try again.' }); }
  });

  return { schema, onPaid };
}

module.exports = { registerCelebrations };
