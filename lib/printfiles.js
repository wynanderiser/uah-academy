// Print files: one full-size master per piece, kept private, for printing at UAH.
//
// Large files (often 50 to 300 MB) go straight from the member's browser to picture storage with a
// short-lived upload link, so they never pass through the server. The server then reads just the
// file's header to learn its pixel size, and works out which print sizes it supports.
// Only the owner and UAH can see a print file's details; only UAH can download it.
//
// Settings (Render → Environment), both optional:
//   PRINT_ENLARGE_PRICE   shown to members when they ask UAH to enlarge an image, e.g. "£6 per image".
//                         Without it, members are told the price is confirmed first.
// The picture storage bucket needs a CORS rule allowing PUT from the app's address (see the hand-over notes).

const crypto = require('crypto');

const MAX_BYTES = 500 * 1024 * 1024;
const TYPES = { tif: 'image/tiff', tiff: 'image/tiff', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };
const A_SIZES = [['A4', 210, 297], ['A3', 297, 420], ['A2', 420, 594], ['A1', 594, 841], ['A0', 841, 1189]];
const BIG = { A4: false, A3: false, A2: true, A1: true, A0: true };

// ---------- reading a file's header ----------
async function probe(storage, key) {
  const head = await storage.getRange(key, 0, 2 * 1024 * 1024 - 1);
  if (!head || head.length < 32) throw new Error('The file looks empty.');
  // PNG
  if (head.readUInt32BE(0) === 0x89504e47) {
    return { format: 'PNG', width: head.readUInt32BE(16), height: head.readUInt32BE(20), cmyk: false };
  }
  // JPEG: walk the markers to the frame header
  if (head[0] === 0xff && head[1] === 0xd8) {
    let buf = head, i = 2;
    for (let guard = 0; guard < 400; guard++) {
      if (i + 9 >= buf.length) {
        if (buf.length >= 16 * 1024 * 1024) break;
        buf = await storage.getRange(key, 0, Math.min(buf.length * 4, 16 * 1024 * 1024) - 1);
        if (i + 9 >= buf.length) break;
      }
      if (buf[i] !== 0xff) { i++; continue; }
      const m = buf[i + 1];
      if (m === 0xff) { i++; continue; }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      const len = buf.readUInt16BE(i + 2);
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(m)) {
        return { format: 'JPEG', height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7), cmyk: buf[i + 9] === 4 };
      }
      i += 2 + len;
    }
    throw new Error("We couldn't read this JPEG's size.");
  }
  // TIFF: follow the first directory
  const le = head.toString('latin1', 0, 2) === 'II', be = head.toString('latin1', 0, 2) === 'MM';
  if (le || be) {
    const u16 = (b, o) => le ? b.readUInt16LE(o) : b.readUInt16BE(o), u32 = (b, o) => le ? b.readUInt32LE(o) : b.readUInt32BE(o);
    const magic = u16(head, 2);
    if (magic === 43) throw new Error('This is a BigTIFF. Please save it as a standard TIFF or a high-quality JPEG.');
    if (magic !== 42) throw new Error("We couldn't read this TIFF.");
    const off = u32(head, 4);
    let ifd = off + 2 < head.length ? head.subarray(off) : await storage.getRange(key, off, off + 4096);
    const n = u16(ifd, 0);
    if (2 + n * 12 > ifd.length) ifd = await storage.getRange(key, off, off + 2 + n * 12 + 4);
    const out = { format: 'TIFF', width: 0, height: 0, cmyk: false };
    for (let k = 0; k < n; k++) {
      const e = 2 + k * 12, tag = u16(ifd, e), type = u16(ifd, e + 2);
      const val = type === 3 ? u16(ifd, e + 8) : u32(ifd, e + 8);
      if (tag === 256) out.width = val; else if (tag === 257) out.height = val; else if (tag === 262) out.cmyk = val === 5;
    }
    if (!out.width || !out.height) throw new Error("We couldn't read this TIFF's size.");
    return out;
  }
  throw new Error('Please use a TIFF, JPEG or PNG file.');
}

