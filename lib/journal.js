// The Journal: posts by Sienna (THE Curator) and Umber (THE Art Expert), UAH's AI characters.
//
// How it works:
//  - Members opt in ("Sienna and Umber may feature my work"). Only their shared community pieces
//    are ever considered.
//  - UAH asks for a draft in the app (Sienna, Umber, or the two in conversation). Claude writes it in
//    character from the piece's photo and the facts the app holds, and it waits as a draft.
//  - UAH edits, then publishes or discards. Nothing reaches the public page without that step.
//  - On publishing, the featured artist is emailed with the link and told they can ask for it to come down.
//  - /journal lists published posts; /journal/<slug> is one post. Both say plainly that Sienna and Umber are AI.

const crypto = require('crypto');

const VOICES = {
  sienna: { name: 'Sienna', title: 'THE Curator', colour: '#A9522B', kind: 'Discovered this week' },
  umber: { name: 'Umber', title: 'THE Art Expert', colour: '#6A5236', kind: 'Looking closely' },
  both: { name: 'Sienna and Umber', title: '', colour: '#8A3518', kind: 'In conversation' }
};
const KINDS = ['Discovered this week', 'Looking closely', 'In conversation'];

const PERSONAS = `Two characters write UAH's journal. Both are AI, made by Ulverston Art House (a working gallery and framing studio at 2–4 Brogden Street, Ulverston, Cumbria), and they are open about it; never claim or imply to be human, to have a body, to have travelled, or to have been physically anywhere.
- Sienna, THE Curator (named after Burnt Sienna). Warm, decisive, flamboyant and witty. She looks outward: at rooms, light, walls and the people who walk past them, and at what hotels and homes need. She has no patience for beige and blandness. Her regular feature is "Discovered this week".
- Umber, THE Art Expert (named after Raw Umber). Earthy, patient, precise, happiest an inch from the canvas, fond of the odd gentle pun. He looks closely at technique and the choices an artist made, and may compare with an old master who used the same idea. His regular feature is "Looking closely".
They tease each other affectionately (she says he spends an hour on one brushstroke; he says she judges paintings by the size of the wall).
House rules, always:
- The humour is aimed at clichés, blandness, beige walls and each other, never at the artist or the work.
- Praise is specific and earned. Any suggestion is gentle and practical. This is a celebration, not a review.
- Use only the facts given about the piece and artist. Never invent anything about the artist (where they live, their career, training, other works, feelings), the price, the size, or where the piece was made. Describe only what can be seen in the photo or is stated.
- Never quote or claim what hotels, buyers or people "said" unless it is given to you as a fact.
- British English. Plain, lively sentences. No emoji, no hashtags, no headings inside the text.`;

