
// The artwork index and the UAH hospitality catalogue.
//
// The INDEX describes a piece for buyers: its colours (worked out in the app from the photo,
// with the same method as Colour Companion), its shape, and tags for subject, style, mood and
// the kinds of space it suits (suggested by AI from the photo, then checked by the artist).
// One index feeds two separate places:
//   - the UAH web shop, where the tags become product attributes and tags for filtering;
//   - the hospitality CATALOGUE, a separate, curated collection that UAH draws on to put
//     packages together for hotels and businesses. Artists opt in per piece; UAH includes it.
//
// Tags use fixed lists so that searching the catalogue later is reliable.

const regions = require('./regions');

const VOCAB = {
  subject: ['landscape', 'seascape', 'coastal', 'mountains', 'lakes', 'woodland', 'garden', 'townscape', 'cityscape', 'architecture', 'interior',
    'still life', 'floral', 'botanical', 'food and drink', 'animals', 'birds', 'portrait', 'figures', 'abstract', 'pattern', 'transport', 'other'],
  style: ['realist', 'impressionistic', 'expressive', 'semi-abstract', 'abstract', 'naive', 'graphic', 'minimal', 'decorative', 'illustrative'],
  mood: ['calm', 'uplifting', 'dramatic', 'playful', 'nostalgic', 'contemplative', 'energetic', 'cosy', 'elegant', 'moody', 'fresh', 'warm'],
  suits: ['lobby', 'reception', 'corridor', 'bedroom', 'restaurant', 'bar', 'lounge', 'meeting room', 'spa', 'café', 'office']
};
const LIMITS = { subject: 3, style: 2, mood: 3, suits: 4, keywords: 8 };
const AI_PER_DAY = 30;
// UAH's commission on a hotel or business sale of an original, as a share of the artist's own price.
// The same price as on the web shop: one price everywhere. Recorded on each offer, so changing
// these later doesn't change what an artist already agreed to.
const DISPATCH_CHOICES = [7, 14, 21, 28];
const HOSPITALITY_COMMISSION = { member: 25, standard: 35 };

// The artist tiers for hotels and businesses.
//   First Walls: no hotel placement yet.   New Light: at least one (moved up automatically).
//   Landmark: 10 points with at least one placement, confirmed by UAH. Nobody moves down.
// Points: a hotel or business placement 3, a completed commission for one 3,
// and 1 for every £500 of sales through UAH (shop and gallery), added up over a career.
const TIERS = { first_walls: 'First Walls', new_light: 'New Light', landmark: 'Landmark' };
const POINTS = { placement: 3, commission: 3, salePounds: 500, landmark: 10 };
const EVENT_KINDS = ['placement', 'commission', 'sale'];
const NOTE_CHARS = 600;

