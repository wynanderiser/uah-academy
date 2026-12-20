// The ripple: what comes back to an artist from the community.
//
//  1. Community choice: when enough different members say "I'd hang this", "I'd buy this" or
//     "This really moved me" about a piece, it becomes a Community choice. The artist hears
//     about it, UAH is told (to consider it for the shop screens and the hotel collection), and
//     it wears a badge in the community.
//  2. "I'd buy this" leads somewhere: once enough people say it about a piece with no price, the
//     artist is nudged to price it. When a piece they said they'd buy goes on sale on the UAH
//     shop, those members get one short note.
//  3. A weekly note to each artist whose work had reactions or comments that week.
//
// The numbers live in the database so UAH can change them in the app (Account → Community
// rewards) as the community grows. Members can turn these emails off.

const crypto = require('crypto');

const DEFAULTS = {
  choice_min: 5,        // different members (hang / buy / moved) for a Community choice
  buy_nudge_min: 2,     // "I'd buy this" from this many members before the artist is nudged to price it
  digest_on: 1,         // weekly note on (1) or off (0)
  digest_min: 1         // reactions + comments in the week before an artist gets the note
};
const LIMITS = { choice_min: [1, 500], buy_nudge_min: [1, 100], digest_on: [0, 1], digest_min: [1, 100] };
const CHOICE_KINDS = ['hang', 'buy', 'moved'];
const LABELS = { hang: "I'd hang this", colour: 'Love the colour', moved: 'This really moved me', buy: "I'd buy this" };

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plural = (n, one, many) => `${n} ${n === 1 ? one : (many || one + 's')}`;

// Monday 9am in Ulverston, whatever the server's clock is set to.
function londonNow(d = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'short', hour: 'numeric', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(d).map(p => [p.type, p.value]));
  return { weekday: parts.weekday, hour: Number(parts.hour), date: `${parts.year}-${parts.month}-${parts.day}` };
}

