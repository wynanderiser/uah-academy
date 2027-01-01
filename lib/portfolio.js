// Portfolios: every piece a student keeps, its versions, and the collections they make.
// Also the two rights every student has: download all my work, and delete my account.
//
// Pictures arrive from the browser already resized (a full copy up to 2400 px and a small
// thumbnail), re-encoded through a canvas, which also drops hidden photo data such as
// location. The server checks they really are pictures, stores them, and only ever hands
// them back to the owner, an admin, or anyone at all once the owner has made a piece public.

const crypto = require('crypto');
const { createZipStream } = require('./zip');

const LIMITS = {
  fullBytes: 8 * 1024 * 1024,
  thumbBytes: 400 * 1024,
  freePieces: 5,           // without a plan, a small taste of the portfolio
  versionsPerPiece: 12,
  uploadsPerDay: 80,
  titleChars: 80,
  noteChars: 600,
  collectionNameChars: 40,
  collectionsPerUser: 50
};
const MEDIUMS = ['drawing', 'watercolour', 'pastel', 'acrylic', 'oil', 'mixed', 'printmaking', 'photography', 'sculpture', 'ceramics', 'glass', 'textiles', 'wood', 'other'];
const SOURCES = ['lesson', 'sideshoot', 'upload', 'studio'];

function sniffImage(buf) {
  if (buf.length > 3 && buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return { type: 'image/jpeg', ext: 'jpg' };
  if (buf.length > 8 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))) return { type: 'image/png', ext: 'png' };
  if (buf.length > 12 && buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return { type: 'image/webp', ext: 'webp' };
  return null;
}

function decodePicture(base64, maxBytes, label) {
  if (typeof base64 !== 'string' || !base64.length) return { error: `The ${label} picture is missing.` };
  const cleaned = base64.replace(/^data:[^,]*,/, '');
  if (cleaned.length > Math.ceil(maxBytes * 4 / 3) + 8) return { error: `The ${label} picture is too large.` };
  const buf = Buffer.from(cleaned, 'base64');
  const kind = sniffImage(buf);
  if (!kind) return { error: `The ${label} picture isn't a JPEG, PNG or WebP image.` };
  if (buf.length > maxBytes) return { error: `The ${label} picture is too large.` };
  return { buf, kind };
}

const clean = (s, max) => (typeof s === 'string' ? s.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, max) : '');
const idParam = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };

