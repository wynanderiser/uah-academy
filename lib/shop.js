const regions = require('./regions');
// Selling originals on the UAH web shop, straight from the app.
//
// The artist taps "Send to the UAH shop" on a priced piece. UAH sees it in the app and ticks
// Approve; the app then asks the small "UAH Academy Shop" plugin on ulverstonarthouse.co.uk
// to create the WooCommerce product in the artist's own Dokan store (matched by email), with
// the picture, price, size and description. Price changes after that go straight across,
// and the app checks back now and then so a sold piece shows as sold in the community.
//
// Settings (Render → Environment):
//   SHOP_URL     https://ulverstonarthouse.co.uk  (the WordPress site with the plugin)
//   SHOP_SECRET  a long random string; the same one goes in the plugin's settings page
// Until both are set, the app says the shop link isn't switched on yet.
//
// Every call to the plugin is signed: X-UAH-Timestamp and
// X-UAH-Signature = hex HMAC-SHA256(SHOP_SECRET, timestamp + "." + body).
// The plugin fetches the picture from a short-lived signed link back to this server.

const crypto = require('crypto');

const DESC_CHARS = 1500;
const NOTE_CHARS = 300;
const IMAGE_LINK_MINUTES = 30;
const STATUS_CHECK_MS = 10 * 60 * 1000;

const clean = (s, max) => (typeof s === 'string' ? s.replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max) : '');
const idParam = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const escHtml = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function shopConfig(env = process.env) {
  const url = String(env.SHOP_URL || '').trim().replace(/\/+$/, '');
  const secret = String(env.SHOP_SECRET || '').trim();
  if (!url || secret.length < 24) return null;
  let u; try { u = new URL(url); } catch { return null; }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (u.protocol !== 'https:' && !local) return null;
  return { url, secret };
}

function sign(secret, timestamp, body) {
  return crypto.createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');
}