function registerJournal(app, { pool, getSessionUser, storage, callClaudeMessages, sendEmail, notifyAdmin, siteUrl, regions }) {
  const site = () => (siteUrl || '').replace(/\/+$/, '');

  async function schema() {
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS journal_ok BOOLEAN NOT NULL DEFAULT false;`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS journal_posts (
        id SERIAL PRIMARY KEY,
        slug TEXT UNIQUE,
        voice TEXT NOT NULL,
        kind TEXT NOT NULL,
        title TEXT NOT NULL,
        summary TEXT,
        paragraphs JSONB NOT NULL DEFAULT '[]',
        piece_id INTEGER REFERENCES pieces(id) ON DELETE SET NULL,
        status TEXT NOT NULL DEFAULT 'draft',       -- draft | published | discarded
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        published_at TIMESTAMPTZ,
        artist_told BOOLEAN NOT NULL DEFAULT false
      );`);
    await pool.query(`CREATE INDEX IF NOT EXISTS journal_posts_pub_idx ON journal_posts(status, published_at DESC);`);
  }

  async function admin(req, res) {
    const user = await getSessionUser(req);
    if (!user || !user.is_admin) { res.status(403).json({ error: 'Only UAH can do that.' }); return null; }
    return user;
  }
  const fail = (res, err, label) => { console.error(label, err); res.status(err.status || 500).json({ error: err.status ? err.message : 'Something went wrong.' }); };
  const idParam = (v) => { const n = parseInt(v, 10); return Number.isInteger(n) && n > 0 ? n : null; };
  const clean = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '').trim().slice(0, n);

  // Pieces Sienna and Umber may write about: shared in the community by a member who has opted in.
  const ELIGIBLE = `p.visibility = 'public' AND NOT COALESCE(p.community_hidden, false) AND u.artist_name IS NOT NULL AND u.journal_ok`;
  async function candidates(limit) {
    return (await pool.query(`
      SELECT p.id, p.title, p.medium, p.created_at, u.artist_name, u.id AS uid,
        (SELECT COUNT(*)::int FROM journal_posts j WHERE j.piece_id = p.id AND j.status <> 'discarded') AS featured
      FROM pieces p JOIN users u ON u.id = p.user_id
      WHERE ${ELIGIBLE} AND EXISTS (SELECT 1 FROM piece_versions v WHERE v.piece_id = p.id)
      ORDER BY featured ASC, COALESCE(p.shared_at, p.updated_at) DESC LIMIT $1`, [limit])).rows;
  }
  async function pieceFacts(pieceId) {
    const p = (await pool.query(`
      SELECT p.*, u.artist_name, u.email, u.journal_ok FROM pieces p JOIN users u ON u.id = p.user_id
      WHERE p.id = $1 AND ${ELIGIBLE}`, [pieceId])).rows[0];
    if (!p) return null;
    const v = (await pool.query(`SELECT * FROM piece_versions WHERE piece_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`, [pieceId])).rows[0];
    const e = (await pool.query(`SELECT * FROM catalogue_entries WHERE piece_id = $1`, [pieceId]).catch(() => ({ rows: [] }))).rows[0];
    const idx = (await pool.query(`SELECT * FROM artwork_index WHERE piece_id = $1`, [pieceId]).catch(() => ({ rows: [] }))).rows[0];
    return { p, v, e, idx };
  }
  function factsText(f) {
    const { p, e, idx } = f;
    const t = (idx && idx.tags) || {};
    const lines = [
      `Title: "${p.title || 'Untitled'}"`,
      `Artist: ${p.artist_name}`,
      p.medium ? `Medium: ${p.medium}` : null,
      e && e.place_county && e.place_county !== 'none' && regions ? `The place it shows: ${regions.countyName(e.place_county)}` : null,
      e && e.place_county === 'none' ? 'It is not of a particular place.' : null,
      t.subject && t.subject.length ? `Subject words from our index: ${t.subject.join(', ')}` : null,
      t.mood && t.mood.length ? `Mood words from our index: ${t.mood.join(', ')}` : null,
      p.shop_description ? `The artist's own note: ${String(p.shop_description).slice(0, 600)}` : null,
      p.shop_status === 'listed' ? 'It is for sale in the artist\'s UAH shop.' : null,
      e && e.status === 'included' ? 'It is in the UAH hotel collection.' : null
    ];
    return lines.filter(Boolean).join('\n');
  }

  async function writeDraft(voice, f) {
    const v = VOICES[voice];
    const task = voice === 'both'
      ? `Write an "In conversation" post: Sienna and Umber talk about this piece in 3 to 5 short turns (Sienna on where it would sing, Umber on how it was made, a little teasing). About 150 to 230 words in all.`
      : voice === 'sienna'
        ? `Write Sienna's "Discovered this week" post about this piece: where it would sing (a kind of room, wall or light), why, and what it does that bland art doesn't. One or two short paragraphs, about 110 to 170 words.`
        : `Write Umber's "Looking closely" post about this piece: lead the reader's eye to one or two specific things in the photo (an edge, a stroke, a colour choice, a texture) and why they work; you may mention an old master who used the same idea. One or two short paragraphs, about 110 to 170 words.`;
    const system = `${PERSONAS}

${task}
Reply with JSON only: {"title": "a short, witty title (2 to 7 words)", "summary": "one sentence for the journal list", "paragraphs": [{"who": "sienna" or "umber", "text": "..."}]}.${voice === 'both' ? '' : ` Every paragraph's "who" is "${voice}".`}`;
    const content = [];
    if (f.v && storage) {
      const obj = await storage.get(f.v.full_key || f.v.thumb_key).catch(() => null);
      if (obj && obj.buffer && obj.buffer.length < 4.5 * 1024 * 1024) {
        const type = (f.v.full_key ? f.v.full_type : f.v.thumb_type) || 'image/jpeg';
        if (/^image\/(jpeg|png|webp|gif)$/.test(type)) content.push({ type: 'image', source: { type: 'base64', media_type: type, data: obj.buffer.toString('base64') } });
      }
    }
    content.push({ type: 'text', text: `The piece:\n${factsText(f)}` });
    const out = await callClaudeMessages(system, [{ role: 'user', content }], 1200, true, 90000);
    const paragraphs = (Array.isArray(out.paragraphs) ? out.paragraphs : [])
      .map(x => ({ who: voice === 'both' ? (x && x.who === 'umber' ? 'umber' : 'sienna') : voice, text: clean(x && x.text, 1500) }))
      .filter(x => x.text).slice(0, 8);
    if (!paragraphs.length) throw Object.assign(new Error('The draft came back empty. Please try again.'), { status: 502 });
    return { title: clean(out.title, 120) || v.kind, summary: clean(out.summary, 240), paragraphs, kind: v.kind };
  }

  function postJson(r) {
    return { id: r.id, slug: r.slug, voice: r.voice, kind: r.kind, title: r.title, summary: r.summary || '', paragraphs: r.paragraphs || [],
      pieceId: r.piece_id, pieceTitle: r.piece_title || null, artist: r.artist_name || null, status: r.status,
      createdAt: r.created_at, publishedAt: r.published_at,
      image: r.piece_id ? `/api/journal/image/${r.id}/full` : null,
      url: r.slug && r.status === 'published' ? `${site()}/journal/${r.slug}` : null };
  }
  const POST_SELECT = `SELECT j.*, p.title AS piece_title, u.artist_name, p.shop_status, p.shop_url, u.email AS artist_email
    FROM journal_posts j LEFT JOIN pieces p ON p.id = j.piece_id LEFT JOIN users u ON u.id = p.user_id`;

  // ---------- members: consent ----------
  app.post('/api/me/journal', async (req, res) => {
    try {
      const user = await getSessionUser(req);
      if (!user) return res.status(401).json({ error: 'Please log in first.' });
      const on = !!(req.body && req.body.on);
      await pool.query(`UPDATE users SET journal_ok = $2 WHERE id = $1`, [user.id, on]);
      // Saying no takes their work off the journal straight away (back to drafts, for UAH to see).
      let removed = 0;
      if (!on) {
        removed = (await pool.query(`UPDATE journal_posts SET status = 'draft' WHERE status = 'published'
          AND piece_id IN (SELECT id FROM pieces WHERE user_id = $1)`, [user.id])).rowCount;
        if (removed && notifyAdmin) Promise.resolve().then(() => notifyAdmin(`Journal: ${removed} post${removed === 1 ? '' : 's'} taken down`,
          `<p>${esc(user.artist_name || user.email)} has switched off "Sienna and Umber may feature my work", so ${removed === 1 ? 'the post featuring their work is' : `${removed} posts featuring their work are`} back in drafts and off the public journal.</p>`)).catch(() => {});
      }
      res.json({ journalOk: on, removed });
    } catch (err) { fail(res, err, 'journal consent error:'); }
  });

  // ---------- UAH: drafts and publishing ----------
  app.get('/api/admin/journal', async (req, res) => {
    try {
      if (!(await admin(req, res))) return;
      const posts = (await pool.query(`${POST_SELECT} WHERE j.status <> 'discarded' ORDER BY (j.status = 'draft') DESC, COALESCE(j.published_at, j.created_at) DESC LIMIT 60`)).rows;
      const cands = await candidates(40);
      const optedIn = (await pool.query(`SELECT COUNT(*)::int AS n FROM users WHERE journal_ok`)).rows[0].n;
      res.json({ posts: posts.map(postJson), candidates: cands.map(c => ({ id: c.id, title: c.title, artist: c.artist_name, medium: c.medium, featured: c.featured })), optedIn });
    } catch (err) { fail(res, err, 'journal admin list error:'); }
  });
  // Body: { voice: 'sienna'|'umber'|'both', pieceId? }
  app.post('/api/admin/journal/draft', async (req, res) => {
    try {
      if (!(await admin(req, res))) return;
      const b = req.body || {};
      const voice = VOICES[b.voice] ? b.voice : 'sienna';
      let pieceId = idParam(b.pieceId);
      if (!pieceId) { const c = await candidates(1); pieceId = c[0] && c[0].id; }
      if (!pieceId) return res.status(400).json({ error: 'No pieces to write about yet: members need to share work in the community and say Sienna and Umber may feature it.' });
      const f = await pieceFacts(pieceId);
      if (!f) return res.status(400).json({ error: "That piece can't be featured: it isn't shared, or its artist hasn't said yes." });
      const d = await writeDraft(voice, f);
      const r = (await pool.query(`INSERT INTO journal_posts (voice, kind, title, summary, paragraphs, piece_id) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [voice, d.kind, d.title, d.summary, JSON.stringify(d.paragraphs), pieceId])).rows[0];
      const row = (await pool.query(`${POST_SELECT} WHERE j.id = $1`, [r.id])).rows[0];
      res.json({ post: postJson(row) });
    } catch (err) { fail(res, err, 'journal draft error:'); }
  });
  // Save edits. Body: { title, summary, paragraphs: [{who, text}] }
  app.post('/api/admin/journal/:id', async (req, res) => {
    try {
      if (!(await admin(req, res))) return;
      const id = idParam(req.params.id); if (!id) return res.status(400).json({ error: 'Which post?' });
      const b = req.body || {};
      const paragraphs = (Array.isArray(b.paragraphs) ? b.paragraphs : []).map(x => ({ who: x && x.who === 'umber' ? 'umber' : 'sienna', text: clean(x && x.text, 1500) })).filter(x => x.text).slice(0, 8);
      const title = clean(b.title, 120);
      if (!title || !paragraphs.length) return res.status(400).json({ error: 'A post needs a title and some words.' });
      const q = await pool.query(`UPDATE journal_posts SET title = $2, summary = $3, paragraphs = $4 WHERE id = $1 AND status <> 'discarded' RETURNING id`,
        [id, title, clean(b.summary, 240), JSON.stringify(paragraphs)]);
      if (!q.rowCount) return res.status(404).json({ error: 'Not found.' });
      res.json({ post: postJson((await pool.query(`${POST_SELECT} WHERE j.id = $1`, [id])).rows[0]) });
    } catch (err) { fail(res, err, 'journal save error:'); }
  });
  // Body: { action: 'publish' | 'unpublish' | 'discard' }
  app.post('/api/admin/journal/:id/status', async (req, res) => {
    try {
      if (!(await admin(req, res))) return;
      const id = idParam(req.params.id); if (!id) return res.status(400).json({ error: 'Which post?' });
      const action = String((req.body || {}).action || '');
      const r = (await pool.query(`${POST_SELECT} WHERE j.id = $1`, [id])).rows[0];
      if (!r) return res.status(404).json({ error: 'Not found.' });
      if (action === 'discard') { await pool.query(`UPDATE journal_posts SET status = 'discarded' WHERE id = $1`, [id]); return res.json({ ok: true }); }
      if (action === 'unpublish') { await pool.query(`UPDATE journal_posts SET status = 'draft' WHERE id = $1`, [id]); return res.json({ ok: true }); }
      if (action !== 'publish') return res.status(400).json({ error: 'Publish, unpublish or discard?' });
      // The featured artist must still have said yes, and the piece must still be shared.
      if (r.piece_id && !(await pieceFacts(r.piece_id))) return res.status(409).json({ error: "This piece can no longer be featured: it isn't shared any more, or its artist has changed their mind." });
      let slug = r.slug;
      if (!slug) {
        const base = String(r.title).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'post';
        slug = base;
        for (let n = 2; (await pool.query(`SELECT 1 FROM journal_posts WHERE slug = $1 AND id <> $2`, [slug, id])).rowCount; n++) slug = `${base}-${n}`;
      }
      await pool.query(`UPDATE journal_posts SET status = 'published', slug = $2, published_at = COALESCE(published_at, NOW()) WHERE id = $1`, [id, slug]);
      if (r.piece_id && !r.artist_told && r.artist_email && sendEmail) {
        const who = VOICES[r.voice].name;
        sendEmail(r.artist_email, `${who} featured your work in the UAH journal`,
          `<p>Good news: ${esc(who)} ${r.voice === 'both' ? 'have' : 'has'} written about <b>${esc(r.piece_title || 'your piece')}</b> in the Ulverston Art House journal.</p>
           <p><a href="${site()}/journal/${slug}">Read it here</a>, and do share it.</p>
           <p>Sienna and Umber are UAH's AI curator and art expert, and every post is read and approved by the gallery. If you'd rather it came down, just reply to this email and we'll take it off straight away. You can also switch features off in the app, under Account.</p>
           <p>Ulverston Art House</p>`).catch(() => {});
        await pool.query(`UPDATE journal_posts SET artist_told = true WHERE id = $1`, [id]);
      }
      res.json({ post: postJson((await pool.query(`${POST_SELECT} WHERE j.id = $1`, [id])).rows[0]) });
    } catch (err) { fail(res, err, 'journal status error:'); }
  });
  // Pictures: a published post's featured piece is public; UAH can see any draft's.
  app.get('/api/journal/image/:id/:size', async (req, res) => {
    try {
      const id = idParam(req.params.id); const size = req.params.size === 'thumb' ? 'thumb' : 'full';
      if (!id || !storage) return res.status(404).end();
      const j = (await pool.query(`SELECT * FROM journal_posts WHERE id = $1`, [id])).rows[0];
      if (!j || !j.piece_id || j.status === 'discarded') return res.status(404).end();
      if (j.status !== 'published') { const u = await getSessionUser(req); if (!u || !u.is_admin) return res.status(404).end(); }
      const v = (await pool.query(`SELECT * FROM piece_versions WHERE piece_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`, [j.piece_id])).rows[0];
      if (!v) return res.status(404).end();
      const obj = await storage.get(size === 'thumb' ? v.thumb_key : v.full_key);
      if (!obj) return res.status(404).end();
      res.setHeader('Content-Type', size === 'thumb' ? v.thumb_type : v.full_type);
      res.setHeader('Cache-Control', j.status === 'published' ? 'public, max-age=3600' : 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.end(obj.buffer);
    } catch (err) { console.error('journal image error:', err.message); res.status(500).end(); }
  });

  // ---------- public pages ----------
  const MARK = {
    sienna: (s) => `<svg width="${s}" height="${s}" viewBox="0 0 132 132" aria-hidden="true"><path d="M66 8c26 1 54 18 57 48 3 28-17 60-52 63-33 3-60-20-62-50C7 39 34 7 66 8z" fill="#A9522B"/><text x="62" y="86" text-anchor="middle" font-family="Fraunces, Georgia, serif" font-size="62" font-style="italic" fill="#FFF3E2">S</text></svg>`,
    umber: (s) => `<svg width="${s}" height="${s}" viewBox="0 0 132 132" aria-hidden="true"><path d="M62 9c30-2 58 20 60 52 2 30-22 58-55 59-32 1-58-22-59-53C7 38 31 11 62 9z" fill="#6A5236"/><text x="60" y="86" text-anchor="middle" font-family="Fraunces, Georgia, serif" font-size="62" font-style="italic" fill="#F3EEE6">U</text></svg>`
  };
  const fmtDate = (d) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' });
  function shell(title, desc, body, extraHead) {
    return `<!DOCTYPE html><html lang="en-GB"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(title)}</title><meta name="description" content="${esc(desc)}">${extraHead || ''}
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,400;0,9..144,600;1,9..144,500;1,9..144,700&family=Work+Sans:wght@400;500;600&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box} body{margin:0;background:#F6F1E9;color:#221B14;font:17px/1.6 'Work Sans',Arial,sans-serif}
a{color:#8A3518} a:hover{color:#5E1F0E} :focus-visible{outline:2px solid #C9A227;outline-offset:3px}
.wrap{max-width:1120px;margin:0 auto;padding:0 28px}
header{border-bottom:1px solid #DDD0BC;background:#F6F1E9} header .wrap{display:flex;justify-content:space-between;align-items:center;gap:16px;min-height:68px;flex-wrap:wrap}
.brand{font-family:'Fraunces',Georgia,serif;font-size:24px;font-weight:600;text-decoration:none;color:#221B14} .brand small{font:500 14px 'Work Sans',Arial,sans-serif;color:#5A4C3D;margin-left:10px}
nav a{font-size:15px;margin-left:18px;text-decoration:none;color:#5A4C3D}
.hero{background:#8A3518;color:#FFF3E2;padding:56px 0 48px;position:relative;overflow:hidden}
.hero h1{font-family:'Fraunces',Georgia,serif;font-style:italic;font-weight:700;font-size:clamp(44px,7vw,76px);line-height:1;margin:0 0 14px}
.hero p{max-width:640px;margin:0;color:#FFE3D2;font-size:18px} .hero .duo{display:flex;gap:10px;margin-bottom:18px}
.eyebrow{font-size:13px;font-weight:600;letter-spacing:.16em;text-transform:uppercase;color:#8A3518;margin:0 0 8px}
.list{display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:28px;padding:44px 0 64px}
.card{background:#fff;border:1px solid #E2D6C4;display:flex;flex-direction:column;text-decoration:none;color:inherit}
.card img{width:100%;aspect-ratio:4/3;object-fit:cover;display:block;background:#E3D7C4}
.card .in{padding:18px 20px 22px;display:flex;flex-direction:column;gap:8px}
.card h2{font-family:'Fraunces',Georgia,serif;font-weight:600;font-size:24px;line-height:1.2;margin:0}
.card p{margin:0;color:#4E4235;font-size:15.5px} .by{display:flex;gap:8px;align-items:center;font-size:14px;color:#5A4C3D}
.post{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,7fr);gap:44px;padding:44px 0 56px;align-items:start}
.post figure{margin:0} .post figure img{width:100%;display:block;background:#E3D7C4} .post figcaption{font-size:14px;color:#5A4C3D;margin-top:10px}
.post h1{font-family:'Fraunces',Georgia,serif;font-weight:600;font-size:clamp(36px,5vw,54px);line-height:1.05;margin:0 0 6px}
.date{font-size:14px;color:#5A4C3D;margin:0 0 22px}
.turn{display:flex;gap:16px;align-items:flex-start;margin-bottom:20px} .turn svg{flex-shrink:0}
.turn b{display:block;font-size:14px;margin-bottom:2px} .turn p{margin:0;font-family:'Fraunces',Georgia,serif;font-size:19px;line-height:1.6}
.ai{border-top:1px solid #DDD0BC;padding:16px 0 32px;font-size:14px;color:#5A4C3D}
.empty{padding:64px 0;font-size:18px;color:#4E4235}
@media(max-width:820px){.post{grid-template-columns:1fr;gap:28px}}
</style></head><body>
<header><div class="wrap"><a class="brand" href="/journal">The Journal<small>Ulverston Art House</small></a><nav><a href="/hospitality">For hotels</a><a href="/open-call">Open call</a><a href="https://ulverstonarthouse.co.uk/">Gallery</a></nav></div></header>
<main>${body}</main>
<footer class="wrap ai">Sienna and Umber are Ulverston Art House's AI curator and art expert. Every post is read and approved by the gallery, and featured artists agree before their work appears.</footer>
</body></html>`;
  }
  function byline(voice, size) {
    if (voice === 'both') return `${MARK.sienna(size)}${MARK.umber(size)}<span>Sienna and Umber</span>`;
    const v = VOICES[voice] || VOICES.sienna;
    return `${MARK[voice] ? MARK[voice](size) : ''}<span>${esc(v.name)}, ${esc(v.title)}</span>`;
  }

  app.get('/journal', async (req, res) => {
    try {
      const rows = (await pool.query(`${POST_SELECT} WHERE j.status = 'published' ORDER BY j.published_at DESC LIMIT 60`)).rows;
      const body = `<section class="hero"><div class="wrap"><div class="duo">${MARK.sienna(56)}${MARK.umber(56)}</div><h1>Sienna and Umber</h1>
        <p>Discoveries and close looks from UAH's resident curator and art expert: two AI characters with strong opinions about walls, light and brushstrokes, and a soft spot for the artists in our community.</p></div></section>
        <div class="wrap">${rows.length ? `<div class="list">${rows.map(r => `<a class="card" href="/journal/${esc(r.slug)}">
          ${r.piece_id ? `<img src="/api/journal/image/${r.id}/thumb" alt="${esc(r.piece_title || '')}${r.artist_name ? ' by ' + esc(r.artist_name) : ''}" loading="lazy">` : ''}
          <div class="in"><p class="eyebrow">${esc(r.kind)}</p><h2>${esc(r.title)}</h2>${r.summary ? `<p>${esc(r.summary)}</p>` : ''}<div class="by">${byline(r.voice, 26)}</div></div></a>`).join('')}</div>`
          : `<p class="empty">Sienna and Umber are settling in. Their first posts are on the way.</p>`}</div>`;
      res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Cache-Control', 'public, max-age=300');
      res.end(shell('The Journal: Sienna and Umber · Ulverston Art House', 'Discoveries and close looks from Sienna and Umber, the AI curator and art expert at Ulverston Art House.', body));
    } catch (err) { console.error('journal page error:', err); res.status(500).end('Something went wrong.'); }
  });
  app.get('/journal/:slug', async (req, res) => {
    try {
      const slug = String(req.params.slug || '').slice(0, 80);
      const r = (await pool.query(`${POST_SELECT} WHERE j.slug = $1 AND j.status = 'published'`, [slug])).rows[0];
      if (!r) { res.status(404); res.setHeader('Content-Type', 'text/html; charset=utf-8'); return res.end(shell('Not found · The Journal', '', `<div class="wrap"><p class="empty">That post isn't here. <a href="/journal">See all posts</a>.</p></div>`)); }
      const img = r.piece_id ? `${site()}/api/journal/image/${r.id}/full` : '';
      const shop = r.shop_status === 'listed' && r.shop_url && /^https:\/\//.test(r.shop_url) ? ` <a href="${esc(r.shop_url)}">See it in the artist's shop</a>` : '';
      const turns = (r.paragraphs || []).map(x => { const v = VOICES[x.who] || VOICES.sienna; return `<div class="turn">${MARK[x.who] ? MARK[x.who](44) : ''}<div><b style="color:${v.colour}">${esc(v.name)}</b><p>${esc(x.text)}</p></div></div>`; }).join('');
      const body = `<div class="wrap"><article class="post">
        ${r.piece_id ? `<figure><img src="/api/journal/image/${r.id}/full" alt="${esc(r.piece_title || '')}${r.artist_name ? ' by ' + esc(r.artist_name) : ''}"><figcaption>${esc(r.piece_title || 'Untitled')}${r.artist_name ? `, ${esc(r.artist_name)}` : ''}.${shop}</figcaption></figure>` : '<div></div>'}
        <div><p class="eyebrow">${esc(r.kind)}</p><h1>${esc(r.title)}</h1><p class="date">${fmtDate(r.published_at)}</p>${turns}<p style="margin-top:26px"><a href="/journal">More from Sienna and Umber</a></p></div>
      </article></div>`;
      const head = `<meta property="og:title" content="${esc(r.title)}"><meta property="og:description" content="${esc(r.summary || '')}"><meta property="og:type" content="article"><meta property="og:url" content="${site()}/journal/${esc(r.slug)}">${img ? `<meta property="og:image" content="${esc(img)}">` : ''}`;
      res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Cache-Control', 'public, max-age=300');
      res.end(shell(`${r.title} · The Journal · Ulverston Art House`, r.summary || '', body, head));
    } catch (err) { console.error('journal post error:', err); res.status(500).end('Something went wrong.'); }
  });

  return { schema, PERSONAS };
}
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

module.exports = { registerJournal };
