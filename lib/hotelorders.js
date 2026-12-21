// Hotel orders: one hotel, several artists, one delivery from the gallery.
//
// UAH starts an order from a hotel's enquiry (its proposal or shortlist). Each piece becomes an item:
//   ready     an original already held at the gallery
//   asked     the artist has been asked to send the original (or a print file) to UAH by a date
//   confirmed the artist has said yes, with the date they'll send it
//   received  it has arrived at the gallery
//   declined  the artist can't do it (UAH finds an alternative)
//   manual    a shop artist outside the app: UAH arranges it and updates the item by hand
// While an artist is asked, the piece is held for the hotel for HOLD_DAYS.
// When every item is ready, confirmed or received, UAH is told the delivery date it can give the hotel.

const HOLD_DAYS = 14;
const { THREE_D } = require('./regions');
const LEAD = { framing: 7, print: 7, delivery: 3, unknownDispatch: 21 };
const STATUSES = ['ready', 'asked', 'confirmed', 'received', 'declined', 'manual'];
const OK = ['ready', 'confirmed', 'received'];

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const idParam = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const day = (d) => new Date(d).toISOString().slice(0, 10);
const addDays = (d, n) => { const x = new Date(d); x.setUTCDate(x.getUTCDate() + n); return x; };
const niceDate = (d) => new Date(d).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/London' });