const clean = (s, max) => (typeof s === 'string' ? s.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const idParam = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const HEX = /^#[0-9a-f]{6}$/i;

// Keep only words from the fixed lists (and a few free keywords).
function cleanTags(t) {
  const out = {};
  for (const k of Object.keys(VOCAB)) {
    const want = Array.isArray(t && t[k]) ? t[k].map(x => String(x).toLowerCase().trim()) : [];
    out[k] = [...new Set(want.filter(x => VOCAB[k].includes(x)))].slice(0, LIMITS[k]);
  }
  const kw = Array.isArray(t && t.keywords) ? t.keywords : [];
  out.keywords = [...new Set(kw.map(x => clean(String(x).toLowerCase(), 30)).filter(Boolean))].slice(0, LIMITS.keywords);
  return out;
}

// Colours come from the app. Checked, never trusted.
function cleanColours(c) {
  if (!c || typeof c !== 'object') return null;
  const palette = Array.isArray(c.palette) ? c.palette.filter(p => p && HEX.test(p.hex)).slice(0, 6)
    .map(p => ({ hex: p.hex.toLowerCase(), share: Math.max(0, Math.min(1, Number(p.share) || 0)), family: clean(p.family, 20) })) : [];
  if (!palette.length || !HEX.test(c.dominant)) return null;
  const pick = (v, list) => list.includes(v) ? v : null;
  return {
    dominant: c.dominant.toLowerCase(),
    palette,
    families: [...new Set(palette.map(p => p.family).filter(Boolean))].slice(0, 6),
    temperature: pick(c.temperature, ['warm', 'cool', 'neutral']),
    lightness: pick(c.lightness, ['light', 'mid', 'dark']),
    companions: {
      complementary: HEX.test(c.companions && c.companions.complementary) ? c.companions.complementary.toLowerCase() : null,
      analogous: Array.isArray(c.companions && c.companions.analogous) ? c.companions.analogous.filter(h => HEX.test(h)).slice(0, 2) : []
    }
  };
}

function tagPrompt(piece) {
  return `You catalogue artworks for Ulverston Art House, a gallery that also supplies art to hotels, restaurants and businesses. Look at this photo of an artwork and describe it for buyers and curators. Be accurate and plain: describe what is there, not what you hope is there.

The piece: "${piece.title}"${piece.medium ? `, ${piece.medium}` : ''}.

Choose ONLY from these lists, exact spelling:
subject (1 to 3): ${VOCAB.subject.join(', ')}
style (1 or 2): ${VOCAB.style.join(', ')}
mood (1 to 3): ${VOCAB.mood.join(', ')}
suits (the kinds of space it would genuinely work in, 1 to 4): ${VOCAB.suits.join(', ')}
Then up to 8 short free keywords a curator might search for (places, objects, seasons, light), lower case.
And one sentence, under 30 words, that a curator could read to a client.

Your entire response must be a single raw JSON object and nothing else. The first character must be { and the last }:
{"subject": [], "style": [], "mood": [], "suits": [], "keywords": [], "summary": ""}`;
}

function registerCatalogue(app, { pool, getSessionUser, storage, callClaudeMessages, notifyAdmin, sendEmail, hasActivePlan }) {
  let shop = null;   // set after the shop is registered
  const commissionFor = (user) => (user.is_admin || (hasActivePlan && hasActivePlan(user))) ? HOSPITALITY_COMMISSION.member : HOSPITALITY_COMMISSION.standard;
  async function schema() {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS artwork_index (
        piece_id INTEGER PRIMARY KEY REFERENCES pieces(id) ON DELETE CASCADE,
        version_id INTEGER,
        colours JSONB,
        orientation TEXT,
        aspect NUMERIC(6,3),
        tags JSONB,
        summary TEXT,
        ai_at TIMESTAMPTZ,
        edited_at TIMESTAMPTZ,
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS catalogue_entries (
        piece_id INTEGER PRIMARY KEY REFERENCES pieces(id) ON DELETE CASCADE,
        status TEXT NOT NULL,                 -- offered | included | declined | withdrawn
        original BOOLEAN NOT NULL DEFAULT false,
        prints BOOLEAN NOT NULL DEFAULT false,
        print_price INTEGER,
        note TEXT,
        admin_note TEXT,
        offered_at TIMESTAMPTZ DEFAULT NOW(),
        decided_at TIMESTAMPTZ
      );`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS open_to_commissions BOOLEAN NOT NULL DEFAULT false;`);
    // The place a piece shows: a county key from lib/regions.js, 'none' for work that isn't of a particular place, or null if not yet said.
    await pool.query(`ALTER TABLE catalogue_entries ADD COLUMN IF NOT EXISTS place_county TEXT;`);
    await pool.query(`ALTER TABLE catalogue_entries ADD COLUMN IF NOT EXISTS commission_pct INTEGER;`);
    await pool.query(`ALTER TABLE catalogue_entries ADD COLUMN IF NOT EXISTS original_sold_at TIMESTAMPTZ;`);
    // Where the original is: 'artist' (kept by the artist, sent when a hotel order is confirmed),
    // 'sending' (the artist is lodging it at UAH) or 'held' (at the gallery, ready to go).
    await pool.query(`ALTER TABLE catalogue_entries ADD COLUMN IF NOT EXISTS lodge TEXT NOT NULL DEFAULT 'artist';`);
    await pool.query(`ALTER TABLE catalogue_entries ADD COLUMN IF NOT EXISTS ready_to_hang BOOLEAN NOT NULL DEFAULT false;`);
    await pool.query(`ALTER TABLE catalogue_entries ADD COLUMN IF NOT EXISTS dispatch_days INTEGER NOT NULL DEFAULT 14;`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS hospitality_tier TEXT NOT NULL DEFAULT 'first_walls';`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS tier_changed_at TIMESTAMPTZ;`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS landmark_alerted_at TIMESTAMPTZ;`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS artist_events (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,                  -- placement | commission | sale
        amount INTEGER,                      -- pounds, the price the buyer paid
        piece_id INTEGER REFERENCES pieces(id) ON DELETE SET NULL,
        client TEXT,
        source TEXT NOT NULL,                -- shop | catalogue | gallery | manual
        note TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );`);
    await pool.query(`CREATE INDEX IF NOT EXISTS artist_events_user_idx ON artist_events(user_id);`);
    await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS artist_events_once_idx ON artist_events(piece_id, kind, source) WHERE piece_id IS NOT NULL AND source IN ('shop','catalogue');`);
    await pool.query(`CREATE TABLE IF NOT EXISTS index_ai_calls (user_id INTEGER NOT NULL, day DATE NOT NULL DEFAULT CURRENT_DATE, n INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (user_id, day));`);
  }

  async function ownPiece(req, res) {
    const user = await getSessionUser(req);
    if (!user) { res.status(401).json({ error: 'Please log in first.' }); return null; }
    const id = idParam(req.params.id);
    const piece = id && (await pool.query(`SELECT * FROM pieces WHERE id = $1 AND user_id = $2`, [id, user.id])).rows[0];
    if (!piece) { res.status(404).json({ error: 'Not found.' }); return null; }
    return { user, piece };
  }
  const fail = (res, err, what) => {
    if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message });
    console.error(what, err && err.message ? err.message : err);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  };

  const latestVersion = async (pieceId) => (await pool.query(
    `SELECT id, full_key, full_type FROM piece_versions WHERE piece_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`, [pieceId])).rows[0];

  function indexJson(r) {
    if (!r) return null;
    return { versionId: r.version_id, colours: r.colours || null, orientation: r.orientation, aspect: r.aspect != null ? Number(r.aspect) : null,
      tags: r.tags || null, summary: r.summary || '', suggestedAt: r.ai_at, editedAt: r.edited_at };
  }
  function entryJson(e) {
    if (!e) return null;
    return { status: e.status, original: e.original, prints: e.prints, printPrice: e.print_price, note: e.note || '', adminNote: e.admin_note || null, offeredAt: e.offered_at,
      commission: e.commission_pct, originalSold: !!e.original_sold_at, lodge: e.lodge || 'artist', readyToHang: !!e.ready_to_hang, dispatchDays: e.dispatch_days || 14,
      place: e.place_county || null, placeName: e.place_county === 'none' ? null : regions.countyName(e.place_county) };
  }
  const getIndex = async (pieceId) => (await pool.query(`SELECT * FROM artwork_index WHERE piece_id = $1`, [pieceId])).rows[0];

  // Ask the AI to tag the latest photo. Throws on failure.
  async function suggestTags(piece, userId) {
    if (userId) {
      const r = await pool.query(`INSERT INTO index_ai_calls (user_id) VALUES ($1) ON CONFLICT (user_id, day) DO UPDATE SET n = index_ai_calls.n + 1 RETURNING n`, [userId]);
      if (r.rows[0].n > AI_PER_DAY) throw Object.assign(new Error('That is enough suggestions for today. You can still edit the tags yourself.'), { status: 429 });
    }
    const v = await latestVersion(piece.id);
    if (!v) throw Object.assign(new Error('Add a photo of the piece first.'), { status: 400 });
    if (!storage) throw Object.assign(new Error('Picture storage is not set up.'), { status: 503 });
    const obj = await storage.get(v.full_key);
    if (!obj) throw Object.assign(new Error('Could not find the photo.'), { status: 404 });
    if (obj.buffer.length > 3.6 * 1024 * 1024) throw Object.assign(new Error('The photo is too large to read. Add a smaller photo.'), { status: 400 });
    const reply = await callClaudeMessages(tagPrompt(piece), [{ role: 'user', content: [
      { type: 'image', source: { type: 'base64', media_type: v.full_type, data: obj.buffer.toString('base64') } },
      { type: 'text', text: 'Catalogue this artwork.' }] }], 600, true, 60000);
    const tags = cleanTags(reply);
    const summary = clean(reply.summary, 240);
    await pool.query(`
      INSERT INTO artwork_index (piece_id, version_id, tags, summary, ai_at, updated_at) VALUES ($1, $2, $3, $4, NOW(), NOW())
      ON CONFLICT (piece_id) DO UPDATE SET version_id = EXCLUDED.version_id, tags = EXCLUDED.tags, summary = EXCLUDED.summary, ai_at = NOW(), updated_at = NOW()`,
      [piece.id, v.id, JSON.stringify(tags), summary || null]);
    return getIndex(piece.id);
  }

  // Make sure a piece has tags before it goes to the shop or the catalogue. Never throws.
  async function ensureIndexed(piece) {
    try {
      const r = await getIndex(piece.id);
      if (r && r.tags) return r;
      return await suggestTags(piece, null);
    } catch (e) { console.error('index: could not tag piece', piece.id, e.message); return getIndex(piece.id).catch(() => null); }
  }

  // ---------- the artist ----------
  app.get('/api/index/:id', async (req, res) => {
    try {
      const ctx = await ownPiece(req, res); if (!ctx) return;
      const e = (await pool.query(`SELECT * FROM catalogue_entries WHERE piece_id = $1`, [ctx.piece.id])).rows[0];
      res.json({ index: indexJson(await getIndex(ctx.piece.id)), catalogue: entryJson(e), openToCommissions: !!ctx.user.open_to_commissions, vocab: VOCAB,
        commission: commissionFor(ctx.user), commissionRates: HOSPITALITY_COMMISSION });
    } catch (err) { fail(res, err, 'index get error:'); }
  });

  // Colours and shape, measured in the app from the latest photo.
  app.post('/api/index/:id/colours', async (req, res) => {
    try {
      const ctx = await ownPiece(req, res); if (!ctx) return;
      const b = req.body || {};
      const colours = cleanColours(b.colours);
      if (!colours) return res.status(400).json({ error: 'Could not read the colours.' });
      const aspect = Number(b.aspect);
      const a = Number.isFinite(aspect) && aspect > 0.05 && aspect < 20 ? Math.round(aspect * 1000) / 1000 : null;
      const orientation = a == null ? null : a > 1.08 ? 'landscape' : a < 0.93 ? 'portrait' : 'square';
      const v = await latestVersion(ctx.piece.id);
      await pool.query(`
        INSERT INTO artwork_index (piece_id, version_id, colours, orientation, aspect, updated_at) VALUES ($1, $2, $3, $4, $5, NOW())
        ON CONFLICT (piece_id) DO UPDATE SET version_id = EXCLUDED.version_id, colours = EXCLUDED.colours, orientation = EXCLUDED.orientation, aspect = EXCLUDED.aspect, updated_at = NOW()`,
        [ctx.piece.id, v ? v.id : null, JSON.stringify(colours), orientation, a]);
      res.json({ index: indexJson(await getIndex(ctx.piece.id)) });
    } catch (err) { fail(res, err, 'index colours error:'); }
  });

  app.post('/api/index/:id/suggest', async (req, res) => {
    try {
      const ctx = await ownPiece(req, res); if (!ctx) return;
      res.json({ index: indexJson(await suggestTags(ctx.piece, ctx.user.id)) });
    } catch (err) { fail(res, err, 'index suggest error:'); }
  });

  // The artist's own corrections. Body: { tags: {subject, style, mood, suits, keywords}, summary }
  app.post('/api/index/:id/tags', async (req, res) => {
    try {
      const ctx = await ownPiece(req, res); if (!ctx) return;
      const b = req.body || {};
      const tags = cleanTags(b.tags);
      const summary = clean(b.summary, 240);
      await pool.query(`
        INSERT INTO artwork_index (piece_id, tags, summary, edited_at, updated_at) VALUES ($1, $2, $3, NOW(), NOW())
        ON CONFLICT (piece_id) DO UPDATE SET tags = EXCLUDED.tags, summary = EXCLUDED.summary, edited_at = NOW(), updated_at = NOW()`,
        [ctx.piece.id, JSON.stringify(tags), summary || null]);
      res.json({ index: indexJson(await getIndex(ctx.piece.id)) });
    } catch (err) { fail(res, err, 'index tags error:'); }
  });

  // Offer a piece to the hospitality catalogue. Body: { original, prints, printPrice, note }
  app.post('/api/catalogue/:id/offer', async (req, res) => {
    try {
      const ctx = await ownPiece(req, res); if (!ctx) return;
      if (hasActivePlan && !ctx.user.is_admin && !hasActivePlan(ctx.user)) return res.status(402).json({ error: 'The hotel collection is part of Shop plus, \u00a32.50 a month.', needsShopPlus: true });
      const b = req.body || {};
      const place = String(b.place || '');
      if (place !== 'none' && !regions.isCounty(place)) return res.status(400).json({ error: 'Say which county the piece shows, or that it isn\'t of a particular place.' });
      const is3D = regions.THREE_D.includes(ctx.piece.medium);
      if (is3D && b.prints) return res.status(400).json({ error: '3D works are offered as the original only.' });
      const original = !!b.original, prints = !!b.prints && !is3D;
      if (!original && !prints) return res.status(400).json({ error: 'Choose the original, prints, or both.' });
      if (original && !ctx.piece.price_original) return res.status(400).json({ error: 'Set a price for the original first, in the pricing guide.' });
      if (original && ctx.piece.shop_status === 'sold') return res.status(400).json({ error: 'The original has already sold. You can still offer prints.' });
      const pct = commissionFor(ctx.user);
      let printPrice = null;
      if (prints) {
        const n = Math.round(Number(String(b.printPrice || '').replace(/[£,\s]/g, '')));
        if (!Number.isFinite(n) || n < 1 || n > 100000) return res.status(400).json({ error: 'Give a price for each print, in whole pounds.' });
        printPrice = n;
      }
      if (!(await latestVersion(ctx.piece.id))) return res.status(400).json({ error: 'Add a photo of the piece first.' });
      if (!b.agree) return res.status(400).json({ error: 'Please agree to the commitments for hotel work.' });
      const dispatchDays = DISPATCH_CHOICES.includes(Number(b.dispatchDays)) ? Number(b.dispatchDays) : 14;
      const readyToHang = !!b.readyToHang;
      const prev = (await pool.query(`SELECT status, lodge FROM catalogue_entries WHERE piece_id = $1`, [ctx.piece.id])).rows[0];
      const lodge = !original ? 'artist' : b.where === 'uah' ? (prev && prev.lodge === 'held' ? 'held' : 'sending') : 'artist';
      if (prev && prev.status === 'included') {
        await pool.query(`UPDATE catalogue_entries SET original = $2, prints = $3, print_price = $4, note = $5, commission_pct = COALESCE(commission_pct, $6), lodge = $7, ready_to_hang = $8, dispatch_days = $9 WHERE piece_id = $1`,
          [ctx.piece.id, original, prints, printPrice, clean(b.note, NOTE_CHARS) || null, pct, lodge, readyToHang, dispatchDays]);
        if (lodge === 'sending' && prev.lodge !== 'sending') notifyAdmin(`Lodging at UAH: "${ctx.piece.title}"`, `<p>${ctx.user.artist_name || ctx.user.email} is sending the original of <b>${ctx.piece.title}</b> to the gallery for the hotel collection. Mark it received in the app when it arrives.</p>`).catch(() => {});
      } else {
        await pool.query(`
          INSERT INTO catalogue_entries (piece_id, status, original, prints, print_price, note, offered_at, decided_at, admin_note, commission_pct, lodge, ready_to_hang, dispatch_days)
          VALUES ($1, 'offered', $2, $3, $4, $5, NOW(), NULL, NULL, $6, $7, $8, $9)
          ON CONFLICT (piece_id) DO UPDATE SET status = 'offered', original = EXCLUDED.original, prints = EXCLUDED.prints, print_price = EXCLUDED.print_price,
            note = EXCLUDED.note, offered_at = NOW(), decided_at = NULL, admin_note = NULL, commission_pct = EXCLUDED.commission_pct,
            lodge = CASE WHEN catalogue_entries.lodge = 'held' AND EXCLUDED.lodge <> 'artist' THEN 'held' ELSE EXCLUDED.lodge END, ready_to_hang = EXCLUDED.ready_to_hang, dispatch_days = EXCLUDED.dispatch_days`,
          [ctx.piece.id, original, prints, printPrice, clean(b.note, NOTE_CHARS) || null, pct, lodge, readyToHang, dispatchDays]);
        notifyAdmin(`Catalogue offer: "${ctx.piece.title}"`,
          `<p>${ctx.user.artist_name || ctx.user.email} has offered <b>${ctx.piece.title}</b> to the hospitality catalogue${original ? ` (original at £${ctx.piece.price_original}, ${pct}% commission)` : ''}${prints ? `${original ? ' and' : ''} prints at £${printPrice} each` : ''}.${original ? ` The original ${lodge === 'artist' ? `stays with the artist (dispatch within ${dispatchDays} days of a confirmed order)` : 'will be lodged at the gallery'}${readyToHang ? ', framed ready to hang' : ', to be framed by UAH'}.` : ''}</p><p>Open the app → Account → Hospitality catalogue to include it.</p>`)
          .catch(e => console.error('catalogue notify failed', e.message));
      }
      await pool.query(`UPDATE catalogue_entries SET place_county = $2 WHERE piece_id = $1`, [ctx.piece.id, place]);
      await ensureIndexed(ctx.piece);
      const e = (await pool.query(`SELECT * FROM catalogue_entries WHERE piece_id = $1`, [ctx.piece.id])).rows[0];
      res.json({ catalogue: entryJson(e), index: indexJson(await getIndex(ctx.piece.id)) });
    } catch (err) { fail(res, err, 'catalogue offer error:'); }
  });

  app.post('/api/catalogue/:id/withdraw', async (req, res) => {
    try {
      const ctx = await ownPiece(req, res); if (!ctx) return;
      const r = await pool.query(`UPDATE catalogue_entries SET status = 'withdrawn', decided_at = NOW() WHERE piece_id = $1 AND status IN ('offered','included') RETURNING *`, [ctx.piece.id]);
      if (!r.rows.length) return res.status(409).json({ error: 'This piece is not in the catalogue.' });
      res.json({ catalogue: entryJson(r.rows[0]) });
    } catch (err) { fail(res, err, 'catalogue withdraw error:'); }
  });

  // Once, on the artist's profile. Body: { open }
  app.get('/api/counties', (req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.json({ counties: regions.COUNTIES.map(({ key, name, nation }) => ({ key, name, nation })) });
  });

  app.post('/api/catalogue/commissions', async (req, res) => {
    try {
      const user = await getSessionUser(req);
      if (!user) return res.status(401).json({ error: 'Please log in first.' });
      await pool.query(`UPDATE users SET open_to_commissions = $2 WHERE id = $1`, [user.id, !!(req.body || {}).open]);
      res.json({ openToCommissions: !!(req.body || {}).open });
    } catch (err) { fail(res, err, 'commissions error:'); }
  });

  // ---------- UAH ----------
  async function requireAdmin(req, res) {
    const user = await getSessionUser(req);
    if (!user) { res.status(401).json({ error: 'Please log in first.' }); return null; }
    if (!user.is_admin) { res.status(403).json({ error: 'Only UAH can do that.' }); return null; }
    return user;
  }

  app.get('/api/admin/catalogue', async (req, res) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      const r = await pool.query(`
        SELECT e.*, p.title, p.medium, p.price_original, p.shop_status, p.shop_width_cm, p.shop_height_cm, p.shop_framed, p.user_id,
          u.email, u.artist_name, u.open_to_commissions, u.hospitality_tier, i.colours, i.orientation, i.aspect, i.tags, i.summary,
          (SELECT v.id FROM piece_versions v WHERE v.piece_id = p.id ORDER BY v.created_at DESC, v.id DESC LIMIT 1) AS latest_version
        FROM catalogue_entries e JOIN pieces p ON p.id = e.piece_id JOIN users u ON u.id = p.user_id
        LEFT JOIN artwork_index i ON i.piece_id = p.id
        WHERE e.status IN ('offered','included') OR e.decided_at > NOW() - INTERVAL '30 days'
        ORDER BY (e.status = 'offered') DESC, e.offered_at DESC LIMIT 300`);
      res.json({ entries: r.rows.map(x => ({
        id: x.piece_id, title: x.title, medium: x.medium, artist: x.artist_name || x.email, email: x.email, openToCommissions: x.open_to_commissions,
        tier: x.hospitality_tier, tierName: TIERS[x.hospitality_tier] || TIERS.first_walls,
        status: x.status, original: x.original, prints: x.prints, price: x.price_original, printPrice: x.print_price, note: x.note || '', adminNote: x.admin_note || null,
        commission: x.commission_pct, originalSold: !!x.original_sold_at || x.shop_status === 'sold', lodge: x.lodge || 'artist', readyToHang: !!x.ready_to_hang, dispatchDays: x.dispatch_days || 14,
        size: x.shop_width_cm && x.shop_height_cm ? { w: Number(x.shop_width_cm), h: Number(x.shop_height_cm) } : null, framed: x.shop_framed,
        colours: x.colours, orientation: x.orientation, tags: x.tags, summary: x.summary || '',
        thumb: x.latest_version ? `/api/portfolio/image/${x.latest_version}/thumb` : null,
        full: x.latest_version ? `/api/portfolio/image/${x.latest_version}/full` : null
      })), vocab: VOCAB });
    } catch (err) { fail(res, err, 'admin catalogue error:'); }
  });

  // Body: { include: true } or { include: false, note }
  app.post('/api/admin/catalogue/:id', async (req, res) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      const id = idParam(req.params.id); if (!id) return res.status(404).json({ error: 'Not found.' });
      const b = req.body || {};
      const row = (await pool.query(`SELECT e.status, p.title, u.email FROM catalogue_entries e JOIN pieces p ON p.id = e.piece_id JOIN users u ON u.id = p.user_id WHERE e.piece_id = $1`, [id])).rows[0];
      if (!row) return res.status(404).json({ error: 'Not found.' });
      const note = clean(b.note, 300) || null;
      const status = b.include ? 'included' : 'declined';
      await pool.query(`UPDATE catalogue_entries SET status = $2, admin_note = $3, decided_at = NOW() WHERE piece_id = $1`, [id, status, b.include ? null : note]);
      if (sendEmail) sendEmail(row.email, b.include ? `"${row.title}" is in the UAH hospitality catalogue` : `About "${row.title}" and the UAH hospitality catalogue`,
        b.include ? `<p><b>${row.title}</b> is now in the UAH hospitality catalogue. When we put a package together for a hotel or business and your piece is part of it, we'll contact you to agree the details before anything is sold.</p>`
          : `<p>Thanks for offering <b>${row.title}</b> to the UAH hospitality catalogue. We haven't included it this time.</p>${note ? `<p>${note.replace(/[<>&]/g, '')}</p>` : ''}`)
        .catch(e => console.error('catalogue email failed', e.message));
      res.json({ ok: true, status });
    } catch (err) { fail(res, err, 'admin catalogue decide error:'); }
  });

  // The original has arrived at the gallery (or gone back to the artist). Body: { held }
  app.post('/api/admin/catalogue/:id/lodge', async (req, res) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      const id = idParam(req.params.id); if (!id) return res.status(404).json({ error: 'Not found.' });
      const held = !!(req.body || {}).held;
      const r = (await pool.query(`UPDATE catalogue_entries SET lodge = $2 WHERE piece_id = $1 RETURNING piece_id`, [id, held ? 'held' : 'artist'])).rows;
      if (!r.length) return res.status(404).json({ error: 'Not found.' });
      if (held && sendEmail) {
        const row = (await pool.query(`SELECT p.title, u.email FROM pieces p JOIN users u ON u.id = p.user_id WHERE p.id = $1`, [id])).rows[0];
        if (row) sendEmail(row.email, `"${row.title}" has arrived at UAH`, `<p>The original of <b>${row.title}</b> has arrived safely at Ulverston Art House. It's now shown to hotels as ready to go, which makes it a much easier choice for them.</p>`).catch(() => {});
      }
      res.json({ ok: true, lodge: held ? 'held' : 'artist' });
    } catch (err) { fail(res, err, 'admin lodge error:'); }
  });

  // The original sold to a hotel or business: mark it, and take it off the web shop.
  app.post('/api/admin/catalogue/:id/sold', async (req, res) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      const id = idParam(req.params.id); if (!id) return res.status(404).json({ error: 'Not found.' });
      const r = await pool.query(`UPDATE catalogue_entries SET original_sold_at = COALESCE(original_sold_at, NOW()) WHERE piece_id = $1 AND original = true RETURNING piece_id`, [id]);
      if (!r.rows.length) return res.status(404).json({ error: 'This piece is not in the catalogue as an original.' });
      const pc = (await pool.query(`SELECT user_id, price_original FROM pieces WHERE id = $1`, [id])).rows[0];
      await addEvent({ userId: pc.user_id, kind: 'placement', amount: pc.price_original, pieceId: id, client: clean((req.body || {}).client, 120) || null, source: 'catalogue' });
      let shopNote = null;
      if (shop) { try { await shop.soldElsewhere(id); } catch (e) { shopNote = 'Marked sold, but the shop listing could not be taken down: ' + e.message; } }
      res.json({ ok: true, shopNote });
    } catch (err) { fail(res, err, 'admin catalogue sold error:'); }
  });

  // ---------- tiers and points ----------
  async function standing(userId) {
    const u = (await pool.query(`SELECT id, hospitality_tier, tier_changed_at, landmark_alerted_at FROM users WHERE id = $1`, [userId])).rows[0];
    if (!u) return null;
    const ev = (await pool.query(`SELECT kind, COUNT(*)::int AS n, COALESCE(SUM(amount), 0)::int AS total FROM artist_events WHERE user_id = $1 GROUP BY kind`, [userId])).rows;
    const get = (k) => ev.find(e => e.kind === k) || { n: 0, total: 0 };
    const placements = get('placement').n, commissions = get('commission').n, sales = get('sale').total;
    const salePoints = Math.floor(sales / POINTS.salePounds);
    const points = placements * POINTS.placement + commissions * POINTS.commission + salePoints;
    const tier = TIERS[u.hospitality_tier] ? u.hospitality_tier : 'first_walls';
    return {
      tier, tierName: TIERS[tier], tierChangedAt: u.tier_changed_at,
      points, placements, commissions, sales, salePoints,
      towardsNextSalePoint: POINTS.salePounds - (sales % POINTS.salePounds),
      landmarkAt: POINTS.landmark,
      eligibleForLandmark: tier !== 'landmark' && placements >= 1 && points >= POINTS.landmark,
      alerted: !!u.landmark_alerted_at
    };
  }

  // After any new event: the first placement moves an artist to New Light; reaching Landmark
  // tells UAH, once, so they can confirm it.
  async function afterEvent(userId) {
    const st = await standing(userId); if (!st) return null;
    if (st.tier === 'first_walls' && st.placements >= 1) {
      await pool.query(`UPDATE users SET hospitality_tier = 'new_light', tier_changed_at = NOW() WHERE id = $1 AND hospitality_tier = 'first_walls'`, [userId]);
      const u = (await pool.query(`SELECT email FROM users WHERE id = $1`, [userId])).rows[0];
      if (sendEmail && u) sendEmail(u.email, 'You\'re now a New Light artist', `<p>Your work has been placed with a hotel or business through Ulverston Art House, so you've moved from <b>First Walls</b> to <b>New Light</b>.</p><p>Hotels choosing New Light artists know another hotel has already chosen you. Congratulations.</p>`)
        .catch(e => console.error('tier email failed', e.message));
    }
    const now = await standing(userId);
    if (now.eligibleForLandmark && !now.alerted) {
      await pool.query(`UPDATE users SET landmark_alerted_at = NOW() WHERE id = $1`, [userId]);
      const u = (await pool.query(`SELECT email, artist_name FROM users WHERE id = $1`, [userId])).rows[0];
      notifyAdmin(`Ready for Landmark: ${u.artist_name || u.email}`, `<p>${u.artist_name || u.email} has ${now.points} points (${now.placements} placement${now.placements === 1 ? '' : 's'}, £${now.sales} of sales). Open the app → Account → Hospitality catalogue → Artists to confirm the move to Landmark.</p>`)
        .catch(e => console.error('landmark notify failed', e.message));
    }
    return now;
  }

  async function addEvent(e) {
    const r = await pool.query(`INSERT INTO artist_events (user_id, kind, amount, piece_id, client, source, note) VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING RETURNING id`,
      [e.userId, e.kind, e.amount || null, e.pieceId || null, e.client || null, e.source, e.note || null]);
    if (r.rows.length) await afterEvent(e.userId);
    return r.rows.length > 0;
  }

  // Called by the shop when an original sells there: it counts as a sale for points.
  async function originalSold(pieceId) {
    await pool.query(`UPDATE catalogue_entries SET original_sold_at = COALESCE(original_sold_at, NOW()) WHERE piece_id = $1 AND original = true`, [pieceId]);
    const p = (await pool.query(`SELECT user_id, price_original FROM pieces WHERE id = $1`, [pieceId])).rows[0];
    if (p && p.price_original) await addEvent({ userId: p.user_id, kind: 'sale', amount: p.price_original, pieceId, source: 'shop' });
  }

  app.get('/api/catalogue/me', async (req, res) => {
    try {
      const user = await getSessionUser(req);
      if (!user) return res.status(401).json({ error: 'Please log in first.' });
      const st = await standing(user.id);
      const offered = (await pool.query(`SELECT COUNT(*)::int AS n FROM catalogue_entries e JOIN pieces p ON p.id = e.piece_id WHERE p.user_id = $1 AND e.status IN ('offered','included')`, [user.id])).rows[0].n;
      res.json({ ...st, alerted: undefined, offered, tiers: TIERS, rules: POINTS });
    } catch (err) { fail(res, err, 'catalogue me error:'); }
  });

  app.get('/api/admin/artists', async (req, res) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      const r = await pool.query(`
        SELECT DISTINCT u.id, u.email, u.artist_name, u.open_to_commissions FROM users u
        WHERE u.hospitality_tier <> 'first_walls'
           OR EXISTS (SELECT 1 FROM artist_events a WHERE a.user_id = u.id)
           OR EXISTS (SELECT 1 FROM catalogue_entries e JOIN pieces p ON p.id = e.piece_id WHERE p.user_id = u.id AND e.status IN ('offered','included'))
        LIMIT 500`);
      const artists = [];
      for (const u of r.rows) {
        const st = await standing(u.id);
        const events = (await pool.query(`SELECT a.id, a.kind, a.amount, a.client, a.source, a.note, a.created_at, p.title FROM artist_events a LEFT JOIN pieces p ON p.id = a.piece_id WHERE a.user_id = $1 ORDER BY a.created_at DESC LIMIT 20`, [u.id])).rows;
        artists.push({ id: u.id, name: u.artist_name || u.email, email: u.email, openToCommissions: u.open_to_commissions, ...st, alerted: undefined,
          events: events.map(e => ({ id: e.id, kind: e.kind, amount: e.amount, client: e.client, source: e.source, note: e.note, title: e.title, at: e.created_at })) });
      }
      const order = { landmark: 0, new_light: 1, first_walls: 2 };
      artists.sort((a, b) => (b.eligibleForLandmark - a.eligibleForLandmark) || (order[a.tier] - order[b.tier]) || (b.points - a.points));
      res.json({ artists, tiers: TIERS, rules: POINTS });
    } catch (err) { fail(res, err, 'admin artists error:'); }
  });

  // Record something that happened outside the app. Body: { kind, amount, client, note }
  app.post('/api/admin/artists/:id/event', async (req, res) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      const id = idParam(req.params.id); if (!id) return res.status(404).json({ error: 'Not found.' });
      const b = req.body || {};
      if (!EVENT_KINDS.includes(b.kind)) return res.status(400).json({ error: 'Choose what to record.' });
      let amount = null;
      if (b.kind === 'sale') {
        amount = Math.round(Number(String(b.amount || '').replace(/[£,\s]/g, '')));
        if (!Number.isFinite(amount) || amount < 1 || amount > 1000000) return res.status(400).json({ error: 'Give the sale price in whole pounds.' });
      }
      const client = clean(b.client, 120);
      if (b.kind !== 'sale' && !client) return res.status(400).json({ error: 'Name the hotel or business.' });
      if (!(await pool.query(`SELECT 1 FROM users WHERE id = $1`, [id])).rows.length) return res.status(404).json({ error: 'Not found.' });
      await addEvent({ userId: id, kind: b.kind, amount, client, source: b.kind === 'sale' ? 'gallery' : 'manual', note: clean(b.note, 300) });
      res.json({ ok: true, standing: await standing(id) });
    } catch (err) { fail(res, err, 'admin artist event error:'); }
  });

  app.post('/api/admin/artists/event/:eid/delete', async (req, res) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      const eid = idParam(req.params.eid); if (!eid) return res.status(404).json({ error: 'Not found.' });
      await pool.query(`DELETE FROM artist_events WHERE id = $1`, [eid]);
      res.json({ ok: true });
    } catch (err) { fail(res, err, 'admin artist event delete error:'); }
  });

  // UAH confirms the move to Landmark.
  app.post('/api/admin/artists/:id/landmark', async (req, res) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      const id = idParam(req.params.id); if (!id) return res.status(404).json({ error: 'Not found.' });
      const st = await standing(id); if (!st) return res.status(404).json({ error: 'Not found.' });
      if (!st.eligibleForLandmark) return res.status(400).json({ error: 'Not enough points yet.' });
      await pool.query(`UPDATE users SET hospitality_tier = 'landmark', tier_changed_at = NOW() WHERE id = $1`, [id]);
      const u = (await pool.query(`SELECT email FROM users WHERE id = $1`, [id])).rows[0];
      if (sendEmail) sendEmail(u.email, 'You\'re now a Landmark artist', `<p>Ulverston Art House has made you a <b>Landmark</b> artist: an artist hotels and businesses seek out. Thank you for the work that got you here.</p>`)
        .catch(e => console.error('landmark email failed', e.message));
      res.json({ ok: true });
    } catch (err) { fail(res, err, 'admin landmark error:'); }
  });

  return { schema, ensureIndexed, getIndex, originalSold, standing, setShop: (s) => { shop = s; }, VOCAB, HOSPITALITY_COMMISSION, TIERS };
}

module.exports = { registerCatalogue, cleanTags, cleanColours, VOCAB, HOSPITALITY_COMMISSION, TIERS, POINTS };