function registerShop(app, { pool, getSessionUser, notifyAdmin, sendEmail, siteUrl, storage, catalogue, ripple, hasShopPlus }) {
  const shopPlus = (u) => !hasShopPlus || hasShopPlus(u);
  const cfg = () => shopConfig();

  async function callShop(path, payload) {
    const c = cfg(); if (!c) throw Object.assign(new Error('The UAH shop link is not switched on yet.'), { status: 503 });
    const body = JSON.stringify(payload);
    const ts = String(Math.floor(Date.now() / 1000));
    let r;
    try {
      r = await fetch(`${c.url}/wp-json/uah-academy/v1/${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-UAH-Timestamp': ts, 'X-UAH-Signature': sign(c.secret, ts, body) },
        body, signal: AbortSignal.timeout(60000)
      });
    } catch (e) {
      throw Object.assign(new Error('The UAH shop did not answer. Please try again in a minute.'), { status: 502 });
    }
    const text = await r.text();
    let data = null; try { data = JSON.parse(text); } catch { /* not JSON */ }
    if (!r.ok || !data) {
      const msg = data && (data.message || data.error);
      console.error('shop call failed', path, r.status, text.slice(0, 300));
      throw Object.assign(new Error(msg ? `The UAH shop said: ${msg}` : `The UAH shop answered with an error (${r.status}).`), { status: 502 });
    }
    return data;
  }

  // A link the plugin can fetch the picture from, good for half an hour.
  const imageSig = (vid, exp) => crypto.createHmac('sha256', cfg().secret).update(`image.${vid}.${exp}`).digest('hex').slice(0, 40);
  function imageLink(versionId) {
    const exp = Math.floor(Date.now() / 1000) + IMAGE_LINK_MINUTES * 60;
    return `${siteUrl.replace(/\/+$/, '')}/api/shop/image/${versionId}/${exp}/${imageSig(versionId, exp)}`;
  }

  // Shop plus means 0% commission in the Dokan shop. Tell the shop whenever that changes: 'plus' or 'shop'
  // is what the shop was last told, so nothing is sent twice. No shop yet: nothing to tell (asked again
  // when they open one).
  async function syncCommission(user) {
    if (!cfg() || !user || !user.email || user.is_admin) return null;
    const want = shopPlus(user) ? 'plus' : 'shop';
    if (user.shop_rate_synced === want) return want;
    const r = await callShop('commission', { email: user.email, shopPlus: want === 'plus' });
    if (!r.seller) return null;
    await pool.query(`UPDATE users SET shop_rate_synced = $2 WHERE id = $1`, [user.id, want]);
    return want;
  }
  // Now and then, catch the changes that happen by themselves: the free three months starting or ending,
  // the beta ending, a lapse. Only people with a shop (or who asked for one) are looked at.
  async function sweepCommissions() {
    if (!cfg()) return;
    const rows = (await pool.query(`SELECT * FROM users WHERE shop_rate_synced IS NOT NULL OR id IN (SELECT DISTINCT user_id FROM pieces WHERE shop_status IS NOT NULL) LIMIT 2000`)).rows;
    for (const u of rows) { try { await syncCommission(u); } catch (e) { console.error('shop commission sync', u.id, e.message); } }
  }
  setTimeout(() => { sweepCommissions().catch(() => {}); setInterval(() => sweepCommissions().catch(() => {}), 60 * 60 * 1000); }, 90 * 1000);

  async function schema() {
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS shop_rate_synced TEXT;`);
    await pool.query(`ALTER TABLE pieces ADD COLUMN IF NOT EXISTS shop_status TEXT;`);           // requested | listed | sold | withdrawn | declined
    await pool.query(`ALTER TABLE pieces ADD COLUMN IF NOT EXISTS shop_product_id INTEGER;`);
    await pool.query(`ALTER TABLE pieces ADD COLUMN IF NOT EXISTS shop_requested_at TIMESTAMPTZ;`);
    await pool.query(`ALTER TABLE pieces ADD COLUMN IF NOT EXISTS shop_width_cm NUMERIC(6,1);`);
    await pool.query(`ALTER TABLE pieces ADD COLUMN IF NOT EXISTS shop_height_cm NUMERIC(6,1);`);
    await pool.query(`ALTER TABLE pieces ADD COLUMN IF NOT EXISTS shop_depth_cm NUMERIC(6,1);`);   // 3D works
    await pool.query(`ALTER TABLE pieces ADD COLUMN IF NOT EXISTS shop_framed BOOLEAN NOT NULL DEFAULT false;`);
    await pool.query(`ALTER TABLE pieces ADD COLUMN IF NOT EXISTS shop_description TEXT;`);
    await pool.query(`ALTER TABLE pieces ADD COLUMN IF NOT EXISTS shop_note TEXT;`);
    await pool.query(`ALTER TABLE pieces ADD COLUMN IF NOT EXISTS shop_checked_at TIMESTAMPTZ;`);
  }

  async function requireUser(req, res) {
    const user = await getSessionUser(req);
    if (!user) { res.status(401).json({ error: 'Please log in first.' }); return null; }
    return user;
  }
  async function requireAdmin(req, res) {
    const user = await requireUser(req, res); if (!user) return null;
    if (!user.is_admin) { res.status(403).json({ error: 'Only UAH can do that.' }); return null; }
    return user;
  }
  const fail = (res, err, what) => {
    if (err.status && err.status < 500 || err.status === 502 || err.status === 503) return res.status(err.status).json({ error: err.message });
    console.error(what, err);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  };

  function shopJson(p) {
    if (!p.shop_status) return null;
    return {
      status: p.shop_status,
      requestedAt: p.shop_requested_at,
      widthCm: p.shop_width_cm != null ? Number(p.shop_width_cm) : null,
      heightCm: p.shop_height_cm != null ? Number(p.shop_height_cm) : null,
      depthCm: p.shop_depth_cm != null ? Number(p.shop_depth_cm) : null,
      framed: !!p.shop_framed,
      description: p.shop_description || '',
      note: p.shop_note || null
    };
  }

  const latestVersion = async (pieceId) => (await pool.query(
    `SELECT id FROM piece_versions WHERE piece_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`, [pieceId])).rows[0];

  // ---------- the picture, for the plugin ----------
  app.get('/api/shop/image/:vid/:exp/:sig', async (req, res) => {
    try {
      if (!cfg() || !storage) return res.status(404).end();
      const vid = idParam(req.params.vid), exp = Number(req.params.exp);
      if (!vid || !Number.isInteger(exp) || exp < Date.now() / 1000) return res.status(404).end();
      const want = imageSig(vid, exp), got = String(req.params.sig);
      if (got.length !== want.length || !crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want))) return res.status(404).end();
      const row = (await pool.query(`SELECT full_key, full_type FROM piece_versions WHERE id = $1`, [vid])).rows[0];
      if (!row) return res.status(404).end();
      const obj = await storage.get(row.full_key);
      if (!obj) return res.status(404).end();
      const ext = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[row.full_type] || 'jpg';
      res.setHeader('Content-Type', row.full_type);
      res.setHeader('Content-Disposition', `inline; filename="uah-academy-${vid}.${ext}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.end(obj.buffer);
    } catch (err) {
      console.error('shop image error:', err);
      res.status(500).end();
    }
  });

  // ---------- the artist ----------
  // Is the shop link on, and does this person have a seller account there?
  app.get('/api/shop/me', async (req, res) => {
    try {
      const user = await requireUser(req, res); if (!user) return;
      if (!cfg()) return res.json({ on: false });
      const r = await callShop('seller', { email: user.email });
      res.json({ on: true, seller: !!r.seller, storeName: r.storeName || null, storeUrl: r.storeUrl || null, bio: bioToText(r.bio), email: user.email, suggestedName: user.artist_name || '' });
    } catch (err) { fail(res, err, 'shop me error:'); }
  });

  // Shop bio: the Biography on the artist's Dokan store page. Members set their own; UAH can set any
  // shop's (for artists who sell on the website without the app). Plain text in, paragraphs out.
  const BIO_CHARS = 2000;
  function bioToHtml(t) {
    const esc = (x) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    return String(t || '').replace(/\r/g, '').trim().split(/\n{2,}/).map(p => p.trim()).filter(Boolean)
      .map(p => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
  }
  function bioToText(h) {
    return String(h || '').replace(/<\/p>\s*<p[^>]*>/gi, '\n\n').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&amp;/g, '&').trim();
  }
  function cleanBio(b) {
    const t = String(b == null ? '' : b).replace(/[\u0000-\u0008\u000B-\u001F]/g, '').trim();
    if (t.length > BIO_CHARS) throw Object.assign(new Error(`Please keep the bio to ${BIO_CHARS} characters.`), { status: 400 });
    return t;
  }
  app.post('/api/shop/bio', async (req, res) => {
    try {
      const user = await requireUser(req, res); if (!user) return;
      if (!cfg()) return res.status(503).json({ error: 'The UAH shop link is not switched on yet.' });
      const r = await callShop('bio', { email: user.email, bio: bioToHtml(cleanBio((req.body || {}).bio)) });
      res.json({ bio: bioToText(r.bio), storeUrl: r.storeUrl || null });
    } catch (err) { fail(res, err, 'shop bio error:'); }
  });
  app.get('/api/admin/shop/bio', async (req, res) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      if (!cfg()) return res.status(503).json({ error: 'The UAH shop link is not switched on yet.' });
      const email = String(req.query.email || '').trim().slice(0, 200);
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'Enter the email address their shop uses.' });
      const r = await callShop('seller', { email });
      if (!r.seller) return res.status(404).json({ error: 'There is no shop with that email address.' });
      res.json({ email, storeName: r.storeName, storeUrl: r.storeUrl || null, bio: bioToText(r.bio) });
    } catch (err) { fail(res, err, 'admin shop bio error:'); }
  });
  app.post('/api/admin/shop/bio', async (req, res) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      if (!cfg()) return res.status(503).json({ error: 'The UAH shop link is not switched on yet.' });
      const b = req.body || {}, email = String(b.email || '').trim().slice(0, 200);
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'Enter the email address their shop uses.' });
      const r = await callShop('bio', { email, bio: bioToHtml(cleanBio(b.bio)) });
      res.json({ email, storeName: r.storeName, storeUrl: r.storeUrl || null, bio: bioToText(r.bio) });
    } catch (err) { fail(res, err, 'admin shop bio save error:'); }
  });

  // Open a shop on ulverstonarthouse.co.uk for this member, or link the one they already have there
  // with the same email. One sign-up: the app is the way in. Body: { storeName }
  app.post('/api/shop/open', async (req, res) => {
    try {
      const user = await requireUser(req, res); if (!user) return;
      if (!shopPlus(user)) return res.status(402).json({ error: 'This is part of Shop plus, \u00a32.50 a month. You can join from the Shop plus page.', needsShopPlus: true });
      if (!cfg()) return res.status(503).json({ error: 'The UAH shop link is not switched on yet.' });
      const storeName = String((req.body || {}).storeName || '').replace(/[\u0000-\u001F<>]/g, ' ').trim().slice(0, 80);
      if (storeName.length < 2) return res.status(400).json({ error: 'Choose a name for your shop.' });
      const r = await callShop('open', { email: user.email, name: user.artist_name || '', storeName });
      await syncCommission(Object.assign({}, user, { shop_rate_synced: null })).catch(e => console.error('shop commission on open:', e.message));
      if (r.created && notifyAdmin) notifyAdmin(`New shop opened from the app: ${storeName}`, `<p>${user.artist_name || user.email} opened a shop on the UAH website from the app.</p>`).catch(() => {});
      res.json({ seller: true, storeName: r.storeName, storeUrl: r.storeUrl || null, created: !!r.created, linked: !r.created });
    } catch (err) { fail(res, err, 'shop open error:'); }
  });

  // Send a priced piece to UAH for approval. Body: { widthCm, heightCm, framed, description }
  app.post('/api/shop/request/:id', async (req, res) => {
    try {
      const user = await requireUser(req, res); if (!user) return;
      if (!shopPlus(user)) return res.status(402).json({ error: 'This is part of Shop plus, \u00a32.50 a month. You can join from the Shop plus page.', needsShopPlus: true });
      const id = idParam(req.params.id); if (!id) return res.status(404).json({ error: 'Not found.' });
      if (!cfg()) return res.status(503).json({ error: 'Sending to the UAH shop is not switched on yet. Use Sell now to list it yourself.' });
      const p = (await pool.query(`SELECT * FROM pieces WHERE id = $1 AND user_id = $2`, [id, user.id])).rows[0];
      if (!p) return res.status(404).json({ error: 'Not found.' });
      if (!p.price_original) return res.status(400).json({ error: 'Set a price for the original first.' });
      if (['requested', 'listed', 'sold'].includes(p.shop_status)) return res.status(409).json({ error: p.shop_status === 'requested' ? 'This piece is already waiting for UAH.' : 'This piece is already on the shop.' });
      if (!(await latestVersion(id))) return res.status(400).json({ error: 'This piece needs a photo first.' });
      const b = req.body || {};
      const size = (v) => { const n = Math.round(Number(v) * 10) / 10; return Number.isFinite(n) && n >= 1 && n <= 1000 ? n : null; };
      const w = size(b.widthCm), h = size(b.heightCm);
      if (!w || !h) return res.status(400).json({ error: 'Please give the size in centimetres, width and height.' });
      const description = clean(b.description, DESC_CHARS);
      const d = b.depthCm === '' || b.depthCm == null ? null : size(b.depthCm);

      const seller = await callShop('seller', { email: user.email });
      if (!seller.seller) return res.status(400).json({ error: `There's no seller account on the UAH shop for ${user.email} yet. Tap Sell now to set one up with this same email, then send it again.`, needsSeller: true });

      await pool.query(
        `UPDATE pieces SET shop_status = 'requested', shop_requested_at = NOW(), shop_width_cm = $3, shop_height_cm = $4, shop_framed = $5, shop_description = $6, shop_depth_cm = $7, shop_note = NULL
         WHERE id = $1 AND user_id = $2`, [id, user.id, w, h, !!b.framed && !d, description || null, d]);
      notifyAdmin(`Shop request: "${p.title}" at £${p.price_original}`,
        `<p>${escHtml(user.artist_name || user.email)} would like <b>${escHtml(p.title)}</b> (${escHtml(p.medium || 'artwork')}, ${w} × ${h}${d ? ` × ${d}` : ''} cm${b.framed && !d ? ', framed' : ''}) listed on the UAH shop at <b>£${p.price_original}</b>.</p><p>Open the app → Account → Shop requests to approve it.</p>`)
        .catch(e => console.error('shop notify failed', e.message));
      const fresh = (await pool.query(`SELECT * FROM pieces WHERE id = $1`, [id])).rows[0];
      if (catalogue) catalogue.ensureIndexed(fresh);   // tags for the shop, in the background
      res.json({ shop: shopJson(fresh) });
    } catch (err) { fail(res, err, 'shop request error:'); }
  });

  // Cancel a waiting request, or take a listed piece off the shop.
  app.post('/api/shop/withdraw/:id', async (req, res) => {
    try {
      const user = await requireUser(req, res); if (!user) return;
      const id = idParam(req.params.id); if (!id) return res.status(404).json({ error: 'Not found.' });
      const p = (await pool.query(`SELECT * FROM pieces WHERE id = $1 AND user_id = $2`, [id, user.id])).rows[0];
      if (!p) return res.status(404).json({ error: 'Not found.' });
      if (p.shop_status === 'listed' && p.shop_product_id) await callShop('withdraw', { productId: p.shop_product_id });
      else if (p.shop_status !== 'requested') return res.status(409).json({ error: 'This piece is not waiting or on the shop.' });
      await pool.query(`UPDATE pieces SET shop_status = 'withdrawn', shop_url = CASE WHEN shop_product_id IS NOT NULL THEN NULL ELSE shop_url END WHERE id = $1`, [id]);
      res.json({ shop: shopJson({ ...p, shop_status: 'withdrawn' }) });
    } catch (err) { fail(res, err, 'shop withdraw error:'); }
  });

  // Called after the artist saves new prices: a listed piece gets its new price on the shop.
  async function pushPrice(pieceId) {
    const p = (await pool.query(`SELECT * FROM pieces WHERE id = $1`, [pieceId])).rows[0];
    if (!p || p.shop_status !== 'listed' || !p.shop_product_id || !cfg()) return null;
    if (!p.price_original) {
      await callShop('withdraw', { productId: p.shop_product_id });
      await pool.query(`UPDATE pieces SET shop_status = 'withdrawn', shop_url = NULL WHERE id = $1`, [pieceId]);
      return 'withdrawn';
    }
    await callShop('price', { productId: p.shop_product_id, price: p.price_original });
    return 'updated';
  }

  // Sold yet? Checked in the background at most every ten minutes per piece.
  const checking = new Set();
  function checkSoon(rows) {
    if (!cfg()) return;
    const due = rows.filter(r => r.shop_status === 'listed' && r.shop_product_id && !checking.has(r.id)
      && (!r.shop_checked_at || Date.now() - new Date(r.shop_checked_at).getTime() > STATUS_CHECK_MS));
    if (!due.length) return;
    due.forEach(r => checking.add(r.id));
    (async () => {
      try {
        const r = await callShop('status', { productIds: due.map(d => d.shop_product_id) });
        for (const d of due) {
          const s = (r.products || []).find(x => Number(x.id) === Number(d.shop_product_id));
          if (!s || s.missing || (s.status !== 'publish' && !s.sold)) {
            await pool.query(`UPDATE pieces SET shop_status = 'withdrawn', shop_url = NULL, shop_checked_at = NOW() WHERE id = $1`, [d.id]);
          } else if (s.stockStatus === 'outofstock' || s.sold) {
            await pool.query(`UPDATE pieces SET shop_status = 'sold', shop_checked_at = NOW() WHERE id = $1`, [d.id]);
            if (catalogue) await catalogue.originalSold(d.id);
          } else {
            await pool.query(`UPDATE pieces SET shop_checked_at = NOW(), shop_url = COALESCE($2, shop_url) WHERE id = $1`, [d.id, s.url || null]);
          }
        }
      } catch (e) { console.error('shop status check failed:', e.message); }
      finally { due.forEach(r => checking.delete(r.id)); }
    })();
  }

  // ---------- UAH ----------
  app.get('/api/admin/shop', async (req, res) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      const r = await pool.query(
        `SELECT p.*, u.email, u.artist_name,
           (SELECT v.id FROM piece_versions v WHERE v.piece_id = p.id ORDER BY v.created_at DESC, v.id DESC LIMIT 1) AS latest_version
         FROM pieces p JOIN users u ON u.id = p.user_id
         WHERE p.shop_status = 'requested' OR (p.shop_status IN ('listed','sold','declined') AND p.shop_requested_at > NOW() - INTERVAL '60 days')
         ORDER BY (p.shop_status = 'requested') DESC, p.shop_requested_at DESC LIMIT 100`);
      res.json({
        on: !!cfg(),
        requests: r.rows.map(p => ({
          id: p.id, title: p.title, medium: p.medium, price: p.price_original, prints: p.price_prints,
          artist: p.artist_name || p.email, email: p.email, shopUrl: p.shop_url,
          thumb: p.latest_version ? `/api/portfolio/image/${p.latest_version}/thumb` : null,
          full: p.latest_version ? `/api/portfolio/image/${p.latest_version}/full` : null,
          shop: shopJson(p)
        }))
      });
    } catch (err) { fail(res, err, 'admin shop list error:'); }
  });

  // The tick. Body: { approve: true } or { approve: false, note }
  app.post('/api/admin/shop/:id', async (req, res) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      const id = idParam(req.params.id); if (!id) return res.status(404).json({ error: 'Not found.' });
      const p = (await pool.query(`SELECT p.*, u.email, u.artist_name FROM pieces p JOIN users u ON u.id = p.user_id WHERE p.id = $1`, [id])).rows[0];
      if (!p) return res.status(404).json({ error: 'Not found.' });
      if (p.shop_status !== 'requested') return res.status(409).json({ error: 'This piece is not waiting for approval.' });
      const b = req.body || {};
      const site = siteUrl.replace(/\/+$/, '');

      if (!b.approve) {
        const note = clean(b.note, NOTE_CHARS);
        await pool.query(`UPDATE pieces SET shop_status = 'declined', shop_note = $2 WHERE id = $1`, [id, note || null]);
        sendEmail(p.email, `About "${p.title}" on the UAH shop`,
          `<p>Thanks for sending <b>${escHtml(p.title)}</b> to the UAH shop. We haven't put it live this time.</p>${note ? `<p>${escHtml(note)}</p>` : ''}<p>You can change it and send it again from the piece in the app: <a href="${site}/app/#/piece/${id}">open it</a>.</p>`)
          .catch(e => console.error('shop decline email failed', e.message));
        return res.json({ ok: true, status: 'declined' });
      }

      const v = await latestVersion(id);
      if (!v) return res.status(400).json({ error: 'This piece has no photo.' });
      const idx = catalogue ? await catalogue.ensureIndexed(p) : null;
      const t = (idx && idx.tags) || {};
      // The place the piece shows (said when it's offered to hotels), as a county name for a matching shop tag.
      const placeRow = (await pool.query(`SELECT place_county FROM catalogue_entries WHERE piece_id = $1`, [id]).catch(() => ({ rows: [] }))).rows[0];
      const place = placeRow && placeRow.place_county && placeRow.place_county !== 'none' ? regions.countyName(placeRow.place_county) : null;
      const r = await callShop('list', {
        email: p.email,
        title: p.title,
        medium: p.medium || '',
        price: p.price_original,
        widthCm: p.shop_width_cm != null ? Number(p.shop_width_cm) : null,
        heightCm: p.shop_height_cm != null ? Number(p.shop_height_cm) : null,
        framed: !!p.shop_framed,
        description: [p.shop_description || '', p.shop_depth_cm != null ? `Size: ${Number(p.shop_width_cm)} × ${Number(p.shop_height_cm)} × ${Number(p.shop_depth_cm)} cm (width × height × depth). Delivery or collection arranged with Ulverston Art House.` : ''].filter(Boolean).join('\n\n'),
        artist: p.artist_name || '',
        imageUrl: imageLink(v.id),
        appPieceId: p.id,
        productId: p.shop_product_id || null,
        tags: { subject: t.subject || [], style: t.style || [], mood: t.mood || [], keywords: t.keywords || [] },
        colours: (idx && idx.colours && idx.colours.families) || [],
        orientation: (idx && idx.orientation) || '',
        place: place || ''
      });
      if (!r.productId) throw Object.assign(new Error('The UAH shop did not return a product.'), { status: 502 });
      await pool.query(`UPDATE pieces SET shop_status = 'listed', shop_product_id = $2, shop_url = $3, shop_checked_at = NOW(), shop_note = NULL WHERE id = $1`,
        [id, r.productId, r.url || null]);
      sendEmail(p.email, `"${p.title}" is now on the UAH shop`,
        `<p>Good news: <b>${escHtml(p.title)}</b> is live on the UAH shop at £${p.price_original}.</p>${r.url ? `<p><a href="${escHtml(r.url)}">See it on the shop</a></p>` : ''}<p>It shows in the community with a Buy button too. If you change its price in the app, the shop changes with it.</p>`)
        .catch(e => console.error('shop listed email failed', e.message));
      if (ripple) ripple.afterBuyable(id);
      res.json({ ok: true, status: 'listed', url: r.url || null });
    } catch (err) { fail(res, err, 'admin shop approve error:'); }
  });

  // The original sold somewhere else (to a hotel, through the catalogue): off the shop, and sold.
  async function soldElsewhere(pieceId) {
    const p = (await pool.query(`SELECT * FROM pieces WHERE id = $1`, [pieceId])).rows[0];
    if (!p) return;
    if (p.shop_status === 'listed' && p.shop_product_id && cfg()) await callShop('withdraw', { productId: p.shop_product_id });
    await pool.query(`UPDATE pieces SET shop_status = 'sold', shop_url = NULL WHERE id = $1`, [pieceId]);
  }

  return { schema, shopJson, pushPrice, checkSoon, soldElsewhere, syncCommission, sweepCommissions, configured: () => !!cfg() };
}

module.exports = { registerShop, shopConfig, sign };
