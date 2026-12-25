// Postcards of members' pieces, printed and posted by Prodigi.
//
// How an order flows:
//   1. The artist switches on "Offer postcards" for a piece that has a print file (JPEG or PNG, big enough).
//   2. A visitor buys on /postcard/<piece id>: Stripe takes £4.95 and the address (theirs, or a friend's).
//   3. Stripe's webhook calls onPaid(): the order is prepared for Prodigi (product, address, a link to the
//      print file) and, when PRODIGI_MODE=live, sent straight to Prodigi's Print API.
//   4. Prodigi calls back as the order moves through production; when it ships, the buyer gets tracking.
//
// Until PRODIGI_MODE is set to "live", nothing is sent to Prodigi and nothing is sold to the public:
// orders stop at "prepared" so UAH can check them, and the public page only works for admin accounts.
// UAH can still send one prepared order for real from the app, as a final test.
//
// Settings (Render, Environment):
//   PRODIGI_API_KEY          the key from Prodigi's dashboard (never in code)
//   PRODIGI_MODE             "test" (default) or "live"
//   PRODIGI_POSTCARD_SKU     Prodigi's product code for the postcard
//   PRODIGI_SHIPPING         Budget | Standard | Express (default Budget)
//   POSTCARD_PRICE_PENCE     default 495
//   POSTCARD_ROYALTY_PENCE   default 75 (what the artist earns per card)
//   PRODIGI_POSTCARD_FRONT   left (default) or right: which half of a double-sided card's print file is the front

const crypto = require('crypto');
const cardPrint = require('./postcard-print');

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const int = (v, d) => { const n = parseInt(v, 10); return Number.isFinite(n) && n >= 0 ? n : d; };
const money = (p) => '£' + (p / 100).toFixed(2);
// A 6 × 4 in postcard needs 1800 × 1200 px at 300 ppi; 1200 × 800 (200 ppi) still prints well.
const MIN_LONG = 1200, MIN_SHORT = 800;
const MAX_COPIES = 10;
// JSONB values go to Postgres as JSON text (node-postgres would turn a bare array into a Postgres array).
const J = (v) => v == null ? null : JSON.stringify(v);

