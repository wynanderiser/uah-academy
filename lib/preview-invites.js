// Guest links for the exhibition preview.
// UAH emails a private link to a named person. Opening it sets a cookie that lets that browser view
// the preview (view-only: no Preview menu, no resetting) until the link expires or is cancelled.
// Only a hash of each link's secret is stored, so the database never holds a working link.
const crypto = require('crypto');

const COOKIE = 'uah_preview';
const hash = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cleanName = (v) => String(v || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 60);
const okEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 200;

function getCookie(req, name) {
  const header = req.headers.cookie; if (!header) return null;
  const m = header.split(';').map((c) => c.trim()).find((c) => c.startsWith(name + '='));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : null;
}

function registerPreviewInvites(app, { pool, express, getSessionUser, sendEmail, siteUrl }) {
  const J = (v) => JSON.stringify(v);

  async function schema() {
    await pool.query(`CREATE TABLE IF NOT EXISTS preview_invites (
      id SERIAL PRIMARY KEY,
      token_hash TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      note TEXT,
      created_by INTEGER,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      expires_at TIMESTAMPTZ NOT NULL,
      revoked_at TIMESTAMPTZ,
      emailed_at TIMESTAMPTZ,
      first_used_at TIMESTAMPTZ,
      last_used_at TIMESTAMPTZ,
      uses INTEGER NOT NULL DEFAULT 0
    )`);
  }

  async function findLive(token) {
    if (!token || !/^[a-f0-9]{48}$/.test(token)) return null;
    const r = await pool.query(`SELECT * FROM preview_invites WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > NOW()`, [hash(token)]);
    return r.rows[0] || null;
  }

  // Who may see the preview: { admin: user } or { guest: invite }, or null.
  async function previewViewer(req) {
    const user = await getSessionUser(req);
    if (user && user.is_admin) return { admin: user };
    const inv = await findLive(getCookie(req, COOKIE));
    if (!inv) return null;
    // count a visit at most once every 30 minutes
    pool.query(`UPDATE preview_invites SET last_used_at = NOW(), uses = uses + CASE WHEN last_used_at IS NULL OR last_used_at < NOW() - INTERVAL '30 minutes' THEN 1 ELSE 0 END WHERE id = $1`, [inv.id]).catch(() => {});
    return { guest: inv };
  }

  // Opening the emailed link: swap the secret in the address for a cookie, then show a clean address.
  async function claim(req, res) {
    const token = String(req.query.invite || '');
    const inv = await findLive(token);
    if (!inv) return false;
    const maxAge = Math.max(60, Math.floor((new Date(inv.expires_at) - Date.now()) / 1000));
    res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAge}`);
    await pool.query(`UPDATE preview_invites SET first_used_at = COALESCE(first_used_at, NOW()), last_used_at = NOW(), uses = uses + 1 WHERE id = $1`, [inv.id]);
    res.redirect('/exhibition-preview#open');
    return true;
  }

  function linkEnded(res) {
    res.status(410).setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Preview link ended</title>
<body style="font-family:Arial,sans-serif;max-width:520px;margin:15vh auto;padding:0 24px;color:#14181F;line-height:1.5">
<p style="font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:#6B2737;font-weight:bold">Ulverston Art House</p>
<h1 style="font-family:Georgia,serif;font-weight:normal;color:#1B2740">This preview link has ended</h1>
<p>The link may have expired or been switched off. If you'd like another look, reply to the email it came in and we'll send a fresh one.</p>
<p style="font-size:13px;color:#4E473E">Ulverston Art House, 2–4 Brogden Street, Ulverston LA12 7AH</p></body>`);
  }

  async function requireAdmin(req, res) {
    const user = await getSessionUser(req);
    if (!user) { res.status(401).json({ error: 'Please log in first.' }); return null; }
    if (!user.is_admin) { res.status(403).json({ error: 'Only UAH can do that.' }); return null; }
    return user;
  }
  const view = (r) => {
    const now = Date.now();
    const status = r.revoked_at ? 'cancelled' : new Date(r.expires_at) <= now ? 'expired' : r.first_used_at ? 'opened' : 'not opened yet';
    return { id: r.id, name: r.name, email: r.email, note: r.note, created_at: r.created_at, expires_at: r.expires_at, revoked_at: r.revoked_at, emailed_at: r.emailed_at, first_used_at: r.first_used_at, last_used_at: r.last_used_at, uses: r.uses, status };
  };

  function inviteEmail(name, link, expires, note, from) {
    const until = new Date(expires).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' });
    return `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#14181F;line-height:1.5">
<p style="font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:#6B2737;font-weight:bold">South Lakes Art Collective with Ulverston Art House</p>
<h1 style="font-family:Georgia,serif;font-weight:normal;color:#1B2740">You're invited to a preview</h1>
<p>Hello ${esc(name)},</p>
<p>${esc(from)} at Ulverston Art House would like you to see an early preview of the online exhibition we're building with the South Lakes Art Collective.</p>
${note ? `<p style="border-left:3px solid #B08A3E;padding-left:12px;color:#4E473E">${esc(note).replace(/\n/g, '<br>')}</p>` : ''}
<p>Walk the rooms on your phone or computer, open a piece, try a frame on it, and step through the doorways. The light in the rooms follows the real sky over Ulverston, so it looks different at different times of day.</p>
<p style="margin:28px 0"><a href="${esc(link)}" style="background:#1B2740;color:#F5EFE3;text-decoration:none;padding:14px 22px;border-radius:24px;font-weight:bold">Open the preview</a></p>
<p style="font-size:13px;color:#4E473E">The link is just for you and works until ${esc(until)}. No account is needed. The artwork, names and prices are placeholders for now.</p>
<p style="font-size:13px;color:#4E473E">Ulverston Art House, 2–4 Brogden Street, Ulverston LA12 7AH</p></div>`;
  }

  app.get('/api/admin/preview-invites', async (req, res) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      const r = await pool.query(`SELECT * FROM preview_invites ORDER BY created_at DESC LIMIT 200`);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ invites: r.rows.map(view) });
    } catch (e) { console.error('preview invites', e); res.status(500).json({ error: 'Something went wrong.' }); }
  });

  app.post('/api/admin/preview-invites', express.json({ limit: '16kb' }), async (req, res) => {
    try {
      const user = await requireAdmin(req, res); if (!user) return;
      const b = req.body || {};
      const name = cleanName(b.name), email = String(b.email || '').trim().toLowerCase();
      const note = String(b.note || '').replace(/[\u0000-\u0009\u000b-\u001f]/g, '').trim().slice(0, 600);
      const days = Math.min(60, Math.max(1, parseInt(b.days, 10) || 14));
      if (!name) return res.status(400).json({ error: 'Who is the link for?' });
      if (!okEmail(email)) return res.status(400).json({ error: 'That email address doesn\'t look right.' });
      const token = crypto.randomBytes(24).toString('hex');
      const r = await pool.query(`INSERT INTO preview_invites (token_hash, name, email, note, created_by, expires_at)
        VALUES ($1, $2, $3, $4, $5, NOW() + make_interval(days => $6)) RETURNING *`, [hash(token), name, email, note || null, user.id, days]);
      const inv = r.rows[0];
      const link = `${siteUrl}/exhibition-preview?invite=${token}`;
      const from = cleanName(b.from) || 'The team';
      let emailed = false, emailError = null;
      if (b.send !== false) {
        try {
          await sendEmail(email, 'A preview of the South Lakes Art Collective online exhibition', inviteEmail(name, link, inv.expires_at, note, from));
          await pool.query(`UPDATE preview_invites SET emailed_at = NOW() WHERE id = $1`, [inv.id]);
          emailed = true;
        } catch (e) { console.error('preview invite email', e); emailError = 'The link was made, but the email couldn\'t be sent. You can copy the link and send it yourself.'; }
      }
      // The link itself is shown once, now, so it can be copied; only its hash is kept.
      res.json({ invite: view(Object.assign(inv, emailed ? { emailed_at: new Date() } : {})), link, emailed, emailError });
    } catch (e) { console.error('preview invite', e); res.status(500).json({ error: 'Something went wrong.' }); }
  });

  app.post('/api/admin/preview-invites/:id/cancel', async (req, res) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      const r = await pool.query(`UPDATE preview_invites SET revoked_at = COALESCE(revoked_at, NOW()) WHERE id = $1 RETURNING *`, [parseInt(req.params.id, 10) || 0]);
      if (!r.rows[0]) return res.status(404).json({ error: 'Not found' });
      res.json({ invite: view(r.rows[0]) });
    } catch (e) { console.error('preview invite cancel', e); res.status(500).json({ error: 'Something went wrong.' }); }
  });

  return { schema, previewViewer, claim, linkEnded, J };
}

module.exports = { registerPreviewInvites };