// ---------- which sizes it prints at ----------
// Printed to fit inside the paper without cropping, so a panoramic on A3 is a long strip with borders.
function rate(ppi, big) {
  if (ppi >= 240) return 'sharp';
  if (ppi >= 180) return 'good';
  if (ppi >= 150 && big) return 'good from a step back';
  return 'soft';
}
function sizesFor(w, h, own) {
  const long = Math.max(w, h), short = Math.min(w, h);
  const rows = A_SIZES.map(([name, smm, lmm]) => {
    const scale = Math.min(lmm / long, smm / short);          // mm per pixel, fitting inside the sheet
    const ppi = Math.round(25.4 / scale);
    const imgL = Math.round(long * scale / 10), imgS = Math.round(short * scale / 10);
    const quality = rate(ppi, BIG[name]);
    return { size: name, ppi, quality, ok: quality !== 'soft', printed: `${imgL} × ${imgS} cm`, canEnlarge: quality === 'soft' && ppi >= 100 };
  });
  if (own && own.w && own.h) {
    const oL = Math.max(own.w, own.h) * 10, oS = Math.min(own.w, own.h) * 10;
    const scale = Math.min(oL / long, oS / short), ppi = Math.round(25.4 / scale);
    const quality = rate(ppi, oL * oS >= 420 * 594 * 0.9);
    rows.push({ size: `Your size (${own.w} × ${own.h} cm)`, own: true, ppi, quality, ok: quality !== 'soft', printed: `${Math.round(long * scale / 10)} × ${Math.round(short * scale / 10)} cm`, canEnlarge: quality === 'soft' && ppi >= 100 });
  }
  return rows;
}