function registerPostcards(app, { pool, express, getSessionUser, storage, stripeClient, sendEmail, notifyAdmin, siteUrl }) {
  const site = () => siteUrl || 'https://academy.ulverstonarthouse.co.uk';
  const cfg = () => {
    const key = process.env.PRODIGI_API_KEY || '';
    const sandbox = /^sandbox/i.test(key);
    return {
      key, sandbox,
      base: process.env.PRODIGI_API_URL || (sandbox ? 'https://api.sandbox.prodigi.com/v4.0' : 'https://api.prodigi.com/v4.0'),
      live: process.env.PRODIGI_MODE === 'live',
      sku: (process.env.PRODIGI_POSTCARD_SKU || '').trim(),
      shipping: ['Budget', 'Standard', 'Express', 'Overnight'].includes(process.env.PRODIGI_SHIPPING) ? process.env.PRODIGI_SHIPPING : 'Budget',
      price: int(process.env.POSTCARD_PRICE_PENCE, 495),
      royalty: int(process.env.POSTCARD_ROYALTY_PENCE, 75)
    };
  };
  // Prodigi's callbacks come to a URL with a secret in it; the order is then re-read from Prodigi anyway.
  const callbackToken = () => crypto.createHash('sha256').update('uah-postcards:' + (process.env.PRODIGI_API_KEY || '') + ':' + (process.env.SESSION_SECRET || '')).digest('hex').slice(0, 32);

  async function schema() {
    await pool.query(`ALTER TABLE print_files ADD COLUMN IF NOT EXISTS offer_postcards BOOLEAN NOT NULL DEFAULT false;`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS postcard_orders (
        id SERIAL PRIMARY KEY,
        piece_id INTEGER REFERENCES pieces(id) ON DELETE SET NULL,
        artist_id INTEGER,
        piece_title TEXT, artist_name TEXT,
        copies INTEGER NOT NULL DEFAULT 1,
        amount_pence INTEGER NOT NULL, royalty_pence INTEGER NOT NULL,
        gift BOOLEAN NOT NULL DEFAULT false, message TEXT,
        buyer_email TEXT, recipient JSONB,
        stripe_session_id TEXT UNIQUE,
        status TEXT NOT NULL DEFAULT 'pending',   -- pending | prepared | submitted | in_production | shipped | failed | cancelled
        is_test BOOLEAN NOT NULL DEFAULT false,
        asset_token TEXT,
        prodigi_id TEXT, prodigi_status TEXT,
        payload JSONB, response JSONB, tracking JSONB, error TEXT,
        buyer_told_shipped BOOLEAN NOT NULL DEFAULT false,
        created_at TIMESTAMPTZ DEFAULT NOW(), paid_at TIMESTAMPTZ, submitted_at TIMESTAMPTZ, shipped_at TIMESTAMPTZ, updated_at TIMESTAMPTZ DEFAULT NOW()
      );`);
    await pool.query(`CREATE INDEX IF NOT EXISTS postcard_orders_artist_idx ON postcard_orders(artist_id);`);
    await pool.query(`ALTER TABLE postcard_orders ADD COLUMN IF NOT EXISTS print_key TEXT;`);
  }

  // ---------- which pieces can be postcards ----------
  function suitability(pf) {
    if (!pf || pf.status !== 'ready') return { ok: false, reason: 'Add a print file first.' };
    if (!['JPEG', 'PNG'].concat(cardPrint.available() ? ['TIFF'] : []).includes(pf.format)) return { ok: false, reason: 'Postcards need the print file as a JPEG or PNG.' };
    const long = Math.max(pf.width, pf.height), short = Math.min(pf.width, pf.height);
    if (long < MIN_LONG || short < MIN_SHORT) return { ok: false, reason: `The print file is too small for a postcard (it needs at least ${MIN_LONG} × ${MIN_SHORT} px).` };
    return { ok: true };
  }
  async function forSale(pieceId) {
    const r = (await pool.query(`
      SELECT p.id, p.title, p.medium, p.user_id, u.artist_name, u.email AS artist_email,
             pf.status, pf.format, pf.width, pf.height, pf.file_key, pf.offer_postcards
      FROM pieces p JOIN users u ON u.id = p.user_id JOIN print_files pf ON pf.piece_id = p.id
      WHERE p.id = $1 AND p.visibility = 'public' AND NOT COALESCE(p.community_hidden, false) AND u.artist_name IS NOT NULL`, [pieceId])).rows[0];
    if (!r || !r.offer_postcards || !suitability(r).ok) return null;
    return r;
  }
  const idParam = (v) => { const n = parseInt(v, 10); return Number.isInteger(n) && n > 0 && n < 2147483647 ? n : null; };

  // The artist's switch. GET shows it; POST { on } changes it.
  async function ownPiece(req, res) {
    const user = await getSessionUser(req);
    if (!user) { res.status(401).json({ error: 'Please log in first.' }); return null; }
    const id = idParam(req.params.id);
    const p = id && (await pool.query(`SELECT * FROM pieces WHERE id = $1 AND user_id = $2`, [id, user.id])).rows[0];
    if (!p) { res.status(404).json({ error: 'Piece not found.' }); return null; }
    const pf = (await pool.query(`SELECT * FROM print_files WHERE piece_id = $1`, [id])).rows[0];
    return { user, p, pf };
  }
  function switchView(ctx) {
    const c = cfg(), s = suitability(ctx.pf);
    return { on: !!(ctx.pf && ctx.pf.offer_postcards && s.ok), ok: s.ok, reason: s.reason || null, price: money(c.price), royalty: money(c.royalty),
      public: ctx.p.visibility === 'public', link: `${site()}/postcard/${ctx.p.id}`, live: c.live };
  }
  app.get('/api/portfolio/pieces/:id/postcards', async (req, res) => {
    try { const ctx = await ownPiece(req, res); if (!ctx) return; res.json(switchView(ctx)); }
    catch (err) { console.error('postcards get error:', err); res.status(500).json({ error: 'Something went wrong.' }); }
  });
  app.post('/api/portfolio/pieces/:id/postcards', async (req, res) => {
    try {
      const ctx = await ownPiece(req, res); if (!ctx) return;
      const on = !!(req.body && req.body.on);
      if (on) { const s = suitability(ctx.pf); if (!s.ok) return res.status(400).json({ error: s.reason }); }
      if (ctx.pf) await pool.query(`UPDATE print_files SET offer_postcards = $2 WHERE piece_id = $1`, [ctx.p.id, on]);
      ctx.pf = (await pool.query(`SELECT * FROM print_files WHERE piece_id = $1`, [ctx.p.id])).rows[0];
      res.json(switchView(ctx));
    } catch (err) { console.error('postcards switch error:', err); res.status(500).json({ error: 'Something went wrong.' }); }
  });
  // What the artist has earned from postcards.
  app.get('/api/postcards/mine', async (req, res) => {
    try {
      const user = await getSessionUser(req); if (!user) return res.status(401).json({ error: 'Please log in first.' });
      const r = await pool.query(`SELECT piece_title, SUM(copies)::int AS cards, SUM(royalty_pence)::int AS earned FROM postcard_orders
        WHERE artist_id = $1 AND NOT is_test AND status IN ('submitted','in_production','shipped') GROUP BY piece_title ORDER BY 3 DESC`, [user.id]);
      res.json({ pieces: r.rows.map((x) => ({ title: x.piece_title, cards: x.cards, earned: money(x.earned) })), total: money(r.rows.reduce((a, x) => a + x.earned, 0)) });
    } catch (err) { console.error('postcards mine error:', err); res.status(500).json({ error: 'Something went wrong.' }); }
  });

  // ---------- Prodigi ----------
  async function prodigi(method, path, body) {
    const c = cfg();
    if (!c.key) throw new Error('PRODIGI_API_KEY is not set in Render.');
    const r = await fetch(c.base + path, { method, headers: { 'X-API-Key': c.key, 'Content-Type': 'application/json', Accept: 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch (e) { /* not JSON */ }
    if (!r.ok) { const msg = (json && (json.statusText || json.outcome || (json.failures && JSON.stringify(json.failures)))) || text.slice(0, 300) || r.statusText; const e = new Error(`Prodigi ${r.status}: ${msg}`); e.body = json; throw e; }
    return json;
  }
  // What Prodigi needs for a product (cached for an hour).
  const productCache = new Map();
  async function productInfo(sku) {
    const hit = productCache.get(sku); if (hit && Date.now() - hit.at < 3600e3) return hit.info;
    const r = await prodigi('GET', '/products/' + encodeURIComponent(sku));
    const v = r && r.product && (r.product.variants || [])[0];
    const area = v && v.printAreaSizes && v.printAreaSizes.default;
    const info = { width: area ? area.horizontalResolution : null, height: area ? area.verticalResolution : null };
    productCache.set(sku, { at: Date.now(), info }); return info;
  }
  // A double-sided card has its front and back side by side in one print file, much wider than tall.
  const isSpread = (info) => info && info.width && info.height && info.width / info.height > 2;
  // Build (once) the print file for an order's card: artwork on the front, words on the back.
  async function cardFile(order) {
    if (order.print_key) return order.print_key;
    if (!cardPrint.available()) throw new Error('The server can\'t build double-sided cards yet: sharp needs installing (upload package.json).');
    const pf = (await pool.query(`SELECT pf.file_key, pf.bytes, p.medium FROM print_files pf JOIN pieces p ON p.id = pf.piece_id WHERE pf.piece_id = $1`, [order.piece_id])).rows[0];
    let art = null;
    // The artist's print file is best; a very large one is swapped for the piece's own picture, which is ample for 6 × 4 in.
    if (pf && pf.file_key && (pf.bytes || 0) <= 80e6) { const o = await storage.get(pf.file_key); art = o && o.buffer; }
    if (!art) {
      const v = (await pool.query(`SELECT full_key FROM piece_versions WHERE piece_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`, [order.piece_id])).rows[0];
      const o = v && await storage.get(v.full_key); art = o && o.buffer;
    }
    if (!art) throw new Error('The artwork for this piece is missing.');
    const front = process.env.PRODIGI_POSTCARD_FRONT === 'right' ? 'right' : 'left';
    const buf = await cardPrint.buildPostcard(art, { title: order.piece_title, artist: order.artist_name, medium: pf && pf.medium ? pf.medium.charAt(0).toUpperCase() + pf.medium.slice(1) : null, message: order.gift ? order.message : null }, front);
    const key = `postcards/${order.id}-${crypto.randomBytes(6).toString('hex')}.jpg`;
    await storage.put(key, buf, 'image/jpeg');
    await pool.query(`UPDATE postcard_orders SET print_key = $2 WHERE id = $1`, [order.id, key]);
    order.print_key = key;
    return key;
  }

  // A link Prodigi can download the print file from: a signed R2 link (7 days), or our own route with a token.
  async function assetUrl(order, fileKey) {
    if (storage && storage.presignGet) { try { return await storage.presignGet(fileKey, 604800); } catch (e) { /* fall through */ } }
    return `${site()}/api/postcards/asset/${order.id}/${order.asset_token}`;
  }
  app.get('/api/postcards/asset/:id/:token', async (req, res) => {
    try {
      const id = idParam(req.params.id);
      const o = id && (await pool.query(`SELECT * FROM postcard_orders WHERE id = $1`, [id])).rows[0];
      if (!o || !o.asset_token || o.asset_token.length !== 48 || !crypto.timingSafeEqual(Buffer.from(o.asset_token), Buffer.from(String(req.params.token).padEnd(48).slice(0, 48)))) return res.status(404).end();
      if (['cancelled', 'shipped'].includes(o.status)) return res.status(404).end();
      const pf = o.print_key ? { file_key: o.print_key, format: 'JPEG' } : (await pool.query(`SELECT file_key, format FROM print_files WHERE piece_id = $1`, [o.piece_id])).rows[0];
      if (!pf || !pf.file_key || !storage) return res.status(404).end();
      if (storage.localPath) {
        res.setHeader('Content-Type', pf.format === 'PNG' ? 'image/png' : 'image/jpeg');
        return require('fs').createReadStream(storage.localPath(pf.file_key)).on('error', () => res.status(404).end()).pipe(res);
      }
      const obj = await storage.get(pf.file_key); if (!obj) return res.status(404).end();
      res.setHeader('Content-Type', pf.format === 'PNG' ? 'image/png' : 'image/jpeg');
      res.end(obj.buffer);
    } catch (err) { console.error('postcard asset error:', err.message); res.status(500).end(); }
  });

  async function preparePayload(order) {
    const c = cfg();
    if (!c.sku) throw new Error('PRODIGI_POSTCARD_SKU is not set in Render.');
    let fileKey;
    if (isSpread(await productInfo(c.sku))) fileKey = await cardFile(order);
    else {
      const pf = (await pool.query(`SELECT file_key, format FROM print_files WHERE piece_id = $1`, [order.piece_id])).rows[0];
      if (!pf || !pf.file_key) throw new Error('The print file for this piece is missing.');
      if (!['JPEG', 'PNG'].includes(pf.format)) throw new Error('This product needs the print file as a JPEG or PNG.');
      fileKey = pf.file_key;
    }
    const pf = { file_key: fileKey };
    const r = order.recipient || {};
    return {
      merchantReference: `UAH-PC-${order.id}`,
      idempotencyKey: `uah-postcard-${order.id}`,
      shippingMethod: c.shipping,
      callbackUrl: `${site()}/api/postcards/prodigi-callback/${callbackToken()}`,
      recipient: {
        name: r.name || 'Customer',
        email: order.gift ? undefined : (order.buyer_email || undefined),
        address: { line1: r.line1 || '', line2: r.line2 || undefined, postalOrZipCode: r.postcode || '', countryCode: r.country || 'GB', townOrCity: r.town || '', stateOrCounty: r.county || undefined }
      },
      items: [{ merchantReference: `piece-${order.piece_id}`, sku: c.sku, copies: order.copies, sizing: 'fillPrintArea', assets: [{ printArea: 'default', url: await assetUrl(order, pf.file_key) }] }],
      metadata: { pieceId: String(order.piece_id), artist: order.artist_name || '', gift: order.gift ? 'yes' : 'no' }
    };
  }
  // Send a prepared order to Prodigi. Used automatically in live mode, or by UAH by hand for the final test.
  async function submit(orderId) {
    const o = (await pool.query(`SELECT * FROM postcard_orders WHERE id = $1`, [orderId])).rows[0];
    if (!o) throw new Error('Order not found.');
    if (o.prodigi_id) return o;
    const payload = await preparePayload(o);
    try {
      const resp = await prodigi('POST', '/Orders', payload);
      const po = resp && resp.order;
      await pool.query(`UPDATE postcard_orders SET status = 'submitted', prodigi_id = $2, prodigi_status = $3, payload = $4, response = $5, submitted_at = NOW(), updated_at = NOW(), error = NULL WHERE id = $1`,
        [o.id, po && po.id, po && po.status && po.status.stage, J(redact(payload)), J(resp)]);
    } catch (e) {
      await pool.query(`UPDATE postcard_orders SET status = 'failed', error = $2, payload = $3, response = $4, updated_at = NOW() WHERE id = $1`, [o.id, e.message, J(redact(payload)), J(e.body || null)]);
      if (notifyAdmin) notifyAdmin(`Postcard order ${o.id} couldn't be sent to Prodigi`, `<p>${esc(e.message)}</p><p>Open Postcards in the app to look at it and try again.</p>`).catch(() => {});
      throw e;
    }
    return (await pool.query(`SELECT * FROM postcard_orders WHERE id = $1`, [o.id])).rows[0];
  }
  // File links are stored without their signature or token, so the database never holds a working link.
  function redact(payload) {
    const copy = JSON.parse(JSON.stringify(payload));
    (copy.items || []).forEach((it) => (it.assets || []).forEach((a) => { if (a.url) a.url = a.url.includes('/api/postcards/asset/') ? a.url.replace(/[0-9a-f]{48}$/, '…') : a.url.split('?')[0] + (a.url.includes('?') ? '?…' : ''); }));
    return copy;
  }

  // Called from the Stripe webhook when a postcard checkout is paid.
  async function onPaid(session) {
    const id = idParam(session.metadata && session.metadata.postcardOrderId);
    const o = id && (await pool.query(`SELECT * FROM postcard_orders WHERE id = $1`, [id])).rows[0];
    if (!o || o.status !== 'pending') return;
    const sd = (session.collected_information && session.collected_information.shipping_details) || session.shipping_details || {};
    const a = sd.address || {};
    const recipient = { name: sd.name || (session.customer_details && session.customer_details.name) || '', line1: a.line1 || '', line2: a.line2 || '', town: a.city || '', county: a.state || '', postcode: a.postal_code || '', country: a.country || 'GB' };
    const email = (session.customer_details && session.customer_details.email) || null;
    await pool.query(`UPDATE postcard_orders SET status = 'prepared', recipient = $2, buyer_email = $3, paid_at = NOW(), updated_at = NOW() WHERE id = $1`, [o.id, J(recipient), email]);
    const fresh = (await pool.query(`SELECT * FROM postcard_orders WHERE id = $1`, [o.id])).rows[0];
    let payload = null; try { payload = await preparePayload(fresh); await pool.query(`UPDATE postcard_orders SET payload = $2 WHERE id = $1`, [o.id, J(redact(payload))]); } catch (e) { await pool.query(`UPDATE postcard_orders SET error = $2 WHERE id = $1`, [o.id, e.message]); }
    if (cfg().live && payload) { try { await submit(o.id); } catch (e) { /* recorded and UAH told */ } }
    else if (notifyAdmin) notifyAdmin(`Postcard order ${o.id} is ready to check`, `<p>${esc(o.copies)} × postcard of <b>${esc(o.piece_title)}</b> by ${esc(o.artist_name)}. Postcards are in test mode, so it hasn't gone to Prodigi. Open Postcards in the app to check it.</p>`).catch(() => {});
    if (email && sendEmail) sendEmail(email, 'Your postcard order', `<p>Thank you. Your postcard of <b>${esc(o.piece_title)}</b> by ${esc(o.artist_name)} is being printed${o.gift ? ' and will be posted to your friend' : ''}. We'll email you when it's on its way.</p><p>${esc(o.artist_name)} earns from every postcard sold.</p><p>Ulverston Art House, 2–4 Brogden Street, Ulverston LA12 7AH</p>`).catch(() => {});
  }

  // Prodigi's progress updates. We trust nothing in the body except the order id, and re-read the order.
  app.post('/api/postcards/prodigi-callback/:token', express.json({ limit: '200kb' }), async (req, res) => {
    try {
      const want = callbackToken();
      if (String(req.params.token).length !== want.length || !crypto.timingSafeEqual(Buffer.from(String(req.params.token)), Buffer.from(want))) return res.status(404).end();
      const b = req.body || {};
      const pid = (b.data && b.data.order && b.data.order.id) || (b.order && b.order.id) || b.orderId;
      if (!pid || typeof pid !== 'string') return res.json({ ok: true });
      const o = (await pool.query(`SELECT * FROM postcard_orders WHERE prodigi_id = $1`, [pid])).rows[0];
      if (o) await refresh(o.id);
      res.json({ ok: true });
    } catch (err) { console.error('prodigi callback error:', err.message); res.json({ ok: true }); }
  });
  async function refresh(orderId) {
    const o = (await pool.query(`SELECT * FROM postcard_orders WHERE id = $1`, [orderId])).rows[0];
    if (!o || !o.prodigi_id) return o;
    const resp = await prodigi('GET', '/Orders/' + encodeURIComponent(o.prodigi_id));
    const po = resp && resp.order; if (!po) return o;
    const stage = po.status && po.status.stage;
    const ships = (po.shipments || []).filter((s) => s.tracking && (s.tracking.url || s.tracking.number)).map((s) => ({ carrier: s.carrier && (s.carrier.name || s.carrier.service), number: s.tracking.number, url: s.tracking.url }));
    const shipped = stage === 'Complete' || ships.length > 0;
    const status = stage === 'Cancelled' ? 'cancelled' : shipped ? 'shipped' : stage === 'InProgress' ? 'in_production' : o.status;
    await pool.query(`UPDATE postcard_orders SET prodigi_status = $2, status = $3, tracking = $4, shipped_at = CASE WHEN $3 = 'shipped' AND shipped_at IS NULL THEN NOW() ELSE shipped_at END, updated_at = NOW() WHERE id = $1`,
      [o.id, stage, status, J(ships.length ? ships : o.tracking)]);
    if (status === 'shipped' && !o.buyer_told_shipped && o.buyer_email && sendEmail && !o.is_test) {
      const t = ships[0];
      await sendEmail(o.buyer_email, 'Your postcard is on its way', `<p>Your postcard of <b>${esc(o.piece_title)}</b> by ${esc(o.artist_name)} has been posted${o.gift ? ' to your friend' : ''}.</p>${t && t.url ? `<p><a href="${esc(t.url)}">Track it here</a></p>` : ''}<p>Ulverston Art House</p>`).catch(() => {});
      await pool.query(`UPDATE postcard_orders SET buyer_told_shipped = true WHERE id = $1`, [o.id]);
    }
    return (await pool.query(`SELECT * FROM postcard_orders WHERE id = $1`, [o.id])).rows[0];
  }

  // ---------- buying ----------
  async function mayBuy(req) {
    if (cfg().live) return true;
    const u = await getSessionUser(req); return !!(u && u.is_admin);
  }
  app.post('/api/postcards/checkout', express.json(), async (req, res) => {
    try {
      if (!(await mayBuy(req))) return res.status(404).json({ error: 'Postcards aren\'t on sale yet.' });
      const b = req.body || {};
      const piece = await forSale(idParam(b.pieceId));
      if (!piece) return res.status(404).json({ error: 'Postcards of this piece aren\'t available.' });
      const c = cfg();
      const copies = Math.min(MAX_COPIES, Math.max(1, int(b.copies, 1)));
      const gift = !!b.gift, message = gift ? String(b.message || '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, 300) : null;
      const recent = await pool.query(`SELECT COUNT(*)::int AS n FROM postcard_orders WHERE status = 'pending' AND created_at > NOW() - INTERVAL '1 hour'`);
      if (recent.rows[0].n > 200) return res.status(429).json({ error: 'Lots of people are ordering just now. Please try again in a few minutes.' });
      const o = (await pool.query(`INSERT INTO postcard_orders (piece_id, artist_id, piece_title, artist_name, copies, amount_pence, royalty_pence, gift, message, asset_token)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [piece.id, piece.user_id, piece.title || 'Untitled', piece.artist_name, copies, c.price * copies, c.royalty * copies, gift, message, crypto.randomBytes(24).toString('hex')])).rows[0];
      const back = `${site()}/postcard/${piece.id}`;
      const session = await stripeClient.checkout.sessions.create({
        mode: 'payment',
        line_items: [{ price_data: { currency: 'gbp', unit_amount: c.price, product_data: { name: `Postcard: ${piece.title || 'Untitled'}`, description: `By ${piece.artist_name}. 6 × 4 in, printed and posted to a UK address.` } }, quantity: copies }],
        shipping_address_collection: { allowed_countries: ['GB'] },
        custom_text: { shipping_address: { message: gift ? 'Enter your friend\'s name and address: we post it straight to them.' : 'Where should we post your postcard?' } },
        success_url: `${back}?order=success`,
        cancel_url: `${back}?order=cancelled`,
        metadata: { postcardOrderId: String(o.id) }
      });
      await pool.query(`UPDATE postcard_orders SET stripe_session_id = $2 WHERE id = $1`, [o.id, session.id]);
      res.json({ url: session.url });
    } catch (err) { console.error('postcard checkout error:', err); res.status(500).json({ error: 'Could not start your order. Please try again.' }); }
  });

  app.get('/api/postcards/image/:id/:size', async (req, res) => {
    try {
      const piece = await forSale(idParam(req.params.id)); if (!piece || !storage) return res.status(404).end();
      const v = (await pool.query(`SELECT * FROM piece_versions WHERE piece_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`, [piece.id])).rows[0];
      if (!v) return res.status(404).end();
      const small = req.params.size === 'thumb';
      const obj = await storage.get(small ? v.thumb_key : v.full_key); if (!obj) return res.status(404).end();
      res.setHeader('Content-Type', small ? v.thumb_type : v.full_type);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.end(obj.buffer);
    } catch (err) { console.error('postcard image error:', err.message); res.status(500).end(); }
  });

  // The public page for one postcard.
  app.get('/postcard/:id', async (req, res) => {
    try {
      const piece = await forSale(idParam(req.params.id));
      const ok = piece && (await mayBuy(req));
      const c = cfg();
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      if (!ok) return res.status(404).end(page('Postcard', '<p class="muted">Postcards of this piece aren\'t available.</p>'));
      const result = req.query.order === 'success' ? '<p class="note ok">Thank you. Your order is in, and we\'ve emailed you a receipt.</p>' : req.query.order === 'cancelled' ? '<p class="note">Your order was cancelled, and you haven\'t been charged.</p>' : '';
      const test = c.live ? '' : '<p class="note">Test mode: only admin accounts can see this page, and orders stop before Prodigi.</p>';
      res.end(page(`Postcard: ${piece.title || 'Untitled'}`, `${test}${result}
        <div class="pc"><img src="/api/postcards/image/${piece.id}/full" alt="${esc(piece.title || 'The piece')}, by ${esc(piece.artist_name)}"></div>
        <p class="eyebrow">Postcard</p><h1>${esc(piece.title || 'Untitled')}</h1><p class="by">${esc(piece.artist_name)}${piece.medium ? ' · ' + esc(piece.medium) : ''}</p>
        <p><b>${money(c.price)}</b> each, 6 × 4 in, printed and posted to a UK address. ${esc(piece.artist_name)} earns from every postcard.</p>
        <form id="f">
          <fieldset><legend>Who is it for?</legend>
            <label><input type="radio" name="gift" value="0" checked> Send it to me</label>
            <label><input type="radio" name="gift" value="1"> Send it to a friend, with a message</label>
          </fieldset>
          <div id="msgBox" hidden><label for="msg">Your message</label><textarea id="msg" maxlength="300" rows="3" placeholder="Written on the back"></textarea><p class="small muted">You'll enter your friend's address at the next step.</p></div>
          <label for="copies">How many?</label><select id="copies">${[1, 2, 3, 4, 5].map((n) => `<option value="${n}">${n}</option>`).join('')}</select>
          <button type="submit" class="btn">Buy</button>
          <p id="err" class="small" role="alert"></p>
        </form>
        <script>
          var f = document.getElementById('f'), box = document.getElementById('msgBox');
          f.addEventListener('change', function(){ box.hidden = f.querySelector('input[name=gift]:checked').value !== '1'; });
          f.addEventListener('submit', function(e){
            e.preventDefault(); var b = f.querySelector('button'); b.disabled = true;
            fetch('/api/postcards/checkout', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pieceId: ${piece.id}, gift: f.querySelector('input[name=gift]:checked').value === '1', message: document.getElementById('msg').value, copies: +document.getElementById('copies').value }) })
              .then(function(r){ return r.json(); }).then(function(j){ if (j.url) location.href = j.url; else { document.getElementById('err').textContent = j.error || 'Something went wrong.'; b.disabled = false; } })
              .catch(function(){ document.getElementById('err').textContent = 'Something went wrong. Please try again.'; b.disabled = false; });
          });
        </script>`));
    } catch (err) { console.error('postcard page error:', err); res.status(500).send('Something went wrong.'); }
  });
  function page(title, body) {
    return `<!DOCTYPE html><html lang="en-GB"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)} · Ulverston Art House</title>
<style>body{margin:0;background:#F5EFE3;color:#14181F;font-family:'Work Sans',Arial,sans-serif;line-height:1.5}main{max-width:520px;margin:0 auto;padding:24px 20px 48px}
header{background:#1B2740;color:#EDE4D3;padding:14px 20px;font-size:13px;letter-spacing:.06em;text-transform:uppercase}h1{font-family:Georgia,serif;font-weight:500;color:#1B2740;margin:4px 0;font-size:30px}
.eyebrow{color:#6B2737;font-weight:600;font-size:13px;letter-spacing:.1em;text-transform:uppercase;margin:18px 0 0}.by{margin:0 0 12px;color:#4E473E}.pc{background:#fff;padding:12px;box-shadow:0 6px 18px rgba(0,0,0,.15)}.pc img{display:block;width:100%;aspect-ratio:3/2;object-fit:cover}
form{display:grid;gap:12px;margin-top:16px}fieldset{border:0;padding:0;margin:0;display:grid;gap:8px}legend{font-weight:600;margin-bottom:6px}label{display:flex;gap:8px;align-items:center;min-height:32px}
textarea,select{font:inherit;font-size:16px;padding:10px;border:1.5px solid #D9CFBC;border-radius:8px;background:#fff;width:100%;box-sizing:border-box}.btn{min-height:52px;border-radius:8px;border:0;background:#1B2740;color:#F5EFE3;font:inherit;font-weight:600;font-size:16px;cursor:pointer}
.small{font-size:13px}.muted{color:#4E473E}.note{background:#fff;border-left:4px solid #C9A227;padding:10px 12px;border-radius:4px}.note.ok{border-color:#2B8A3E}#err{color:#B3261E}</style></head>
<body><header>Ulverston Art House</header><main>${body}</main></body></html>`;
  }

  // ---------- UAH's side ----------
  async function admin(req, res) { const u = await getSessionUser(req); if (!u || !u.is_admin) { res.status(404).json({ error: 'Not found' }); return null; } return u; }
  const orderJson = (o) => ({ id: o.id, pieceId: o.piece_id, title: o.piece_title, artist: o.artist_name, copies: o.copies, amount: money(o.amount_pence), royalty: money(o.royalty_pence),
    gift: o.gift, message: o.message, buyer: o.buyer_email, recipient: o.recipient, status: o.status, test: o.is_test, prodigiId: o.prodigi_id, prodigiStatus: o.prodigi_status,
    tracking: o.tracking, error: o.error, payload: o.payload, printUrl: o.print_key ? `/api/admin/postcards/${o.id}/print` : null, created: o.created_at, paid: o.paid_at, submitted: o.submitted_at, shipped: o.shipped_at });
  app.get('/api/admin/postcards', async (req, res) => {
    try {
      if (!(await admin(req, res))) return;
      const c = cfg();
      const orders = (await pool.query(`SELECT * FROM postcard_orders WHERE status <> 'pending' OR created_at > NOW() - INTERVAL '2 days' ORDER BY id DESC LIMIT 100`)).rows;
      const pieces = (await pool.query(`SELECT p.id, p.title, u.artist_name, pf.format, pf.width, pf.height, p.visibility FROM print_files pf JOIN pieces p ON p.id = pf.piece_id JOIN users u ON u.id = p.user_id WHERE pf.offer_postcards ORDER BY p.id DESC LIMIT 100`)).rows;
      res.json({
        settings: { keySet: !!c.key, keyKind: !c.key ? null : c.sandbox ? 'sandbox' : /^live/i.test(c.key) ? 'live' : 'unknown', live: c.live, sku: c.sku || null, shipping: c.shipping, price: money(c.price), royalty: money(c.royalty) },
        orders: orders.map(orderJson),
        pieces: pieces.map((p) => ({ id: p.id, title: p.title, artist: p.artist_name, public: p.visibility === 'public', link: `${site()}/postcard/${p.id}` }))
      });
    } catch (err) { console.error('admin postcards error:', err); res.status(500).json({ error: 'Something went wrong.' }); }
  });
  // Look up a product: what Prodigi needs for it. Reading only, nothing ordered.
  app.post('/api/admin/postcards/product', express.json(), async (req, res) => {
    try {
      if (!(await admin(req, res))) return;
      const sku = String((req.body && req.body.sku) || cfg().sku || '').trim().toUpperCase();
      if (!/^[A-Z0-9_-]{3,60}$/.test(sku)) return res.status(400).json({ error: 'Enter a product code.' });
      const r = await prodigi('GET', '/products/' + encodeURIComponent(sku));
      const p = r && r.product;
      if (!p) return res.status(404).json({ error: 'Prodigi doesn\'t know that product code.' });
      const vars = p.variants || [];
      res.json({ sku: p.sku, description: p.description, dimensions: p.productDimensions, attributes: p.attributes,
        printAreas: vars[0] && vars[0].printAreaSizes, shipsToGB: vars.some((v) => (v.shipsTo || []).includes('GB')) });
    } catch (err) { res.status(502).json({ error: err.message }); }
  });
  // Price a postcard to a UK address. Reading only, nothing ordered.
  app.post('/api/admin/postcards/quote', express.json(), async (req, res) => {
    try {
      if (!(await admin(req, res))) return;
      const c = cfg();
      const sku = String((req.body && req.body.sku) || c.sku || '').trim().toUpperCase();
      if (!/^[A-Z0-9_-]{3,60}$/.test(sku)) return res.status(400).json({ error: 'Enter a product code.' });
      const copies = Math.min(MAX_COPIES, Math.max(1, int(req.body && req.body.copies, 1)));
      const r = await prodigi('POST', '/quotes', { shippingMethod: c.shipping, destinationCountryCode: 'GB', currencyCode: 'GBP', items: [{ sku, copies, attributes: {}, assets: [{ printArea: 'default' }] }] });
      const q = (r && r.quotes && r.quotes[0]) || null;
      res.json({ quote: q && { items: q.costSummary && q.costSummary.items, shipping: q.costSummary && q.costSummary.shipping, total: q.costSummary && q.costSummary.totalCost, tax: q.costSummary && q.costSummary.totalTax, method: q.shipmentMethod } });
    } catch (err) { res.status(502).json({ error: err.message }); }
  });
  // A test order without paying: prepared exactly as a real one would be, then stopped.
  app.post('/api/admin/postcards/test', express.json(), async (req, res) => {
    try {
      if (!(await admin(req, res))) return;
      const b = req.body || {};
      const pf = (await pool.query(`SELECT pf.*, p.title, p.user_id, u.artist_name FROM print_files pf JOIN pieces p ON p.id = pf.piece_id JOIN users u ON u.id = p.user_id WHERE pf.piece_id = $1`, [idParam(b.pieceId)])).rows[0];
      if (!pf) return res.status(404).json({ error: 'That piece has no print file.' });
      const s = suitability(pf); if (!s.ok) return res.status(400).json({ error: s.reason });
      const clean = (v, n) => String(v || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, n);
      const recipient = { name: clean(b.name, 80), line1: clean(b.line1, 120), line2: clean(b.line2, 120), town: clean(b.town, 80), county: clean(b.county, 80), postcode: clean(b.postcode, 12).toUpperCase(), country: 'GB' };
      if (!recipient.name || !recipient.line1 || !recipient.town || !recipient.postcode) return res.status(400).json({ error: 'Add a name, address, town and postcode.' });
      const c = cfg();
      const o = (await pool.query(`INSERT INTO postcard_orders (piece_id, artist_id, piece_title, artist_name, copies, amount_pence, royalty_pence, gift, message, recipient, status, is_test, asset_token, paid_at)
        VALUES ($1,$2,$3,$4,1,$5,$6,$7,$8,$9,'prepared',true,$10,NOW()) RETURNING *`,
        [pf.piece_id, pf.user_id, pf.title || 'Untitled', pf.artist_name, c.price, c.royalty, !!b.gift, b.gift ? clean(b.message, 300) : null, J(recipient), crypto.randomBytes(24).toString('hex')])).rows[0];
      let error = null;
      try { const payload = await preparePayload(o); await pool.query(`UPDATE postcard_orders SET payload = $2 WHERE id = $1`, [o.id, J(redact(payload))]); }
      catch (e) { error = e.message; await pool.query(`UPDATE postcard_orders SET error = $2 WHERE id = $1`, [o.id, e.message]); }
      res.json({ order: orderJson((await pool.query(`SELECT * FROM postcard_orders WHERE id = $1`, [o.id])).rows[0]), error });
    } catch (err) { console.error('postcard test error:', err); res.status(500).json({ error: 'Something went wrong.' }); }
  });
  // Send one prepared order to Prodigi for real (this one is printed, posted and charged).
  app.post('/api/admin/postcards/:id/send', express.json(), async (req, res) => {
    try {
      if (!(await admin(req, res))) return;
      if (!(req.body && req.body.confirm === true)) return res.status(400).json({ error: 'Please confirm.' });
      const o = await submit(idParam(req.params.id));
      res.json({ order: orderJson(o) });
    } catch (err) { res.status(502).json({ error: err.message }); }
  });
  // The card's print file, as it will be sent: for checking before sending one for real.
  app.get('/api/admin/postcards/:id/print', async (req, res) => {
    try {
      if (!(await admin(req, res))) return;
      const o = (await pool.query(`SELECT * FROM postcard_orders WHERE id = $1`, [idParam(req.params.id)])).rows[0];
      if (!o || !o.print_key) return res.status(404).end();
      const obj = await storage.get(o.print_key); if (!obj) return res.status(404).end();
      res.setHeader('Content-Type', 'image/jpeg'); res.setHeader('Cache-Control', 'no-store'); res.end(obj.buffer);
    } catch (err) { console.error('postcard print preview error:', err.message); res.status(500).end(); }
  });
  app.post('/api/admin/postcards/:id/refresh', async (req, res) => {
    try { if (!(await admin(req, res))) return; const o = await refresh(idParam(req.params.id)); res.json({ order: o ? orderJson(o) : null }); }
    catch (err) { res.status(502).json({ error: err.message }); }
  });
  app.post('/api/admin/postcards/:id/cancel', async (req, res) => {
    try {
      if (!(await admin(req, res))) return;
      const o = (await pool.query(`SELECT * FROM postcard_orders WHERE id = $1`, [idParam(req.params.id)])).rows[0];
      if (!o) return res.status(404).json({ error: 'Order not found.' });
      if (o.prodigi_id) return res.status(400).json({ error: 'It has gone to Prodigi already: cancel it in Prodigi\'s dashboard, and refund it in Stripe.' });
      await pool.query(`UPDATE postcard_orders SET status = 'cancelled', updated_at = NOW() WHERE id = $1`, [o.id]);
      res.json({ ok: true });
    } catch (err) { console.error('postcard cancel error:', err); res.status(500).json({ error: 'Something went wrong.' }); }
  });

  return { schema, onPaid };
}

module.exports = { registerPostcards };
