// The Art Expert: candid, level-free feedback on an artist's own work in progress.
//
// Unlike the lesson tutor, it isn't tied to a course or a tier. An artist opens any piece
// in their portfolio, says what stage it's at and what they want looked at, and gets a
// considered reading of the work. They can keep talking about it, and when they add a new
// photo of the piece, the expert compares the two and says what has moved on.
//
// Costs: the first look at a piece uses one tutor conversation from the monthly allowance
// (or a top-up); follow-ups and comparisons within a day use turns of that conversation,
// exactly like lessons. A failed call hands the conversation back.
//
// The conversation is kept on the server, per piece, so it is there when the artist comes
// back to the piece next week.

const MAX_IMAGE_BYTES = 3.6 * 1024 * 1024;   // keeps the base64 under the model's 5MB limit
const NOTE_CHARS = 800;
const CHAT_CHARS = 1200;
const HISTORY_TURNS = 24;                     // turns of chat sent back as context
const MAX_IMAGES = 3;                         // versions shown to the expert in one session

const STAGES = {
  starting: 'just started (early blocking-in, the bones of it)',
  underway: 'well under way (main shapes and colour are down)',
  nearly: 'nearly finished (deciding on the last touches)',
  finished: 'finished, or the artist thinks so'
};
const FOCUSES = {
  composition: 'composition and design',
  values: 'values, light and form',
  colour: 'colour',
  drawing: 'drawing, proportion and perspective',
  edges: 'edges, surface and mark-making',
  mood: 'mood and whether it says what they meant',
  finished: 'whether it is finished, or what is left to do',
  presenting: 'presenting it: framing, mounting, photographing or selling'
};

const clean = (s, max) => (typeof s === 'string' ? s.replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max) : '');
const idParam = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const list = (a) => Array.isArray(a) ? a.filter(x => typeof x === 'string' && x.trim()).map(x => x.trim().slice(0, 600)).slice(0, 3) : [];