function registerPortfolio(app, { pool, express, getSessionUser, hasActivePlan, storage, stripeClient, clearSessionCookie }) {
  const bigJson = express.json({ limit: '16mb' });
  const uploadsToday = new Map(); // userId -> { day, n }

  async function schema() {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS pieces (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id),
        title TEXT NOT NULL DEFAULT '',
        medium TEXT,
        source_type TEXT NOT NULL DEFAULT 'upload',
        source_ref TEXT,
        tutor_note TEXT,
        visibility TEXT NOT NULL DEFAULT 'private',
        created_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS piece_versions (
        id SERIAL PRIMARY KEY,
        piece_id INTEGER NOT NULL REFERENCES pieces(id) ON DELETE CASCADE,
        full_key TEXT NOT NULL,
        thumb_key TEXT NOT NULL,
        full_type TEXT NOT NULL,
        thumb_type TEXT NOT NULL,
        bytes INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS collections (
        id SERIAL PRIMARY KEY,
        user_id INTEGER NOT NULL REFERENCES users(id),
        name TEXT NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS piece_collections (
        piece_id INTEGER NOT NULL REFERENCES pieces(id) ON DELETE CASCADE,
        collection_id INTEGER NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
        PRIMARY KEY (piece_id, collection_id)
      );
    `);
    await pool.query(`CREATE INDEX IF NOT EXISTS pieces_user_idx ON pieces(user_id, created_at DESC);`);
    await pool.query(`CREATE INDEX IF NOT EXISTS piece_versions_piece_idx ON piece_versions(piece_id, created_at);`);
  }

  // ---------- helpers ----------
  async function requireUser(req, res) {
    const user = await getSessionUser(req);
    if (!user) { res.status(401).json({ error: 'Please log in first.' }); return null; }
    return user;
  }
  function requireStorage(res) {
    if (!storage) { res.status(503).json({ error: "Picture storage isn't set up on the server yet." }); return false; }
    return true;
  }
  function countUpload(userId) {
    const day = new Date().toISOString().slice(0, 10);
    let e = uploadsToday.get(userId);
    if (!e || e.day !== day) e = { day, n: 0 };
    if (e.n >= LIMITS.uploadsPerDay) return false;
    e.n += 1; uploadsToday.set(userId, e);
    return true;
  }
  async function ownPiece(userId, pieceId) {
    const r = await pool.query(`SELECT * FROM pieces WHERE id = $1 AND user_id = $2`, [pieceId, userId]);
    return r.rows[0] || null;
  }
  const versionUrl = (v, size) => `/api/portfolio/image/${v.id}/${size}`;

  async function storeVersion(userId, pieceId, full, thumb) {
    const stamp = crypto.randomBytes(8).toString('hex');
    const base = `users/${userId}/pieces/${pieceId}/${stamp}`;
    const fullKey = `${base}-full.${full.kind.ext}`;
    const thumbKey = `${base}-thumb.${thumb.kind.ext}`;
    await storage.put(fullKey, full.buf, full.kind.type);
    try {
      await storage.put(thumbKey, thumb.buf, thumb.kind.type);
    } catch (e) {
      await storage.remove(fullKey).catch(() => {});
      throw e;
    }
    try {
      const v = await pool.query(
        `INSERT INTO piece_versions (piece_id, full_key, thumb_key, full_type, thumb_type, bytes) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [pieceId, fullKey, thumbKey, full.kind.type, thumb.kind.type, full.buf.length + thumb.buf.length]
      );
      return v.rows[0];
    } catch (e) {
      await storage.remove(fullKey).catch(() => {});
      await storage.remove(thumbKey).catch(() => {});
      throw e;
    }
  }

  // The artist's own asking prices, shown in the community. Null when nothing is set.
  function saleJson(p) {
    const shop = p.shop_status ? {
      status: p.shop_status, framed: !!p.shop_framed, description: p.shop_description || '', note: p.shop_note || null,
      widthCm: p.shop_width_cm != null ? Number(p.shop_width_cm) : null, heightCm: p.shop_height_cm != null ? Number(p.shop_height_cm) : null
    } : null;
    if (!p.price_original && !p.price_prints && !shop) return null;
    return { original: p.price_original || null, prints: p.price_prints || null, shopUrl: p.shop_url || null, shop };
  }

  function pieceJson(p, versions, collectionIds) {
    const latest = versions[versions.length - 1];
    return {
      id: p.id,
      title: p.title,
      medium: p.medium,
      source: { type: p.source_type, ref: p.source_ref },
      tutorNote: p.tutor_note,
      visibility: p.visibility,
      createdAt: p.created_at,
      updatedAt: p.updated_at,
      image: latest ? { full: versionUrl(latest, 'full'), thumb: versionUrl(latest, 'thumb') } : null,
      versions: versions.map(v => ({ id: v.id, createdAt: v.created_at, full: versionUrl(v, 'full'), thumb: versionUrl(v, 'thumb') })),
      collections: collectionIds || [],
      sale: saleJson(p)
    };
  }

  // ---------- routes ----------

  // Everything in my portfolio: pieces (newest first), collections and a few counts.
  app.get('/api/portfolio', async (req, res) => {
    try {
      const user = await requireUser(req, res); if (!user) return;
      const pieces = await pool.query(`SELECT * FROM pieces WHERE user_id = $1 ORDER BY created_at DESC`, [user.id]);
      const ids = pieces.rows.map(p => p.id);
      const versions = ids.length ? await pool.query(`SELECT * FROM piece_versions WHERE piece_id = ANY($1) ORDER BY created_at, id`, [ids]) : { rows: [] };
      const links = ids.length ? await pool.query(`SELECT * FROM piece_collections WHERE piece_id = ANY($1)`, [ids]) : { rows: [] };
      const cols = await pool.query(`SELECT * FROM collections WHERE user_id = $1 ORDER BY created_at`, [user.id]);
      const byPiece = (rows, key) => rows.reduce((m, r) => ((m[r[key]] = m[r[key]] || []).push(r), m), {});
      const vMap = byPiece(versions.rows, 'piece_id');
      const lMap = byPiece(links.rows, 'piece_id');
      const list = pieces.rows.map(p => pieceJson(p, vMap[p.id] || [], (lMap[p.id] || []).map(l => l.collection_id)));
      res.json({
        pieces: list,
        collections: cols.rows.map(c => ({ id: c.id, name: c.name, count: links.rows.filter(l => l.collection_id === c.id).length })),
        stats: {
          pieces: list.length,
          mediums: new Set(list.map(p => p.medium).filter(Boolean)).size,
          since: list.length ? list[list.length - 1].createdAt : null
        },
        limits: { freePieces: LIMITS.freePieces, hasPlan: hasActivePlan(user) },
        storageReady: !!storage
      });
    } catch (err) {
      console.error('portfolio list error:', err);
      res.status(500).json({ error: 'Could not load your portfolio. Please try again.' });
    }
  });

  app.get('/api/portfolio/pieces/:id', async (req, res) => {
    try {
      const user = await requireUser(req, res); if (!user) return;
      const id = idParam(req.params.id); if (!id) return res.status(404).json({ error: 'Piece not found.' });
      const p = await ownPiece(user.id, id); if (!p) return res.status(404).json({ error: 'Piece not found.' });
      const v = await pool.query(`SELECT * FROM piece_versions WHERE piece_id = $1 ORDER BY created_at, id`, [id]);
      const l = await pool.query(`SELECT collection_id FROM piece_collections WHERE piece_id = $1`, [id]);
      res.json({ piece: pieceJson(p, v.rows, l.rows.map(r => r.collection_id)) });
    } catch (err) {
      console.error('portfolio piece error:', err);
      res.status(500).json({ error: 'Could not load this piece.' });
    }
  });

  // Keep a new piece. Body: { image, thumb, title?, medium?, sourceType?, sourceRef?, tutorNote? }
  app.post('/api/portfolio/pieces', bigJson, async (req, res) => {
    try {
      const user = await requireUser(req, res); if (!user) return;
      if (!requireStorage(res)) return;
      if (!hasActivePlan(user)) {
        const n = await pool.query(`SELECT COUNT(*)::int AS n FROM pieces WHERE user_id = $1`, [user.id]);
        if (n.rows[0].n >= LIMITS.freePieces) return res.status(402).json({ error: `Without a plan you can keep ${LIMITS.freePieces} pieces. Join the Academy to keep everything you make.` });
      }
      const full = decodePicture(req.body.image, LIMITS.fullBytes, 'main');
      if (full.error) return res.status(400).json({ error: full.error });
      const thumb = decodePicture(req.body.thumb, LIMITS.thumbBytes, 'thumbnail');
      if (thumb.error) return res.status(400).json({ error: thumb.error });
      if (!countUpload(user.id)) return res.status(429).json({ error: "That's a lot of uploads for one day. Please try again tomorrow." });

      const medium = MEDIUMS.includes(req.body.medium) ? req.body.medium : null;
      const sourceType = SOURCES.includes(req.body.sourceType) ? req.body.sourceType : 'upload';
      const p = await pool.query(
        `INSERT INTO pieces (user_id, title, medium, source_type, source_ref, tutor_note) VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [user.id, clean(req.body.title, LIMITS.titleChars) || 'Untitled', medium, sourceType, clean(req.body.sourceRef, 60) || null, clean(req.body.tutorNote, LIMITS.noteChars) || null]
      );
      let v;
      try {
        v = await storeVersion(user.id, p.rows[0].id, full, thumb);
      } catch (e) {
        await pool.query(`DELETE FROM pieces WHERE id = $1`, [p.rows[0].id]);
        throw e;
      }
      res.status(201).json({ piece: pieceJson(p.rows[0], [v], []) });
    } catch (err) {
      console.error('portfolio add error:', err);
      res.status(500).json({ error: 'Could not keep this piece. Please try again.' });
    }
  });

  // A new version of a piece (a revised photo). Body: { image, thumb, tutorNote? }
  app.post('/api/portfolio/pieces/:id/versions', bigJson, async (req, res) => {
    try {
      const user = await requireUser(req, res); if (!user) return;
      if (!requireStorage(res)) return;
      const id = idParam(req.params.id); if (!id) return res.status(404).json({ error: 'Piece not found.' });
      const p = await ownPiece(user.id, id); if (!p) return res.status(404).json({ error: 'Piece not found.' });
      const count = await pool.query(`SELECT COUNT(*)::int AS n FROM piece_versions WHERE piece_id = $1`, [id]);
      if (count.rows[0].n >= LIMITS.versionsPerPiece) return res.status(400).json({ error: `A piece can have up to ${LIMITS.versionsPerPiece} versions.` });
      const full = decodePicture(req.body.image, LIMITS.fullBytes, 'main');
      if (full.error) return res.status(400).json({ error: full.error });
      const thumb = decodePicture(req.body.thumb, LIMITS.thumbBytes, 'thumbnail');
      if (thumb.error) return res.status(400).json({ error: thumb.error });
      if (!countUpload(user.id)) return res.status(429).json({ error: "That's a lot of uploads for one day. Please try again tomorrow." });
      await storeVersion(user.id, id, full, thumb);
      const note = clean(req.body.tutorNote, LIMITS.noteChars);
      await pool.query(`UPDATE pieces SET updated_at = NOW(), tutor_note = COALESCE($2, tutor_note) WHERE id = $1`, [id, note || null]);
      const fresh = await ownPiece(user.id, id);
      const v = await pool.query(`SELECT * FROM piece_versions WHERE piece_id = $1 ORDER BY created_at, id`, [id]);
      res.status(201).json({ piece: pieceJson(fresh, v.rows, []) });
    } catch (err) {
      console.error('portfolio version error:', err);
      res.status(500).json({ error: 'Could not save this version. Please try again.' });
    }
  });

  // Edit title, medium, tutor note, or who can see it. Body: any of { title, medium, tutorNote, visibility }
  app.patch('/api/portfolio/pieces/:id', async (req, res) => {
    try {
      const user = await requireUser(req, res); if (!user) return;
      const id = idParam(req.params.id); if (!id) return res.status(404).json({ error: 'Piece not found.' });
      const p = await ownPiece(user.id, id); if (!p) return res.status(404).json({ error: 'Piece not found.' });
      const b = req.body || {};
      const title = b.title !== undefined ? (clean(b.title, LIMITS.titleChars) || 'Untitled') : p.title;
      const medium = b.medium !== undefined ? (MEDIUMS.includes(b.medium) ? b.medium : null) : p.medium;
      const note = b.tutorNote !== undefined ? (clean(b.tutorNote, LIMITS.noteChars) || null) : p.tutor_note;
      let visibility = p.visibility;
      if (b.visibility !== undefined) {
        if (!['private', 'public'].includes(b.visibility)) return res.status(400).json({ error: 'Visibility must be private or public.' });
        visibility = b.visibility;
      }
      await pool.query(`UPDATE pieces SET title = $2, medium = $3, tutor_note = $4,
        shared_at = CASE WHEN $5 = 'public' AND visibility <> 'public' THEN NOW() WHEN $5 <> 'public' THEN NULL ELSE shared_at END,
        visibility = $5, updated_at = NOW() WHERE id = $1`, [id, title, medium, note, visibility]);
      res.json({ ok: true });
    } catch (err) {
      console.error('portfolio edit error:', err);
      res.status(500).json({ error: 'Could not save your changes.' });
    }
  });

  async function deleteVersionsOf(pieceIds) {
    if (!pieceIds.length) return;
    const v = await pool.query(`SELECT full_key, thumb_key FROM piece_versions WHERE piece_id = ANY($1)`, [pieceIds]);
    for (const row of v.rows) {
      if (storage) {
        await storage.remove(row.full_key).catch(e => console.error('storage delete failed', row.full_key, e.message));
        await storage.remove(row.thumb_key).catch(e => console.error('storage delete failed', row.thumb_key, e.message));
      }
    }
  }

  app.delete('/api/portfolio/pieces/:id', async (req, res) => {
    try {
      const user = await requireUser(req, res); if (!user) return;
      const id = idParam(req.params.id); if (!id) return res.status(404).json({ error: 'Piece not found.' });
      const p = await ownPiece(user.id, id); if (!p) return res.status(404).json({ error: 'Piece not found.' });
      await deleteVersionsOf([id]);
      await pool.query(`DELETE FROM pieces WHERE id = $1`, [id]);
      res.json({ ok: true });
    } catch (err) {
      console.error('portfolio delete error:', err);
      res.status(500).json({ error: 'Could not delete this piece.' });
    }
  });

  // ---------- collections ----------
  app.post('/api/portfolio/collections', async (req, res) => {
    try {
      const user = await requireUser(req, res); if (!user) return;
      const name = clean(req.body && req.body.name, LIMITS.collectionNameChars);
      if (!name) return res.status(400).json({ error: 'Give the collection a name.' });
      const n = await pool.query(`SELECT COUNT(*)::int AS n FROM collections WHERE user_id = $1`, [user.id]);
      if (n.rows[0].n >= LIMITS.collectionsPerUser) return res.status(400).json({ error: 'You have the most collections allowed.' });
      const c = await pool.query(`INSERT INTO collections (user_id, name) VALUES ($1, $2) RETURNING id, name`, [user.id, name]);
      res.status(201).json({ collection: c.rows[0] });
    } catch (err) {
      console.error('collection create error:', err);
      res.status(500).json({ error: 'Could not create the collection.' });
    }
  });

  app.patch('/api/portfolio/collections/:id', async (req, res) => {
    try {
      const user = await requireUser(req, res); if (!user) return;
      const id = idParam(req.params.id);
      const name = clean(req.body && req.body.name, LIMITS.collectionNameChars);
      if (!id || !name) return res.status(400).json({ error: 'Give the collection a name.' });
      const r = await pool.query(`UPDATE collections SET name = $3 WHERE id = $1 AND user_id = $2`, [id, user.id, name]);
      if (!r.rowCount) return res.status(404).json({ error: 'Collection not found.' });
      res.json({ ok: true });
    } catch (err) {
      console.error('collection rename error:', err);
      res.status(500).json({ error: 'Could not rename the collection.' });
    }
  });

  app.delete('/api/portfolio/collections/:id', async (req, res) => {
    try {
      const user = await requireUser(req, res); if (!user) return;
      const id = idParam(req.params.id);
      const r = await pool.query(`DELETE FROM collections WHERE id = $1 AND user_id = $2`, [id, user.id]);
      if (!r.rowCount) return res.status(404).json({ error: 'Collection not found.' });
      res.json({ ok: true }); // the pieces themselves stay in the portfolio
    } catch (err) {
      console.error('collection delete error:', err);
      res.status(500).json({ error: 'Could not delete the collection.' });
    }
  });

  async function setMembership(req, res, add) {
    try {
      const user = await requireUser(req, res); if (!user) return;
      const cid = idParam(req.params.id), pid = idParam(req.params.pieceId);
      const ok = await pool.query(
        `SELECT 1 FROM collections c, pieces p WHERE c.id = $1 AND c.user_id = $3 AND p.id = $2 AND p.user_id = $3`, [cid, pid, user.id]);
      if (!ok.rows.length) return res.status(404).json({ error: 'Not found.' });
      if (add) await pool.query(`INSERT INTO piece_collections (piece_id, collection_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [pid, cid]);
      else await pool.query(`DELETE FROM piece_collections WHERE piece_id = $1 AND collection_id = $2`, [pid, cid]);
      res.json({ ok: true });
    } catch (err) {
      console.error('collection membership error:', err);
      res.status(500).json({ error: 'Could not update the collection.' });
    }
  }
  app.put('/api/portfolio/collections/:id/pieces/:pieceId', (req, res) => setMembership(req, res, true));
  app.delete('/api/portfolio/collections/:id/pieces/:pieceId', (req, res) => setMembership(req, res, false));

  // ---------- pictures ----------
  // The owner and admins see everything; anyone else only pieces the owner made public.
  app.get('/api/portfolio/image/:versionId/:size', async (req, res) => {
    try {
      if (!requireStorage(res)) return;
      const vid = idParam(req.params.versionId);
      const size = req.params.size === 'thumb' ? 'thumb' : req.params.size === 'full' ? 'full' : null;
      if (!vid || !size) return res.status(404).end();
      const r = await pool.query(
        `SELECT v.*, p.user_id, p.visibility FROM piece_versions v JOIN pieces p ON p.id = v.piece_id WHERE v.id = $1`, [vid]);
      const row = r.rows[0];
      if (!row) return res.status(404).end();
      let allowed = row.visibility === 'public';
      if (!allowed) {
        const user = await getSessionUser(req);
        allowed = !!user && (user.id === row.user_id || user.is_admin);
      }
      if (!allowed) return res.status(404).end();
      const obj = await storage.get(size === 'thumb' ? row.thumb_key : row.full_key);
      if (!obj) return res.status(404).end();
      res.setHeader('Content-Type', size === 'thumb' ? row.thumb_type : row.full_type);
      res.setHeader('Cache-Control', row.visibility === 'public' ? 'public, max-age=86400' : 'private, max-age=3600');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.end(obj.buffer);
    } catch (err) {
      console.error('portfolio image error:', err);
      res.status(500).end();
    }
  });

  // ---------- my rights ----------

  // A zip of every picture (all versions) plus a readable list of what's in it.
  app.get('/api/account/export', async (req, res) => {
    try {
      const user = await requireUser(req, res); if (!user) return;
      const pieces = await pool.query(`SELECT * FROM pieces WHERE user_id = $1 ORDER BY created_at`, [user.id]);
      const ids = pieces.rows.map(p => p.id);
      const versions = ids.length ? await pool.query(`SELECT * FROM piece_versions WHERE piece_id = ANY($1) ORDER BY created_at, id`, [ids]) : { rows: [] };
      const cols = await pool.query(
        `SELECT c.name, pc.piece_id FROM collections c LEFT JOIN piece_collections pc ON pc.collection_id = c.id WHERE c.user_id = $1`, [user.id]);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="uah-academy-my-work-${new Date().toISOString().slice(0, 10)}.zip"`);
      const zip = createZipStream(res);
      const safe = (s) => (s || 'Untitled').replace(/[\\/:*?"<>|\u0000-\u001F]/g, '').slice(0, 60).trim() || 'Untitled';
      const manifest = { exportedAt: new Date().toISOString(), email: user.email, pieces: [] };
      for (const p of pieces.rows) {
        const vs = versions.rows.filter(v => v.piece_id === p.id);
        const entry = {
          title: p.title, medium: p.medium, from: p.source_type, made: p.created_at, tutorNote: p.tutor_note, public: p.visibility === 'public',
          collections: cols.rows.filter(c => c.piece_id === p.id).map(c => c.name), files: []
        };
        for (let i = 0; i < vs.length; i++) {
          const v = vs[i];
          const obj = storage ? await storage.get(v.full_key).catch(() => null) : null;
          if (!obj) continue;
          const ext = v.full_key.split('.').pop();
          const name = `my-work/${String(p.id).padStart(4, '0')} ${safe(p.title)}${vs.length > 1 ? ` (version ${i + 1})` : ''}.${ext}`;
          zip.add(name, obj.buffer, new Date(v.created_at));
          entry.files.push(name);
        }
        manifest.pieces.push(entry);
      }
      zip.add('my-work/about-my-work.json', Buffer.from(JSON.stringify(manifest, null, 2)));
      zip.finish();
    } catch (err) {
      console.error('export error:', err);
      if (!res.headersSent) res.status(500).json({ error: 'Could not prepare your download. Please try again.' });
      else res.end();
    }
  });

  // Delete everything. Body: { confirm: "DELETE" }
  // Paid card orders are kept for the shop's accounts but no longer linked to the account.
  app.post('/api/account/delete', async (req, res) => {
    try {
      const user = await requireUser(req, res); if (!user) return;
      if (!req.body || req.body.confirm !== 'DELETE') return res.status(400).json({ error: 'Type DELETE to confirm.' });
      if (user.is_admin) return res.status(400).json({ error: "The admin account can't be deleted from here." });

      if (user.shop_subscription_id && stripeClient && ['active', 'trialing', 'past_due'].includes(user.shop_status)) {
        try { await stripeClient.subscriptions.cancel(user.shop_subscription_id); }
        catch (e) { console.error('could not cancel Shop plus during account delete:', e.message); return res.status(500).json({ error: "We couldn't cancel your Shop plus, so nothing has been deleted. Please try again, or contact us." }); }
      }
      if (user.stripe_subscription_id && stripeClient && ['active', 'trialing', 'past_due'].includes(user.subscription_status)) {
        try { await stripeClient.subscriptions.cancel(user.stripe_subscription_id); }
        catch (e) { console.error('could not cancel subscription during account delete:', e.message); return res.status(500).json({ error: "We couldn't cancel your plan, so nothing has been deleted. Please try again, or get in touch." }); }
      }

      const pieces = await pool.query(`SELECT id FROM pieces WHERE user_id = $1`, [user.id]);
      await deleteVersionsOf(pieces.rows.map(p => p.id));

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(`DELETE FROM pieces WHERE user_id = $1`, [user.id]);
        await client.query(`DELETE FROM collections WHERE user_id = $1`, [user.id]);
        await client.query(`DELETE FROM conversations WHERE user_id = $1`, [user.id]);
        await client.query(`DELETE FROM lesson_progress WHERE user_id = $1`, [user.id]);
        await client.query(`DELETE FROM gallery_submissions WHERE user_id = $1`, [user.id]);
        await client.query(`DELETE FROM sessions WHERE user_id = $1`, [user.id]);
        await client.query(`DELETE FROM login_tokens WHERE email = $1`, [user.email]);
        await client.query(`UPDATE purchases SET user_id = NULL WHERE user_id = $1`, [user.id]);
        await client.query(`UPDATE card_orders SET user_id = NULL WHERE user_id = $1`, [user.id]);
        await client.query(`DELETE FROM users WHERE id = $1`, [user.id]);
        await client.query('COMMIT');
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      } finally {
        client.release();
      }
      clearSessionCookie(res);
      res.json({ ok: true });
    } catch (err) {
      console.error('account delete error:', err);
      res.status(500).json({ error: 'Could not delete your account. Please try again, or get in touch.' });
    }
  });

  return { schema };
}

module.exports = { registerPortfolio, sniffImage, LIMITS };