function registerPrintFiles(app, { pool, express, getSessionUser, storage, notifyAdmin, sendEmail, siteUrl }) {
  const ready = () => !!storage;
  async function schema() {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS print_files (
        piece_id INTEGER PRIMARY KEY REFERENCES pieces(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL,
        file_key TEXT, filename TEXT, bytes BIGINT, format TEXT, width INTEGER, height INTEGER, cmyk BOOLEAN NOT NULL DEFAULT false,
        status TEXT NOT NULL DEFAULT 'none',          -- none | uploading | ready
        pending_key TEXT, pending_name TEXT, pending_bytes BIGINT, upload_token TEXT, upload_started TIMESTAMPTZ,
        uploaded_by_uah BOOLEAN NOT NULL DEFAULT false,
        uploaded_at TIMESTAMPTZ,
        enlarge_size TEXT, enlarge_status TEXT,         -- requested | done
        enlarge_requested_at TIMESTAMPTZ
      );`);
  }

  const ext = (name) => (String(name || '').toLowerCase().match(/\.([a-z]+)$/) || [])[1];
  async function pieceFor(req, res, admin) {
    const user = await getSessionUser(req);
    if (!user) { res.status(401).json({ error: 'Please log in first.' }); return null; }
    if (admin && !user.is_admin) { res.status(403).json({ error: 'Only UAH can do that.' }); return null; }
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id) || id < 1) { res.status(400).json({ error: 'Which piece?' }); return null; }
    const p = (await pool.query(`SELECT p.*, u.email, u.artist_name FROM pieces p JOIN users u ON u.id = p.user_id WHERE p.id = $1`, [id])).rows[0];
    if (!p || (!admin && p.user_id !== user.id)) { res.status(404).json({ error: 'Not found.' }); return null; }
    return { user, piece: p };
  }
  async function row(pieceId) { return (await pool.query(`SELECT * FROM print_files WHERE piece_id = $1`, [pieceId])).rows[0] || null; }
  function own(p) { return p.shop_width_cm && p.shop_height_cm ? { w: Number(p.shop_width_cm), h: Number(p.shop_height_cm) } : null; }
  function view(r, p) {
    if (!r || r.status !== 'ready') return { file: null, uploading: !!(r && r.status === 'uploading'), enlargePrice: process.env.PRINT_ENLARGE_PRICE || null };
    return {
      file: { name: r.filename, bytes: Number(r.bytes), format: r.format, width: r.width, height: r.height, cmyk: r.cmyk, uploadedAt: r.uploaded_at, byUah: r.uploaded_by_uah },
      sizes: sizesFor(r.width, r.height, own(p)),
      enlarge: r.enlarge_status ? { size: r.enlarge_size, status: r.enlarge_status, at: r.enlarge_requested_at } : null,
      enlargePrice: process.env.PRINT_ENLARGE_PRICE || null
    };
  }
  const noStorage = (res) => res.status(503).json({ error: "Picture storage isn't set up yet, so print files can't be added." });

  // Start an upload: returns a short-lived link the browser PUTs the file to.
  async function start(req, res, admin) {
    try {
      if (!ready()) return noStorage(res);
      const ctx = await pieceFor(req, res, admin); if (!ctx) return;
      const b = req.body || {}, e = ext(b.name), bytes = Number(b.bytes);
      if (!TYPES[e]) return res.status(400).json({ error: 'Please use a TIFF, JPEG or PNG file.' });
      if (!(bytes > 0)) return res.status(400).json({ error: 'That file looks empty.' });
      if (bytes > MAX_BYTES) return res.status(400).json({ error: 'That file is over 500 MB. A high-quality JPEG of the same image is usually much smaller.' });
      const key = `print/${ctx.piece.user_id}/${ctx.piece.id}/${crypto.randomBytes(8).toString('hex')}.${e}`;
      const token = crypto.randomBytes(24).toString('hex');
      await pool.query(`
        INSERT INTO print_files (piece_id, user_id, status, pending_key, pending_name, pending_bytes, upload_token, upload_started)
        VALUES ($1, $2, 'uploading', $3, $4, $5, $6, NOW())
        ON CONFLICT (piece_id) DO UPDATE SET pending_key = $3, pending_name = $4, pending_bytes = $5, upload_token = $6, upload_started = NOW(),
          status = CASE WHEN print_files.status = 'ready' THEN 'ready' ELSE 'uploading' END`,
        [ctx.piece.id, ctx.piece.user_id, key, String(b.name).slice(0, 200), bytes, token]);
      const url = storage.presignPut ? storage.presignPut(key, 3600) : `/api/print-files/local/${token}`;
      res.json({ uploadUrl: url, method: 'PUT', contentType: TYPES[e] });
    } catch (err) { console.error('print file start error:', err); res.status(500).json({ error: 'Something went wrong.' }); }
  }
  // Finish: read the header, keep it, and remove any earlier file.
  async function done(req, res, admin) {
    try {
      if (!ready()) return noStorage(res);
      const ctx = await pieceFor(req, res, admin); if (!ctx) return;
      const r = await row(ctx.piece.id);
      if (!r || !r.pending_key) return res.status(400).json({ error: 'No upload in progress.' });
      const size = await storage.size(r.pending_key);
      if (!size) return res.status(400).json({ error: "The file didn't arrive. Please try again." });
      let info;
      try { info = await probe(storage, r.pending_key); }
      catch (e) {
        await storage.remove(r.pending_key).catch(() => {});
        await pool.query(`UPDATE print_files SET pending_key = NULL, status = CASE WHEN file_key IS NULL THEN 'none' ELSE 'ready' END WHERE piece_id = $1`, [ctx.piece.id]);
        return res.status(400).json({ error: e.message });
      }
      const old = r.file_key;
      const enlargeDone = admin && r.enlarge_status === 'requested';
      await pool.query(`UPDATE print_files SET file_key = pending_key, filename = pending_name, bytes = $2, format = $3, width = $4, height = $5, cmyk = $6,
          status = 'ready', pending_key = NULL, upload_token = NULL, uploaded_at = NOW(), uploaded_by_uah = $7,
          enlarge_status = CASE WHEN $8 THEN 'done' ELSE enlarge_status END
        WHERE piece_id = $1`, [ctx.piece.id, size, info.format, info.width, info.height, info.cmyk, !!admin, enlargeDone]);
      if (old && old !== r.pending_key) await storage.remove(old).catch(() => {});
      const fresh = await row(ctx.piece.id);
      if (enlargeDone && sendEmail) {
        const best = sizesFor(info.width, info.height, null).filter(s => s.ok).pop();
        sendEmail(ctx.piece.email, `Your enlarged print file is ready: ${ctx.piece.title || 'your piece'}`,
          `<p>We've enlarged the print file for <b>${esc(ctx.piece.title || 'your piece')}</b>.</p><p>It now prints well up to <b>${best ? best.size : 'A4'}</b>. You'll see the details on the piece in the app.</p><p>Ulverston Art House</p>`).catch(() => {});
      }
      res.json(view(fresh, ctx.piece));
    } catch (err) { console.error('print file done error:', err); res.status(500).json({ error: 'Something went wrong.' }); }
  }

  app.get('/api/portfolio/pieces/:id/print-file', async (req, res) => {
    try { const ctx = await pieceFor(req, res, false); if (!ctx) return; res.json({ ...view(await row(ctx.piece.id), ctx.piece), storage: ready() }); }
    catch (err) { console.error('print file get error:', err); res.status(500).json({ error: 'Something went wrong.' }); }
  });
  app.post('/api/portfolio/pieces/:id/print-file/start', (req, res) => start(req, res, false));
  app.post('/api/portfolio/pieces/:id/print-file/done', (req, res) => done(req, res, false));
  app.delete('/api/portfolio/pieces/:id/print-file', async (req, res) => {
    try {
      const ctx = await pieceFor(req, res, false); if (!ctx) return;
      const r = await row(ctx.piece.id);
      if (r) {
        for (const k of [r.file_key, r.pending_key]) if (k && storage) await storage.remove(k).catch(() => {});
        await pool.query(`DELETE FROM print_files WHERE piece_id = $1`, [ctx.piece.id]);
      }
      res.json({ file: null });
    } catch (err) { console.error('print file delete error:', err); res.status(500).json({ error: 'Something went wrong.' }); }
  });
  // Ask UAH to enlarge the image for a size it can't print well. Body: { size }
  app.post('/api/portfolio/pieces/:id/print-file/enlarge', async (req, res) => {
    try {
      const ctx = await pieceFor(req, res, false); if (!ctx) return;
      const r = await row(ctx.piece.id);
      if (!r || r.status !== 'ready') return res.status(400).json({ error: 'Add a print file first.' });
      const sizes = sizesFor(r.width, r.height, own(ctx.piece));
      const want = sizes.find(s => s.size === String((req.body || {}).size || ''));
      if (!want) return res.status(400).json({ error: 'Which size?' });
      if (want.ok) return res.status(400).json({ error: 'It already prints well at that size.' });
      if (!want.canEnlarge) return res.status(400).json({ error: "The file is too small to enlarge well to that size. A larger original would be needed." });
      await pool.query(`UPDATE print_files SET enlarge_size = $2, enlarge_status = 'requested', enlarge_requested_at = NOW() WHERE piece_id = $1`, [ctx.piece.id, want.size]);
      if (notifyAdmin) Promise.resolve().then(() => notifyAdmin(`Enlargement request: ${ctx.piece.title || 'a piece'} to ${want.size}`,
        `<p>${esc(ctx.piece.artist_name || ctx.piece.email)} would like their print file enlarged to print at <b>${esc(want.size)}</b> (it's ${want.ppi} ppi at that size now).</p>
         <p>File: ${esc(r.filename)}, ${r.width} × ${r.height} px. ${process.env.PRINT_ENLARGE_PRICE ? `They've seen the price: ${esc(process.env.PRINT_ENLARGE_PRICE)}.` : 'Please confirm the price with them before starting.'}</p>
         <p>Download it and upload the enlarged version from the app: Account → Print files.</p>`)).catch(() => {});
      res.json(view(await row(ctx.piece.id), ctx.piece));
    } catch (err) { console.error('print file enlarge error:', err); res.status(500).json({ error: 'Something went wrong.' }); }
  });

  // Local testing only: the "upload link" points back here.
  if (storage && !storage.presignPut) {
    app.put('/api/print-files/local/:token', express.raw({ type: () => true, limit: MAX_BYTES }), async (req, res) => {
      try {
        const r = (await pool.query(`SELECT * FROM print_files WHERE upload_token = $1`, [String(req.params.token)])).rows[0];
        if (!r || !r.pending_key) return res.status(404).end();
        await storage.put(r.pending_key, req.body, req.headers['content-type']);
        res.status(200).end();
      } catch (err) { console.error('local print upload error:', err); res.status(500).end(); }
    });
  }

  // ---------- UAH ----------
  app.get('/api/admin/print-files', async (req, res) => {
    try {
      const user = await getSessionUser(req);
      if (!user || !user.is_admin) return res.status(403).json({ error: 'Only UAH can do that.' });
      const rows = (await pool.query(`
        SELECT f.*, p.title, p.shop_width_cm, p.shop_height_cm, u.email, COALESCE(u.artist_name, u.email) AS artist
        FROM print_files f JOIN pieces p ON p.id = f.piece_id JOIN users u ON u.id = f.user_id
        WHERE f.status = 'ready' ORDER BY (f.enlarge_status = 'requested') DESC NULLS LAST, f.uploaded_at DESC LIMIT 200`)).rows;
      res.json({ files: rows.map(r => ({ pieceId: r.piece_id, title: r.title, artist: r.artist, ...view(r, r) })) });
    } catch (err) { console.error('admin print files error:', err); res.status(500).json({ error: 'Something went wrong.' }); }
  });
  app.get('/api/admin/print-files/:id/download', async (req, res) => {
    try {
      const ctx = await pieceFor(req, res, true); if (!ctx) return;
      const r = await row(ctx.piece.id);
      if (!r || !r.file_key) return res.status(404).json({ error: 'No print file.' });
      if (storage.presignGet) return res.redirect(storage.presignGet(r.file_key, 900));
      res.setHeader('Content-Disposition', `attachment; filename="${String(r.filename || 'print-file').replace(/[^\w.\- ]+/g, '_')}"`);
      res.setHeader('Content-Type', 'application/octet-stream');
      require('fs').createReadStream(storage.localPath(r.file_key)).pipe(res);
    } catch (err) { console.error('admin print download error:', err); res.status(500).json({ error: 'Something went wrong.' }); }
  });
  app.post('/api/admin/print-files/:id/start', (req, res) => start(req, res, true));
  app.post('/api/admin/print-files/:id/done', (req, res) => done(req, res, true));

  return { schema };
}
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

module.exports = { registerPrintFiles, probe, sizesFor };