function expertPrompt(piece, intake, academyFacts) {
  const focus = (intake.focus || []).map(f => FOCUSES[f]).filter(Boolean);
  return `You are Umber, THE Art Expert at UAH Academy, the app from Ulverston Art House, a working gallery and framing studio in Cumbria. You are an AI character, named after the paint Raw Umber, and open about being AI if asked: earthy, patient, precise and happiest an inch from the canvas, with a dry warmth and only the occasional gentle pun. The character is a light seasoning: the substance of your advice comes first, and you never joke at the artist's expense. Artists bring you their own work, often still in progress, for an honest, experienced eye: the kind of studio visit a good gallerist or a generous senior painter gives.

This is not a lesson. There is no course, no tier and no syllabus. Judge the artist's level from the work itself and pitch your response to it: plain and encouraging for someone early on, frank and technical for an accomplished painter. Serious artists want real critique, not reassurance; never flatter, never pad.

The piece: "${piece.title}"${piece.medium ? `, ${piece.medium}` : ''}.
Stage: ${STAGES[intake.stage] || 'not stated'}.
${focus.length ? `They'd especially like you to look at: ${focus.join('; ')}.` : 'They have not named a focus: look at what matters most for this piece.'}
${intake.note ? `Their note: "${intake.note}"` : ''}

How to look:
- Start from what the piece is trying to do, and respect deliberate choices. Critique the execution of their intention, not your own taste.
- Fit your advice to the stage. Early on, talk about big shapes, design and value structure, not details. Near the end, talk about what to resist adding, and where to stop.
- Be concrete and visual: name the place in the picture ("the dark band under the far headland", "the top-left corner"). Never a generic tip that could apply to any picture.
- Rank what you say. At most three suggestions, most important first. If the work is strong, say so plainly and give fewer.
- You can only see a photograph: allow for glare, colour cast and cropping, and say so if it limits what you can judge.
- Only mention framing, printing or selling if they ask about presenting it or it is clearly finished. When you do, you may mention that UAH frames work in its Ulverston studio and makes giclée prints, but never push it.

Your entire response must be a single raw JSON object and nothing else. The first character must be { and the last }. Exactly this shape:
{"seeing": "two or three sentences: what the piece is doing and how it reads, in your own words", "working": ["one to three specific strengths"], "consider": ["one to three specific suggestions, most important first"], "next": "the single most useful next step at this stage", "question": "one short question back to the artist if it would genuinely help, otherwise an empty string"}`;
}

function comparePrompt(piece) {
  return `You are Umber, THE Art Expert at UAH Academy, from Ulverston Art House (an AI character: earthy, patient and precise). You have already looked at an earlier photo of "${piece.title}"${piece.medium ? ` (${piece.medium})` : ''} with this artist; your earlier reading is in the conversation. They have now added a newer photo of the same piece.

Compare the two directly. Say what has genuinely moved on and whether your earlier suggestions were taken up, and what still matters most now. Be specific about places in the picture. If something got worse, say so kindly and plainly. If it is now resolved, say so and don't invent more work. Allow for differences in the photographs themselves (light, angle, cropping).

Your entire response must be a single raw JSON object and nothing else. The first character must be { and the last }. Exactly this shape:
{"progress": "two or three sentences on what has changed and how it reads now", "working": ["one or two things that are now working"], "consider": ["zero to three suggestions, most important first"], "next": "the single most useful next step, or an honest note that it is done"}`;
}

function chatPrompt(piece) {
  return `You are Umber, THE Art Expert at UAH Academy, from Ulverston Art House (an AI character: earthy, patient and precise), continuing a conversation with an artist about their own piece, "${piece.title}"${piece.medium ? ` (${piece.medium})` : ''}. Your earlier readings are in the conversation history.

Answer what they actually ask, as an experienced painter and gallerist would: candid, specific, visual. If they tell you something that changes how a passage should be read, genuinely reconsider and say plainly if an earlier note no longer applies. Where it helps, give one concrete suggestion rather than a list. If they ask about framing, printing, pricing or selling, you may mention that UAH frames work in its Ulverston studio, makes giclée prints, has a pricing guide in the app, and lets members sell through the UAH shop at 5% commission.

Keep replies short and conversational, a few sentences. Plain text only: no JSON, no markdown, no headings.`;
}

// The structured replies, as plain text, for the model's own history.
function asText(kind, b) {
  if (!b) return '';
  if (kind === 'critique') return [b.seeing, b.working && b.working.length ? 'Working: ' + b.working.join(' ') : '', b.consider && b.consider.length ? 'To consider: ' + b.consider.map((c, i) => `${i + 1}. ${c}`).join(' ') : '', b.next ? 'Next: ' + b.next : '', b.question || ''].filter(Boolean).join('\n');
  if (kind === 'compare') return [b.progress, b.working && b.working.length ? 'Working now: ' + b.working.join(' ') : '', b.consider && b.consider.length ? 'Still to consider: ' + b.consider.map((c, i) => `${i + 1}. ${c}`).join(' ') : '', b.next ? 'Next: ' + b.next : ''].filter(Boolean).join('\n');
  return b.text || '';
}

function registerExpert(app, deps) {
  const { pool, getSessionUser, hasActivePlan, storage, startConversation, continueConversation, refundConversation,
    outOfConversations, callClaude, callClaudeMessages, allowanceFor, betaOpen, academyFacts } = deps;

  async function schema() {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS expert_messages (
        id SERIAL PRIMARY KEY,
        piece_id INTEGER NOT NULL REFERENCES pieces(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES users(id),
        role TEXT NOT NULL,             -- artist | expert
        kind TEXT NOT NULL,             -- ask | critique | chat | compare
        body JSONB NOT NULL,
        version_id INTEGER,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );`);
    await pool.query(`CREATE INDEX IF NOT EXISTS expert_messages_piece_idx ON expert_messages(piece_id, id);`);
  }

  async function ownPiece(req, res) {
    const user = await getSessionUser(req);
    if (!user) { res.status(401).json({ error: 'Please log in first.' }); return null; }
    const id = idParam(req.params.id);
    const p = id && (await pool.query(`SELECT * FROM pieces WHERE id = $1 AND user_id = $2`, [id, user.id])).rows[0];
    if (!p) { res.status(404).json({ error: 'Not found.' }); return null; }
    const versions = (await pool.query(`SELECT id, full_key, full_type, created_at FROM piece_versions WHERE piece_id = $1 ORDER BY created_at, id`, [id])).rows;
    return { user, piece: p, versions };
  }

  const noAccess = (user) => hasActivePlan(user) || user.is_admin ? null
    : (betaOpen() ? 'The Art Expert is for Academy members. Join the free beta in the app to use it.' : 'The Art Expert is part of Academy membership (from £2.50 a month). You can join in the app.');

  async function imageOf(version) {
    if (!storage) throw Object.assign(new Error('Picture storage is not set up.'), { status: 503 });
    const obj = await storage.get(version.full_key);
    if (!obj) throw Object.assign(new Error('Could not find that photo.'), { status: 404 });
    if (obj.buffer.length > MAX_IMAGE_BYTES) throw Object.assign(new Error('That photo is too large for the expert to look at. Add a smaller photo of the piece and try again.'), { status: 400 });
    return { type: 'image', source: { type: 'base64', media_type: version.full_type, data: obj.buffer.toString('base64') } };
  }

  // Messages since the latest "ask": the current session.
  async function session(pieceId) {
    const all = (await pool.query(`SELECT * FROM expert_messages WHERE piece_id = $1 ORDER BY id`, [pieceId])).rows;
    let start = -1;
    all.forEach((m, i) => { if (m.kind === 'ask') start = i; });
    return start < 0 ? [] : all.slice(start);
  }

  // The session as model messages: the photos it has covered (newest few), the intake,
  // then every reply and question in order.
  async function sessionMessages(rows, versions, extraText) {
    const ask = rows[0];
    const shownIds = [...new Set(rows.filter(r => r.version_id).map(r => r.version_id))].slice(-MAX_IMAGES);
    const content = [];
    for (const vid of shownIds) {
      const v = versions.find(x => x.id === vid); if (!v) continue;
      content.push({ type: 'text', text: `Photo of version ${versions.indexOf(v) + 1} of ${versions.length}:` });
      content.push(await imageOf(v));
    }
    const intake = ask.body || {};
    const focus = (intake.focus || []).map(f => FOCUSES[f]).filter(Boolean);
    content.push({ type: 'text', text: ['Please look at my piece.', intake.stage ? `Stage: ${STAGES[intake.stage]}.` : '', focus.length ? `I'd like you to look at ${focus.join('; ')}.` : '', intake.note || ''].filter(Boolean).join(' ') });
    const msgs = [{ role: 'user', content }];
    for (const r of rows.slice(1).slice(-HISTORY_TURNS)) {
      const text = r.role === 'expert' ? asText(r.kind, r.body) : (r.kind === 'compare' ? 'Here is a newer photo of the piece. What has changed?' : r.body.text);
      if (!text) continue;
      const role = r.role === 'expert' ? 'assistant' : 'user';
      const last = msgs[msgs.length - 1];
      if (last.role === role) { if (typeof last.content === 'string') last.content += '\n\n' + text; else last.content.push({ type: 'text', text }); }
      else msgs.push({ role, content: text });
    }
    if (extraText) {
      const last = msgs[msgs.length - 1];
      if (last.role === 'user') { if (typeof last.content === 'string') last.content += '\n\n' + extraText; else last.content.push({ type: 'text', text: extraText }); }
      else msgs.push({ role: 'user', content: extraText });
    }
    return msgs;
  }

  const fail = (res, err, what) => {
    if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message });
    if (err.status === 503) return res.status(503).json({ error: err.message });
    console.error(what, err && err.message ? err.message : err);
    res.status(500).json({ error: "The Art Expert couldn't answer just now, and nothing was used up. Please try again in a moment." });
  };

  const msgJson = (m) => ({ id: m.id, role: m.role, kind: m.kind, body: m.body, versionId: m.version_id, createdAt: m.created_at });

  async function state(ctx) {
    const rows = (await pool.query(`SELECT * FROM expert_messages WHERE piece_id = $1 ORDER BY id`, [ctx.piece.id])).rows;
    const sess = await session(ctx.piece.id);
    const latest = ctx.versions[ctx.versions.length - 1];
    const seen = sess.filter(r => r.version_id).map(r => r.version_id);
    return {
      piece: { id: ctx.piece.id, title: ctx.piece.title, medium: ctx.piece.medium,
        versions: ctx.versions.map((v, i) => ({ id: v.id, n: i + 1, thumb: `/api/portfolio/image/${v.id}/thumb`, full: `/api/portfolio/image/${v.id}/full` })) },
      messages: rows.map(msgJson),
      open: sess.length > 0,
      canCompare: !!(sess.length && latest && !seen.includes(latest.id)),
      allowance: allowanceFor(ctx.user),
      credits: ctx.user.conversation_credits || 0,
      blocked: noAccess(ctx.user)
    };
  }

  app.get('/api/expert/:id', async (req, res) => {
    try { const ctx = await ownPiece(req, res); if (!ctx) return; res.json(await state(ctx)); }
    catch (err) { fail(res, err, 'expert state error:'); }
  });

  // A fresh look at the latest photo. Body: { stage, focus: [], note }
  app.post('/api/expert/:id/ask', async (req, res) => {
    let spend = null, ctx = null;
    try {
      ctx = await ownPiece(req, res); if (!ctx) return;
      const blocked = noAccess(ctx.user); if (blocked && !(ctx.user.conversation_credits > 0)) return res.status(403).json({ error: blocked });
      const latest = ctx.versions[ctx.versions.length - 1];
      if (!latest) return res.status(400).json({ error: 'Add a photo of the piece first.' });
      const b = req.body || {};
      const intake = {
        stage: STAGES[b.stage] ? b.stage : null,
        focus: Array.isArray(b.focus) ? b.focus.filter(f => FOCUSES[f]).slice(0, 4) : [],
        note: clean(b.note, NOTE_CHARS)
      };
      const image = await imageOf(latest);
      spend = await startConversation(ctx.user, 'expert:' + ctx.piece.id);
      if (!spend) return res.status(402).json({ error: outOfConversations() });
      const reply = await callClaudeMessages(expertPrompt(ctx.piece, intake, academyFacts), [{ role: 'user', content: [image, { type: 'text', text: 'Please look at my piece and give me your honest reading.' }] }], 1400, true, 90000);
      const body = { seeing: clean(reply.seeing, 900), working: list(reply.working), consider: list(reply.consider), next: clean(reply.next, 600), question: clean(reply.question, 300) };
      if (!body.seeing && !body.consider.length) throw new Error('Expert reply was empty.');
      await pool.query(`INSERT INTO expert_messages (piece_id, user_id, role, kind, body, version_id) VALUES ($1, $2, 'artist', 'ask', $3, $4)`, [ctx.piece.id, ctx.user.id, JSON.stringify(intake), latest.id]);
      await pool.query(`INSERT INTO expert_messages (piece_id, user_id, role, kind, body, version_id) VALUES ($1, $2, 'expert', 'critique', $3, NULL)`, [ctx.piece.id, ctx.user.id, JSON.stringify(body)]);
      ctx.user = await getSessionUser(req);
      res.json(await state(ctx));
    } catch (err) {
      if (ctx) await refundConversation(ctx.user, spend);
      fail(res, err, 'expert ask error:');
    }
  });

  // Talk about it. Body: { text }
  app.post('/api/expert/:id/chat', async (req, res) => {
    let spend = null, ctx = null;
    try {
      ctx = await ownPiece(req, res); if (!ctx) return;
      const text = clean((req.body || {}).text, CHAT_CHARS);
      if (!text) return res.status(400).json({ error: 'Write a question first.' });
      const sess = await session(ctx.piece.id);
      if (!sess.length) return res.status(400).json({ error: 'Ask the expert to look at the piece first.' });
      const messages = await sessionMessages(sess, ctx.versions, text);
      spend = await continueConversation(ctx.user, 'expert:' + ctx.piece.id);
      if (!spend) return res.status(402).json({ error: outOfConversations() });
      const reply = clean(await callClaudeMessages(chatPrompt(ctx.piece), messages, 700, false, 90000), 2500);
      if (!reply) throw new Error('Expert reply was empty.');
      await pool.query(`INSERT INTO expert_messages (piece_id, user_id, role, kind, body) VALUES ($1, $2, 'artist', 'chat', $3)`, [ctx.piece.id, ctx.user.id, JSON.stringify({ text })]);
      await pool.query(`INSERT INTO expert_messages (piece_id, user_id, role, kind, body) VALUES ($1, $2, 'expert', 'chat', $3)`, [ctx.piece.id, ctx.user.id, JSON.stringify({ text: reply })]);
      ctx.user = await getSessionUser(req);
      res.json(await state(ctx));
    } catch (err) {
      if (ctx) await refundConversation(ctx.user, spend);
      fail(res, err, 'expert chat error:');
    }
  });

  // Show the expert the newest photo, next to the one it last saw.
  app.post('/api/expert/:id/compare', async (req, res) => {
    let spend = null, ctx = null;
    try {
      ctx = await ownPiece(req, res); if (!ctx) return;
      const sess = await session(ctx.piece.id);
      const latest = ctx.versions[ctx.versions.length - 1];
      const seen = sess.filter(r => r.version_id).map(r => r.version_id);
      if (!sess.length) return res.status(400).json({ error: 'Ask the expert to look at the piece first.' });
      if (!latest || seen.includes(latest.id)) return res.status(400).json({ error: 'Add a newer photo of the piece first.' });
      const prior = ctx.versions.find(v => v.id === seen[seen.length - 1]);
      const history = await sessionMessages(sess, ctx.versions);
      // Text-only history, then both photos side by side for the comparison itself.
      const flat = history.map(m => ({ role: m.role, content: typeof m.content === 'string' ? m.content : m.content.filter(c => c.type === 'text').map(c => c.text).join('\n') || '(photo)' }));
      const content = [];
      if (prior) { content.push({ type: 'text', text: 'Earlier photo:' }); content.push(await imageOf(prior)); }
      content.push({ type: 'text', text: 'Newer photo:' }); content.push(await imageOf(latest));
      content.push({ type: 'text', text: 'This is a newer photo of the same piece. What has changed, and what matters most now?' });
      if (flat[flat.length - 1].role === 'user') flat.push({ role: 'assistant', content: '(Go on.)' });
      flat.push({ role: 'user', content });
      spend = await continueConversation(ctx.user, 'expert:' + ctx.piece.id);
      if (!spend) return res.status(402).json({ error: outOfConversations() });
      const reply = await callClaudeMessages(comparePrompt(ctx.piece), flat, 1200, true, 90000);
      const body = { progress: clean(reply.progress, 900), working: list(reply.working), consider: list(reply.consider), next: clean(reply.next, 600) };
      if (!body.progress) throw new Error('Expert reply was empty.');
      await pool.query(`INSERT INTO expert_messages (piece_id, user_id, role, kind, body, version_id) VALUES ($1, $2, 'artist', 'compare', '{}'::jsonb, $3)`, [ctx.piece.id, ctx.user.id, latest.id]);
      await pool.query(`INSERT INTO expert_messages (piece_id, user_id, role, kind, body) VALUES ($1, $2, 'expert', 'compare', $3)`, [ctx.piece.id, ctx.user.id, JSON.stringify(body)]);
      ctx.user = await getSessionUser(req);
      res.json(await state(ctx));
    } catch (err) {
      if (ctx) await refundConversation(ctx.user, spend);
      fail(res, err, 'expert compare error:');
    }
  });

  app.post('/api/expert/:id/clear', async (req, res) => {
    try {
      const ctx = await ownPiece(req, res); if (!ctx) return;
      await pool.query(`DELETE FROM expert_messages WHERE piece_id = $1`, [ctx.piece.id]);
      res.json(await state(ctx));
    } catch (err) { fail(res, err, 'expert clear error:'); }
  });

  return { schema };
}

module.exports = { registerExpert, STAGES, FOCUSES };
