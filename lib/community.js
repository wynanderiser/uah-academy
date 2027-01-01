// The Academy community: pieces members have shared from their portfolios, kind reactions,
// a weekly Gallery pick chosen by UAH, and the tools UAH needs to look after it.
//
// A piece is in the community when its owner has shared it (visibility 'public'), its owner
// is allowed to post, and UAH hasn't taken it down. While the community is in its founding
// phase (COMMUNITY_OPEN not set), only featured artists and admins can post; everyone who
// is logged in can look and react. Turning COMMUNITY_OPEN on lets every member post, and
// pieces they shared earlier appear straight away.

const REACTIONS = [
  { key: 'hang', emoji: '🖼️', label: "I'd hang this" },
  { key: 'colour', emoji: '🎨', label: 'Love the colour' },
  { key: 'moved', emoji: '🥹', label: 'This really moved me' },
  { key: 'buy', emoji: '💷', label: "I'd buy this" }
];
const REACTION_KEYS = REACTIONS.map(r => r.key);
const PAGE = 24;
const NAME_CHARS = 40;
const NOTE_CHARS = 240;
const COMMENT_CHARS = 600;
const COMMENTS_PER_DAY = 30;

const clean = (s, max) => (typeof s === 'string' ? s.replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '');
const idParam = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };

function registerCommunity(app, { pool, getSessionUser, hasActivePlan, planStatuses, betaOpen, notifyAdmin, shop, ripple }) {
  const communityOpen = () => /^(1|true|on|yes)$/i.test(process.env.COMMUNITY_OPEN || '');
  const canComment = (user) => !!user && (user.is_admin || user.featured_artist || hasActivePlan(user));
  const commentsToday = new Map();
  const canPost = (user) => !!user && (user.is_admin || user.featured_artist || (communityOpen() && hasActivePlan(user)));

  async function schema() {
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS artist_name TEXT;`);
    await pool.query(`ALTER TABLE pieces ADD COLUMN IF NOT EXISTS shared_at TIMESTAMPTZ;`);
    await pool.query(`ALTER TABLE pieces ADD COLUMN IF NOT EXISTS community_hidden BOOLEAN NOT NULL DEFAULT false;`);
    await pool.query(`ALTER TABLE pieces ADD COLUMN IF NOT EXISTS pick_at TIMESTAMPTZ;`);
    await pool.query(`ALTER TABLE pieces ADD COLUMN IF NOT EXISTS pick_note TEXT;`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS piece_reactions (
        piece_id INTEGER NOT NULL REFERENCES pieces(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        kind TEXT NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        PRIMARY KEY (piece_id, user_id, kind)
      );
    `);
    await pool.query(`ALTER TABLE pieces ADD COLUMN IF NOT EXISTS comments_open BOOLEAN NOT NULL DEFAULT false;`);
    await pool.query(`ALTER TABLE pieces ADD COLUMN IF NOT EXISTS price_original INTEGER;`);
    await pool.query(`ALTER TABLE pieces ADD COLUMN IF NOT EXISTS price_prints INTEGER;`);
    await pool.query(`ALTER TABLE pieces ADD COLUMN IF NOT EXISTS shop_url TEXT;`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS piece_comments (
        id SERIAL PRIMARY KEY,
        piece_id INTEGER NOT NULL REFERENCES pieces(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        body TEXT NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    await pool.query(`CREATE INDEX IF NOT EXISTS piece_comments_piece ON piece_comments (piece_id, created_at);`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS community_reports (
        id SERIAL PRIMARY KEY,
        piece_id INTEGER NOT NULL REFERENCES pieces(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        reason TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    await pool.query(`ALTER TABLE community_reports ADD COLUMN IF NOT EXISTS comment_id INTEGER;`);
  }

  // Which pieces are in the community: shared, not taken down, the owner has a community name,
  // and the owner may post (the same rule as canPost, written in SQL so paging stays exact).
  const BASE = `p.visibility = 'public' AND NOT p.community_hidden AND u.artist_name IS NOT NULL`;
  function posterSql() {
    if (!communityOpen()) return `(u.is_admin OR u.featured_artist)`;
    const statuses = (planStatuses || []).map(s => `'${String(s).replace(/'/g, "''")}'`).join(',') || `''`;
    return `(u.is_admin OR u.featured_artist OR u.subscription_status IN (${statuses}) OR u.shop_status IN (${statuses})${betaOpen && betaOpen() ? ' OR u.beta_member' : ''})`;
  }

  const LATEST = `COALESCE(p.shared_at, p.updated_at) DESC, p.id DESC`;
  async function loadPieces(where, params, user, limit, order = LATEST, offset = 0) {
    const rows = (await pool.query(
      `SELECT p.*, u.artist_name, u.is_admin AS u_admin, u.featured_artist AS u_featured, u.id AS u_id,
              (SELECT v.id FROM piece_versions v WHERE v.piece_id = p.id ORDER BY v.created_at DESC, v.id DESC LIMIT 1) AS latest_version
         FROM pieces p JOIN users u ON u.id = p.user_id
        WHERE ${where} AND ${posterSql()}
        ORDER BY ${order}
        LIMIT ${Number(limit)} OFFSET ${Math.max(0, Number(offset) || 0)}`, params)).rows;
    if (shop) shop.checkSoon(rows);
    return withReactions(rows.filter(r => r.latest_version), user);
  }

  async function withReactions(rows, user) {
    const ids = rows.map(r => r.id);
    const counts = ids.length ? (await pool.query(`SELECT piece_id, kind, COUNT(*)::int AS n FROM piece_reactions WHERE piece_id = ANY($1) GROUP BY piece_id, kind`, [ids])).rows : [];
    const mine = ids.length && user ? (await pool.query(`SELECT piece_id, kind FROM piece_reactions WHERE piece_id = ANY($1) AND user_id = $2`, [ids, user.id])).rows : [];
    const ccounts = ids.length ? (await pool.query(`SELECT piece_id, COUNT(*)::int AS n FROM piece_comments WHERE piece_id = ANY($1) GROUP BY piece_id`, [ids])).rows : [];
    return rows.map(r => ({
      id: r.id,
      title: r.title || 'Untitled',
      medium: r.medium,
      artist: { id: r.user_id, name: r.artist_name },
      sharedAt: r.shared_at || r.updated_at,
      image: { full: `/api/portfolio/image/${r.latest_version}/full`, thumb: `/api/portfolio/image/${r.latest_version}/thumb` },
      reactions: Object.fromEntries(REACTION_KEYS.map(k => [k, (counts.find(c => c.piece_id === r.id && c.kind === k) || { n: 0 }).n])),
      mine: mine.filter(m => m.piece_id === r.id).map(m => m.kind),
      own: !!user && user.id === r.user_id,
      pick: r.pick_at ? { at: r.pick_at, note: r.pick_note } : null,
      choice: !!r.choice_at,
      commentsOpen: !!r.comments_open,
      sale: r.shop_status === 'sold' ? { sold: true, original: r.price_original || null, prints: r.price_prints || null, shopUrl: null }
        : (r.price_original || r.price_prints) ? { original: r.price_original || null, prints: r.price_prints || null, shopUrl: r.shop_url || null } : null,
      commentCount: r.comments_open ? (ccounts.find(c => c.piece_id === r.id) || { n: 0 }).n : 0
    }));
  }

  async function requireUser(req, res) {
    const user = await getSessionUser(req);
    if (!user) { res.status(401).json({ error: 'Please log in to see the community.' }); return null; }
    return user;
  }

  // Ways to look at the community. Each is a filter and an order on the same shared pieces.
  //   latest   newest first (the default, with this week's Gallery pick on top)
  //   moving   most "I'd hang this", "I'd buy this" and "This really moved me" from different members in the last 7 days
  //   new      each artist's first few shared pieces, so newcomers are seen
  //   critique pieces whose artist has invited comments
  //   sale     priced or on the UAH shop, and not sold
  // Any view can also be narrowed to one medium.
  const NEW_VOICE_PIECES = 3;
  const MOVING = `(SELECT COUNT(DISTINCT r.user_id) FROM piece_reactions r WHERE r.piece_id = p.id AND r.kind IN ('hang','buy','moved') AND r.created_at > NOW() - INTERVAL '7 days')`;
  const VIEWS = {
    latest: { where: '', order: LATEST },
    moving: { where: ` AND ${MOVING} > 0`, order: `${MOVING} DESC, ${LATEST}` },
    new: { where: ` AND (SELECT COUNT(*) FROM pieces q WHERE q.user_id = p.user_id AND q.visibility = 'public' AND NOT q.community_hidden
                       AND (COALESCE(q.shared_at, q.updated_at), q.id) < (COALESCE(p.shared_at, p.updated_at), p.id)) < ${NEW_VOICE_PIECES}`, order: LATEST },
    critique: { where: ` AND p.comments_open`, order: LATEST },
    sale: { where: ` AND (p.price_original IS NOT NULL OR p.price_prints IS NOT NULL OR p.shop_status = 'listed') AND COALESCE(p.shop_status, '') <> 'sold'`, order: LATEST }
  };
  app.get('/api/community', async (req, res) => {
    try {
      const user = await requireUser(req, res); if (!user) return;
      const view = VIEWS[req.query.view] ? String(req.query.view) : 'latest';
      const medium = /^[a-z_-]{1,30}$/.test(String(req.query.medium || '')) ? String(req.query.medium) : null;
      const before = view === 'latest' ? idParam(req.query.before) : null;
      const offset = view === 'latest' ? 0 : Math.min(5000, Math.max(0, Number(req.query.offset) || 0));
      let where = BASE + VIEWS[view].where;
      const params = [];
      if (medium) { params.push(medium); where += ` AND p.medium = $${params.length}`; }
      if (before) {
        params.push(before);
        where += ` AND (COALESCE(p.shared_at, p.updated_at), p.id) < (SELECT COALESCE(shared_at, updated_at), id FROM pieces WHERE id = $${params.length})`;
      }
      const pieces = await loadPieces(where, params, user, PAGE + 1, VIEWS[view].order, offset);
      let pick = null;
      if (!before && !offset && view === 'latest' && !medium) {
        const picks = await loadPieces(`${BASE} AND p.pick_at IS NOT NULL`, [], user, 1);
        pick = picks[0] || null;
      }
      res.json({
        pieces: pieces.slice(0, PAGE),
        more: pieces.length > PAGE,
        view, medium,
        pick,
        reactions: REACTIONS,
        open: communityOpen(),
        canPost: canPost(user),
        artistName: user.artist_name || null
      });
    } catch (err) {
      console.error('community feed error:', err);
      res.status(500).json({ error: 'Could not load the community. Please try again.' });
    }
  });

  // One piece, for its own page.
  app.get('/api/community/piece/:id', async (req, res) => {
    try {
      const user = await requireUser(req, res); if (!user) return;
      const id = idParam(req.params.id); if (!id) return res.status(404).json({ error: 'Not found.' });
      const list = await loadPieces(`p.id = $1 AND ${BASE}`, [id], user, 1);
      if (!list.length) return res.status(404).json({ error: "This piece isn't in the community any more." });
      const piece = list[0];
      const comments = piece.commentsOpen ? await loadComments(piece, user) : [];
      res.json({ piece, comments, reactions: REACTIONS, isAdmin: !!user.is_admin, canComment: canComment(user), myName: user.artist_name || null });
    } catch (err) {
      console.error('community piece error:', err);
      res.status(500).json({ error: 'Could not load this piece.' });
    }
  });

  // An artist's shared work.
  app.get('/api/community/artist/:id', async (req, res) => {
    try {
      const user = await requireUser(req, res); if (!user) return;
      const id = idParam(req.params.id); if (!id) return res.status(404).json({ error: 'Not found.' });
      const owner = (await pool.query(`SELECT * FROM users WHERE id = $1`, [id])).rows[0];
      if (!owner || !owner.artist_name || !canPost(owner)) return res.status(404).json({ error: 'Artist not found.' });
      const pieces = await loadPieces(`p.user_id = $1 AND ${BASE}`, [id], user, 200);
      res.json({ artist: { id: owner.id, name: owner.artist_name, featured: !!owner.featured_artist }, pieces, reactions: REACTIONS });
    } catch (err) {
      console.error('community artist error:', err);
      res.status(500).json({ error: 'Could not load this artist.' });
    }
  });

  // React, or take a reaction back. Body: { kind, on }
  app.post('/api/community/piece/:id/react', async (req, res) => {
    try {
      const user = await requireUser(req, res); if (!user) return;
      const id = idParam(req.params.id); if (!id) return res.status(404).json({ error: 'Not found.' });
      const kind = req.body && req.body.kind;
      if (!REACTION_KEYS.includes(kind)) return res.status(400).json({ error: 'Unknown reaction.' });
      const list = await loadPieces(`p.id = $1 AND ${BASE}`, [id], user, 1);
      if (!list.length) return res.status(404).json({ error: "This piece isn't in the community any more." });
      if (list[0].own) return res.status(400).json({ error: "You can't react to your own piece." });
      if (req.body.on === false) await pool.query(`DELETE FROM piece_reactions WHERE piece_id = $1 AND user_id = $2 AND kind = $3`, [id, user.id, kind]);
      else {
        await pool.query(`INSERT INTO piece_reactions (piece_id, user_id, kind) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [id, user.id, kind]);
        if (ripple) ripple.afterReaction(id);
      }
      const fresh = await withReactions([{ ...(await pool.query(`SELECT p.*, u.artist_name, (SELECT v.id FROM piece_versions v WHERE v.piece_id = p.id ORDER BY v.created_at DESC, v.id DESC LIMIT 1) AS latest_version FROM pieces p JOIN users u ON u.id = p.user_id WHERE p.id = $1`, [id])).rows[0] }], user);
      res.json({ reactions: fresh[0].reactions, mine: fresh[0].mine });
    } catch (err) {
      console.error('community react error:', err);
      res.status(500).json({ error: 'Could not save that. Please try again.' });
    }
  });

  // Report a piece to UAH. UAH gets an email and decides; nothing is hidden automatically.
  app.post('/api/community/piece/:id/report', async (req, res) => {
    try {
      const user = await requireUser(req, res); if (!user) return;
      const id = idParam(req.params.id); if (!id) return res.status(404).json({ error: 'Not found.' });
      const reason = clean(req.body && req.body.reason, 400);
      const p = (await pool.query(`SELECT p.title, u.artist_name, u.email FROM pieces p JOIN users u ON u.id = p.user_id WHERE p.id = $1`, [id])).rows[0];
      if (!p) return res.status(404).json({ error: 'Not found.' });
      await pool.query(`INSERT INTO community_reports (piece_id, user_id, reason) VALUES ($1, $2, $3)`, [id, user.id, reason || null]);
      if (notifyAdmin) {
        notifyAdmin(`Community report: "${p.title || 'Untitled'}" by ${p.artist_name}`,
          `<p>${user.email} reported a piece in the Academy community.</p><p><b>Piece:</b> ${escapeHtml(p.title || 'Untitled')} (id ${id})<br><b>Artist:</b> ${escapeHtml(p.artist_name || '')} (${escapeHtml(p.email)})<br><b>Reason:</b> ${escapeHtml(reason || 'none given')}</p><p>Open it in the app at /app/#/c/${id} while logged in as an admin to take it down if needed.</p>`
        ).catch(e => console.error('report email failed:', e));
      }
      res.json({ ok: true });
    } catch (err) {
      console.error('community report error:', err);
      res.status(500).json({ error: 'Could not send that. Please try again.' });
    }
  });

  async function loadComments(piece, user) {
    const rows = (await pool.query(
      `SELECT c.*, u.artist_name FROM piece_comments c JOIN users u ON u.id = c.user_id
        WHERE c.piece_id = $1 ORDER BY c.created_at, c.id`, [piece.id])).rows;
    return rows.map(c => ({
      id: c.id, body: c.body, createdAt: c.created_at,
      author: { id: c.user_id, name: c.artist_name || 'A member' },
      mine: c.user_id === user.id,
      canDelete: c.user_id === user.id || piece.own || !!user.is_admin
    }));
  }

  // Write a comment, on a piece whose artist has invited them. Body: { body }
  app.post('/api/community/piece/:id/comments', async (req, res) => {
    try {
      const user = await requireUser(req, res); if (!user) return;
      const id = idParam(req.params.id); if (!id) return res.status(404).json({ error: 'Not found.' });
      if (!canComment(user)) return res.status(403).json({ error: 'Comments are for Academy members. Join to have your say.' });
      if (!user.artist_name) return res.status(400).json({ error: 'Please choose the name shown with your comments first.', needName: true });
      const list = await loadPieces(`p.id = $1 AND ${BASE}`, [id], user, 1);
      if (!list.length) return res.status(404).json({ error: "This piece isn't in the community any more." });
      if (!list[0].commentsOpen) return res.status(403).json({ error: "The artist hasn't invited comments on this piece." });
      const body = String((req.body && req.body.body) || '').replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, COMMENT_CHARS);
      if (body.length < 2) return res.status(400).json({ error: 'Please write a little more.' });
      const day = new Date().toISOString().slice(0, 10);
      const e = commentsToday.get(user.id);
      const n = e && e.day === day ? e.n : 0;
      if (n >= COMMENTS_PER_DAY && !user.is_admin) return res.status(429).json({ error: "That's a lot of comments for one day. Please come back tomorrow." });
      commentsToday.set(user.id, { day, n: n + 1 });
      await pool.query(`INSERT INTO piece_comments (piece_id, user_id, body) VALUES ($1, $2, $3)`, [id, user.id, body]);
      res.json({ comments: await loadComments(list[0], user) });
    } catch (err) {
      console.error('community comment error:', err);
      res.status(500).json({ error: 'Could not post that. Please try again.' });
    }
  });

  // Delete a comment: its writer, the artist whose piece it's on, or an admin.
  app.post('/api/community/comment/:id/delete', async (req, res) => {
    try {
      const user = await requireUser(req, res); if (!user) return;
      const id = idParam(req.params.id); if (!id) return res.status(404).json({ error: 'Not found.' });
      const c = (await pool.query(`SELECT c.*, p.user_id AS owner FROM piece_comments c JOIN pieces p ON p.id = c.piece_id WHERE c.id = $1`, [id])).rows[0];
      if (!c) return res.status(404).json({ error: 'That comment has already gone.' });
      if (!(c.user_id === user.id || c.owner === user.id || user.is_admin)) return res.status(403).json({ error: "You can't delete that comment." });
      await pool.query(`DELETE FROM piece_comments WHERE id = $1`, [id]);
      res.json({ ok: true });
    } catch (err) {
      console.error('community comment delete error:', err);
      res.status(500).json({ error: 'Could not delete that. Please try again.' });
    }
  });

  // Report a comment to UAH.
  app.post('/api/community/comment/:id/report', async (req, res) => {
    try {
      const user = await requireUser(req, res); if (!user) return;
      const id = idParam(req.params.id); if (!id) return res.status(404).json({ error: 'Not found.' });
      const c = (await pool.query(`SELECT c.*, u.artist_name, u.email, p.title FROM piece_comments c JOIN users u ON u.id = c.user_id JOIN pieces p ON p.id = c.piece_id WHERE c.id = $1`, [id])).rows[0];
      if (!c) return res.status(404).json({ error: 'That comment has already gone.' });
      const reason = clean(req.body && req.body.reason, 400);
      await pool.query(`INSERT INTO community_reports (piece_id, user_id, reason, comment_id) VALUES ($1, $2, $3, $4)`, [c.piece_id, user.id, reason || null, id]);
      if (notifyAdmin) {
        notifyAdmin(`Community report: a comment on "${c.title || 'Untitled'}"`,
          `<p>${escapeHtml(user.email)} reported a comment in the Academy community.</p><p><b>Comment:</b> ${escapeHtml(c.body)}</p><p><b>Written by:</b> ${escapeHtml(c.artist_name || '')} (${escapeHtml(c.email)})<br><b>Reason:</b> ${escapeHtml(reason || 'none given')}</p><p>Open the piece at /app/#/c/${c.piece_id} while logged in as an admin to delete the comment if needed.</p>`
        ).catch(e => console.error('report email failed:', e));
      }
      res.json({ ok: true });
    } catch (err) {
      console.error('community comment report error:', err);
      res.status(500).json({ error: 'Could not send that. Please try again.' });
    }
  });

  // The artist invites comments on a piece, or stops them. Existing comments are kept but
  // hidden while comments are off. Body: { open }
  app.post('/api/community/mine/:id/comments', async (req, res) => {
    try {
      const user = await requireUser(req, res); if (!user) return;
      const id = idParam(req.params.id); if (!id) return res.status(404).json({ error: 'Not found.' });
      const r = await pool.query(`UPDATE pieces SET comments_open = $3 WHERE id = $1 AND user_id = $2 RETURNING comments_open`, [id, user.id, !!(req.body && req.body.open)]);
      if (!r.rows.length) return res.status(404).json({ error: 'Not found.' });
      res.json({ commentsOpen: r.rows[0].comments_open });
    } catch (err) {
      console.error('community comments toggle error:', err);
      res.status(500).json({ error: 'Could not change that. Please try again.' });
    }
  });

  // The artist sets their own asking prices, and optionally the link to the piece on the UAH
  // web shop. Body: { original, prints, shopUrl } (whole pounds; empty clears).
  const SHOP_HOST = /^https:\/\/(www\.)?ulverstonarthouse\.co\.uk\//i;
  app.post('/api/community/mine/:id/sale', async (req, res) => {
    try {
      const user = await requireUser(req, res); if (!user) return;
      const id = idParam(req.params.id); if (!id) return res.status(404).json({ error: 'Not found.' });
      const b = req.body || {};
      const pounds = (v) => {
        if (v === null || v === undefined || String(v).trim() === '') return null;
        const n = Math.round(Number(String(v).replace(/[£,\s]/g, '')));
        return Number.isFinite(n) && n >= 1 && n <= 1000000 ? n : NaN;
      };
      const original = pounds(b.original), prints = pounds(b.prints);
      if (Number.isNaN(original) || Number.isNaN(prints)) return res.status(400).json({ error: 'Please enter prices in whole pounds, like 250.' });
      let shopUrl = typeof b.shopUrl === 'string' ? b.shopUrl.trim() : '';
      if (shopUrl && !SHOP_HOST.test(shopUrl)) return res.status(400).json({ error: 'The shop link should be a page on ulverstonarthouse.co.uk.' });
      if (shopUrl.length > 500) return res.status(400).json({ error: 'That link is too long.' });
      // A piece the app listed on the shop keeps the shop's own link.
      const r = await pool.query(`UPDATE pieces SET price_original = $3, price_prints = $4,
          shop_url = CASE WHEN shop_status = 'listed' AND shop_product_id IS NOT NULL THEN shop_url ELSE $5 END
        WHERE id = $1 AND user_id = $2 RETURNING price_original, price_prints, shop_url, shop_status`,
        [id, user.id, original, prints, shopUrl || null]);
      if (!r.rows.length) return res.status(404).json({ error: 'Not found.' });
      let x = r.rows[0], shopResult = null, shopError = null;
      if (shop && x.shop_status === 'listed') {
        try { shopResult = await shop.pushPrice(id); } catch (e) { shopError = 'Saved here, but the shop price did not change: ' + e.message; }
        if (shopResult === 'withdrawn') x = (await pool.query(`SELECT price_original, price_prints, shop_url, shop_status FROM pieces WHERE id = $1`, [id])).rows[0];
      }
      if (ripple && x.shop_url && x.shop_status !== 'sold') ripple.afterBuyable(id);
      res.json({ sale: (x.price_original || x.price_prints) ? { original: x.price_original, prints: x.price_prints, shopUrl: x.shop_url } : null, shopResult, shopError });
    } catch (err) {
      console.error('community sale error:', err);
      res.status(500).json({ error: 'Could not save your prices. Please try again.' });
    }
  });

  // Your name in the community. Body: { name }
  app.post('/api/community/name', async (req, res) => {
    try {
      const user = await requireUser(req, res); if (!user) return;
      const name = clean(req.body && req.body.name, NAME_CHARS);
      if (name.length < 2) return res.status(400).json({ error: 'Please enter the name you\'d like shown with your work.' });
      if (/@|https?:|www\./i.test(name)) return res.status(400).json({ error: 'Please use a name, not an email address or a link.' });
      await pool.query(`UPDATE users SET artist_name = $2 WHERE id = $1`, [user.id, name]);
      res.json({ artistName: name });
    } catch (err) {
      console.error('community name error:', err);
      res.status(500).json({ error: 'Could not save your name. Please try again.' });
    }
  });

  // Admin: take a piece down (or put it back), and set or clear the Gallery pick.
  app.post('/api/admin/community/piece/:id', async (req, res) => {
    try {
      const admin = await getSessionUser(req);
      if (!admin || !admin.is_admin) return res.status(403).json({ error: 'Admins only.' });
      const id = idParam(req.params.id); if (!id) return res.status(404).json({ error: 'Not found.' });
      const b = req.body || {};
      if (b.hidden !== undefined) await pool.query(`UPDATE pieces SET community_hidden = $2 WHERE id = $1`, [id, !!b.hidden]);
      if (b.pick === true) {
        await pool.query(`UPDATE pieces SET pick_at = NULL, pick_note = NULL WHERE pick_at IS NOT NULL`);
        await pool.query(`UPDATE pieces SET pick_at = NOW(), pick_note = $2 WHERE id = $1`, [id, clean(b.note, NOTE_CHARS) || null]);
      } else if (b.pick === false) {
        await pool.query(`UPDATE pieces SET pick_at = NULL, pick_note = NULL WHERE id = $1`, [id]);
      }
      res.json({ ok: true });
    } catch (err) {
      console.error('community admin error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // How a piece is doing in the community, for its owner's own piece page.
  app.get('/api/community/mine/:id', async (req, res) => {
    try {
      const user = await requireUser(req, res); if (!user) return;
      const id = idParam(req.params.id); if (!id) return res.status(404).json({ error: 'Not found.' });
      const p = (await pool.query(`SELECT * FROM pieces WHERE id = $1 AND user_id = $2`, [id, user.id])).rows[0];
      if (!p) return res.status(404).json({ error: 'Not found.' });
      if (shop) shop.checkSoon([p]);
      const counts = (await pool.query(`SELECT kind, COUNT(*)::int AS n FROM piece_reactions WHERE piece_id = $1 GROUP BY kind`, [id])).rows;
      const ccount = (await pool.query(`SELECT COUNT(*)::int AS n FROM piece_comments WHERE piece_id = $1`, [id])).rows[0].n;
      res.json({
        canPost: canPost(user), open: communityOpen(), artistName: user.artist_name || null,
        inCommunity: p.visibility === 'public' && !p.community_hidden && !!user.artist_name && canPost(user),
        hidden: !!p.community_hidden, pick: !!p.pick_at, choice: !!p.choice_at, screens: !!p.choice_screens_at,
        buyNudge: ripple ? (await ripple.settings()).buy_nudge_min : null,
        priced: !!(p.price_original || p.price_prints || p.shop_status === 'listed' || p.shop_status === 'sold'),
        commentsOpen: !!p.comments_open, commentCount: ccount,
        shopOn: !!(shop && shop.configured()),
        reactions: Object.fromEntries(REACTION_KEYS.map(k => [k, (counts.find(c => c.kind === k) || { n: 0 }).n])),
        reactionTypes: REACTIONS
      });
    } catch (err) {
      console.error('community mine error:', err);
      res.status(500).json({ error: 'Could not load this.' });
    }
  });

  return { schema, REACTIONS, communityOpen };
}

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

module.exports = { registerCommunity, REACTIONS };