function registerRipple(app, { pool, getSessionUser, notifyAdmin, sendEmail, siteUrl }) {
  const site = String(siteUrl || '').replace(/\/+$/, '');
  let settingsCache = null;

  async function schema() {
    await pool.query(`CREATE TABLE IF NOT EXISTS community_settings (key TEXT PRIMARY KEY, value INTEGER NOT NULL);`);
    await pool.query(`ALTER TABLE pieces ADD COLUMN IF NOT EXISTS choice_at TIMESTAMPTZ;`);
    await pool.query(`ALTER TABLE pieces ADD COLUMN IF NOT EXISTS choice_screens_at TIMESTAMPTZ;`);
    await pool.query(`ALTER TABLE pieces ADD COLUMN IF NOT EXISTS buy_nudged_at TIMESTAMPTZ;`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS community_emails BOOLEAN NOT NULL DEFAULT true;`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS email_token TEXT;`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS buy_notices (
        piece_id INTEGER NOT NULL REFERENCES pieces(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        sent_at TIMESTAMPTZ DEFAULT NOW(),
        PRIMARY KEY (piece_id, user_id)
      );`);
    await pool.query(`CREATE TABLE IF NOT EXISTS community_digest_runs (week TEXT PRIMARY KEY, sent INTEGER, at TIMESTAMPTZ DEFAULT NOW());`);
    await pool.query(`CREATE INDEX IF NOT EXISTS piece_reactions_when ON piece_reactions (created_at);`);
  }

  async function settings() {
    if (settingsCache) return settingsCache;
    const rows = (await pool.query(`SELECT key, value FROM community_settings`)).rows;
    settingsCache = { ...DEFAULTS, ...Object.fromEntries(rows.filter(r => r.key in DEFAULTS).map(r => [r.key, r.value])) };
    return settingsCache;
  }

  // ---------- emails members can turn off ----------
  async function offLink(user) {
    let t = user.email_token;
    if (!t) {
      t = crypto.randomBytes(18).toString('base64url');
      await pool.query(`UPDATE users SET email_token = COALESCE(email_token, $2) WHERE id = $1`, [user.id, t]);
      t = (await pool.query(`SELECT email_token FROM users WHERE id = $1`, [user.id])).rows[0].email_token;
    }
    return `${site}/community-emails?u=${user.id}&t=${encodeURIComponent(t)}`;
  }
  async function mail(user, subject, body) {
    if (!user || !user.email || user.community_emails === false) return;
    const off = await offLink(user);
    return sendEmail(user.email, subject, `${body}<p style="color:#777;font-size:13px;margin-top:28px">You're getting this because you're part of the UAH Academy community. <a href="${off}">Stop these community emails</a>.</p>`)
      .catch(e => console.error('ripple email failed:', e.message));
  }
  // A page, not a one-click link, so email scanners that open links can't turn emails off by accident.
  const page = (inner) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Community emails</title>
    <style>body{font-family:'Work Sans',Arial,sans-serif;background:#F5EFE3;color:#14181F;display:grid;place-items:center;min-height:90vh;margin:0;padding:20px}main{max-width:440px;background:#fff;border:1px solid #D9CFBC;padding:32px}h1{font-family:Georgia,serif;font-weight:500;margin:0 0 10px}button{font:600 16px Arial,sans-serif;background:#1B2740;color:#F5EFE3;border:0;padding:12px 22px;cursor:pointer}a{color:#6B2737}</style></head><body><main>${inner}</main></body></html>`;
  async function tokenUser(q) {
    const id = Number(q.u), t = String(q.t || '');
    if (!Number.isInteger(id) || !t) return null;
    const u = (await pool.query(`SELECT id, email_token, community_emails FROM users WHERE id = $1`, [id])).rows[0];
    if (!u || !u.email_token) return null;
    const a = Buffer.from(u.email_token), b = Buffer.from(t);
    return a.length === b.length && crypto.timingSafeEqual(a, b) ? u : null;
  }
  app.get('/community-emails', async (req, res) => {
    try {
      const u = await tokenUser(req.query);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      if (!u) return res.end(page('<h1>Link not recognised</h1><p>You can change community emails in the app under Account.</p>'));
      res.end(page(u.community_emails
        ? `<h1>Stop community emails?</h1><p>You won't get weekly notes about your work, Community choice news or notes about pieces you said you'd buy. You can turn them back on in the app under Account.</p><form method="post"><input type="hidden" name="u" value="${u.id}"><input type="hidden" name="t" value="${esc(req.query.t)}"><button>Stop them</button></form>`
        : '<h1>Already stopped</h1><p>You can turn community emails back on in the app under Account.</p>'));
    } catch (err) { console.error('emails page error:', err); res.status(500).end(); }
  });
  // A plain form post, read here so this doesn't depend on a form parser being set up.
  const formBody = (req) => new Promise((resolve) => {
    if (req.body && typeof req.body === 'object' && Object.keys(req.body).length) return resolve(req.body);
    let raw = ''; req.setEncoding('utf8');
    req.on('data', c => { raw += c; if (raw.length > 4000) req.destroy(); });
    req.on('end', () => resolve(Object.fromEntries(new URLSearchParams(raw))));
    req.on('error', () => resolve({}));
  });
  app.post('/community-emails', async (req, res) => {
    try {
      const u = await tokenUser(await formBody(req));
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      if (!u) return res.end(page('<h1>Link not recognised</h1><p>You can change community emails in the app under Account.</p>'));
      await pool.query(`UPDATE users SET community_emails = false WHERE id = $1`, [u.id]);
      res.end(page(`<h1>Done</h1><p>We won't send you community emails. You can turn them back on in the app under Account.</p><p><a href="${site}/app/">Open the app</a></p>`));
    } catch (err) { console.error('emails off error:', err); res.status(500).end(); }
  });
  app.post('/api/community/emails', async (req, res) => {
    try {
      const user = await getSessionUser(req);
      if (!user) return res.status(401).json({ error: 'Please log in.' });
      await pool.query(`UPDATE users SET community_emails = $2 WHERE id = $1`, [user.id, !!(req.body || {}).on]);
      res.json({ on: !!(req.body || {}).on });
    } catch (err) { console.error('emails toggle error:', err); res.status(500).json({ error: 'Could not change that.' }); }
  });

  // ---------- 1 and 2: after a reaction ----------
  async function counts(pieceId) {
    const r = (await pool.query(`
      SELECT COUNT(DISTINCT user_id) FILTER (WHERE kind = ANY($2))::int AS choice,
             COUNT(*) FILTER (WHERE kind = 'buy')::int AS buy
        FROM piece_reactions WHERE piece_id = $1`, [pieceId, CHOICE_KINDS])).rows[0];
    return r;
  }
  async function pieceWithOwner(pieceId) {
    return (await pool.query(`SELECT p.*, u.email, u.artist_name, u.community_emails, u.email_token, u.id AS uid FROM pieces p JOIN users u ON u.id = p.user_id WHERE p.id = $1`, [pieceId])).rows[0];
  }
  const ownerOf = (p) => ({ id: p.uid, email: p.email, community_emails: p.community_emails, email_token: p.email_token });

  async function afterReaction(pieceId) {
    try {
      const s = await settings();
      const c = await counts(pieceId);
      const p = await pieceWithOwner(pieceId);
      if (!p || p.visibility !== 'public' || p.community_hidden) return;
      if (!p.choice_at && c.choice >= s.choice_min) {
        const won = (await pool.query(`UPDATE pieces SET choice_at = NOW() WHERE id = $1 AND choice_at IS NULL RETURNING id`, [pieceId])).rows.length;
        if (won) await choiceNews(p, c.choice);
      }
      const priced = p.price_original || p.price_prints || p.shop_status === 'listed';
      if (!p.buy_nudged_at && !priced && p.shop_status !== 'sold' && c.buy >= s.buy_nudge_min) {
        const won = (await pool.query(`UPDATE pieces SET buy_nudged_at = NOW() WHERE id = $1 AND buy_nudged_at IS NULL RETURNING id`, [pieceId])).rows.length;
        if (won) await mail(ownerOf(p), `${plural(c.buy, 'person says', 'people say')} they'd buy "${p.title || 'Untitled'}"`,
          `<p>${plural(c.buy, 'member has', 'members have')} reacted <b>I'd buy this</b> to <b>${esc(p.title || 'Untitled')}</b> in the community.</p>
           <p>It doesn't have a price yet. If you'd like to sell it, set your price in the app and send it to the UAH shop: the people who said they'd buy it will get a note when it's there.</p>
           <p><a href="${site}/app/#/piece/${p.id}">Price it in the app</a></p>`);
      }
    } catch (err) { console.error('ripple reaction error:', err.message); }
  }
  async function choiceNews(p, n) {
    await mail(ownerOf(p), `"${p.title || 'Untitled'}" is a Community choice`,
      `<p>${plural(n, 'member has', 'different members have')} said they'd hang it, buy it or that it really moved them, so <b>${esc(p.title || 'Untitled')}</b> is now a <b>Community choice</b>.</p>
       <p>It wears the badge in the community, and UAH will look at it for the screens in the gallery window on Brogden Street and for the collection we offer to hotels.</p>
       <p>If you haven't already, you can offer it to the hotel collection from the piece in the app: <a href="${site}/app/#/piece/${p.id}">open it</a>.</p>`);
    if (notifyAdmin) notifyAdmin(`Community choice: "${p.title || 'Untitled'}" by ${p.artist_name || 'an artist'}`,
      `<p><b>${esc(p.title || 'Untitled')}</b> by ${esc(p.artist_name || '')} has reached ${n} hang / buy / moved reactions from different members.</p>
       <p>Consider it for the shop screens and the hotel collection. See it in the app: Account → Community rewards.</p>`).catch(e => console.error('choice notify failed', e.message));
  }

  // When a piece goes on the shop: one note to each member who said they'd buy it.
  async function afterBuyable(pieceId) {
    try {
      const p = await pieceWithOwner(pieceId);
      if (!p || p.shop_status === 'sold' || !p.shop_url) return;
      const buyers = (await pool.query(`
        SELECT u.* FROM piece_reactions r JOIN users u ON u.id = r.user_id
         WHERE r.piece_id = $1 AND r.kind = 'buy' AND u.id <> $2
           AND NOT EXISTS (SELECT 1 FROM buy_notices n WHERE n.piece_id = $1 AND n.user_id = u.id)`, [pieceId, p.user_id])).rows;
      for (const u of buyers) {
        const won = (await pool.query(`INSERT INTO buy_notices (piece_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING piece_id`, [pieceId, u.id])).rows.length;
        if (!won) continue;
        const price = p.price_original ? `The original is £${p.price_original}.` : p.price_prints ? `Prints are £${p.price_prints}.` : '';
        await mail(u, `"${p.title || 'Untitled'}" is now for sale`,
          `<p>You said you'd buy <b>${esc(p.title || 'Untitled')}</b> by ${esc(p.artist_name || 'an Academy artist')}. It's now on the UAH shop. ${esc(price)}</p>
           <p><a href="${esc(p.shop_url)}">See it on the shop</a> · <a href="${site}/app/#/c/${p.id}">See it in the community</a></p>`);
      }
    } catch (err) { console.error('ripple buyable error:', err.message); }
  }

  // ---------- 3: the weekly note ----------
  async function weeklyNotes({ force = false, onlyUserId = null } = {}) {
    const s = await settings();
    if (!s.digest_on && !force) return { sent: 0, skipped: 'off' };
    const rows = (await pool.query(`
      WITH r AS (
        SELECT p.user_id, p.id AS piece_id, p.title, x.kind, COUNT(*)::int AS n
          FROM piece_reactions x JOIN pieces p ON p.id = x.piece_id
         WHERE x.created_at > NOW() - INTERVAL '7 days' AND x.user_id <> p.user_id
         GROUP BY p.user_id, p.id, p.title, x.kind),
      c AS (
        SELECT p.user_id, COUNT(*)::int AS n FROM piece_comments m JOIN pieces p ON p.id = m.piece_id
         WHERE m.created_at > NOW() - INTERVAL '7 days' AND m.user_id <> p.user_id GROUP BY p.user_id)
      SELECT u.*, COALESCE((SELECT json_agg(r) FROM r WHERE r.user_id = u.id), '[]') AS reacts, COALESCE((SELECT n FROM c WHERE c.user_id = u.id), 0) AS comments,
        (SELECT json_agg(json_build_object('id', p.id, 'title', p.title)) FROM pieces p WHERE p.user_id = u.id AND p.choice_at > NOW() - INTERVAL '7 days') AS choices
        FROM users u
       WHERE ${onlyUserId ? 'u.id = $1' : 'u.artist_name IS NOT NULL AND u.community_emails'}`, onlyUserId ? [onlyUserId] : [])).rows;
    let sent = 0;
    for (const u of rows) {
      const reacts = u.reacts || [];
      const total = reacts.reduce((a, r) => a + r.n, 0) + u.comments;
      if (total < s.digest_min && !onlyUserId) continue;
      const by = (k) => reacts.filter(r => r.kind === k).reduce((a, r) => a + r.n, 0);
      const lead = by('moved') ? `Your work moved ${plural(by('moved'), 'person', 'people')} this week.`
        : by('buy') ? `${plural(by('buy'), 'person', 'people')} said they'd buy your work this week.`
        : by('hang') ? `${plural(by('hang'), 'person', 'people')} said they'd hang your work this week.`
        : total ? 'People noticed your work this week.' : 'A quiet week in the community.';
      const pieces = {};
      reacts.forEach(r => { (pieces[r.piece_id] = pieces[r.piece_id] || { title: r.title, id: r.piece_id, list: [] }).list.push(r); });
      const lines = Object.values(pieces).map(p => `<li><b>${esc(p.title || 'Untitled')}</b>: ${p.list.map(r => `${esc(LABELS[r.kind] || r.kind)} ×${r.n}`).join(', ')}</li>`).join('');
      const choices = (u.choices || []).map(c => `<p>🏅 <b>${esc(c.title || 'Untitled')}</b> became a Community choice.</p>`).join('');
      await mail(u, lead,
        `<p style="font-size:18px">${esc(lead)}</p>${lines ? `<ul>${lines}</ul>` : ''}${u.comments ? `<p>${plural(u.comments, 'new comment')} on your work.</p>` : ''}${choices}
         <p><a href="${site}/app/#/community">See it in the community</a></p>`);
      sent++;
    }
    return { sent };
  }
  async function tick() {
    try {
      const s = await settings();
      if (!s.digest_on) return;
      const n = londonNow();
      if (n.weekday !== 'Mon' || n.hour < 9) return;
      const claimed = (await pool.query(`INSERT INTO community_digest_runs (week) VALUES ($1) ON CONFLICT DO NOTHING RETURNING week`, [n.date])).rows.length;
      if (!claimed) return;
      const r = await weeklyNotes();
      await pool.query(`UPDATE community_digest_runs SET sent = $2 WHERE week = $1`, [n.date, r.sent]);
    } catch (err) { console.error('weekly notes error:', err.message); }
  }
  setInterval(tick, 15 * 60 * 1000).unref();
  setTimeout(tick, 60 * 1000).unref();

  // ---------- UAH: the numbers, and the Community choices ----------
  async function requireAdmin(req, res) {
    const user = await getSessionUser(req);
    if (!user || !user.is_admin) { res.status(403).json({ error: 'Admins only.' }); return null; }
    return user;
  }
  app.get('/api/admin/ripple', async (req, res) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      const choices = (await pool.query(`
        SELECT p.id, p.title, p.choice_at, p.choice_screens_at, u.artist_name,
          (SELECT v.id FROM piece_versions v WHERE v.piece_id = p.id ORDER BY v.created_at DESC, v.id DESC LIMIT 1) AS vid,
          (SELECT COUNT(DISTINCT user_id) FROM piece_reactions r WHERE r.piece_id = p.id AND r.kind = ANY($1))::int AS n,
          (SELECT status FROM catalogue_entries e WHERE e.piece_id = p.id) AS catalogue
          FROM pieces p JOIN users u ON u.id = p.user_id WHERE p.choice_at IS NOT NULL ORDER BY p.choice_at DESC LIMIT 100`, [CHOICE_KINDS])).rows;
      const lastRun = (await pool.query(`SELECT * FROM community_digest_runs ORDER BY at DESC LIMIT 1`)).rows[0] || null;
      res.json({ settings: await settings(), defaults: DEFAULTS, limits: LIMITS, lastRun,
        choices: choices.map(c => ({ id: c.id, title: c.title || 'Untitled', artist: c.artist_name, at: c.choice_at, screens: !!c.choice_screens_at, count: c.n, catalogue: c.catalogue || null,
          thumb: c.vid ? `/api/portfolio/image/${c.vid}/thumb` : null })) });
    } catch (err) { console.error('admin ripple error:', err); res.status(500).json({ error: 'Something went wrong.' }); }
  });
  // Body: { choice_min, buy_nudge_min, digest_on, digest_min }. Lowering a number checks every shared piece again.
  app.post('/api/admin/ripple/settings', async (req, res) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      const b = req.body || {};
      for (const k of Object.keys(DEFAULTS)) {
        if (b[k] === undefined || b[k] === '') continue;
        const n = Number(b[k]), [lo, hi] = LIMITS[k];
        if (!Number.isInteger(n) || n < lo || n > hi) return res.status(400).json({ error: `Please use a whole number from ${lo} to ${hi}.` });
        await pool.query(`INSERT INTO community_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [k, n]);
      }
      settingsCache = null;
      const shared = (await pool.query(`SELECT DISTINCT r.piece_id FROM piece_reactions r JOIN pieces p ON p.id = r.piece_id WHERE p.visibility = 'public' AND NOT p.community_hidden AND (p.choice_at IS NULL OR p.buy_nudged_at IS NULL)`)).rows;
      for (const r of shared) await afterReaction(r.piece_id);
      res.json({ settings: await settings() });
    } catch (err) { console.error('admin ripple settings error:', err); res.status(500).json({ error: 'Something went wrong.' }); }
  });
  // Mark a Community choice as on the shop screens (the artist hears about it). Body: { screens }
  app.post('/api/admin/ripple/choice/:id', async (req, res) => {
    try {
      if (!(await requireAdmin(req, res))) return;
      const id = Number(req.params.id); if (!Number.isInteger(id)) return res.status(404).json({ error: 'Not found.' });
      const on = !!(req.body || {}).screens;
      const r = (await pool.query(`UPDATE pieces SET choice_screens_at = CASE WHEN $2 THEN COALESCE(choice_screens_at, NOW()) ELSE NULL END WHERE id = $1 AND choice_at IS NOT NULL RETURNING id`, [id, on])).rows;
      if (!r.length) return res.status(404).json({ error: 'Not a Community choice.' });
      if (on && (req.body || {}).tell !== false) {
        const p = await pieceWithOwner(id);
        await mail(ownerOf(p), `"${p.title || 'Untitled'}" is on the screens at UAH`,
          `<p><b>${esc(p.title || 'Untitled')}</b> is now showing on the screens at Ulverston Art House, 2–4 Brogden Street. Passers-by and visitors to the gallery will see it.</p><p>It came from the community: thank you for sharing it.</p>`);
      }
      res.json({ ok: true });
    } catch (err) { console.error('admin choice error:', err); res.status(500).json({ error: 'Something went wrong.' }); }
  });
  // Send the weekly note now: to yourself as a preview, or to everyone.
  app.post('/api/admin/ripple/weekly', async (req, res) => {
    try {
      const admin = await requireAdmin(req, res); if (!admin) return;
      const preview = (req.body || {}).preview !== false;
      const r = await weeklyNotes(preview ? { force: true, onlyUserId: admin.id } : { force: true });
      if (!preview) await pool.query(`INSERT INTO community_digest_runs (week, sent) VALUES ($1, $2) ON CONFLICT (week) DO UPDATE SET sent = EXCLUDED.sent, at = NOW()`, ['sent by hand ' + new Date().toISOString(), r.sent]);
      res.json(r);
    } catch (err) { console.error('admin weekly error:', err); res.status(500).json({ error: 'Something went wrong.' }); }
  });

  return { schema, settings, afterReaction, afterBuyable, weeklyNotes };
}

module.exports = { registerRipple, londonNow };