function registerHotelOrders(app, { pool, getSessionUser, notifyAdmin, sendEmail, siteUrl, hospitality }) {
  const site = String(siteUrl || '').replace(/\/+$/, '');

  async function schema() {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS hotel_orders (
        id SERIAL PRIMARY KEY,
        enquiry_id INTEGER REFERENCES hospitality_enquiries(id) ON DELETE SET NULL,
        business TEXT NOT NULL,
        route TEXT NOT NULL DEFAULT 'diy',          -- diy | full
        status TEXT NOT NULL DEFAULT 'gathering',   -- gathering | ready | delivered | cancelled
        created_at TIMESTAMPTZ DEFAULT NOW(),
        ready_at TIMESTAMPTZ,
        closed_at TIMESTAMPTZ
      );`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS hotel_order_items (
        id SERIAL PRIMARY KEY,
        order_id INTEGER NOT NULL REFERENCES hotel_orders(id) ON DELETE CASCADE,
        piece_key TEXT NOT NULL,
        piece_id INTEGER REFERENCES pieces(id) ON DELETE SET NULL,
        artist_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
        title TEXT, artist TEXT,
        format TEXT NOT NULL DEFAULT 'original',    -- original | print
        copies INTEGER NOT NULL DEFAULT 1,
        space TEXT,
        status TEXT NOT NULL,
        needs_framing BOOLEAN NOT NULL DEFAULT true,
        send_by DATE,
        ready_by DATE,
        hold_until TIMESTAMPTZ,
        artist_note TEXT,
        responded_at TIMESTAMPTZ
      );`);
    await pool.query(`CREATE INDEX IF NOT EXISTS hotel_items_artist ON hotel_order_items (artist_user_id, status);`);
  }

  // The date UAH can promise: the slowest piece to reach the gallery, plus framing or printing, plus delivery.
  function estimate(items) {
    const live = items.filter(i => i.status !== 'declined');
    if (!live.length) return null;
    let latest = new Date(), work = 0;
    for (const i of live) {
      const at = i.status === 'ready' || i.status === 'received' ? new Date() : i.ready_by ? new Date(i.ready_by) : i.send_by ? new Date(i.send_by) : addDays(new Date(), LEAD.unknownDispatch);
      if (at > latest) latest = at;
      work = Math.max(work, i.format === 'print' ? LEAD.print : i.needs_framing ? LEAD.framing : 0);
    }
    return day(addDays(latest, work + LEAD.delivery));
  }
  async function orderJson(o) {
    const items = (await pool.query(`SELECT * FROM hotel_order_items WHERE order_id = $1 ORDER BY space NULLS LAST, id`, [o.id])).rows;
    return {
      id: o.id, business: o.business, route: o.route, status: o.status, createdAt: o.created_at, enquiryId: o.enquiry_id,
      allConfirmed: items.length > 0 && items.every(i => OK.includes(i.status)), estimate: estimate(items),
      items: items.map(i => ({ id: i.id, key: i.piece_key, title: i.title, artist: i.artist, format: i.format, copies: i.copies, space: i.space, status: i.status,
        sendBy: i.send_by, readyBy: i.ready_by, note: i.artist_note, inApp: !!i.artist_user_id }))
    };
  }
  async function checkComplete(orderId) {
    const o = (await pool.query(`SELECT * FROM hotel_orders WHERE id = $1`, [orderId])).rows[0];
    if (!o || o.status !== 'gathering') return;
    const j = await orderJson(o);
    if (j.allConfirmed) {
      const won = (await pool.query(`UPDATE hotel_orders SET status = 'ready', ready_at = NOW() WHERE id = $1 AND status = 'gathering' RETURNING id`, [orderId])).rows.length;
      if (won && notifyAdmin) notifyAdmin(`All set for ${o.business}`, `<p>Every piece in the order for <b>${esc(o.business)}</b> is confirmed. You can promise delivery by <b>${esc(niceDate(j.estimate))}</b>.</p>
        <ul>${j.items.map(i => `<li>${esc(i.title)} (${esc(i.artist || '')}), ${i.format === 'print' ? `${i.copies} print${i.copies === 1 ? '' : 's'}` : 'original'}: ${esc(i.status)}${i.readyBy ? `, to UAH by ${esc(niceDate(i.readyBy))}` : ''}</li>`).join('')}</ul>`).catch(() => {});
    }
  }

  async function requireAdmin(req, res) {
    const user = await getSessionUser(req);
    if (!user || !user.is_admin) { res.status(403).json({ error: 'Admins only.' }); return null; }
    return user;
  }

  // UAH: start an order from an enquiry. Body: { enquiryId, route }
  app.post('/api/admin/hotel-orders', async (req, res) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      const b = req.body || {};
      const q = (await pool.query(`SELECT * FROM hospitality_enquiries WHERE id = $1`, [idParam(b.enquiryId)])).rows[0];
      if (!q) return res.status(404).json({ error: 'Enquiry not found.' });
      const existing = (await pool.query(`SELECT id FROM hotel_orders WHERE enquiry_id = $1 AND status <> 'cancelled'`, [q.id])).rows[0];
      if (existing) return res.status(409).json({ error: 'There is already an order for this enquiry.' });
      // What to order: the proposal's spaces if there is one, otherwise the shortlist as originals.
      let wanted = [];
      if (Array.isArray(q.brief) && q.brief.length) q.brief.forEach(sp => (sp.picks || []).forEach(k => wanted.push({ key: k, space: sp.name || sp.type, format: sp.format === 'prints' ? 'print' : 'original', copies: Math.max(1, Math.min(200, Number(sp.copies) || 1)) })));
      else (q.shortlist || []).forEach(k => wanted.push({ key: k, space: null, format: 'original', copies: 1 }));
      if (!wanted.length) return res.status(400).json({ error: 'This enquiry has no pieces chosen yet.' });
      const works = new Map((await hospitality.collection({ withHidden: true })).map(w => [w.key, w]));
      const route = b.route === 'full' || q.route === 'full' ? 'full' : 'diy';
      const o = (await pool.query(`INSERT INTO hotel_orders (enquiry_id, business, route) VALUES ($1, $2, $3) RETURNING *`, [q.id, q.business, route])).rows[0];
      const asks = [];
      for (const it of wanted) {
        const w = works.get(it.key);
        if (!w) continue;
        let format = it.format;
        if (format === 'print' && !(w.ready && w.ready.prints)) format = 'original';
        if (format === 'original' && !(w.ready && w.ready.original) && w.ready && w.ready.prints) format = 'print';
        const pieceId = w.source === 'academy' ? Number(w.key.slice(4)) : null;
        let e = null, owner = null;
        if (pieceId) {
          e = (await pool.query(`SELECT e.*, p.user_id, p.medium, u.email, u.artist_name FROM catalogue_entries e JOIN pieces p ON p.id = e.piece_id JOIN users u ON u.id = p.user_id WHERE e.piece_id = $1`, [pieceId])).rows[0];
          owner = e ? { id: e.user_id, email: e.email } : null;
        }
        let status, sendBy = null, hold = null;
        if (!owner) status = 'manual';
        else if (format === 'original' && e.lodge === 'held') status = 'ready';
        else { status = 'asked'; sendBy = day(addDays(new Date(), format === 'print' ? 3 : (e.dispatch_days || 14))); hold = addDays(new Date(), HOLD_DAYS); }
        const needsFraming = format === 'print' || !(e && (e.ready_to_hang || THREE_D.includes(e.medium)));
        const row = (await pool.query(`INSERT INTO hotel_order_items (order_id, piece_key, piece_id, artist_user_id, title, artist, format, copies, space, status, needs_framing, send_by, hold_until)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
          [o.id, it.key, pieceId, owner ? owner.id : null, w.title, w.artist, format, format === 'print' ? it.copies : 1, it.space, status, needsFraming, sendBy, hold])).rows[0];
        if (status === 'asked') asks.push({ row, owner, w });
      }
      // One email per artist, listing what's wanted.
      const byArtist = new Map();
      asks.forEach(a => { const l = byArtist.get(a.owner.id) || { owner: a.owner, list: [] }; l.list.push(a); byArtist.set(a.owner.id, l); });
      for (const { owner, list } of byArtist.values()) {
        if (!sendEmail) break;
        sendEmail(owner.email, 'A hotel would like your work',
          `<p>A hotel client of Ulverston Art House has chosen ${list.length === 1 ? 'a piece' : `${list.length} pieces`} of yours:</p>
           <ul>${list.map(a => `<li><b>${esc(a.w.title)}</b>: ${a.row.format === 'print' ? `${a.row.copies} print${a.row.copies === 1 ? '' : 's'} (we print and frame them here; we need your print file)` : 'the original'}, to reach the gallery by <b>${esc(niceDate(a.row.send_by))}</b></li>`).join('')}</ul>
           <p>Please say yes or no in the app, so we can give the hotel a delivery date.${list.some(a => a.row.format === 'original') ? ` We're holding the original${list.filter(a => a.row.format === 'original').length === 1 ? '' : 's'} for this hotel until ${esc(niceDate(addDays(new Date(), HOLD_DAYS)))}: please don't sell ${list.filter(a => a.row.format === 'original').length === 1 ? 'it' : 'them'} elsewhere until then.` : ''}</p>
           <p><a href="${site}/app/#/hotel-requests">Answer in the app</a></p>`).catch(e => console.error('hotel ask email failed', e.message));
      }
      await checkComplete(o.id);
      res.json({ order: await orderJson((await pool.query(`SELECT * FROM hotel_orders WHERE id = $1`, [o.id])).rows[0]) });
    } catch (err) { console.error('start hotel order error:', err); res.status(500).json({ error: 'Something went wrong.' }); }
  });

  app.get('/api/admin/hotel-orders', async (req, res) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      const rows = (await pool.query(`SELECT * FROM hotel_orders ORDER BY (status IN ('gathering','ready')) DESC, created_at DESC LIMIT 60`)).rows;
      const orders = []; for (const o of rows) orders.push(await orderJson(o));
      res.json({ orders, lead: LEAD });
    } catch (err) { console.error('hotel orders error:', err); res.status(500).json({ error: 'Something went wrong.' }); }
  });
  // UAH updates an item by hand. Body: { status, readyBy }
  app.post('/api/admin/hotel-orders/item/:id', async (req, res) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      const b = req.body || {};
      if (!STATUSES.includes(b.status)) return res.status(400).json({ error: 'Unknown status.' });
      const readyBy = /^\d{4}-\d{2}-\d{2}$/.test(String(b.readyBy || '')) ? b.readyBy : null;
      const r = (await pool.query(`UPDATE hotel_order_items SET status = $2, ready_by = COALESCE($3, ready_by), responded_at = NOW() WHERE id = $1 RETURNING order_id`, [idParam(req.params.id), b.status, readyBy])).rows[0];
      if (!r) return res.status(404).json({ error: 'Not found.' });
      await checkComplete(r.order_id);
      res.json({ ok: true });
    } catch (err) { console.error('hotel item error:', err); res.status(500).json({ error: 'Something went wrong.' }); }
  });
  // Body: { status: 'delivered' | 'cancelled' }
  app.post('/api/admin/hotel-orders/:id', async (req, res) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      const st = (req.body || {}).status;
      if (!['delivered', 'cancelled'].includes(st)) return res.status(400).json({ error: 'Unknown status.' });
      const r = (await pool.query(`UPDATE hotel_orders SET status = $2, closed_at = NOW() WHERE id = $1 RETURNING id`, [idParam(req.params.id), st])).rows[0];
      if (!r) return res.status(404).json({ error: 'Not found.' });
      // Release anything still held for the hotel.
      if (st === 'cancelled') await pool.query(`UPDATE hotel_order_items SET hold_until = NULL WHERE order_id = $1`, [r.id]);
      res.json({ ok: true });
    } catch (err) { console.error('hotel order status error:', err); res.status(500).json({ error: 'Something went wrong.' }); }
  });

  // Artists: what hotels have asked for. The hotel isn't named, so everything goes through UAH.
  app.get('/api/hotel-requests', async (req, res) => {
    try {
      const user = await getSessionUser(req);
      if (!user) return res.status(401).json({ error: 'Please log in.' });
      const rows = (await pool.query(`
        SELECT i.*, o.status AS order_status,
          (SELECT v.id FROM piece_versions v WHERE v.piece_id = i.piece_id ORDER BY v.created_at DESC, v.id DESC LIMIT 1) AS vid
          FROM hotel_order_items i JOIN hotel_orders o ON o.id = i.order_id
         WHERE i.artist_user_id = $1 AND o.status IN ('gathering','ready') AND i.status IN ('asked','confirmed','received')
         ORDER BY (i.status = 'asked') DESC, i.id DESC`, [user.id])).rows;
      res.json({ requests: rows.map(i => ({ id: i.id, pieceId: i.piece_id, title: i.title, format: i.format, copies: i.copies, status: i.status,
        sendBy: i.send_by, readyBy: i.ready_by, holdUntil: i.hold_until, thumb: i.vid ? `/api/portfolio/image/${i.vid}/thumb` : null })) });
    } catch (err) { console.error('hotel requests error:', err); res.status(500).json({ error: 'Something went wrong.' }); }
  });
  // Body: { yes, readyBy (YYYY-MM-DD), note }
  app.post('/api/hotel-requests/:id', async (req, res) => {
    try {
      const user = await getSessionUser(req);
      if (!user) return res.status(401).json({ error: 'Please log in.' });
      const b = req.body || {};
      const i = (await pool.query(`SELECT i.*, o.business, o.status AS order_status FROM hotel_order_items i JOIN hotel_orders o ON o.id = i.order_id WHERE i.id = $1 AND i.artist_user_id = $2`, [idParam(req.params.id), user.id])).rows[0];
      if (!i || !['gathering', 'ready'].includes(i.order_status)) return res.status(404).json({ error: 'Not found.' });
      if (!['asked', 'confirmed'].includes(i.status)) return res.status(409).json({ error: 'This has already been settled.' });
      const note = String(b.note || '').replace(/[\u0000-\u001F]/g, ' ').trim().slice(0, 400) || null;
      if (b.yes) {
        const readyBy = /^\d{4}-\d{2}-\d{2}$/.test(String(b.readyBy || '')) ? b.readyBy : day(i.send_by || addDays(new Date(), 14));
        if (new Date(readyBy) < addDays(new Date(), -1)) return res.status(400).json({ error: 'Choose a date from today onwards.' });
        if (new Date(readyBy) > addDays(new Date(), 120)) return res.status(400).json({ error: 'Choose a date within the next four months.' });
        await pool.query(`UPDATE hotel_order_items SET status = 'confirmed', ready_by = $2, artist_note = $3, responded_at = NOW() WHERE id = $1`, [i.id, readyBy, note]);
      } else {
        await pool.query(`UPDATE hotel_order_items SET status = 'declined', artist_note = $2, responded_at = NOW(), hold_until = NULL WHERE id = $1`, [i.id, note]);
        if (notifyAdmin) notifyAdmin(`Can't send: "${i.title}" for ${i.business}`, `<p>${esc(user.artist_name || user.email)} can't send <b>${esc(i.title)}</b> for the ${esc(i.business)} order.${note ? ` They said: "${esc(note)}"` : ''}</p><p>Find an alternative in the app: Account → Hotel page and enquiries.</p>`).catch(() => {});
      }
      await checkComplete(i.order_id);
      res.json({ ok: true });
    } catch (err) { console.error('hotel request answer error:', err); res.status(500).json({ error: 'Something went wrong.' }); }
  });

  // Is this piece held for a hotel? Used to warn before it's sold elsewhere.
  async function heldFor(pieceId) {
    return (await pool.query(`SELECT o.business FROM hotel_order_items i JOIN hotel_orders o ON o.id = i.order_id
      WHERE i.piece_id = $1 AND i.format = 'original' AND i.status IN ('asked','confirmed','received','ready') AND o.status IN ('gathering','ready')
        AND (i.hold_until IS NULL OR i.hold_until > NOW() OR i.status <> 'asked') LIMIT 1`, [pieceId])).rows[0] || null;
  }

  return { schema, heldFor, estimate };
}

module.exports = { registerHotelOrders, LEAD };
