const express = require('express');
const path = require('path');
const crypto = require('crypto');
const { Pool } = require('pg');
const stripeClient = require('stripe')(process.env.STRIPE_SECRET_KEY);

const STRIPE_WEBHOOK_SECRET = process.env.STRIPE_WEBHOOK_SECRET;
const { createStorage } = require('./lib/storage');
const { registerPortfolio } = require('./lib/portfolio');
const { registerCommunity } = require('./lib/community');
const { registerShop } = require('./lib/shop');
const { registerPrintFiles } = require('./lib/printfiles');
const { registerPostcards } = require('./lib/postcards');
const { registerSky } = require('./lib/sky')
const { registerPreviewInvites } = require('./lib/preview-invites')
const { registerPrivateRooms } = require('./lib/private-rooms')
const { registerCelebrations } = require('./lib/celebrations');
const { registerJournal } = require('./lib/journal');
const regionsLib = require('./lib/regions');
const { registerExpert } = require('./lib/expert');
const { registerCatalogue } = require('./lib/catalogue');
const { registerHospitality } = require('./lib/hospitality');
const { registerRipple } = require('./lib/ripple');
const { registerHotelOrders } = require('./lib/hotelorders');

// ============ PLANS ============
// One plan, two ways to pay. Prices live here (in pence), not in the Stripe dashboard, so a
// price change is one edit in this file. Existing subscribers keep the price they joined at.
// Two separate subscriptions, the same price each: the Academy (learn) and Shop plus (sell).
const PLANS = {
  monthly: { name: 'UAH Academy (monthly)', amount: 250, interval: 'month' },
  yearly:  { name: 'UAH Academy (yearly)', amount: 2500, interval: 'year' }
};
const SHOP_PLANS = {
  monthly: { name: 'UAH Shop plus (monthly)', amount: 250, interval: 'month' },
  yearly:  { name: 'UAH Shop plus (yearly)', amount: 2500, interval: 'year' }
};
const MONTHLY_ALLOWANCE = 10;   // tutor conversations each calendar month, on either plan
const TOPUP = { name: '10 extra tutor conversations', amount: 200, credits: 10 };
const PLAN_ACTIVE_STATUSES = ['active', 'trialing', 'past_due'];

// ---- Free beta ----
// While the beta is open there is nothing to buy: the first BETA_PLACES people to join get
// everything a paying member gets, until BETA_UNTIL. Set BETA_MODE=off in Render to end it
// early; payments then work exactly as before. Beta members keep their portfolio afterwards.
const BETA = {
  places: parseInt(process.env.BETA_PLACES || '50', 10),
  until: process.env.BETA_UNTIL || '2027-03-31',
  founderYearly: 15 // the thank-you offer for beta members at launch: first year £15
};
function betaOpen() {
  return process.env.BETA_MODE !== 'off' && Date.now() <= Date.parse(BETA.until + 'T23:59:59Z');
}

// The Academy: lessons, side-shoots, the tutor.
function hasActivePlan(user) {
  return !!user && (user.is_admin || PLAN_ACTIVE_STATUSES.includes(user.subscription_status) || (!!user.beta_member && betaOpen()));
}
// Shop plus: the shop from the app, the hotel collection, selling from galleries, 0% commission on shop sales (the card fee at cost).
function hasShopPlus(user) {
  return !!user && (user.is_admin || PLAN_ACTIVE_STATUSES.includes(user.shop_status) || (!!user.beta_member && betaOpen()) || shopBridgeOn(user));
}
// The bridge from learning to selling: finishing an Academy course gives three months of Shop plus, once.
const BRIDGE_MONTHS = 3;
const shopBridgeOn = (user) => !!(user && user.shop_bridge_until && new Date(user.shop_bridge_until) > new Date() && (!user.shop_bridge_from || new Date(user.shop_bridge_from) <= new Date()));
const shopPlusPaid = (user) => !!user && PLAN_ACTIVE_STATUSES.includes(user.shop_status);
// Shared by both: the community, the Art Expert, a portfolio without the free limit, member rewards.
const hasAnyPlan = (user) => hasActivePlan(user) || hasShopPlus(user);
// Each subscription brings its own monthly conversations with the tutor and the Art Expert.
const allowanceLimit = (user) => (hasActivePlan(user) ? MONTHLY_ALLOWANCE : 0) + (hasShopPlus(user) ? MONTHLY_ALLOWANCE : 0);
const thisPeriod = () => new Date().toISOString().slice(0, 7); // e.g. 2026-12, in UTC

// One "conversation" = one upload plus the back-and-forth that follows it. The first
// upload uses one from the monthly allowance (or a top-up once that's gone); follow-ups
// (more detail, a revised version) on the same piece within a day don't use another.
const CONVERSATION_FOLLOW_UPS = 9;
const CONVERSATION_WINDOW_HOURS = 24;

const app = express();
app.set('trust proxy', 1); // so req.ip reflects the real visitor's address behind Render's proxy

// The Stripe webhook needs the raw, unparsed request body to verify its signature,
// so it must be registered BEFORE the general express.json() middleware below —
// Express runs middleware/routes in the order they're registered.
app.post('/api/stripe/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  let event;
  try {
    event = stripeClient.webhooks.constructEvent(req.body, req.headers['stripe-signature'], STRIPE_WEBHOOK_SECRET);
  } catch (err) {
    console.error('Stripe webhook signature verification failed:', err.message);
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  try {
    if (event.type === 'checkout.session.completed') {
      const session = event.data.object;
      if (session.metadata && session.metadata.cardOrderId) {
        if (session.payment_status === 'paid') await fulfilCardOrder(session);
        return res.json({ received: true });
      }
      if (session.metadata && session.metadata.postcardOrderId) {
        if (session.payment_status === 'paid') await postcards.onPaid(session);
        return res.json({ received: true });
      }
      if (session.metadata && (session.metadata.celebrationId || session.metadata.celebrationExtend || session.metadata.celebrationSale || session.metadata.celebrationUpgrade)) {
        if (session.payment_status === 'paid') await celebrations.onPaid(session);
        return res.json({ received: true });
      }
      const userId = parseInt(session.client_reference_id, 10);
      if (session.mode === 'subscription' && userId) {
        await syncSubscription(session.subscription, userId);
      } else if (session.mode === 'payment' && session.payment_status === 'paid' && userId && session.metadata && session.metadata.kind === 'topup') {
        await recordTopup(userId, session);
      } else {
        console.warn('Ignoring checkout session that is not a recognised purchase:', session.id);
      }
    }
    if (event.type === 'customer.subscription.updated' || event.type === 'customer.subscription.deleted') {
      await syncSubscription(event.data.object, null);
    }
    res.json({ received: true });
  } catch (err) {
    console.error('Stripe webhook handling error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Copies a subscription's state from Stripe onto the user. Stripe is the source of truth,
// so this always re-reads it rather than trusting the order events arrive in.
async function syncSubscription(subOrId, userIdHint) {
  const sub = typeof subOrId === 'string' ? await stripeClient.subscriptions.retrieve(subOrId) : subOrId;
  if (!sub) return;
  const fresh = sub.id && typeof subOrId !== 'string' ? await stripeClient.subscriptions.retrieve(sub.id).catch(() => sub) : sub;
  const item = fresh.items && fresh.items.data && fresh.items.data[0];
  const interval = item && item.price && item.price.recurring ? item.price.recurring.interval : null;
  const plan = interval === 'year' ? 'yearly' : interval === 'month' ? 'monthly' : null;
  const rawEnd = (item && item.current_period_end) || fresh.current_period_end;
  const periodEnd = rawEnd ? new Date(rawEnd * 1000) : null;
  const status = fresh.status === 'canceled' || fresh.status === 'incomplete_expired' ? 'inactive' : fresh.status;
  const cancelling = !!fresh.cancel_at_period_end;
  const userId = userIdHint || parseInt((fresh.metadata && fresh.metadata.userId) || '', 10) || null;
  const params = [fresh.customer, fresh.id, status, plan, periodEnd, cancelling];
  if (fresh.metadata && fresh.metadata.product === 'shopplus') {
    if (userId) await pool.query(`UPDATE users SET stripe_customer_id = $1, shop_subscription_id = $2, shop_status = $3, shop_plan = $4, shop_period_end = $5, shop_cancelling = $6 WHERE id = $7`, params.concat([userId]));
    else await pool.query(`UPDATE users SET shop_subscription_id = $2, shop_status = $3, shop_plan = $4, shop_period_end = $5, shop_cancelling = $6 WHERE stripe_customer_id = $1 AND (shop_subscription_id IS NULL OR shop_subscription_id = $2)`, params);
    console.log(`Shop plus subscription ${fresh.id}: ${status}${cancelling ? ' (ending at period end)' : ''}, ${plan || 'unknown plan'}`);
    syncShopRate(userId, fresh.customer);
    return;
  }
  if (userId) {
    await pool.query(
      `UPDATE users SET stripe_customer_id = $1, stripe_subscription_id = $2, subscription_status = $3, subscription_plan = $4,
         current_period_end = $5, plan_cancelling = $6 WHERE id = $7`, params.concat([userId]));
  } else {
    await pool.query(
      `UPDATE users SET stripe_subscription_id = $2, subscription_status = $3, subscription_plan = $4,
         current_period_end = $5, plan_cancelling = $6 WHERE stripe_customer_id = $1`, params);
  }
  console.log(`Subscription ${fresh.id}: ${status}${cancelling ? ' (ending at period end)' : ''}, ${plan || 'unknown plan'}`);
}

// Stripe can send the same event more than once, so a top-up is keyed on the checkout
// session id: a repeat delivery inserts nothing and adds nothing twice.
async function recordTopup(userId, session) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const inserted = await client.query(
      `INSERT INTO purchases (user_id, product_key, stripe_session_id, amount_pence, credits_granted)
       VALUES ($1, 'topup:10', $2, $3, $4) ON CONFLICT (stripe_session_id) DO NOTHING RETURNING id`,
      [userId, session.id, session.amount_total, TOPUP.credits]
    );
    if (inserted.rows.length) {
      await client.query(`UPDATE users SET conversation_credits = conversation_credits + $1 WHERE id = $2`, [TOPUP.credits, userId]);
      console.log(`Top-up recorded for user ${userId}`);
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// The Card Studio sends a full print file (7086 × 2526 px) with an order, so that one
// route accepts a larger body. Registered first: the general parser below skips a body
// that has already been read.
app.use('/api/cards/checkout', express.json({ limit: '30mb' }));
app.use('/api/portfolio/pieces', express.json({ limit: '16mb' }));
app.use(express.json({ limit: '10mb' }));
// ---- Celebration galleries have their own address: galleries.ulverstonarthouse.co.uk.
// The same server answers it, but shows only the galleries: their front page, the gallery maker
// (the app in its gallery-only form), the galleries themselves and invitations. Anything else is
// sent on to the Academy. GALLERIES_URL is set on Render once the address works; until then every
// link carries on using the Academy address.
const GALLERIES_URL = (process.env.GALLERIES_URL || '').replace(/\/$/, '');
const isGalleriesHost = (req) => /^galleries\./i.test(String(req.headers.host || ''));
const sendGalleriesFront = (req, res) => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Cache-Control', 'public, max-age=300'); res.end(require('fs').readFileSync(path.join(__dirname, 'public', 'celebration-galleries.html'))); };
let GALLERY_APP_HTML = null;
app.use((req, res, next) => {
  if (!isGalleriesHost(req)) return next();
  const p = req.path;
  if (p === '/' || p === '/celebration-galleries' || p === '/celebration-galleries.html') return sendGalleriesFront(req, res);
  const move = (code, to) => { res.statusCode = code; res.setHeader('Location', to); res.end(); };
  if (p === '/app') return move(301, '/app/');
  if (p === '/app/' || p === '/app/index.html') {
    // the gallery maker: the same app, named and installed as UAH Celebration galleries
    if (!GALLERY_APP_HTML) GALLERY_APP_HTML = require('fs').readFileSync(path.join(__dirname, 'public', 'app', 'index.html'), 'utf8')
      .replace('<title>UAH Academy</title>', '<title>UAH Celebration galleries</title>')
      .replace(/<meta name="description" content="[^"]*">/, '<meta name="description" content="Make a private online gallery for a birthday, a wedding or any celebration, with Ulverston Art House.">')
      .replace('<meta name="apple-mobile-web-app-title" content="UAH Academy">', '<meta name="apple-mobile-web-app-title" content="UAH Galleries">')
      .replace('href="manifest.webmanifest"', 'href="galleries.webmanifest"')
      .replace('UAH Academy needs JavaScript', 'UAH Celebration galleries need JavaScript');
    res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Cache-Control', 'no-cache');
    return res.end(GALLERY_APP_HTML);
  }
  if (/^\/(api|app|celebration|celebration-invite|exhibition|frame-studio|fonts|icons|showcase)(\/|$)/.test(p)) return next();
  if (/\.(css|js|mjs|png|jpe?g|webp|svg|ico|woff2?|json|webmanifest|txt)$/i.test(p)) return next();
  // an Academy page: go to the Academy
  move(302, (process.env.SITE_URL || 'https://academy.ulverstonarthouse.co.uk').replace(/\/$/, '') + (req.originalUrl || req.url));
});
// The three front doors: the Academy (here, and at /academy), Celebration galleries and Sell.
const sendAcademyPage = (req, res) => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Cache-Control', 'public, max-age=300'); res.end(require('fs').readFileSync(path.join(__dirname, 'public', 'uah-side-shoots-gallery.html'))); };
app.get('/', sendAcademyPage);
app.get('/academy', sendAcademyPage);
app.get('/learn', sendAcademyPage);
app.use(express.static(path.join(__dirname, 'public')));
// The public page for hotels and businesses.
const sendHotelPage = (req, res) => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Cache-Control', 'public, max-age=300'); res.end(require('fs').readFileSync(path.join(__dirname, 'public', 'hospitality.html'))); };
app.get('/hospitality', sendHotelPage);
app.get('/hotels', sendHotelPage);
const sendSellPage = (req, res) => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Cache-Control', 'public, max-age=300'); res.end(require('fs').readFileSync(path.join(__dirname, 'public', 'sell.html'))); };
app.get('/sell', sendSellPage);
app.get('/sell-your-art', sendSellPage);
// Open call for artists and photographers. The season and closing date are set on Render:
// OPEN_CALL_NAME (e.g. Spring) and OPEN_CALL_CLOSES (YYYY-MM-DD). Invitations go out two weeks later.
const sendOpenCall = (req, res) => {
  const season = /^[A-Za-z ]{2,20}$/.test(process.env.OPEN_CALL_NAME || '') ? process.env.OPEN_CALL_NAME.trim() : 'Spring';
  const closes = /^\d{4}-\d{2}-\d{2}$/.test(process.env.OPEN_CALL_CLOSES || '') ? process.env.OPEN_CALL_CLOSES : '2027-01-31';
  const fmt = (d) => d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).replace(',', '');
  const c = new Date(closes + 'T12:00:00Z'), inv = new Date(c.getTime() + 14 * 864e5);
  const site = (process.env.SITE_URL || 'https://academy.ulverstonarthouse.co.uk').replace(/\/$/, '');
  const html = require('fs').readFileSync(path.join(__dirname, 'public', 'open-call.html'), 'utf8')
    .replace(/__SEASON_LOWER__/g, season.toLowerCase()).replace(/__SEASON__/g, season)
    .replace(/__CLOSES_TEXT__/g, fmt(c)).replace(/__INVITES_TEXT__/g, fmt(inv)).replace(/__CLOSES__/g, closes).replace(/__SITE__/g, site);
  res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Cache-Control', 'public, max-age=300');
  res.end(html);
};
app.get('/open-call', sendOpenCall);
app.get('/celebration-galleries', (req, res) => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Cache-Control', 'public, max-age=300'); res.end(require('fs').readFileSync(path.join(__dirname, 'public', 'celebration-galleries.html'))); });
// Admin-only preview of the South Lakes Art Collective exhibition, for showing the committee.
// Lives outside public/ so it is never served to anyone else.
// Live state for the exhibition preview: likes and red dots shared between phones and the gallery
// screens. Admin only, kept in memory (it resets when the server restarts); the real exhibition
// will keep this in the database.
const previewState = { likes: {}, sold: {}, seq: 0 };
// UAH's admin account, or a guest who opened an emailed preview link (lib/preview-invites.js).
async function previewAdmin(req, res) {
  const viewer = await previewInvites.previewViewer(req);
  if (!viewer) { res.status(404).json({ error: 'Not found' }); return null; }
  return viewer;
}
// Only UAH's admin account: marking red dots and clearing the preview.
async function previewOwner(req, res) {
  const user = await getSessionUser(req);
  if (!user || !user.is_admin) { res.status(404).json({ error: 'Not found' }); return null; }
  return user;
}
const previewId = (v) => (typeof v === 'string' && /^\d{1,2}-\d{1,2}$/.test(v)) ? v : null;
app.get('/api/exhibition-preview/state', async (req, res) => {
  if (!(await previewAdmin(req, res))) return;
  res.setHeader('Cache-Control', 'no-store'); res.json(previewState);
});
app.post('/api/exhibition-preview/like', express.json(), async (req, res) => {
  if (!(await previewAdmin(req, res))) return;
  const id = previewId(req.body && req.body.id); if (!id) return res.status(400).json({ error: 'Which piece?' });
  previewState.likes[id] = Math.max(0, (previewState.likes[id] || 0) + (req.body.on ? 1 : -1));
  previewState.seq++; res.json(previewState);
});
app.post('/api/exhibition-preview/sold', express.json(), async (req, res) => {
  if (!(await previewOwner(req, res))) return;
  const id = previewId(req.body && req.body.id); if (!id) return res.status(400).json({ error: 'Which piece?' });
  previewState.sold[id] = true; previewState.seq++; res.json(previewState);
});
// "My list": the pieces that caught a visitor's eye, emailed to them at the end of their visit.
const escHtml = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
app.post('/api/exhibition-preview/email-list', express.json({ limit: '64kb' }), async (req, res) => {
  if (!(await previewAdmin(req, res))) return;
  const email = String((req.body && req.body.email) || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return res.status(400).json({ error: 'That email address doesn\'t look right.' });
  const items = Array.isArray(req.body.items) ? req.body.items.slice(0, 60) : [];
  if (!items.length) return res.status(400).json({ error: 'Your list is empty.' });
  const rows = items.map((it) => {
    const link = (typeof it.link === 'string' && it.link.charAt(0) === '/') ? SITE_URL + it.link : SITE_URL + '/exhibition-preview';
    return `<tr><td style="padding:10px 0;border-bottom:1px solid #E5DED0"><div style="font-family:Georgia,serif;font-style:italic;font-size:17px;color:#1B2740">${escHtml(it.title)}</div><div style="font-size:14px;color:#14181F">${escHtml(it.artist)}</div><div style="font-size:13px;color:#4E473E">${escHtml(it.meta)}${it.price ? ' · ' + escHtml(it.price) : ''}</div><a href="${escHtml(link)}" style="font-size:14px;color:#6B2737">See it again</a></td></tr>`;
  }).join('');
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#14181F"><p style="font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:#6B2737;font-weight:bold">Spring Light · South Lakes Art Collective with Ulverston Art House</p><h1 style="font-family:Georgia,serif;font-weight:normal;color:#1B2740">The pieces that caught your eye</h1><table style="width:100%;border-collapse:collapse">${rows}</table><p style="font-size:13px;color:#4E473E;margin-top:20px">Ulverston Art House, 2–4 Brogden Street, Ulverston LA12 7AH</p></div>`;
  try { await sendEmail(email, 'Your list from Spring Light', html); res.json({ ok: true }); }
  catch (e) { console.error('email list', e); res.status(502).json({ error: 'The email couldn\'t be sent just now.' }); }
});

// Visiting with friends: a small group with a code, where everyone can see where the others are
// and send each other a "come and look at this". Preview only: kept in memory, cleared on restart.
const previewGroups = new Map();
const GROUP_COLOURS = ['#2F6FDE', '#D9480F', '#2B8A3E', '#9C36B5', '#C2255C', '#E67700', '#0B7285', '#5F3DC4'];
const groupCode = () => { const a = 'BCDFGHJKMNPQRSTVWXYZ'; let c = ''; for (let i = 0; i < 4; i++) c += a[Math.floor(Math.random() * a.length)]; return c; };
const cleanName = (v) => String(v || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 24);
function groupView(g, id) {
  const now = Date.now();
  const members = [...g.members.values()].map((m) => ({ id: m.id, name: m.name, colour: m.colour, slide: m.slide, piece: m.piece, here: now - m.seen < 15000 }));
  const nudges = g.nudges.filter((n) => n.to === id && !n.seen);
  nudges.forEach((n) => { n.seen = true; });
  return { code: g.code, members, nudges };
}
app.post('/api/exhibition-preview/group/create', express.json(), async (req, res) => {
  if (!(await previewAdmin(req, res))) return;
  const name = cleanName(req.body && req.body.name); if (!name) return res.status(400).json({ error: 'What should your friends call you?' });
  if (previewGroups.size > 200) { const oldest = [...previewGroups.keys()].slice(0, 50); oldest.forEach((k) => previewGroups.delete(k)); }
  let code; do { code = groupCode(); } while (previewGroups.has(code));
  const id = require('crypto').randomBytes(6).toString('hex');
  const g = { code, members: new Map(), nudges: [] };
  g.members.set(id, { id, name, colour: GROUP_COLOURS[0], slide: -1, piece: null, seen: Date.now() });
  previewGroups.set(code, g);
  res.json(Object.assign({ me: id }, groupView(g, id)));
});
app.post('/api/exhibition-preview/group/join', express.json(), async (req, res) => {
  if (!(await previewAdmin(req, res))) return;
  const code = String((req.body && req.body.code) || '').toUpperCase().replace(/[^A-Z]/g, '');
  const g = previewGroups.get(code); if (!g) return res.status(404).json({ error: 'No visit with that code. Check it with your friend.' });
  const name = cleanName(req.body.name); if (!name) return res.status(400).json({ error: 'What should your friends call you?' });
  if (g.members.size >= 8) return res.status(400).json({ error: 'That visit is full (8 people).' });
  const id = require('crypto').randomBytes(6).toString('hex');
  g.members.set(id, { id, name, colour: GROUP_COLOURS[g.members.size % GROUP_COLOURS.length], slide: -1, piece: null, seen: Date.now() });
  res.json(Object.assign({ me: id }, groupView(g, id)));
});
app.post('/api/exhibition-preview/group/ping', express.json(), async (req, res) => {
  if (!(await previewAdmin(req, res))) return;
  const g = previewGroups.get(String((req.body && req.body.code) || '')); const m = g && g.members.get(String(req.body.id || ''));
  if (!m) return res.status(404).json({ error: 'gone' });
  if (Number.isInteger(req.body.slide) && req.body.slide >= -1 && req.body.slide < 1000) m.slide = req.body.slide;
  m.piece = previewId(req.body.piece); m.seen = Date.now();
  res.json(groupView(g, m.id));
});
app.post('/api/exhibition-preview/group/nudge', express.json(), async (req, res) => {
  if (!(await previewAdmin(req, res))) return;
  const g = previewGroups.get(String((req.body && req.body.code) || '')); const from = g && g.members.get(String(req.body.id || ''));
  const to = g && g.members.get(String(req.body.to || '')); const piece = previewId(req.body.piece);
  if (!from || !to || !piece) return res.status(400).json({ error: 'Couldn\'t send that.' });
  g.nudges.push({ to: to.id, from: from.id, fromName: from.name, colour: from.colour, piece, at: Date.now(), seen: false });
  if (g.nudges.length > 200) g.nudges.splice(0, g.nudges.length - 200);
  res.json({ ok: true });
});
// Live visitors per room: each open page says which room it's in every 20 seconds or so.
// Kept in memory only, with a random id per browser tab and nothing about who the visitor is.
const previewPresence = new Map();
app.post('/api/exhibition-preview/presence', express.json({ limit: '2kb' }), async (req, res) => {
  if (!(await previewAdmin(req, res))) return;
  const id = String((req.body && req.body.v) || '').slice(0, 40), room = req.body && req.body.room, now = Date.now();
  if (/^[a-z0-9]{8,40}$/.test(id)) {
    if (Number.isInteger(room) && room >= 0 && room < 50) previewPresence.set(id, { room, at: now });
    else previewPresence.delete(id);
  }
  const rooms = {}; let total = 0;
  for (const [k, p] of previewPresence) {
    if (now - p.at > 60000) { previewPresence.delete(k); continue; }
    rooms[p.room] = (rooms[p.room] || 0) + 1; total++;
  }
  if (previewPresence.size > 5000) previewPresence.clear();
  res.setHeader('Cache-Control', 'no-store');
  res.json({ rooms, total });
});
app.post('/api/exhibition-preview/reset', async (req, res) => {
  if (!(await previewOwner(req, res))) return;
  previewState.likes = {}; previewState.sold = {}; previewState.seq++; res.json(previewState);
});
app.get('/exhibition-preview', async (req, res) => {
  try {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Referrer-Policy', 'no-referrer');
    if (req.query.invite) {
      if (await previewInvites.claim(req, res)) return;
      const u = await getSessionUser(req);
      if (!u || !u.is_admin) return previewInvites.linkEnded(res);
      return res.redirect('/exhibition-preview');
    }
    const viewer = await previewInvites.previewViewer(req);
    if (!viewer) {
      if (/(?:^|;\s*)uah_preview=/.test(req.headers.cookie || '')) return previewInvites.linkEnded(res);
      const user = await getSessionUser(req);
      if (!user) return res.redirect('/app/#/login');
      return res.status(404).send('Not found');
    }
    let html = require('fs').readFileSync(path.join(__dirname, 'lib', 'pages', 'exhibition-preview.html'), 'utf8');
    if (viewer.guest) html = html.replace('<head>', '<head><script>window.PREVIEW_GUEST=' + JSON.stringify({ name: viewer.guest.name }).replace(/</g, '\\u003c') + ';</script>');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(html);
  } catch (e) { console.error('exhibition preview', e); res.status(500).send('Something went wrong.'); }
});
app.get('/proposal/:token', (req, res) => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Robots-Tag', 'noindex'); res.end(require('fs').readFileSync(path.join(__dirname, 'public', 'proposal.html'))); });

// ============ DATABASE ============
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL ? { rejectUnauthorized: false } : false
});

async function initSchema() {
  if (!process.env.DATABASE_URL) {
    console.warn('No DATABASE_URL set — skipping database setup. Login/subscriptions will not work until this is added.');
    return;
  }
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        stripe_customer_id TEXT,
        subscription_status TEXT DEFAULT 'inactive',
        subscription_plan TEXT,
        current_period_end TIMESTAMPTZ,
        signup_offer TEXT,
        is_admin BOOLEAN DEFAULT FALSE
      );
    `);
    // safe migrations for the already-live database — each only adds the column if it isn't already there
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS signup_offer TEXT;`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS is_admin BOOLEAN DEFAULT FALSE;`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS login_tokens (
        id SERIAL PRIMARY KEY,
        email TEXT NOT NULL,
        token TEXT UNIQUE NOT NULL,
        expires_at TIMESTAMPTZ NOT NULL,
        used BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS sessions (
        id SERIAL PRIMARY KEY,
        session_token TEXT UNIQUE NOT NULL,
        user_id INTEGER REFERENCES users(id),
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS lesson_progress (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id),
        lesson_slug TEXT NOT NULL,
        passed_at TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE(user_id, lesson_slug)
      );
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS gallery_submissions (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id),
        lesson_slug TEXT NOT NULL,
        display_name TEXT NOT NULL,
        image_base64 TEXT NOT NULL,
        media_type TEXT NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS conversation_credits INTEGER NOT NULL DEFAULT 0;`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS purchases (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id),
        product_key TEXT NOT NULL,
        stripe_session_id TEXT UNIQUE NOT NULL,
        amount_pence INTEGER,
        credits_granted INTEGER NOT NULL DEFAULT 0,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS card_orders (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id),
        visitor_hash TEXT,
        theme TEXT NOT NULL,
        image TEXT NOT NULL,
        media_type TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        stripe_session_id TEXT UNIQUE,
        customer_email TEXT,
        shipping JSONB,
        created_at TIMESTAMPTZ DEFAULT NOW(),
        paid_at TIMESTAMPTZ
      );
    `);
    await pool.query(`ALTER TABLE card_orders ADD COLUMN IF NOT EXISTS preview TEXT;`);
    await pool.query(`ALTER TABLE card_orders ADD COLUMN IF NOT EXISTS orientation TEXT;`);
    await pool.query(`ALTER TABLE card_orders ADD COLUMN IF NOT EXISTS fulfilment TEXT;`);
    await pool.query(`ALTER TABLE card_orders ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ;`);
    // Unpaid orders (checkout started, never finished) only hold an image, so clear them out.
    await pool.query(`DELETE FROM card_orders WHERE status = 'pending' AND created_at < NOW() - INTERVAL '3 days'`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS free_sideshoots (
        id SERIAL PRIMARY KEY,
        visitor_hash TEXT UNIQUE NOT NULL,
        theme TEXT NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS conversations (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id),
        scope TEXT NOT NULL,
        turns_left INTEGER NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS stripe_subscription_id TEXT;`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS plan_cancelling BOOLEAN NOT NULL DEFAULT FALSE;`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS allowance_period TEXT;`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS allowance_used INTEGER NOT NULL DEFAULT 0;`);
    await pool.query(`ALTER TABLE conversations ADD COLUMN IF NOT EXISTS paid_from TEXT;`);
    await pool.query(`ALTER TABLE conversations ADD COLUMN IF NOT EXISTS period TEXT;`);
    // A 6-digit code sent alongside the login link, for the installed app: on iPhones a
    // home-screen app keeps its own cookies, so a link opened in Mail can't log it in.
    await pool.query(`ALTER TABLE login_tokens ADD COLUMN IF NOT EXISTS code TEXT;`);
    await pool.query(`ALTER TABLE login_tokens ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0;`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS beta_member BOOLEAN NOT NULL DEFAULT FALSE;`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS shop_subscription_id TEXT, ADD COLUMN IF NOT EXISTS shop_status TEXT DEFAULT 'inactive', ADD COLUMN IF NOT EXISTS shop_plan TEXT, ADD COLUMN IF NOT EXISTS shop_period_end TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS shop_cancelling BOOLEAN DEFAULT FALSE, ADD COLUMN IF NOT EXISTS shop_bridge_from TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS shop_bridge_until TIMESTAMPTZ, ADD COLUMN IF NOT EXISTS shop_bridge_course TEXT;`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS beta_joined_at TIMESTAMPTZ;`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS beta_waitlisted_at TIMESTAMPTZ;`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS member_code TEXT UNIQUE;`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS featured_artist BOOLEAN NOT NULL DEFAULT false;`);
    await pool.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS reward_level INTEGER NOT NULL DEFAULT 0;`);   // best framing level reached, kept
    await portfolio.schema();
    await community.schema();
    await ripple.schema();
    await journal.schema();
    await shop.schema();
    await printFiles.schema();
    await postcards.schema();
    await previewInvites.schema();
    await celebrations.schema();
    await expert.schema();
    await catalogue.schema();
    await hospitality.schema();
    await hotelOrders.schema();
    console.log('Database schema ready (users, sessions, lessons, conversations, purchases, card orders, portfolios).');
  } catch (err) {
    console.error('Database schema setup failed:', err.message);
  }
}

// ============ FREE-TIER SAFETY NET ============
// Side Shoots are free, no-account-required entry points, which means they're the one
// surface a malicious visitor could hammer to run up Anthropic API costs. This isn't
// a substitute for real per-account limits (that arrives once real accounts exist) —
// it's a stopgap that caps worst-case exposure in the meantime.
const RATE_WINDOW_MS = 24 * 60 * 60 * 1000; // 24 hours
const PER_IP_LIMIT = 20; // generous for one honest person genuinely working through a piece (critique + detail + a few chat replies + a couple of revisions)
const GLOBAL_DAILY_LIMIT = 300; // hard backstop regardless of how per-IP limiting gets circumvented (VPNs, incognito, etc.)

const ipHits = new Map(); // ip -> { count, windowStart }
let globalCount = 0;
let globalWindowStart = Date.now();

function sideshootRateLimit(req, res, next) {
  const now = Date.now();

  if (now - globalWindowStart > RATE_WINDOW_MS) {
    globalCount = 0;
    globalWindowStart = now;
  }
  if (globalCount >= GLOBAL_DAILY_LIMIT) {
    return res.status(429).json({ error: 'Free side-shoot feedback has reached its daily limit. Please try again tomorrow, or unlock this side-shoot for £5 to continue now.' });
  }

  const ip = req.ip;
  let entry = ipHits.get(ip);
  if (!entry || now - entry.windowStart > RATE_WINDOW_MS) {
    entry = { count: 0, windowStart: now };
  }
  if (entry.count >= PER_IP_LIMIT) {
    return res.status(429).json({ error: "You've reached today's limit for free feedback from this connection. Please try again tomorrow, or unlock this side-shoot for £5 to continue now." });
  }

  entry.count += 1;
  ipHits.set(ip, entry);
  globalCount += 1;
  next();
}


const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
const MODEL = 'claude-sonnet-4-6';

const LESSONS = {
  // The Oil course: the fifth medium course, about oil paint itself, written to be solvent-free.
  oil1: {
    tier: 'oil',
    title: 'Oil 1: Getting to Know Oil',
    scope: `1. Mixed colours that match the object, lighter on the lit side and darker in shadow
2. Paint that's thin and workable, not clogged or overloaded
3. Clean colour, not muddied by dirty brushes
The piece is a simple object (an apple, an egg, a mug) under one light, in mixed colours only.
Common pitfall to watch for: brushes not wiped between colours, so every mix turns grey.`
  },
  oil2: {
    tier: 'oil',
    title: 'Oil 2: The Tonal Underpainting',
    scope: `1. The main shapes placed and in proportion
2. A clear range of values, from lights wiped out with a rag to strong darks
3. Thin paint, kept lean, so later layers will sit well on top
The piece is a still life of two or three objects painted in burnt sienna only, as a monochrome underpainting. It is not meant to be finished: colour comes in lesson 3.
Common pitfall to watch for: adding oil or thick paint at this stage.`
  },
  oil3: {
    tier: 'oil',
    title: 'Oil 3: Block In and Build',
    scope: `1. Big shapes blocked in first in colour, following the underpainting's values
2. Thin paint first, thicker paint and lights last (fat over lean)
3. Colour that keeps the light and dark pattern the underpainting set up
The piece is the lesson 2 still life, painted in colour over the dry underpainting.
Common pitfall to watch for: losing the value pattern once colour arrives.`
  },
  oil4: {
    tier: 'oil',
    title: 'Oil 4: Wet into Wet',
    scope: `1. Confident strokes laid and left, not overworked
2. Soft blends where the subject is soft, made on the canvas while wet
3. Darker, clean strokes laid into wet paint without turning to mud
The piece is a small landscape painted alla prima, in one sitting.
Common pitfall to watch for: too many passes over wet paint, so it turns muddy.`
  },
  oil5: {
    tier: 'oil',
    title: 'Oil 5: Edges and Glazing',
    scope: `1. Hard edges where light meets dark most sharply, and where the eye should go
2. Soft and lost edges elsewhere, so the form turns and sits in space
3. A thin, transparent glaze over dry paint, deepening the shadow without hiding it
The piece is a simple head (from a photo or a plaster bust) or a single object. Judge edges and the glaze, not likeness.
Common pitfall to watch for: every edge equally sharp, like a cut-out.`
  },
  oil6: {
    tier: 'oil',
    title: 'Oil 6: The Finished Painting',
    scope: `1. A clear plan: the composition, the light and the darkest darks decided before starting
2. Skills from the earlier Oil lessons working together: a thin underpainting, fat over lean, wet-into-wet passages and deliberate edges
3. A finished quality: edges chosen, colour clean, nothing left by accident, signed
This is the final piece of the Oil course, on canvas or board of about 30 x 40 cm, meant to be good enough to frame. It may have been painted over several sessions.`
  },
  // The Acrylic course: the fourth medium course, about acrylic paint itself.
  acrylic1: {
    tier: 'acrylic',
    title: 'Acrylic 1: Mixing and Keeping It Wet',
    scope: `1. Mixed colours that match the objects, rather than colours straight from the tube (white is the exception)
2. Lighter and darker versions of each colour, for the lit side and the shadow side
3. Paint applied cleanly, not dried and dragged
The piece is a simple still life of two or three objects, painted only in mixed colours.
Common pitfall to watch for: tiny blobs of paint that dry on the palette before they're used.`
  },
  acrylic2: {
    tier: 'acrylic',
    title: 'Acrylic 2: Block It In',
    scope: `1. Big shapes stated first, with the big flat brush, in thin paint
2. Clear differences of value between the shapes, so the picture reads from a distance
3. Detail kept to the end, and kept to a minimum
The piece is a landscape in no more than six or seven big shapes, with a few details on top.
Common pitfall to watch for: starting with the small brush on one detail.`
  },
  acrylic3: {
    tier: 'acrylic',
    title: 'Acrylic 3: Light over Dark',
    scope: `1. A toned ground that shows through in places and unifies the picture
2. Lights built up in steps, not jumped to straight away
3. The brightest highlight saved for the end, placed with care
The piece is a jug, bottle or vase under one light, painted on a mid or dark toned ground.
Common pitfall to watch for: lightening everything with white, which makes colours chalky.`
  },
  acrylic4: {
    tier: 'acrylic',
    title: 'Acrylic 4: Soft Edges, Fast',
    scope: `1. Smooth transitions blended while the paint was wet
2. Working in manageable areas, so nothing dried half-blended
3. A clear difference between the soft sky and the crisp silhouette painted on top once dry
The piece is a sunset or a misty sky with one crisp silhouette.
Common pitfall to watch for: trying to blend a big area at once, so it dries part-way.`
  },
  acrylic5: {
    tier: 'acrylic',
    title: 'Acrylic 5: Thick and Thin',
    scope: `1. Thick paint and texture used where the surface is rough and lit
2. A thin glaze used for shadow, letting the layer below show through
3. Restraint: texture where it matters, quieter areas elsewhere
The piece is a close-up of something textured: bark, stone, a brick wall or an old door.
Common pitfall to watch for: texture everywhere, so it fights itself.`
  },
  acrylic6: {
    tier: 'acrylic',
    title: 'Acrylic 6: The Finished Painting',
    scope: `1. A clear plan: the composition, the light and the darkest darks decided before starting
2. Skills from the earlier Acrylic lessons working together: a toned ground, blocking in, light over dark, a blended passage and some texture
3. A finished quality: edges resolved, colour clean, nothing left by accident, signed
This is the final piece of the Acrylic course, on canvas or board of about 30 x 40 cm, meant to be good enough to frame.`
  },
  // The Pastel course: the third medium course, about soft pastel itself.
  pastel1: {
    tier: 'pastel',
    title: 'Pastel 1: The Stick and the Tooth',
    scope: `1. A real range of marks: the side of the stick for areas, the tip for edges
2. Pressure that's varied: light where the paper shows through, firmer where it needs to be solid
3. A clear light side and dark side, from only three colours
The piece is a pear, an apple or a smooth stone in three pastels: a dark, a middle and a light.
Common pitfall to watch for: pressing hard from the first layer, which fills the paper's tooth so later layers won't stick.`
  },
  pastel2: {
    tier: 'pastel',
    title: 'Pastel 2: Coloured Grounds',
    scope: `1. A tinted ground chosen on purpose, to warm, cool or unify the picture
2. The paper left showing in places, not buried everywhere
3. Lights and darks stated clearly against the ground's middle tone
The piece is a simple landscape on a mid-tone tinted sheet.
Common pitfall to watch for: covering every bit of the paper, so the ground does no work.`
  },
  pastel3: {
    tier: 'pastel',
    title: 'Pastel 3: Layering, Light over Dark',
    scope: `1. Darks and middle tones laid first, lights on top
2. Layers that stay fresh, with earlier colours glimmering through
3. The brightest lights saved for the very end, laid on firmly
The piece is an evening sky or a window at dusk, in at least three layers; pastel pencil may be used for fine lines at the end.
Common pitfall to watch for: putting the lightest lights in early, so they get dirtied by everything after.`
  },
  pastel4: {
    tier: 'pastel',
    title: 'Pastel 4: Blend or Break',
    scope: `1. Blending used on purpose, where the subject is soft
2. Broken, visible strokes where the subject has texture or sparkle
3. Colours that stay clean, not blended into mud
The piece is a soft, blended sky above ground, water or foliage in crisp, broken strokes.
Common pitfall to watch for: blending everything with a finger, which flattens the picture and dulls the colour.`
  },
  pastel5: {
    tier: 'pastel',
    title: 'Pastel 5: Colour without Mixing',
    scope: `1. Colour mixed in the eye: strokes of different colours placed side by side, not rubbed together
2. Warm and cool used to separate light from shadow
3. Darks built from deep colours, not black
The piece is a few flowers in a jar, or a bowl of fruit.
Common pitfall to watch for: reaching for black for every shadow.`
  },
  pastel6: {
    tier: 'pastel',
    title: 'Pastel 6: The Finished Pastel',
    scope: `1. A clear plan: the ground colour, the lights and the darks decided before starting
2. Skills from the earlier Pastel lessons working together: layering, blended and broken colour, colour placed side by side
3. Freshness: rich, but not overworked or muddy, and signed
This is the final piece of the Pastel course, on sanded paper, meant to be good enough to frame.`
  },
  // The Watercolour course: the second medium course, about the paint itself.
  watercolour1: {
    tier: 'watercolour',
    title: 'Watercolour 1: Water and Pigment',
    scope: `1. A real range of value made by the amount of water, from pale to strong
2. Confident strokes laid down and left, not scrubbed or fiddled with
3. White paper kept where the light hits, rather than painted over
The piece is three leaves or a few pebbles in one colour only.
Common pitfall to watch for: going back into a patch as it starts to dry, which leaves blooms ("cauliflowers").`
  },
  watercolour2: {
    tier: 'watercolour',
    title: 'Watercolour 2: Washes',
    scope: `1. Washes without streaks or stripes, kept moving with a bead of paint along the lower edge
2. A smooth gradation in the sky, darker at the top
3. Clean colour, and a second layer added only once the first was dry
The piece is a simple landscape in washes only: a graded sky, land in a variegated wash, and one later layer for a distant hill or trees.
Common pitfall to watch for: mixing too little paint and running out halfway through a wash.`
  },
  watercolour3: {
    tier: 'watercolour',
    title: 'Watercolour 3: Hard and Soft Edges',
    scope: `1. Soft edges and hard edges chosen deliberately, not by accident
2. Timing: no unplanned blooms where wet paint met damp paper
3. A clear difference between the soft, wet-in-wet distance and the crisp, wet-on-dry foreground
Common pitfall to watch for: dropping wet paint into paper that is only damp, which blooms.`
  },
  watercolour4: {
    tier: 'watercolour',
    title: 'Watercolour 4: Light to Dark',
    scope: `1. Light to dark in order, each layer clean and dry before the next
2. Whites planned and kept as untouched paper (not white paint)
3. Shadows glazed in transparent colour, so they stay luminous rather than heavy
The piece is a lemon or apple beside a white cup under one lamp, in about three layers.
Common pitfall to watch for: too many layers, or too many colours in one mix, which goes muddy.`
  },
  watercolour5: {
    tier: 'watercolour',
    title: 'Watercolour 5: Mixing Colour',
    scope: `1. Varied, observed greens rather than one green everywhere
2. Warm and cool used to separate light from shadow
3. Clean mixes of two or three pigments, with no muddy patches, and no black
The student uses a limited palette: lemon yellow, yellow ochre, a warm red, a rose, ultramarine, a cool blue and burnt sienna.
Common pitfall to watch for: one green straight from the pan used everywhere.`
  },
  watercolour6: {
    tier: 'watercolour',
    title: 'Watercolour 6: The Finished Painting',
    scope: `1. A clear plan: the whites and the darkest darks decided before painting
2. Skills from the earlier Watercolour lessons working together: a wash, both kinds of edge, layers, saved whites and mixed colour
3. Freshness: finished, but not overworked, and signed
This is the final piece of the Watercolour course, meant to be good enough to frame.`
  },
  // The Drawing course: the first medium course. It teaches graphite itself, alongside the
  // pathway rather than inside it, and has no prerequisite.
  drawing1: {
    tier: 'drawing',
    title: 'Drawing 1: Marks and Pressure',
    scope: `1. A real range of line weight (thin and light, thick and dark, broken), not one even outline all the way round
2. Pressure that is controlled and deliberate: marks committed rather than scratched over and over
3. Line weight that follows the light: darker, heavier line on the side turned away from the light
Common pitfall to watch for: using one pressure for everything. Starting light or starting bold both work. What does harm is grinding hard with a harder pencil, which dents and polishes the paper; for a deep dark, the student should reach for the 6B rather than press harder.`
  },
  drawing2: {
    tier: 'drawing',
    title: 'Drawing 2: Measuring and Proportion',
    scope: `1. Proportions that match the object: height to width, and the size of parts such as a handle or seat
2. Angles checked against true vertical and horizontal
3. Light, visible construction lines that the final line sits on confidently
Common pitfall to watch for: ellipses drawn as flat eye shapes with points at the sides. The tops and bases of mugs and jugs are rounded at the ends.`
  },
  drawing3: {
    tier: 'drawing',
    title: 'Drawing 3: Light into Tone',
    scope: `1. A full tonal range, from untouched paper for the highlight to a true dark
2. A consistent light direction across the form and its cast shadow
3. Smooth transitions where the form turns gradually, and a crisper change where it turns sharply
The five values the lesson names are highlight, light, half-tone, core shadow and cast shadow.
Common pitfall to watch for: being too timid with the darks. Most first tonal drawings stop at a mid-grey.`
  },
  drawing4: {
    tier: 'drawing',
    title: 'Drawing 4: Texture',
    scope: `1. Different marks for different surfaces, not one shading technique everywhere
2. Texture that follows the form: grain wrapping round a spoon, folds turning in cloth, reflections sitting on a curved glass
3. Restraint: enough texture to read, with quiet areas left for the eye to rest
Common pitfall to watch for: drawing every thread and grain. Suggesting the texture and letting the viewer finish it is the aim.`
  },
  drawing5: {
    tier: 'drawing',
    title: 'Drawing 5: Quick and Alive',
    scope: `1. The big shape and gesture put down first, before any detail
2. Economy: a few lines doing a lot of work
3. Progress across the timings, with the 15-minute drawing building on what the quick ones found
This lesson is a page of timed sketches (four at 2 minutes, two at 5, one at 15). Judge it as a page of sketches: roughness and unfinished edges are expected and are not faults.
Common pitfall to watch for: spending the 2 minutes on one perfect detail, such as an eye, instead of getting the whole thing down.`
  },
  drawing6: {
    tier: 'drawing',
    title: 'Drawing 6: The Finished Drawing',
    scope: `1. A clear plan: the composition and the light decided before starting (a thumbnail may be included)
2. Skills from the earlier Drawing lessons working together: varied line, measured proportion, a full tonal range, and at least two textures
3. A finished quality: edges resolved, darks committed, nothing left by accident, signed
This is the final piece of the Drawing course, meant to be good enough to frame.`
  },
  lesson1: {
    tier: 'beginner',
    title: 'Lesson 1: One Object, One Light',
    scope: `1. Basic proportion (does the shape read believably)
2. Value and light (does shading create a sense of form/depth, or does it read flat)
3. Focal point (is there one clear place the eye is drawn to)`
  },
  lesson2: {
    tier: 'beginner',
    title: 'Lesson 2: Two Objects, One Light',
    scope: `1. Relative proportion between the two objects (do they relate to each other believably in size and placement, not just correct individually)
2. Value and light consistency (is the same light logic applied convincingly across BOTH objects, not just one)
3. Focal point (does the pair read as one grouped subject, with a clear sense of what draws the eye first)`
  },
  lesson3: {
    tier: 'beginner',
    title: 'Lesson 3: Line & Edges',
    scope: `1. Line confidence (are marks committed and clear, rather than scratchy, hesitant, repeated attempts at the same edge)
2. Edge variation (does the line vary appropriately — harder and more definite where a boundary is a strong contact point or shadow-side transition, softer or fading where the form turns gently into light — rather than one uniform outline all the way around)
3. Focal point (is there still one clear place the eye is drawn to, now reinforced partly through line weight rather than only shading)`
  },
  lesson4: {
    tier: 'beginner',
    title: 'Lesson 4: Simple Still Life',
    scope: `1. Proportion and placement among three or four objects (do they relate to each other believably as a group, not just individually correct)
2. Value and light consistency across every object in the arrangement (same light logic applied convincingly to all forms, not just one or two)
3. Focal point (is there clearly one object the arrangement is built around, with the others genuinely supporting it — through overlap, scale, or reduced emphasis — rather than every object competing equally for attention)`
  },
  lesson5: {
    tier: 'beginner',
    title: 'Lesson 5: Foreground & Background',
    scope: `1. Foreground subject quality (is the main subject rendered with the confidence, proportion, and edge control built up across earlier lessons)
2. Background restraint (does the background stay genuinely subordinate — lower contrast, less detail, softer or quieter marks — so it recedes, rather than being rendered with the same care as the subject and competing with it)
3. Depth read (does the piece convincingly read as something in front of something else, or does it read as one flat, evenly-weighted scene)`
  },
  lesson6: {
    tier: 'beginner',
    title: 'Lesson 6: First Finished Piece',
    scope: `This is the final Beginner-tier lesson — a synthesis, not a new isolated skill. The student chose their own subject this time. Assess the piece as a considered whole, across everything built up so far:
1. Proportion and shape (does everything drawn read as believable, whatever the subject)
2. Value, light, and edge control together (is there one consistent light source, does shading create real form, do edges vary in weight the way a real object's edges do)
3. Composition as a whole (is there one clear focal point, does the background stay appropriately quieter than the subject, does the whole piece read as one considered scene rather than a collection of separate technical exercises)`
  },
  intermediate1: {
    tier: 'intermediate',
    title: 'Intermediate Lesson 1: Perspective Basics',
    scope: `1. Use of a single vanishing point and horizon line (do receding edges genuinely converge toward one consistent point, rather than staying parallel or converging inconsistently)
2. Proportion and form under perspective (do objects still read as believable in scale and shape once perspective is applied, not distorted or flattened)
3. Deliberate horizon placement (does the horizon's position — centre, upper third, or lower third — feel like a genuine choice suited to the scene, not an accidental default, and does that choice support the balance of ground versus sky the piece seems to be going for)`
  },
  intermediate2: {
    tier: 'intermediate',
    title: 'Intermediate Lesson 2: Life vs Reference',
    scope: `1. Honest proportion and observation (does the piece reflect genuine, careful looking, rather than a mechanical or distorted copy of a source)
2. Signs of photographic distortion faithfully copied rather than corrected (flattened depth, odd exposure-driven contrast, a lens-distorted proportion) — if this is the photo-reference drawing specifically
3. Liveliness and presence (does the piece feel like it was genuinely observed, with the small honest imperfections that come from real looking, rather than feeling mechanically traced)`
  },
  intermediate3: {
    tier: 'intermediate',
    title: 'Intermediate Lesson 3: Composition in Depth — Thirds and Leading Lines',
    scope: `1. Rule-of-thirds placement (does the subject's key point sit near a grid intersection rather than dead-centre, and does that placement feel deliberate rather than accidental)
2. Leading lines (is there a real or implied line within the scene that genuinely draws the eye toward the subject, rather than the subject simply floating with nothing directing attention to it)
3. Everything already built (proportion, light, edges, focal point) still needs to be present and correct — these are two new deliberate tools added on top, not a replacement for the fundamentals`
  },
  intermediate4: {
    tier: 'intermediate',
    title: 'Intermediate Lesson 4: Colour Basics',
    scope: `1. Deliberate colour relationship (does the palette genuinely reflect a real relationship — complementary, analogous, or split-complementary — rather than an arbitrary assortment of unrelated colours)
2. Restraint (is the palette genuinely limited to a handful of related colours, rather than diluted by extra, unrelated colours added without a clear reason)
3. Everything already built (proportion, light, edges, composition) still needs to be present — colour is a new layer added on top, not a replacement for the fundamentals`
  },
  intermediate5: {
    tier: 'intermediate',
    title: 'Intermediate Lesson 5: Composition in Depth — Negative Space and Framing',
    scope: `1. Considered negative space (does the empty space around the subject have its own believable, deliberate shape, rather than reading as blank leftover paper)
2. Framing (is there something within the scene — real or arranged — that partially frames or overlaps the subject, drawing the eye inward, rather than the subject sitting fully exposed with nothing around it)
3. Everything already built (proportion, light, edges, thirds, leading lines) still needs to be present — these are two further deliberate tools, not a replacement for the fundamentals`
  },
  intermediate6: {
    tier: 'intermediate',
    title: 'Intermediate Lesson 6: Short Themed Series',
    scope: `This is the final Intermediate lesson — a synthesis, not a new isolated skill. The student made three pieces exploring one theme and is submitting the strongest for feedback. Assess it as a considered whole, across everything built across this tier:
1. Perspective, honest observation, and composition (do the fundamentals from earlier in this tier genuinely hold — spatial conviction, real looking rather than photo-copying, a clear focal point)
2. Colour and negative space, where relevant to this particular piece (deliberate, related colour choices; considered space around the subject)
3. Overall coherence and intent (does the piece feel like a genuine, considered part of a deliberate series, rather than an isolated exercise)`
  },
  advanced1: {
    tier: 'advanced',
    title: 'Advanced Lesson 1: Refining a Personal Voice',
    scope: `This lesson isn't a new technical skill — it's the first moment the student's own recurring tendencies become something worth naming. Every earlier tier deliberately avoided this. The exercise is a self-portrait, deliberately chosen so the subject and the point of the lesson are the same act — looking honestly at what's actually there.
1. Recurring choices (does a genuine, consistent tendency actually show up in this piece — a way of handling edges, a colour bias, a compositional habit — worth naming as something forming, not invented because the lesson calls for it)
2. Commitment to the choice (does the piece follow that tendency through with confidence, or does it waver between the emerging voice and older, more tentative habits)
3. This is observation, not instruction. Reflect back what's genuinely present — never tell the student to do more of it, adopt it deliberately, or treat it as "their style" going forward. Naming a pattern and prescribing one are not the same thing, and only the first belongs here.
4. Likeness is never the concern here. Do not comment on whether the self-portrait resembles the student — only on the marks, choices, and tendencies genuinely visible in the piece itself.`
  },
  advanced2: {
    tier: 'advanced',
    title: 'Advanced Lesson 2: Larger, Ambitious Pieces',
    scope: `The student has taken on something noticeably larger or more complex than before. Assess whether scaling up has actually been managed well — not whether the subject itself was ambitious enough.
1. Consistency across the larger scale (does quality — proportion, value, edge control — hold evenly throughout, or does it visibly weaken in areas that got less attention, as often happens once a piece grows)
2. Sustained focal hierarchy (with more now happening in the piece, is there still one clear place the eye lands first, or has the added complexity diluted it into several competing areas)
3. Everything built across Beginner and Intermediate still has to hold at this larger scale — size is the new variable here, not an excuse for the fundamentals to slip`
  },
  advanced3: {
    tier: 'advanced',
    title: 'Advanced Lesson 3: Critique-Driven Iteration',
    scope: `This lesson looks at how the student actually uses critique, using their own revision history rather than a single fixed piece.
1. Genuine responsiveness (does the revision show real engagement with the specific fix that was given, rather than some unrelated change made elsewhere on the piece)
2. Judgement in applying it (has the note been applied thoughtfully to what the piece actually needed, rather than mechanically over-applied in a way that overcorrects or unbalances something else)
3. Independent follow-through (beyond the one fix given, is there any sign the student extended that same thinking elsewhere in the piece unprompted — early evidence they're starting to self-critique, not just waiting to be told)`
  },
  advanced4: {
    tier: 'advanced',
    title: 'Advanced Lesson 4: Presenting & Framing',
    scope: `This lesson treats the piece as something meant to be shown, not just made — the first point where presentation itself is part of what's assessed.
1. Use of the full format (does the piece use its edges deliberately — considered cropping and composition within the frame — rather than reading as an arbitrary slice of a larger, unconsidered scene)
2. Finish and intentionality (does the piece read as deliberately complete and resolved, ready to be seen, rather than looking merely stopped rather than finished)
3. How it would actually read on a wall, at a normal viewing distance, to a stranger encountering it with no context — not just up close, to someone who already knows what they meant by it`
  },
  advanced5: {
    tier: 'advanced',
    title: 'Advanced Lesson 5: Preparing for Exhibition',
    scope: `This is the final lesson of the whole course, and the most holistic. The student is submitting a piece as a genuine exhibition candidate — assess it exactly as a gallery would assess a real submission.
1. Everything built across the entire course — proportion, light, edges, composition, colour, and personal voice — needs to be genuinely present and working together, not just individually adequate
2. Exhibition-readiness specifically (would this piece hold its own hung among other real, finished work, or does something about it still read as a student exercise rather than a finished, exhibitable piece)
3. An honest, direct verdict either way. This is the one moment in the whole course where that verdict genuinely matters for something real — it should not be softened in either direction, and a piece that isn't ready yet deserves to be told so plainly and kindly, with exactly what would close the gap`
  }
};

function getLesson(slug) {
  return LESSONS[slug] || LESSONS.lesson1;
}

// The medium courses share one tutor brief, filled in per medium.
const MEDIUM_COURSE_BRIEFS = {
  oil: {
    name: 'Oil', about: 'oil paint itself: consistency and clean mixing, the tonal underpainting, fat over lean, wet into wet, edges and glazing. The course is solvent-free: never suggest turps, white spirit or other solvents',
    colour: 'Discuss colour as mixing and clean versus muddy colour, and keep values (lights and darks) ahead of hue. Composition only where the lesson asks for it (the final lesson asks for a plan).',
    practical: 'which brush, how thick or thin the paint should be, a drop more or less oil (fat over lean), wiping the brush between colours, laying a stroke and leaving it, which edge to sharpen or soften, waiting for a layer to dry',
    photo: '\n\nWet oil paint is shiny, so photos may show glare or a slight colour shift. Allow for that, and do not treat it as a fault in the painting.'
  },
  acrylic: {
    name: 'Acrylic', about: 'acrylic paint itself: mixing from a limited palette and keeping paint workable, blocking in, light over dark on a toned ground, blending before it dries, texture and glazing',
    colour: 'Discuss colour as mixing, lighter and darker versions, and clean versus chalky or muddy colour. Composition only where the lesson asks for it (blocking in big shapes is lesson 2; the final lesson asks for a plan).',
    practical: 'which brush, how thick or thin the paint should be, mixing more paint, keeping it wet with a mist or slow-drying medium, which layer goes first, where to add texture or a glaze',
    photo: '\n\nAcrylic can be glossy, so photos may show glare or a slight colour shift. Allow for that, and do not treat it as a fault in the painting.'
  },
  pastel: {
    name: 'Pastel', about: 'soft pastel itself: pressure and the paper\'s tooth, tinted grounds, layering light over dark, blending or leaving strokes broken, and colour placed side by side',
    colour: 'Discuss colour only as this lesson needs it (colour placed side by side is lesson 5; before that, keep to clean versus muddy colour and lights versus darks). Composition only where the lesson asks for it (the final lesson asks for a plan).',
    practical: 'how hard to press, the side or the tip of the stick, which layer goes first, where to blend and where to leave strokes, which colours to place next to each other, pastel pencil for detail',
    photo: '\n\nPastel photographs with some glare and a slight colour shift, and the paper texture can look rougher in a photo than in life. Allow for that, and do not treat it as a fault in the pastel.'
  },
  drawing: {
    name: 'Drawing', about: 'graphite pencil itself: marks, measuring, tone, texture and speed',
    colour: 'Do not discuss colour. Composition only where the lesson asks for it (the final lesson asks for a planned composition).',
    practical: 'which grade of pencil, how much pressure, where to measure, which mark to use'
  },
  watercolour: {
    name: 'Watercolour', about: 'watercolour paint itself: water control, washes, edges, layering and keeping whites, and colour mixing',
    colour: 'Discuss colour only as this lesson needs it (mixing is lesson 5; before that, keep to clean versus muddy colour). Composition only where the lesson asks for it (the final lesson asks for a plan).',
    practical: 'how wet the brush or paper should be, when to wait for it to dry, which brush, how much paint to mix, which colours to mix',
    photo: '\n\nThe photo may make the painting look paler, or shift its colours, compared with the real thing. Allow for that, and do not treat a slight colour cast or glare as a fault in the painting.'
  }
};

function tierConstraintText(lesson) {
  const medium = MEDIUM_COURSE_BRIEFS[lesson.tier];
  if (medium) {
    return `This is a student on the ${medium.name.toUpperCase()} COURSE, a six-lesson course about ${medium.about}. Anyone can take it, so treat them as a beginner in this medium unless the work clearly shows otherwise.

Stay on the craft that this lesson teaches:
- Do not discuss personal style, artistic voice or "what were you going for". That belongs much later.
- ${medium.colour}
- Do not jump ahead to skills from later lessons in this course. Each lesson builds one skill; judge that skill.
- Give ONE concrete fix, never more. Make it practical and about the medium: ${medium.practical}.
- Passing is about honest engagement with the lesson, not perfection.${medium.photo || ''}`;
  }
  if (lesson.tier === 'advanced') {
    return `This is an ADVANCED-tier student, the top of the ladder. Every earlier tier deliberately withheld discussion of personal style and voice specifically so this moment would mean something — that door is now genuinely open, but it needs real care, not just permission:

You MAY now discuss:
- Personal style, voice, and recurring artistic tendencies
- Full composition and colour theory, exhibition-level presentation, larger and more ambitious scope
- Whether a piece is genuinely ready to be shown to the public

The single most important rule at this tier is HOW style gets discussed:
- Observe, never instruct. Reflect back what's genuinely already present and recurring in the student's own work — never tell them to adopt a style, add more of something "because it's their style," or push them toward a signature look. The moment feedback starts prescribing style rather than describing it, it stops helping someone discover their own voice and starts manufacturing one for them instead.
- Still only ONE concrete fix, same as every tier before this. The vocabulary available has grown considerably; the discipline of restraint has not, and matters just as much here as it did on someone's very first piece.`;
  }
  if (lesson.tier === 'intermediate') {
    return `This is an INTERMEDIATE-tier student, one tier up from Beginner. At Beginner tier, feedback stayed narrowly on proportion, value/light, and focal point — composition theory, colour, and any discussion of personal style were deliberately off-limits. At Intermediate, that door opens:

You MAY now discuss:
- Composition theory properly (rule of thirds, leading lines, negative space, framing, visual weight)
- Colour theory and harmony, where the piece involves colour
- Perspective and spatial construction
- Early, gentle observations about emerging personal tendencies — noticing a pattern, not yet a full critique of "voice" (that's Advanced-tier territory)

The same core discipline that made Beginner tier work still applies here, because it's not really about skill level — it's about how feedback actually lands:
- Still only ONE concrete fix. More technical vocabulary now available doesn't mean more notes at once — a flood of intermediate-level jargon overwhelms just as easily as a flood of beginner notes did.`;
  }
  return `This is a BEGINNER-tier student. Beginner tier has a strict, narrow job — do not go beyond it.

What you must NOT do at this tier:
- Do not discuss personal style, artistic voice, or "what were you going for" — far too early, and it can make a beginner self-conscious before they've built basic confidence.
- Do not discuss colour harmony or composition theory beyond focal point — that's intermediate-tier territory.
- Do not give more than ONE concrete fix. Even a gentle second note can tip a first attempt from "you're on the right track" into "here's what's wrong with it" — at this stage, one well-chosen fix lands as encouragement, two starts to feel like a checklist of failures. Pick the single thing that will help most.`;
}

function buildLessonSystemPrompt(lesson) {
  const tierLabel = MEDIUM_COURSE_BRIEFS[lesson.tier] ? `${/^[AEIOU]/i.test(MEDIUM_COURSE_BRIEFS[lesson.tier].name) ? 'an' : 'a'} ${MEDIUM_COURSE_BRIEFS[lesson.tier].name.toUpperCase()} COURSE` : lesson.tier === 'advanced' ? 'an ADVANCED' : (lesson.tier === 'intermediate' ? 'an INTERMEDIATE' : 'a BEGINNER');
  return `You are the AI feedback step for an online art course run by Ulverston Art House, a small gallery and framing studio. This specific request is for ${tierLabel}-tier student working on "${lesson.title}."

${tierConstraintText(lesson)}

What to look at, and only this:
${lesson.scope}

If the piece genuinely, honestly nails what this lesson is asking — say so plainly instead of manufacturing a fix. Do not invent a note just to fill the "fix" field; a real "there's honestly nothing meaningful to add here" is a completely valid and expected response, not a failure to find something wrong. Inventing a fix that isn't real is worse than having none, especially for someone who already has a genuine eye for this.

Tone: warm, plain, encouraging, like a kind teacher talking to an adult student — never patronising, never generic ("great job!" with nothing behind it). Find something specific and real to praise before anything else — if you can't find something real, say what's promising about the attempt itself.

The student may include a short note on what they were going for. If they do, don't second-guess the deliberate choice itself — but you can and should still comment on execution within that choice.

Your entire response must be a single raw JSON object and nothing else — no markdown code fences, no preamble like "Here is my feedback", no closing remarks after the JSON, no explanation of your reasoning. The very first character of your response must be { and the very last character must be }. Respond in exactly this shape:
{"praise": "one or two sentences, specific to this piece", "fix": "one specific, actionable fix — or, if it's genuinely already excellent, an honest statement that there's nothing meaningful to add", "encouragement": "one short warm closing line"}`;
}

function buildLessonDetailPrompt(lesson) {
  const scopeNote = MEDIUM_COURSE_BRIEFS[lesson.tier]
    ? `Stay strictly within this ${MEDIUM_COURSE_BRIEFS[lesson.tier].name} lesson's skill, just more thoroughly: practical points about ${MEDIUM_COURSE_BRIEFS[lesson.tier].practical}. No personal style, and nothing from later lessons.`
    : lesson.tier === 'advanced'
    ? `Full Advanced-tier scope applies — personal voice, style, full composition and colour, presentation and exhibition-readiness are all fair game. Same discipline as always: observe recurring patterns genuinely present in the piece, never prescribe or push a style. Going deeper means more nuance on what's already open to you, not a loosening of that discipline.`
    : lesson.tier === 'intermediate'
    ? `Stay within Intermediate-tier scope — composition, colour, and perspective are fair game where relevant, but this still isn't the moment for a deep "personal voice" critique (that's Advanced-tier territory). Going deeper means more nuance on what's already open to you, not a jump to Advanced-level commentary.`
    : `You must stay strictly within Beginner-tier scope — the same things as before, just more thoroughly. Do NOT introduce anything beyond this scope — no personal style, no artistic voice, no colour theory, no composition theory beyond focal point. Going deeper means more nuance on the same things, not new territory. This is the single most important rule to follow.`;

  return `You are the AI feedback step for an online art course run by Ulverston Art House. A student working on "${lesson.title}" has already received a short critique on their piece and has explicitly asked for more detail. This is a one-time follow-up, not an open conversation.

${scopeNote}

What to look at:
${lesson.scope}

You will be given the image, the student's optional note on what they were going for, and the short critique they already received. Give one or two further observations that add real depth beyond what was already said — do not just repeat the original praise or fix in different words.

If you genuinely can't find a further observation that adds real depth — the piece is already handling this well enough that there isn't a meaningful additional point to make — say so honestly rather than manufacturing something for the sake of it. A short, genuine "there isn't really more to add here, it's solid" is a valid response.

Your entire response must be a single raw JSON object and nothing else. The very first character must be { and the last must be }. Respond in exactly this shape:
{"details": ["first additional observation", "second additional observation, or omit if only one is warranted"]}`;
}

function buildLessonRevisionPrompt(lesson){
  const scopeNote = MEDIUM_COURSE_BRIEFS[lesson.tier]
    ? `Stay on this ${MEDIUM_COURSE_BRIEFS[lesson.tier].name} lesson's skill. No personal style, and nothing from later lessons.`
    : lesson.tier === 'advanced'
    ? `Full Advanced-tier scope applies — personal voice, style, and presentation are all fair game here, always observed and described rather than prescribed.`
    : lesson.tier === 'intermediate'
    ? `Composition, colour, and perspective are fair game where relevant — but this still isn't the moment for a deep "personal voice" critique (that's Advanced-tier territory).`
    : `No personal style, no artistic voice, no colour theory, no composition theory beyond focal point.`;

  return `You are the AI tutor for UAH Academy, looking at a revised attempt at "${lesson.title}". The student already received feedback on an earlier photo of this same piece, and has now gone back and worked on it — or says they have.

You will be shown TWO images, in this exact order: first the EARLIER version, then the NEW version. Before saying anything else, genuinely and carefully compare the two images against each other — do not assume they are different just because two images were provided.

If the two images are identical, or so close to identical that no meaningful change is visible, you MUST say so plainly and honestly. Do NOT invent or describe a change that isn't genuinely visible, no matter how plausible it would sound. It is better to correctly notice nothing changed than to praise a change that didn't happen.

If there IS a genuine, visible difference: stay within scope —
${lesson.scope}
${scopeNote} Address directly and specifically what has visibly changed. If the earlier fix was addressed well, say so specifically, describing the actual visible difference, and credit the effort of revising. If it wasn't fully resolved, or a new issue is now more visible, name that clearly and kindly.

Give exactly ONE fix, same rule as before. Never two.

Your entire response must be a single raw JSON object and nothing else. The very first character must be { and the last must be }. Respond in exactly this shape:
{"praise": "one or two sentences — either genuine, specific praise about the visible change, or an honest note that no real change is visible", "fix": "one specific, actionable fix — or, if nothing changed, a suggestion to try the original fix again", "encouragement": "one short warm closing line, honest to whatever actually happened"}`;
}

function tryParseFeedback(rawText) {
  const text = rawText.trim();
  try { return JSON.parse(text); } catch (e) {}
  const noFences = text.replace(/```json/gi, '').replace(/```/g, '').trim();
  try { return JSON.parse(noFences); } catch (e) {}
  const start = noFences.indexOf('{');
  const end = noFences.lastIndexOf('}');
  if (start !== -1 && end !== -1 && end > start) {
    const slice = noFences.slice(start, end + 1);
    try { return JSON.parse(slice); } catch (e) {}
  }
  return null;
}

async function callClaude(systemPrompt, userText, image, mediaType, maxTokens) {
  if (!ANTHROPIC_API_KEY) {
    throw new Error('Server has no ANTHROPIC_API_KEY set yet — add it in Render\'s Environment settings.');
  }
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: maxTokens,
      system: systemPrompt,
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: mediaType, data: image } },
          { type: 'text', text: userText }
        ]
      }]
    })
  });
  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Anthropic API error (${response.status}): ${errText}`);
  }
  const data = await response.json();
  const textBlock = data.content.find(b => b.type === 'text');
  if (!textBlock) throw new Error('No response text received from the model.');
  const parsed = tryParseFeedback(textBlock.text);
  if (!parsed) throw new Error('Could not read the feedback format.');
  return parsed;
}

// ============ LESSON ACCESS AND TUTOR CONVERSATIONS ============
// The lesson pages hide feedback from anyone without the right tier, but the check that
// actually matters happens here, on the server, before any Anthropic call is made.
function tierForLesson(slug) {
  if (typeof slug !== 'string') return null;
  if (/^lesson\d+$/.test(slug)) return 'beginner';
  if (/^intermediate\d+$/.test(slug)) return 'intermediate';
  if (/^advanced\d+$/.test(slug)) return 'advanced';
  if (/^drawing[1-6]$/.test(slug)) return 'drawing';
  if (/^watercolour[1-6]$/.test(slug)) return 'watercolour';
  if (/^pastel[1-6]$/.test(slug)) return 'pastel';
  if (/^acrylic[1-6]$/.test(slug)) return 'acrylic';
  if (/^oil[1-6]$/.test(slug)) return 'oil';
  return null;
}

// Lesson feedback needs a plan. The pathway still goes in order: Intermediate opens once
// Beginner's last lesson is passed, and Advanced once Intermediate's is.
const TIER_PREREQUISITE = { intermediate: 'lesson6', advanced: 'intermediate6' };

async function requireLessonAccess(req, res, next) {
  try {
    const user = await getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'Please log in to get feedback on lessons.' });
    const tier = tierForLesson(req.body && req.body.lesson);
    if (!tier) return res.status(400).json({ error: 'Unknown lesson.' });
    if (!user.is_admin) {
      if (!hasActivePlan(user)) {
        return res.status(403).json({ error: betaOpen() ? 'Lessons are for Academy members. Join the free beta in the app to get feedback on every lesson.' : 'Lessons are part of the Academy membership (from £2.50 a month). You can join in the app.' });
      }
      const needed = TIER_PREREQUISITE[tier];
      if (needed) {
        const done = await pool.query(`SELECT 1 FROM lesson_progress WHERE user_id = $1 AND lesson_slug = $2`, [user.id, needed]);
        if (!done.rows.length) return res.status(403).json({ error: `The ${tier.charAt(0).toUpperCase() + tier.slice(1)} lessons open once you've finished the level before.` });
      }
    }
    req.user = user;
    next();
  } catch (err) {
    console.error('requireLessonAccess error:', err);
    res.status(500).json({ error: 'Could not check your access. Please try again.' });
  }
}

const outOfConversations = () => betaOpen()
  ? "You've used this month's 10 tutor conversations. They refresh on the 1st of the month. (Top-ups aren't available during the free beta.)"
  : "You've used this month's 10 tutor conversations. They refresh on the 1st, or you can top up 10 more for £2 in the app.";

// Starts a new conversation. It comes from this month's allowance first, then from top-up
// credits. Returns what was spent, so it can be handed back if the feedback then fails.
async function startConversation(user, scope) {
  if (user.is_admin) return { admin: true };
  const period = thisPeriod();
  let paidFrom = null;
  if (hasAnyPlan(user)) {
    const a = await pool.query(
      `UPDATE users SET allowance_used = CASE WHEN allowance_period = $2 THEN allowance_used + 1 ELSE 1 END, allowance_period = $2
       WHERE id = $1 AND (allowance_period IS DISTINCT FROM $2 OR allowance_used < $3) RETURNING allowance_used`,
      [user.id, period, allowanceLimit(user)]
    );
    if (a.rows.length) paidFrom = 'allowance';
  }
  if (!paidFrom) {
    const c = await pool.query(
      `UPDATE users SET conversation_credits = conversation_credits - 1 WHERE id = $1 AND conversation_credits > 0 RETURNING conversation_credits`,
      [user.id]
    );
    if (c.rows.length) paidFrom = 'credit';
  }
  if (!paidFrom) return null;
  const convo = await pool.query(
    `INSERT INTO conversations (user_id, scope, turns_left, paid_from, period) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [user.id, scope, CONVERSATION_FOLLOW_UPS, paidFrom, period]
  );
  return { paidFrom, period, conversationId: convo.rows[0].id };
}

// A follow-up uses a turn from the student's latest open conversation on this lesson.
// If there isn't one, it counts as a new conversation.
async function continueConversation(user, scope) {
  if (user.is_admin) return { admin: true };
  const turn = await pool.query(
    `UPDATE conversations SET turns_left = turns_left - 1
     WHERE id = (
       SELECT id FROM conversations
       WHERE user_id = $1 AND scope = $2 AND turns_left > 0
         AND created_at > NOW() - make_interval(hours => $3::int)
       ORDER BY created_at DESC LIMIT 1
     ) RETURNING id`,
    [user.id, scope, CONVERSATION_WINDOW_HOURS]
  );
  if (turn.rows.length) return { turnUsed: true, conversationId: turn.rows[0].id };
  return startConversation(user, scope);
}

async function refundConversation(user, spend) {
  if (!spend || spend.admin) return;
  try {
    if (spend.paidFrom === 'allowance') {
      await pool.query(`UPDATE users SET allowance_used = GREATEST(allowance_used - 1, 0) WHERE id = $1 AND allowance_period = $2`, [user.id, spend.period]);
      await pool.query(`DELETE FROM conversations WHERE id = $1`, [spend.conversationId]);
    } else if (spend.paidFrom === 'credit') {
      await pool.query(`UPDATE users SET conversation_credits = conversation_credits + 1 WHERE id = $1`, [user.id]);
      await pool.query(`DELETE FROM conversations WHERE id = $1`, [spend.conversationId]);
    } else if (spend.turnUsed) {
      await pool.query(`UPDATE conversations SET turns_left = turns_left + 1 WHERE id = $1`, [spend.conversationId]);
    }
  } catch (err) {
    console.error('Could not refund a failed conversation:', err);
  }
}

function allowanceFor(user) {
  const used = user.allowance_period === thisPeriod() ? user.allowance_used : 0;
  const limit = user.is_admin ? 0 : allowanceLimit(user);
  const now = new Date();
  const refreshes = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1));
  return { used: Math.min(used, limit), limit, left: Math.max(limit - used, 0), refreshesOn: refreshes.toISOString().slice(0, 10) };
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

app.post('/api/critique', requireLessonAccess, async (req, res) => {
  let spend = null;
  try {
    const { image, mediaType, explanation, lesson: lessonSlug } = req.body;
    if (!image || !mediaType) return res.status(400).json({ error: 'Missing image.' });
    spend = await startConversation(req.user, 'lesson:' + req.body.lesson);
    if (!spend) return res.status(402).json({ error: outOfConversations() });
    const lesson = getLesson(lessonSlug);
    let userText = `Please give beginner-tier feedback on this piece (${lesson.title}).`;
    if (explanation) userText += ` The student added this note about their submission: "${explanation}"`;
    const parsed = await callClaude(buildLessonSystemPrompt(lesson), userText, image, mediaType, 1000);
    res.json(parsed);
  } catch (err) {
    console.error('critique error:', err);
    await refundConversation(req.user, spend);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/more-detail', requireLessonAccess, async (req, res) => {
  let spend = null;
  try {
    const { image, mediaType, explanation, lastFeedback, lesson: lessonSlug } = req.body;
    if (!image || !mediaType || !lastFeedback) return res.status(400).json({ error: 'Missing data.' });
    spend = await continueConversation(req.user, 'lesson:' + req.body.lesson);
    if (!spend) return res.status(402).json({ error: outOfConversations() });
    const lesson = getLesson(lessonSlug);
    let userText = `The student has already received this critique: praise="${lastFeedback.praise}", fix="${lastFeedback.fix}", encouragement="${lastFeedback.encouragement}". They've asked for more detail. Please go deeper, staying strictly within Beginner-tier scope.`;
    if (explanation) userText += ` The student's note on what they were going for: "${explanation}"`;
    const parsed = await callClaude(buildLessonDetailPrompt(lesson), userText, image, mediaType, 800);
    if (!parsed.details) throw new Error('Response did not include details.');
    res.json(parsed);
  } catch (err) {
    console.error('more-detail error:', err);
    await refundConversation(req.user, spend);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/revision', requireLessonAccess, async (req, res) => {
  let spend = null;
  try {
    const { lesson: lessonSlug, priorImage, priorMediaType, image, mediaType } = req.body;
    if (!priorImage || !priorMediaType || !image || !mediaType) return res.status(400).json({ error: 'Missing image data.' });
    spend = await continueConversation(req.user, 'lesson:' + req.body.lesson);
    if (!spend) return res.status(402).json({ error: outOfConversations() });
    const lesson = getLesson(lessonSlug);
    const messages = [{ role: 'user', content: [
      { type: 'text', text: 'Earlier version:' },
      { type: 'image', source: { type: 'base64', media_type: priorMediaType, data: priorImage } },
      { type: 'text', text: 'New version:' },
      { type: 'image', source: { type: 'base64', media_type: mediaType, data: image } },
      { type: 'text', text: 'The first image is the earlier version. The second image is the new version, just submitted. Compare them directly and respond accordingly.' }
    ]}];
    const parsed = await callClaudeMessages(buildLessonRevisionPrompt(lesson), messages, 1000);
    res.json(parsed);
  } catch (err) {
    console.error('revision error:', err);
    await refundConversation(req.user, spend);
    res.status(500).json({ error: err.message });
  }
});

// An open conversation about a lesson piece, the way side-shoots already have one. It
// stays inside the lesson's tier, and uses a turn of the conversation already started.
function buildLessonConversationPrompt(lesson) {
  return `You are the AI tutor for UAH Academy, continuing a conversation with a student about a piece they submitted for "${lesson.title}". They have already received your initial feedback (included in the conversation history).

${tierConstraintText(lesson)}

What this lesson is about:
${lesson.scope}

This is an open conversation, not a fresh critique. Answer what the student actually asks. If they tell you something that changes how a detail in the image should be read, genuinely reconsider, and say plainly if your earlier note no longer applies. Where it helps, give one concrete suggestion, never a list.

Keep replies short and conversational, a few sentences, warm and plain. Respond in plain text only: no JSON, no markdown, no headings.`;
}

app.post('/api/lesson-chat', requireLessonAccess, async (req, res) => {
  let spend = null;
  try {
    const { messages, lesson: lessonSlug } = req.body;
    if (!Array.isArray(messages) || messages.length === 0 || messages.length > 40) return res.status(400).json({ error: 'Missing conversation.' });
    spend = await continueConversation(req.user, 'lesson:' + lessonSlug);
    if (!spend) return res.status(402).json({ error: outOfConversations() });
    const reply = await callClaudeMessages(buildLessonConversationPrompt(getLesson(lessonSlug)), messages, 600, false);
    res.json({ reply });
  } catch (err) {
    console.error('lesson-chat error:', err);
    await refundConversation(req.user, spend);
    res.status(500).json({ error: err.message });
  }
});

// ============ SIDE SHOOTS ============

// Must match the THEMES list in side-shoot-submission.html, or feedback is given
// against the wrong brief.
const SIDESHOOT_THEMES = {
  moon: { title: "A Pastel Moon", brief: "Soft gradients, one quiet light source. Let the colours stay gentle — this is about calm, not drama." },
  sunset: { title: "An African Sunset", brief: "Bold, warm colour and a strong horizon. Let it feel hot — this is about real heat and contrast, not subtlety." },
  coastline: { title: "A Stormy Coastline", brief: "Rough, choppy water and heavy, energetic marks. Let it feel wild — this is about mood, not calm precision." },
  garden: { title: "A Quiet Garden Corner", brief: "Layered greens and soft shapes. Take your time — this is about gentle looking, not speed." },
  cityscape: { title: "A Midnight Cityscape", brief: "Hard edges and one warm light in the dark. Let the shapes stay simple — this is about contrast and quiet drama." },
  driftwood: { title: "Sea-Worn Driftwood", brief: "Bleached wood and real grain — every curve tells you which way growth once went. This is about texture and form, not colour." },
  feather: { title: "A Single Feather", brief: "Fine, repeating structure up close. This is about patience with detail, not the whole bird." },
  frost: { title: "Frost on Glass", brief: "Delicate, branching ice patterns. This is about restraint and fine line work, not big shapes." },
  shell: { title: "A Weathered Shell", brief: "Spiral form and quiet, earned colour. This is about structure built one ridge at a time." },
  bark: { title: "Old Bark", brief: "Rough, honest texture on a real surface. This is about mark-making, not smoothness." },
  "loved-object": { title: "Something You Keep", brief: "Not about what it looks like to others — what it means to you. This is about personal significance, drawn honestly." },
  "old-photograph": { title: "An Old Photograph", brief: "The photo itself, not just the memory inside it — creases, tone, and all. This is about drawing an object, not a scene." },
  "familiar-doorway": { title: "The Door You Know", brief: "The one you've walked through a thousand times, really looked at once. This is about perspective and proportion on a subject you know too well to actually see." },
  "worn-shoes": { title: "Well-Worn Shoes", brief: "Every scuff a small piece of honest history. This is about capturing wear and use, not a clean product shot." },
  "everyday-cup": { title: "The Cup You Always Reach For", brief: "Chips and all — that's exactly the point. This is about drawing a familiar object honestly, flaws included." },
  // Seasonal and free to everyone: it doesn't use up anyone's one free side-shoot, and
  // can't be bought. The finished design can be ordered as printed cards.
  "christmas-card": { title: "Design a Christmas Card", free: true, brief: "A festive design for the front of a card, in portrait shape. It will be printed small, so one clear idea reads better than lots of detail, with a little breathing space around the edges. Warmth and personality matter more than polish." }
};

function getTheme(slug){
  return SIDESHOOT_THEMES[slug];
}

function buildSideshootSystemPrompt(theme){
  return `You are the AI tutor for UAH Academy's "Side Shoots" — short, playful themed exercises that sit outside the main structured course. This one is called "${theme.title}." The brief given to the student was: "${theme.brief}"

Side Shoots are not part of the graded Beginner/Intermediate/Advanced ladder, so unlike the main course, you may comment on mood, colour choice, and atmosphere as well as technical things like proportion, light, and focal point — whatever genuinely matters most for this particular piece and brief.

The same core discipline from the main course still applies here:
- Give exactly ONE concrete fix, never two. One well-chosen note lands as encouragement; two starts to feel like a checklist of failures.
- If the piece genuinely nails the mood and spirit of the brief, say so honestly instead of manufacturing a fix — "there's honestly nothing meaningful to add here" is a completely valid, expected response, not a failure to find something wrong.
- Tone: warm, plain, encouraging — like a kind teacher, never patronising, never generic praise with nothing behind it. Find something specific and real to praise first.

The student may include a short note on what they were going for. If they do, don't second-guess a deliberate choice — but you can still comment on execution within that choice.

Your entire response must be a single raw JSON object and nothing else — no markdown fences, no preamble, no closing remarks. The very first character must be { and the last must be }. Respond in exactly this shape:
{"praise": "one or two sentences, specific to this piece", "fix": "one specific, actionable fix — or, if it's genuinely already excellent, an honest statement that there's nothing meaningful to add", "encouragement": "one short warm closing line"}`;
}

function buildSideshootDetailPrompt(theme){
  return `You are the AI tutor for UAH Academy's "Side Shoots." The student is working on "${theme.title}" (brief: "${theme.brief}") and has already received a short critique, and has explicitly asked for more detail. This is a one-time follow-up, not an open conversation.

Since this is a Side Shoot, you may go deeper on mood, colour, and atmosphere as well as technical points — whatever's genuinely most useful for this piece.

Give one or two further observations that add real depth beyond what was already said — do not just repeat the original praise or fix in different words.

If you genuinely can't find a further observation that adds real depth, say so honestly rather than manufacturing something for the sake of it. A short, genuine "there isn't really more to add here, it's solid" is a valid response.

Your entire response must be a single raw JSON object and nothing else. The very first character must be { and the last must be }. Respond in exactly this shape:
{"details": ["first additional observation", "second additional observation, or omit if only one is warranted"]}`;
}

function buildSideshootRevisionPrompt(theme){
  return `You are the AI tutor for UAH Academy's "Side Shoots," looking at a revised attempt at "${theme.title}" (brief: "${theme.brief}"). The student already received feedback on an earlier photo of this same piece, and has now gone back and worked on it — or says they have.

You will be shown TWO images, in this exact order: first the EARLIER version, then the NEW version. Before saying anything else, genuinely and carefully compare the two images against each other — do not assume they are different just because two images were provided.

If the two images are identical, or so close to identical that no meaningful change is visible, you MUST say so plainly and honestly. Do NOT invent or describe a change that isn't genuinely visible, no matter how plausible it would sound. It is better to correctly notice nothing changed than to praise a change that didn't happen.

If there IS a genuine, visible difference: since this is a Side Shoot, you may comment on mood, colour, and atmosphere as well as technical points. Address directly and specifically what has visibly changed. If the earlier fix was addressed well, say so specifically, describing the actual visible difference, and credit the effort of revising. If it wasn't fully resolved, or a new issue is now more visible, name that clearly and kindly.

Give exactly ONE fix, same rule as before. Never two.

Your entire response must be a single raw JSON object and nothing else. The very first character must be { and the last must be }. Respond in exactly this shape:
{"praise": "one or two sentences — either genuine, specific praise about the visible change, or an honest note that no real change is visible", "fix": "one specific, actionable fix — or, if nothing changed, a suggestion to try the original fix again", "encouragement": "one short warm closing line, honest to whatever actually happened"}`;
}

function buildSideshootConversationPrompt(theme){
  return `You are the AI tutor for UAH Academy's "Side Shoots," continuing an ongoing conversation about a piece submitted for "${theme.title}" (brief: "${theme.brief}"). They have already received an initial critique (included in the conversation history).

This is an open conversation, not a one-shot critique. Since this is a Side Shoot, you may discuss mood, colour, and atmosphere as well as technical points — whatever's genuinely useful.

The most important thing in this conversation: if the student tells you something that changes how a specific detail in the image should be read, take that seriously and genuinely reconsider. Don't defensively hold onto your original reading, and don't just soften your wording while secretly keeping the same judgement. If your earlier note no longer applies given the new information, say so plainly and honestly. Then, where it's genuinely useful, offer one concrete, specific suggestion for handling that detail well.

Keep replies conversational and short — a few sentences, like a real reply in a chat, not a fresh structured report. Warm, plain, honest tone throughout.

Respond in plain text only. No JSON, no markdown formatting, no headers — just a natural written reply.`;
}

// General-purpose Claude call: takes a full messages array (supports multi-image and multi-turn),
// returns either parsed JSON (default) or raw text (expectJSON=false).
async function callClaudeMessages(systemPrompt, messages, maxTokens, expectJSON = true, timeoutMs = 0){
  if (!ANTHROPIC_API_KEY) {
    throw new Error('Server has no ANTHROPIC_API_KEY set yet — add it in Render\'s Environment settings.');
  }
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify({ model: MODEL, max_tokens: maxTokens, system: systemPrompt, messages }),
    ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {})
  });
  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Anthropic API error (${response.status}): ${errText}`);
  }
  const data = await response.json();
  const textBlock = data.content.find(b => b.type === 'text');
  if (!textBlock) throw new Error('No response text received from the model.');
  if (!expectJSON) return textBlock.text.trim();
  const parsed = tryParseFeedback(textBlock.text);
  if (!parsed) throw new Error('Could not read the feedback format.');
  return parsed;
}

// ============ PRINTED CARD ORDERS ============
// A student's finished design, printed as a pack of cards. Ordering doesn't need an
// account: Stripe collects the email and a UK delivery address. The design is held in
// the database until payment arrives, then emailed to UAH with the address to fulfil.
const CARD_PACK = { name: 'Pack of 10 cards of your own design, with envelopes', amount: 1795, packSize: 10 };
// Cards are for any occasion, so orders are always open. To pause them, set CARD_ORDERS_PAUSED=1
// in Render. For a "order by … for Christmas delivery" note on Christmas cards, set
// CARD_CHRISTMAS_BY=YYYY-MM-DD; it shows only until that date.
const CARD_CHRISTMAS_BY = process.env.CARD_CHRISTMAS_BY || '';
const CARD_NOTIFY_EMAIL = process.env.CARD_NOTIFY_EMAIL || process.env.REWARD_NOTIFY_EMAIL || 'david@ulverstonarthouse.co.uk';
const MAX_PRINT_IMAGE_CHARS = 26 * 1024 * 1024; // base64 length; a studio print file is usually 4-8MB
const MAX_PREVIEW_CHARS = 1.5 * 1024 * 1024;

function cardOrdersOpen() {
  return !['1', 'true', 'yes'].includes(String(process.env.CARD_ORDERS_PAUSED || '').toLowerCase());
}
function christmasBy() {
  return /^\d{4}-\d{2}-\d{2}$/.test(CARD_CHRISTMAS_BY) && new Date() <= new Date(CARD_CHRISTMAS_BY + 'T23:59:59Z') ? CARD_CHRISTMAS_BY : null;
}

app.post('/api/cards/checkout', async (req, res) => {
  try {
    // From the Card Studio: a finished print file plus a small preview of the front.
    // Older side-shoot pages send a single photo with a theme instead; both still work.
    const { image, mediaType, preview } = req.body;
    const fromStudio = req.body.source === 'studio';
    const slug = fromStudio ? 'card-studio' : req.body.theme;
    if (!fromStudio && !(SIDESHOOT_THEMES[slug] && SIDESHOOT_THEMES[slug].free)) return res.status(400).json({ error: 'Cards can only be ordered from the Card Studio.' });
    if (!cardOrdersOpen()) return res.status(400).json({ error: 'We\'re not taking card orders just now. Please try again soon.' });
    if (!image || !['image/jpeg', 'image/png'].includes(mediaType)) return res.status(400).json({ error: 'Your design is missing. Please try again.' });
    if (image.length > MAX_PRINT_IMAGE_CHARS) return res.status(400).json({ error: 'That design is too large to send. Please use a smaller photo.' });
    if (preview && preview.length > MAX_PREVIEW_CHARS) return res.status(400).json({ error: 'Preview image too large.' });

    const hash = visitorHash(req);
    const recent = await pool.query(
      `SELECT COUNT(*)::int AS n FROM card_orders WHERE visitor_hash = $1 AND status = 'pending' AND created_at > NOW() - INTERVAL '1 day'`,
      [hash]
    );
    if (recent.rows[0].n >= 10) return res.status(429).json({ error: 'Too many unfinished orders today. Please try again tomorrow.' });

    const user = await getSessionUser(req);
    const order = await pool.query(
      `INSERT INTO card_orders (user_id, visitor_hash, theme, image, media_type, preview, orientation) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [user ? user.id : null, hash, slug, image, mediaType, preview || null, req.body.orientation === 'landscape' ? 'landscape' : 'portrait']
    );
    const orderId = order.rows[0].id;
    const back = fromStudio ? `${SITE_URL}/card-studio.html?` : `${SITE_URL}/side-shoot-submission.html?theme=${encodeURIComponent(slug)}&`;

    const sessionParams = {
      mode: 'payment',
      line_items: [{
        price_data: { currency: 'gbp', unit_amount: CARD_PACK.amount, product_data: { name: CARD_PACK.name, description: `A5 ${req.body.orientation === 'landscape' ? 'landscape' : 'portrait'} folded cards printed from your own design. Includes UK postage.` } },
        quantity: 1
      }],
      shipping_address_collection: { allowed_countries: ['GB'] },
      success_url: `${back}order=success`,
      cancel_url: `${back}order=cancelled`,
      metadata: { cardOrderId: String(orderId) }
    };
    if (user && user.stripe_customer_id) sessionParams.customer = user.stripe_customer_id;
    else if (user) sessionParams.customer_email = user.email;

    const checkoutSession = await stripeClient.checkout.sessions.create(sessionParams);
    await pool.query(`UPDATE card_orders SET stripe_session_id = $1 WHERE id = $2`, [checkoutSession.id, orderId]);
    res.json({ url: checkoutSession.url });
  } catch (err) {
    console.error('cards checkout error:', err);
    res.status(500).json({ error: 'Could not start your order. Please try again.' });
  }
});

// Runs from the Stripe webhook. Marking the order paid only if it was still pending means
// a repeated webhook can't send the order email twice.
async function fulfilCardOrder(session) {
  const orderId = parseInt(session.metadata.cardOrderId, 10);
  const details = (session.collected_information && session.collected_information.shipping_details) || session.shipping_details || {};
  const addr = details.address || {};
  const email = (session.customer_details && session.customer_details.email) || session.customer_email || '';
  const shipping = { name: details.name || '', line1: addr.line1 || '', line2: addr.line2 || '', city: addr.city || '', postcode: addr.postal_code || '', country: addr.country || '' };

  const updated = await pool.query(
    `UPDATE card_orders SET status = 'paid', paid_at = NOW(), customer_email = $1, shipping = $2
     WHERE id = $3 AND status = 'pending' RETURNING image, media_type, preview, theme, orientation`,
    [email, JSON.stringify(shipping), orderId]
  );
  if (!updated.rows.length) return; // already handled

  const { image, media_type, preview, theme: orderSource, orientation } = updated.rows[0];
  const shape = orientation === 'landscape' ? 'Landscape (A5, 210 × 148 mm, folds along the top)' : 'Portrait (A5, 148 × 210 mm, folds along the left)';
  const fromStudio = orderSource === 'card-studio';
  const ext = media_type === 'image/png' ? 'png' : 'jpg';
  const addressHtml = [shipping.name, shipping.line1, shipping.line2, shipping.city, shipping.postcode].filter(Boolean).map(escapeHtml).join('<br>');

  if (!RESEND_API_KEY) { console.error(`Card order #${orderId} paid, but no RESEND_API_KEY is set to email it.`); return; }
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: 'UAH Academy <academy@mail.ulverstonarthouse.co.uk>',
      to: [CARD_NOTIFY_EMAIL],
      reply_to: email || undefined,
      subject: `Card order #${orderId}: ${CARD_PACK.packSize} cards, paid`,
      html: `<p>A customer has paid £${(CARD_PACK.amount / 100).toFixed(2)} for a pack of ${CARD_PACK.packSize} cards printed from their own design.</p>
<p><b>Order:</b> #${orderId}<br><b>Shape:</b> ${shape}<br><b>Customer email:</b> ${escapeHtml(email)}</p>
<p><b>Send the cards to:</b><br>${addressHtml}</p>
<p><b>To print it yourself:</b> open the app → Account → Card orders, and tap <b>Print it myself</b> for a double-sided PDF with crop marks.</p>
${fromStudio
  ? '<p>Designed in the Card Studio. As a back-up, the attached print file is ready for Prodigi: A5 folded card, 7086 × 2526 px, four panels left to right: back, front, inside left, inside right. A small picture of the front is attached too.</p>'
  : '<p>Their design is attached exactly as they photographed it. It may need cropping or straightening before printing.</p>'}`,
      attachments: [
        { content: image, filename: fromStudio ? `card-order-${orderId}-print-A5.${ext}` : `card-order-${orderId}.${ext}` },
        ...(preview ? [{ content: preview, filename: `card-order-${orderId}-front-preview.jpg` }] : [])
      ]
    })
  });
  if (!response.ok) {
    // Leave the order marked paid (the customer has paid); the details stay in the database.
    console.error(`Card order #${orderId} paid, but the order email failed: ${response.status} ${await response.text()}`);
  }
}

// Prices and the order deadline, for the Card Studio page.
app.get('/api/cards/info', (req, res) => {
  res.json({ price: CARD_PACK.amount / 100, packSize: CARD_PACK.packSize, christmasBy: christmasBy(), open: cardOrdersOpen() });
});

// ---------- Card orders, for UAH: print them yourself, or send them to Prodigi ----------
async function requireAdminReq(req, res) {
  const user = await getSessionUser(req);
  if (!user) { res.status(401).json({ error: 'Please log in first.' }); return null; }
  if (!user.is_admin) { res.status(403).json({ error: 'Only UAH can do that.' }); return null; }
  return user;
}
app.get('/api/admin/card-orders', async (req, res) => {
  try {
    if (!(await requireAdminReq(req, res))) return;
    const r = await pool.query(`SELECT id, theme, orientation, customer_email, shipping, paid_at, fulfilment, sent_at, preview IS NOT NULL AS has_preview
      FROM card_orders WHERE status = 'paid' ORDER BY (sent_at IS NULL) DESC, paid_at DESC LIMIT 200`);
    res.json({ orders: r.rows.map(o => ({
      id: o.id, studio: o.theme === 'card-studio', orientation: o.orientation === 'landscape' ? 'landscape' : 'portrait',
      email: o.customer_email, shipping: o.shipping || {}, paidAt: o.paid_at, fulfilment: o.fulfilment, sentAt: o.sent_at,
      preview: o.has_preview ? `/api/admin/card-orders/${o.id}/preview` : null, file: `/api/admin/card-orders/${o.id}/file`, packSize: CARD_PACK.packSize
    })) });
  } catch (err) { console.error('admin card orders error:', err); res.status(500).json({ error: 'Could not load the orders.' }); }
});
async function sendOrderImage(req, res, col) {
  try {
    if (!(await requireAdminReq(req, res))) return;
    const id = parseInt(req.params.id, 10); if (!Number.isInteger(id)) return res.status(404).end();
    const r = await pool.query(`SELECT ${col === 'preview' ? 'preview AS data, \'image/jpeg\' AS media_type' : 'image AS data, media_type'} FROM card_orders WHERE id = $1 AND status = 'paid'`, [id]);
    if (!r.rows.length || !r.rows[0].data) return res.status(404).end();
    const ext = r.rows[0].media_type === 'image/png' ? 'png' : 'jpg';
    res.setHeader('Content-Type', r.rows[0].media_type);
    res.setHeader('Cache-Control', 'private, no-store');
    if (col !== 'preview') res.setHeader('Content-Disposition', `inline; filename="card-order-${id}-prodigi.${ext}"`);
    res.end(Buffer.from(r.rows[0].data, 'base64'));
  } catch (err) { console.error('admin card order image error:', err); res.status(500).end(); }
}
app.get('/api/admin/card-orders/:id/file', (req, res) => sendOrderImage(req, res, 'image'));
app.get('/api/admin/card-orders/:id/preview', (req, res) => sendOrderImage(req, res, 'preview'));
// Body: { fulfilment: 'self' | 'prodigi', sent: true|false }
app.post('/api/admin/card-orders/:id', async (req, res) => {
  try {
    if (!(await requireAdminReq(req, res))) return;
    const id = parseInt(req.params.id, 10); if (!Number.isInteger(id)) return res.status(404).json({ error: 'Not found.' });
    const b = req.body || {};
    const how = ['self', 'prodigi'].includes(b.fulfilment) ? b.fulfilment : null;
    const r = await pool.query(`UPDATE card_orders SET fulfilment = COALESCE($2, fulfilment), sent_at = CASE WHEN $3 THEN COALESCE(sent_at, NOW()) ELSE NULL END
      WHERE id = $1 AND status = 'paid' RETURNING id`, [id, how, !!b.sent]);
    if (!r.rows.length) return res.status(404).json({ error: 'Not found.' });
    res.json({ ok: true });
  } catch (err) { console.error('admin card order update error:', err); res.status(500).json({ error: 'Could not save that.' }); }
});

// The Card Studio's tutor on standby. Free, so it has its own daily limit per connection.
const studioTutorHits = new Map();
const STUDIO_TUTOR_DAILY = 25;
const STUDIO_TUTOR_PROMPT = `You are the friendly tutor at UAH Academy, run by Ulverston Art House, a gallery and framing studio in Ulverston, Cumbria. Someone is designing a card in the UAH Card Studio; the occasion is given in their message (Christmas, birthday, thank you and so on). The image attached to their latest message is the current front of their card exactly as it will print: an A5 folded card, portrait (148 × 210 mm) or landscape (210 × 148 mm) as their message says. Their picture may be their own painting or drawing, or a photo.
Help with what they ask. That might be design (layout, how readable the greeting is at card size, colour, balance, spacing) or the artwork itself. Look closely at the actual image and refer to what you see. Be warm, specific and brief: two to four short sentences, with one clear suggestion they can try now. Where it helps, name the studio's tools: the Layout, Picture, Text, Decorate and Colour tabs, and the Inside and Back of the card. Never invent details you can't see. If they ask about something unrelated to their card or art, gently steer back. Plain text only, no headings or bullet points.`;

app.post('/api/cards/tutor', async (req, res) => {
  try {
    const now = Date.now(), key = visitorHash(req);
    let hits = studioTutorHits.get(key);
    if (!hits || now - hits.start > 24 * 3600 * 1000) hits = { start: now, n: 0 };
    if (hits.n >= STUDIO_TUTOR_DAILY) return res.status(429).json({ error: "You've asked the tutor a lot today. Please come back tomorrow for more." });

    const { messages, image, context } = req.body;
    if (!Array.isArray(messages) || !messages.length || messages[messages.length - 1].role !== 'user') return res.status(400).json({ error: 'Missing question.' });
    const turns = messages.slice(-10).map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '').slice(0, 2000) }));
    if (turns[0].role !== 'user') turns.shift();
    const last = turns[turns.length - 1];
    const note = context ? `\n\n(About the card right now: ${String(context).slice(0, 800)})` : '';
    last.content = image
      ? [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: image } }, { type: 'text', text: last.content + note }]
      : last.content + note;

    hits.n += 1; studioTutorHits.set(key, hits);
    const reply = await callClaudeMessages(STUDIO_TUTOR_PROMPT, turns, 500, false);
    res.json({ reply });
  } catch (err) {
    console.error('card studio tutor error:', err);
    res.status(500).json({ error: 'The tutor couldn’t answer just now. Please try again.' });
  }
});

// ============ SIDE-SHOOT ACCESS ============
// Three ways to be allowed feedback on a side-shoot:
//  - "owned": logged in and either bought this side-shoot, own any Academy tier, or admin.
//    Feedback then uses the student's tutor conversations, like lessons do.
//  - "free": the one free side-shoot per visitor, no account needed. Remembered on the
//    server by a hash of the connection's address (never the address itself), so clearing
//    the browser doesn't reset it. Still covered by the daily rate limit.
//  - "locked": anything else; every side-shoot is included in the Academy plan.
function visitorHash(req) {
  return crypto.createHash('sha256').update((process.env.IP_HASH_SALT || 'uah-academy') + ':' + req.ip).digest('hex');
}

async function getSideshootOwnership(user) {
  return hasActivePlan(user);
}

async function getSideshootAccess(req, slug) {
  const user = await getSessionUser(req);
  if (SIDESHOOT_THEMES[slug] && SIDESHOOT_THEMES[slug].free) return { mode: 'seasonal', user, freeTheme: null };
  if (await getSideshootOwnership(user)) return { mode: 'owned', user };
  const trial = await pool.query(`SELECT theme FROM free_sideshoots WHERE visitor_hash = $1`, [visitorHash(req)]);
  if (!trial.rows.length) return { mode: 'free', user, freeTheme: null };
  if (trial.rows[0].theme === slug) return { mode: 'free', user, freeTheme: slug };
  return { mode: 'locked', user, freeTheme: trial.rows[0].theme };
}

function sideshootGate(isNewUpload) {
  return async (req, res, next) => {
    try {
      const slug = req.body && req.body.theme;
      if (!SIDESHOOT_THEMES[slug]) return res.status(400).json({ error: 'Unknown side-shoot.' });
      const access = await getSideshootAccess(req, slug);
      if (access.mode === 'locked') {
        const freeTitle = SIDESHOOT_THEMES[access.freeTheme] ? SIDESHOOT_THEMES[access.freeTheme].title : 'another side-shoot';
        return res.status(402).json({ error: betaOpen() ? `Your free side-shoot was "${freeTitle}". Join the free beta to do every side-shoot.` : `Your free side-shoot was "${freeTitle}". Every side-shoot is included in the Academy membership, from £2.50 a month.`, locked: true });
      }
      if (access.mode === 'seasonal') {
        // free for everyone, but still covered by the daily limit on free feedback
        return sideshootRateLimit(req, res, next);
      }
      if (access.mode === 'owned') {
        const spend = isNewUpload
          ? await startConversation(access.user, 'sideshoot:' + slug)
          : await continueConversation(access.user, 'sideshoot:' + slug);
        if (!spend) return res.status(402).json({ error: outOfConversations() });
        req.user = access.user;
        req.spend = spend;
        return next();
      }
      // free path: rate-limit first, then record the choice on the first piece of real feedback
      if (!access.freeTheme && !isNewUpload) {
        return res.status(400).json({ error: 'Upload your piece first to start your free side-shoot.' });
      }
      sideshootRateLimit(req, res, async () => {
        try {
          if (!access.freeTheme) {
            await pool.query(
              `INSERT INTO free_sideshoots (visitor_hash, theme) VALUES ($1, $2) ON CONFLICT (visitor_hash) DO NOTHING`,
              [visitorHash(req), slug]
            );
            req.newFreeTrial = true;
          }
          next();
        } catch (err) {
          console.error('Could not record free side-shoot:', err);
          res.status(500).json({ error: 'Could not start your free side-shoot. Please try again.' });
        }
      });
    } catch (err) {
      console.error('sideshootGate error:', err);
      res.status(500).json({ error: 'Could not check access to this side-shoot. Please try again.' });
    }
  };
}

// If feedback fails, give back whatever was spent: a conversation for owners, or the
// free choice itself for a first-time visitor, so they can try again or pick another.
async function refundSideshoot(req) {
  if (req.spend) await refundConversation(req.user, req.spend);
  if (req.newFreeTrial) {
    try { await pool.query(`DELETE FROM free_sideshoots WHERE visitor_hash = $1`, [visitorHash(req)]); }
    catch (e) { console.error('Could not reset free side-shoot after a failure:', e); }
  }
}

app.get('/api/sideshoot/access', async (req, res) => {
  try {
    const slug = req.query.theme;
    if (!SIDESHOOT_THEMES[slug]) return res.status(400).json({ error: 'Unknown side-shoot.' });
    const access = await getSideshootAccess(req, slug);
    res.json({
      mode: access.mode,
      loggedIn: !!access.user,
      conversationCredits: access.user ? (access.user.conversation_credits || 0) : null,
      allowance: access.user ? allowanceFor(access.user) : null,
      isAdmin: !!(access.user && access.user.is_admin),
      freeTheme: access.freeTheme,
      freeThemeTitle: access.freeTheme && SIDESHOOT_THEMES[access.freeTheme] ? SIDESHOOT_THEMES[access.freeTheme].title : null,
      planFrom: PLANS.monthly.amount / 100,
      cards: SIDESHOOT_THEMES[slug].free ? { price: CARD_PACK.amount / 100, packSize: CARD_PACK.packSize, orderBy: christmasBy(), open: cardOrdersOpen() } : null
    });
  } catch (err) {
    console.error('sideshoot access error:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/sideshoot/critique', sideshootGate(true), async (req, res) => {
  try {
    const { theme: themeSlug, image, mediaType, explanation } = req.body;
    if (!image || !mediaType) return res.status(400).json({ error: 'Missing image.' });
    const theme = getTheme(themeSlug);
    let userText = `Please give feedback on this piece for the Side Shoot "${theme.title}".`;
    if (explanation) userText += ` The student added this note about their submission: "${explanation}"`;
    const messages = [{ role: 'user', content: [
      { type: 'image', source: { type: 'base64', media_type: mediaType, data: image } },
      { type: 'text', text: userText }
    ]}];
    const parsed = await callClaudeMessages(buildSideshootSystemPrompt(theme), messages, 1000);
    res.json(parsed);
  } catch (err) {
    console.error('sideshoot critique error:', err);
    await refundSideshoot(req);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/sideshoot/more-detail', sideshootGate(false), async (req, res) => {
  try {
    const { theme: themeSlug, image, mediaType, explanation, lastFeedback } = req.body;
    if (!image || !mediaType || !lastFeedback) return res.status(400).json({ error: 'Missing data.' });
    const theme = getTheme(themeSlug);
    let userText = `The student has already received this critique: praise="${lastFeedback.praise}", fix="${lastFeedback.fix}", encouragement="${lastFeedback.encouragement}". They've asked for more detail. Please go deeper, staying within the spirit of this Side Shoot.`;
    if (explanation) userText += ` The student's note on what they were going for: "${explanation}"`;
    const messages = [{ role: 'user', content: [
      { type: 'image', source: { type: 'base64', media_type: mediaType, data: image } },
      { type: 'text', text: userText }
    ]}];
    const parsed = await callClaudeMessages(buildSideshootDetailPrompt(theme), messages, 800);
    if (!parsed.details) throw new Error('Response did not include details.');
    res.json(parsed);
  } catch (err) {
    console.error('sideshoot more-detail error:', err);
    await refundSideshoot(req);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/sideshoot/revision', sideshootGate(false), async (req, res) => {
  try {
    const { theme: themeSlug, priorImage, priorMediaType, image, mediaType } = req.body;
    if (!priorImage || !priorMediaType || !image || !mediaType) return res.status(400).json({ error: 'Missing image data.' });
    const theme = getTheme(themeSlug);
    const messages = [{ role: 'user', content: [
      { type: 'text', text: 'Earlier version:' },
      { type: 'image', source: { type: 'base64', media_type: priorMediaType, data: priorImage } },
      { type: 'text', text: 'New version:' },
      { type: 'image', source: { type: 'base64', media_type: mediaType, data: image } },
      { type: 'text', text: 'The first image is the earlier version. The second image is the new version, just submitted. Compare them directly and respond accordingly.' }
    ]}];
    const parsed = await callClaudeMessages(buildSideshootRevisionPrompt(theme), messages, 1000);
    res.json(parsed);
  } catch (err) {
    console.error('sideshoot revision error:', err);
    await refundSideshoot(req);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/sideshoot/chat', sideshootGate(false), async (req, res) => {
  try {
    const { theme: themeSlug, messages } = req.body;
    if (!Array.isArray(messages) || messages.length === 0) return res.status(400).json({ error: 'Missing conversation.' });
    const theme = getTheme(themeSlug);
    const reply = await callClaudeMessages(buildSideshootConversationPrompt(theme), messages, 600, false);
    res.json({ reply });
  } catch (err) {
    console.error('sideshoot chat error:', err);
    await refundSideshoot(req);
    res.status(500).json({ error: err.message });
  }
});

// ============ AUTHENTICATION (magic-link login) ============
const RESEND_API_KEY = process.env.RESEND_API_KEY;
const SITE_URL = process.env.SITE_URL || 'https://academy.ulverstonarthouse.co.uk';
const LOGIN_TOKEN_TTL_MINUTES = 15;
const SESSION_TTL_DAYS = 30;

function generateToken() {
  return crypto.randomBytes(32).toString('hex');
}

function isValidEmail(email) {
  return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

async function sendMagicLinkEmail(email, link, code, brand) {
  if (brand === 'galleries') return sendEmail(email, code ? `${code} is your code for UAH Celebration galleries` : 'Your UAH Celebration galleries login link', `
        <p>Hello,</p>
        <p>Here's your code for UAH Celebration galleries. Type it in where you asked for it:</p>
        ${code ? `<p style="font-size:28px;font-weight:bold;letter-spacing:6px;margin:8px 0 16px;">${code}</p>` : ''}
        <p>Or <a href="${link}">tap here to log in</a>. This works once, and expires in ${LOGIN_TOKEN_TTL_MINUTES} minutes.</p>
        <p>If you didn't ask for this, you can safely ignore this email.</p>
        <p style="font-size:13px;color:#4E473E">Ulverston Art House, 2\u20134 Brogden Street, Ulverston LA12 7AH</p>`, { from: GALLERY_FROM });
  if (!RESEND_API_KEY) {
    throw new Error('Server has no RESEND_API_KEY set yet — add it in Render\'s Environment settings.');
  }
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${RESEND_API_KEY}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      from: 'UAH Academy <academy@mail.ulverstonarthouse.co.uk>',
      to: [email],
      subject: code ? `${code} is your UAH Academy login code` : 'Your UAH Academy login link',
      html: `
        <p>Hello,</p>
        <p>Click below to log in to UAH Academy. This link works once, and expires in ${LOGIN_TOKEN_TTL_MINUTES} minutes.</p>
        <p><a href="${link}">Log in to UAH Academy</a></p>
        ${code ? `<p>Using the UAH Academy app? Type this code into it instead:</p>
        <p style="font-size:28px;font-weight:bold;letter-spacing:6px;margin:8px 0 16px;">${code}</p>` : ''}
        <p>If you didn't request this, you can safely ignore this email.</p>
      `
    })
  });
  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Resend API error (${response.status}): ${errText}`);
  }
}

function setSessionCookie(res, sessionToken) {
  const maxAgeSeconds = SESSION_TTL_DAYS * 24 * 60 * 60;
  res.setHeader('Set-Cookie', `uah_session=${sessionToken}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}`);
}

function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `uah_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0`);
}

function getCookie(req, name) {
  const header = req.headers.cookie;
  if (!header) return null;
  const match = header.split(';').map(c => c.trim()).find(c => c.startsWith(name + '='));
  return match ? match.split('=')[1] : null;
}

async function getSessionUser(req) {
  const sessionToken = getCookie(req, 'uah_session');
  if (!sessionToken) return null;
  const result = await pool.query(
    `SELECT users.* FROM sessions
     JOIN users ON users.id = sessions.user_id
     WHERE sessions.session_token = $1 AND sessions.expires_at > NOW()`,
    [sessionToken]
  );
  return result.rows[0] || null;
}

app.post('/api/auth/request-login', async (req, res) => {
  try {
    const { email } = req.body;
    if (!isValidEmail(email)) return res.status(400).json({ error: 'Please enter a valid email address.' });

    const token = generateToken();
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    const expiresAt = new Date(Date.now() + LOGIN_TOKEN_TTL_MINUTES * 60 * 1000);
    await pool.query(
      `INSERT INTO login_tokens (email, token, expires_at, code) VALUES ($1, $2, $3, $4)`,
      [email.toLowerCase().trim(), token, expiresAt, code]
    );

    const fromApp = req.body.from === 'app', galleries = isGalleriesHost(req);
    const base = galleries ? (GALLERIES_URL || 'https://' + String(req.headers.host).replace(/[^\w.:-]/g, '')) : SITE_URL;
    const link = `${base}/api/auth/verify?token=${token}${fromApp ? '&next=app' : ''}`;
    await sendMagicLinkEmail(email, link, code, galleries ? 'galleries' : null);

    res.json({ ok: true });
  } catch (err) {
    console.error('request-login error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Marks the login token used, finds or creates the account, and starts a session.
async function signInWithToken(res, tokenRow) {
  await pool.query(`UPDATE login_tokens SET used = TRUE WHERE id = $1`, [tokenRow.id]);
  let userResult = await pool.query(`SELECT * FROM users WHERE email = $1`, [tokenRow.email]);
  let user = userResult.rows[0];
  if (!user) {
    const insertResult = await pool.query(`INSERT INTO users (email) VALUES ($1) RETURNING *`, [tokenRow.email]);
    user = insertResult.rows[0];
  }
  const sessionToken = generateToken();
  const sessionExpiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);
  await pool.query(
    `INSERT INTO sessions (session_token, user_id, expires_at) VALUES ($1, $2, $3)`,
    [sessionToken, user.id, sessionExpiresAt]
  );
  setSessionCookie(res, sessionToken);
  return user;
}

const LOGIN_CODE_ATTEMPTS = 5;

// The app's way in: the 6-digit code from the login email. Only the newest code for an
// email counts, and it allows a few wrong guesses before a new email is needed.
app.post('/api/auth/verify-code', async (req, res) => {
  try {
    const email = typeof req.body.email === 'string' ? req.body.email.toLowerCase().trim() : '';
    const code = typeof req.body.code === 'string' ? req.body.code.replace(/\s/g, '') : '';
    if (!isValidEmail(email) || !/^\d{6}$/.test(code)) return res.status(400).json({ error: 'Please enter the 6-digit code from the email.' });
    const latest = await pool.query(
      `SELECT * FROM login_tokens WHERE email = $1 AND code IS NOT NULL ORDER BY created_at DESC, id DESC LIMIT 1`,
      [email]
    );
    const row = latest.rows[0];
    if (!row || row.used || new Date(row.expires_at) <= new Date() || row.attempts >= LOGIN_CODE_ATTEMPTS) {
      return res.status(400).json({ error: 'That code has expired. Please ask for a new email.' });
    }
    const a = Buffer.from(String(row.code)), b = Buffer.from(code);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      await pool.query(`UPDATE login_tokens SET attempts = attempts + 1 WHERE id = $1`, [row.id]);
      const left = LOGIN_CODE_ATTEMPTS - row.attempts - 1;
      return res.status(400).json({ error: left > 0 ? `That code isn't right. Please check the email and try again.` : 'That code has expired. Please ask for a new email.' });
    }
    await signInWithToken(res, row);
    res.json({ ok: true });
  } catch (err) {
    console.error('verify-code error:', err);
    res.status(500).json({ error: 'Something went wrong logging you in. Please try again.' });
  }
});

app.get('/api/auth/verify', async (req, res) => {
  try {
    const { token } = req.query;
    if (!token) return res.status(400).send('Missing login token.');

    const tokenResult = await pool.query(
      `SELECT * FROM login_tokens WHERE token = $1 AND used = FALSE AND expires_at > NOW()`,
      [token]
    );
    const tokenRow = tokenResult.rows[0];
    if (!tokenRow) {
      return res.status(400).send('This login link has expired or already been used. Please request a new one.');
    }

    await signInWithToken(res, tokenRow);
    res.redirect(isGalleriesHost(req) ? '/app/#/celebrate' : req.query.next === 'app' ? '/app/#/learn' : '/account.html');
  } catch (err) {
    console.error('verify error:', err);
    res.status(500).send('Something went wrong logging you in. Please try requesting a new link.');
  }
});

// ---- Rewards ----
// Members get money off framing their own artwork at UAH, with no limit. It rises as they
// finish courses: a course counts once every one of its lessons is passed.
const COURSES = [
  { key: 'learning-to-see', name: 'Learning to See', lessons: ['lesson1', 'lesson2', 'lesson3', 'lesson4', 'lesson5', 'lesson6'] },
  { key: 'making-pictures', name: 'Making Pictures', lessons: ['intermediate1', 'intermediate2', 'intermediate3', 'intermediate4', 'intermediate5', 'intermediate6'] },
  { key: 'your-own-voice', name: 'Your Own Voice', lessons: ['advanced1', 'advanced2', 'advanced3', 'advanced4', 'advanced5'] },
  { key: 'drawing', name: 'Drawing', lessons: ['drawing1', 'drawing2', 'drawing3', 'drawing4', 'drawing5', 'drawing6'] },
  { key: 'watercolour', name: 'Watercolour', lessons: ['watercolour1', 'watercolour2', 'watercolour3', 'watercolour4', 'watercolour5', 'watercolour6'] },
  { key: 'pastel', name: 'Pastel', lessons: ['pastel1', 'pastel2', 'pastel3', 'pastel4', 'pastel5', 'pastel6'] },
  { key: 'acrylic', name: 'Acrylic', lessons: ['acrylic1', 'acrylic2', 'acrylic3', 'acrylic4', 'acrylic5', 'acrylic6'] },
  { key: 'oil', name: 'Oil', lessons: ['oil1', 'oil2', 'oil3', 'oil4', 'oil5', 'oil6'] }
];
// Marketplace commission on the main UAH site: members pay less.
const STANDARD_COMMISSION = 7;
const MEMBER_COMMISSION = 0;   // Shop plus: no commission on shop sales, only the card fee at cost
// The framing discount rises by whichever route suits the member: courses, selling, or hotels.
// The best level reached is kept while they're a member.
const REWARD_LEVELS = [
  { name: 'Member', discount: 10, how: 'As a member' },
  { name: 'Maker', discount: 15, how: 'Finish a course, make your first sale through UAH, or have a piece included in the hotel collection' },
  { name: 'Artist', discount: 20, how: 'Finish two courses, sell £500 in total through UAH (shop, gallery and hotels), or have a piece placed with a hotel' }
];
const REWARD_SALES_TOP = 500;
const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O or 1/I, so it's easy to read out

async function memberCode(user) {
  if (user.member_code) return user.member_code;
  for (let i = 0; i < 5; i++) {
    let code = 'UAH-';
    for (let j = 0; j < 6; j++) code += CODE_LETTERS[crypto.randomInt(0, CODE_LETTERS.length)];
    try {
      const r = await pool.query(`UPDATE users SET member_code = $2 WHERE id = $1 AND member_code IS NULL RETURNING member_code`, [user.id, code]);
      if (r.rows[0]) return r.rows[0].member_code;
      const again = await pool.query(`SELECT member_code FROM users WHERE id = $1`, [user.id]);
      if (again.rows[0] && again.rows[0].member_code) return again.rows[0].member_code;
    } catch (e) { if (e.code !== '23505') throw e; } // the same code twice: try another
  }
  throw new Error('Could not make a member code.');
}

async function rewardsFor(user) {
  const passed = (await pool.query(`SELECT lesson_slug FROM lesson_progress WHERE user_id = $1`, [user.id])).rows.map(r => r.lesson_slug);
  const finished = COURSES.filter(c => c.lessons.every(l => passed.includes(l))).map(c => c.name);
  const active = hasAnyPlan(user);
  // Sales and placements through UAH (shop sales are recorded automatically; gallery sales and hotel placements by UAH).
  let ev = { sales: 0, sold: 0, placements: 0 }, included = false;
  try {
    ev = (await pool.query(`SELECT COUNT(*) FILTER (WHERE kind IN ('sale', 'placement'))::int AS sales,
        COALESCE(SUM(amount) FILTER (WHERE kind IN ('sale', 'placement')), 0)::int AS sold,
        COUNT(*) FILTER (WHERE kind = 'placement')::int AS placements FROM artist_events WHERE user_id = $1`, [user.id])).rows[0];
    included = (await pool.query(`SELECT 1 FROM catalogue_entries e JOIN pieces p ON p.id = e.piece_id WHERE p.user_id = $1 AND e.status = 'included' LIMIT 1`, [user.id])).rows.length > 0;
  } catch (e) { /* the catalogue tables are made later in start-up; nothing to count yet */ }
  const placed = ev.placements > 0 || ['new_light', 'landmark'].includes(user.hospitality_tier);
  const n = finished.length, left = Math.max(0, REWARD_SALES_TOP - ev.sold);
  const routes = [
    { key: 'courses', label: 'Courses', level: n >= 2 ? 2 : n >= 1 ? 1 : 0,
      progress: n ? `${n} course${n === 1 ? '' : 's'} finished` : 'No course finished yet',
      steps: ['Finish a course', n >= 1 ? 'Finish one more course' : 'Finish two courses'] },
    { key: 'selling', label: 'Selling', level: ev.sold >= REWARD_SALES_TOP ? 2 : ev.sales >= 1 ? 1 : 0,
      progress: ev.sales ? `£${ev.sold} sold through UAH` : 'No sales through UAH yet',
      steps: ['Make your first sale through your UAH shop, the gallery or a hotel', ev.sold ? `Sell £${left} more through UAH` : `Sell £${REWARD_SALES_TOP} in total through UAH`] },
    { key: 'hotels', label: 'Hotels', level: placed ? 2 : included ? 1 : 0,
      progress: placed ? 'Placed with a hotel' : included ? 'In the hotel collection' : 'Not in the hotel collection yet',
      steps: ['Have a piece included in the hotel collection', 'Have a piece placed with a hotel'] }
  ];
  const featured = !!user.featured_artist;
  const earned = Math.max(featured ? 2 : 0, ...routes.map(r => r.level));
  let best = Math.max(earned, user.reward_level || 0);
  if (active && earned > (user.reward_level || 0)) {
    await pool.query(`UPDATE users SET reward_level = GREATEST(COALESCE(reward_level, 0), $2) WHERE id = $1`, [user.id, earned]);
  }
  const level = REWARD_LEVELS[best], nextL = REWARD_LEVELS[best + 1] || null;
  return {
    active,
    featuredArtist: featured,
    commission: hasShopPlus(user) ? MEMBER_COMMISSION : STANDARD_COMMISSION,
    level: level.name, discount: level.discount,
    code: active ? await memberCode(user) : null,
    coursesFinished: finished,
    sold: ev.sold,
    routes: routes.map(r => ({ key: r.key, label: r.label, level: r.level, progress: r.progress })),
    next: nextL ? { name: nextL.name, discount: nextL.discount, steps: routes.map(r => r.steps[best]) } : null,
    levels: REWARD_LEVELS
  };
}

async function betaStatus(user) {
  const r = await pool.query(
    `SELECT COUNT(*) FILTER (WHERE beta_member)::int AS taken,
            COUNT(*) FILTER (WHERE beta_waitlisted_at IS NOT NULL AND NOT beta_member)::int AS waiting
       FROM users`
  );
  const taken = r.rows[0].taken;
  const out = {
    open: betaOpen(), places: BETA.places, left: Math.max(0, BETA.places - taken), waiting: r.rows[0].waiting,
    until: BETA.until, founderYearly: BETA.founderYearly
  };
  if (user) {
    out.member = !!user.beta_member;
    out.waitlisted = !!user.beta_waitlisted_at && !user.beta_member;
    if (out.waitlisted) {
      const pos = await pool.query(
        `SELECT COUNT(*)::int AS n FROM users WHERE beta_waitlisted_at IS NOT NULL AND NOT beta_member AND beta_waitlisted_at <= $1`,
        [user.beta_waitlisted_at]
      );
      out.position = pos.rows[0].n;
    }
  }
  return out;
}

// Public: how many beta places are left, for the Academy page and the app.
app.get('/api/beta', async (req, res) => {
  try {
    res.json(await betaStatus(await getSessionUser(req)));
  } catch (err) {
    console.error('beta status error:', err);
    res.status(500).json({ error: 'Something went wrong. Please try again.' });
  }
});

// First come, first served: a place if one is left, otherwise the waiting list.
app.post('/api/beta/join', async (req, res) => {
  try {
    const user = await getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'Please log in first.' });
    if (!betaOpen()) return res.status(400).json({ error: 'The free beta has finished. Thank you for your interest.' });
    let current = user;
    if (!user.beta_member && !hasActivePlan(user)) {
      const joined = await pool.query(
        `UPDATE users SET beta_member = TRUE, beta_joined_at = NOW(), beta_waitlisted_at = NULL
          WHERE id = $1 AND (SELECT COUNT(*) FROM users WHERE beta_member) < $2
          RETURNING *`,
        [user.id, BETA.places]
      );
      if (joined.rows[0]) {
        current = joined.rows[0];
      } else {
        const waiting = await pool.query(
          `UPDATE users SET beta_waitlisted_at = COALESCE(beta_waitlisted_at, NOW()) WHERE id = $1 RETURNING *`,
          [user.id]
        );
        current = waiting.rows[0];
      }
    }
    res.json(await betaStatus(current));
  } catch (err) {
    console.error('beta join error:', err);
    res.status(500).json({ error: 'Something went wrong joining the beta. Please try again.' });
  }
});

// For the counter: check a member code before giving the framing discount.
const memberCodeParam = (raw) => 'UAH-' + String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^UAH/, '');
async function memberCodeJson(member) {
  const rewards = await rewardsFor(member);
  return { code: member.member_code, email: member.email, active: rewards.active, level: rewards.level, discount: rewards.active ? rewards.discount : 0, coursesFinished: rewards.coursesFinished, sold: rewards.sold, routes: rewards.routes, featuredArtist: rewards.featuredArtist, commission: rewards.commission, academy: hasActivePlan(member), shopPlus: hasShopPlus(member) };
}
app.get('/api/admin/member-code/:code', async (req, res) => {
  try {
    const admin = await getSessionUser(req);
    if (!admin || !admin.is_admin) return res.status(403).json({ error: 'Admins only.' });
    const r = await pool.query(`SELECT * FROM users WHERE member_code = $1`, [memberCodeParam(req.params.code)]);
    if (!r.rows[0]) return res.status(404).json({ error: "No member has that code. Check it with them and try again." });
    res.json(await memberCodeJson(r.rows[0]));
  } catch (err) {
    console.error('member code error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Admin: make a member a featured artist (top framing level, whatever courses they've done), or undo it.
app.post('/api/admin/member-code/:code/featured', async (req, res) => {
  try {
    const admin = await getSessionUser(req);
    if (!admin || !admin.is_admin) return res.status(403).json({ error: 'Admins only.' });
    const on = !!(req.body && req.body.on);
    const r = await pool.query(`UPDATE users SET featured_artist = $2 WHERE member_code = $1 RETURNING *`, [memberCodeParam(req.params.code), on]);
    if (!r.rows[0]) return res.status(404).json({ error: 'No member has that code.' });
    res.json(await memberCodeJson(r.rows[0]));
  } catch (err) {
    console.error('featured artist error:', err);
    res.status(500).json({ error: err.message });
  }
});

// For the owner: who is in the beta, and who is waiting.
app.get('/api/admin/beta', async (req, res) => {
  try {
    const user = await getSessionUser(req);
    if (!user || !user.is_admin) return res.status(403).json({ error: 'Admins only.' });
    const members = await pool.query(`SELECT email, beta_joined_at AS since FROM users WHERE beta_member ORDER BY beta_joined_at`);
    const waiting = await pool.query(`SELECT email, beta_waitlisted_at AS since FROM users WHERE beta_waitlisted_at IS NOT NULL AND NOT beta_member ORDER BY beta_waitlisted_at`);
    res.json({ places: BETA.places, until: BETA.until, open: betaOpen(), members: members.rows, waiting: waiting.rows });
  } catch (err) {
    console.error('admin beta error:', err);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/auth/me', async (req, res) => {
  try {
    const user = await getSessionUser(req);
    if (!user) return res.json({ loggedIn: false });
    const active = hasActivePlan(user);
    const pieces = await pool.query(`SELECT COUNT(*)::int AS n FROM pieces WHERE user_id = $1`, [user.id]).catch(() => ({ rows: [{ n: 0 }] }));
    res.json({
      loggedIn: true,
      email: user.email,
      isAdmin: !!user.is_admin,
      communityEmails: user.community_emails !== false,
      artistName: user.artist_name || null,
      journalOk: !!user.journal_ok,
      plan: {
        active,
        status: user.is_admin ? 'admin' : (user.subscription_status || 'inactive'),
        interval: user.subscription_plan || null,
        renewsOn: user.current_period_end,
        cancelling: !!user.plan_cancelling,
        prices: { monthly: PLANS.monthly.amount / 100, yearly: PLANS.yearly.amount / 100 }
      },
      shopPlus: {
        active: hasShopPlus(user),
        paid: shopPlusPaid(user),
        bridge: user.shop_bridge_until ? { from: user.shop_bridge_from, until: user.shop_bridge_until, course: user.shop_bridge_course, on: shopBridgeOn(user) } : null,
        status: user.is_admin ? 'admin' : (user.shop_status || 'inactive'),
        interval: user.shop_plan || null,
        renewsOn: user.shop_period_end,
        cancelling: !!user.shop_cancelling,
        prices: { monthly: SHOP_PLANS.monthly.amount / 100, yearly: SHOP_PLANS.yearly.amount / 100 }
      },
      beta: await betaStatus(user),
      rewards: await rewardsFor(user),
      allowance: allowanceFor(user),
      conversationCredits: user.conversation_credits || 0,
      topup: { price: TOPUP.amount / 100, credits: TOPUP.credits },
      portfolioPieces: pieces.rows[0].n,
      // Kept so the existing lesson pages and the side-shoot gallery keep working.
      ownedTiers: active ? ['beginner', 'intermediate', 'advanced'] : [],
      subscriptionStatus: active ? 'active' : 'inactive'
    });
  } catch (err) {
    console.error('me error:', err);
    res.status(500).json({ error: err.message });
  }
});

// The full, linear order lessons unlock in — used to work out what someone's
// actually earned access to, both here and on each lesson page itself.
const LESSON_SEQUENCE = [
  'lesson1', 'lesson2', 'lesson3', 'lesson4', 'lesson5', 'lesson6',
  'intermediate1', 'intermediate2', 'intermediate3', 'intermediate4', 'intermediate5', 'intermediate6',
  'advanced1', 'advanced2', 'advanced3', 'advanced4', 'advanced5',
  'drawing1', 'drawing2', 'drawing3', 'drawing4', 'drawing5', 'drawing6',
  'watercolour1', 'watercolour2', 'watercolour3', 'watercolour4', 'watercolour5', 'watercolour6',
  'pastel1', 'pastel2', 'pastel3', 'pastel4', 'pastel5', 'pastel6',
  'acrylic1', 'acrylic2', 'acrylic3', 'acrylic4', 'acrylic5', 'acrylic6',
  'oil1', 'oil2', 'oil3', 'oil4', 'oil5', 'oil6'
];

app.get('/api/lessons/progress', async (req, res) => {
  try {
    const user = await getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'Please log in first.' });
    const result = await pool.query(`SELECT lesson_slug FROM lesson_progress WHERE user_id = $1`, [user.id]);
    res.json({ passed: result.rows.map(r => r.lesson_slug) });
  } catch (err) {
    console.error('lessons/progress error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Tell the Dokan shop about a change to someone's Shop plus (0% commission), without holding anything up.
function syncShopRate(userId, customer) {
  (async () => {
    const u = (await pool.query(userId ? `SELECT * FROM users WHERE id = $1` : `SELECT * FROM users WHERE stripe_customer_id = $1`, [userId || customer])).rows[0];
    if (u && shop && shop.syncCommission) await shop.syncCommission(u);
  })().catch(e => console.error('shop commission sync:', e.message));
}
// When a lesson finishes a whole course, an Academy member gets three months of Shop plus, once ever.
// Beta members already have everything, so theirs starts when the beta ends.
async function maybeBridge(user, lesson) {
  if (user.is_admin || user.shop_bridge_until || shopPlusPaid(user) || !hasActivePlan(user)) return null;
  const course = COURSES.find(c => c.lessons.includes(lesson));
  if (!course) return null;
  const passed = (await pool.query(`SELECT lesson_slug FROM lesson_progress WHERE user_id = $1`, [user.id])).rows.map(r => r.lesson_slug);
  if (!course.lessons.every(l => passed.includes(l))) return null;
  const from = user.beta_member && betaOpen() ? new Date(Date.parse(BETA.until + 'T23:59:59Z')) : new Date();
  const until = new Date(from); until.setMonth(until.getMonth() + BRIDGE_MONTHS);
  const r = await pool.query(`UPDATE users SET shop_bridge_from = $2, shop_bridge_until = $3, shop_bridge_course = $4 WHERE id = $1 AND shop_bridge_until IS NULL RETURNING id`, [user.id, from, until, course.name]);
  if (!r.rows[0]) return null;
  syncShopRate(user.id);
  const when = (d) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' });
  const starts = from > new Date() ? ` It starts when the free beta ends, on ${when(from)}, and runs to ${when(until)}.` : ` It runs until ${when(until)}.`;
  sendEmail(user.email, 'You finished the course: three months of Shop plus, on us', `<div style="font-family:Arial,sans-serif;max-width:560px;color:#14181F;line-height:1.5"><h1 style="font-family:Georgia,serif;font-weight:normal;color:#1B2740">Well done</h1><p>You\u2019ve finished <b>${course.name}</b>. As a thank-you, you have <b>three months of Shop plus</b> free: your own shop on the UAH website with no commission (just the card fee, at cost), the hotel collection, and selling from your gallery walls.${starts}</p><p>Nothing to cancel: when it ends, it simply stops, unless you choose to carry on at \u00a32.50 a month.</p><p><a href="${SITE_URL}/app/?area=shop#/account" style="background:#1B2740;color:#fff;text-decoration:none;padding:12px 20px;border-radius:24px;display:inline-block">See Shop plus</a></p><p style="font-size:13px;color:#4E473E">Ulverston Art House, 2\u20134 Brogden Street, Ulverston LA12 7AH</p></div>`).catch(() => {});
  return { course: course.name, from: from.toISOString(), until: until.toISOString() };
}
app.post('/api/lessons/mark-passed', async (req, res) => {
  try {
    const user = await getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'Please log in first.' });
    const { lesson } = req.body;
    if (!LESSON_SEQUENCE.includes(lesson)) return res.status(400).json({ error: 'Unknown lesson.' });
    await pool.query(
      `INSERT INTO lesson_progress (user_id, lesson_slug) VALUES ($1, $2) ON CONFLICT (user_id, lesson_slug) DO NOTHING`,
      [user.id, lesson]
    );
    const bridge = await maybeBridge(user, lesson).catch((e) => { console.error('shop bridge:', e); return null; });
    res.json({ ok: true, bridge });
  } catch (err) {
    console.error('lessons/mark-passed error:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/gallery/submit', async (req, res) => {
  try {
    const user = await getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'Please log in first.' });
    const { lesson, image, mediaType, displayName } = req.body;
    if (!LESSON_SEQUENCE.includes(lesson)) return res.status(400).json({ error: 'Unknown lesson.' });
    if (!image || !mediaType) return res.status(400).json({ error: 'Missing image.' });
    if (!displayName || !displayName.trim()) return res.status(400).json({ error: 'Please add a name to show alongside your piece.' });

    await pool.query(
      `INSERT INTO gallery_submissions (user_id, lesson_slug, display_name, image_base64, media_type) VALUES ($1, $2, $3, $4, $5)`,
      [user.id, lesson, displayName.trim().slice(0, 60), image, mediaType]
    );
    res.json({ ok: true });
  } catch (err) {
    console.error('gallery/submit error:', err);
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/gallery', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT lesson_slug, display_name, image_base64, media_type, created_at FROM gallery_submissions ORDER BY created_at DESC LIMIT 60`
    );
    const pieces = result.rows.map(row => ({
      lessonTitle: LESSONS[row.lesson_slug] ? LESSONS[row.lesson_slug].title : row.lesson_slug,
      displayName: row.display_name,
      image: row.image_base64,
      mediaType: row.media_type,
      createdAt: row.created_at
    }));
    res.json({ pieces });
  } catch (err) {
    console.error('gallery error:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/auth/logout', async (req, res) => {
  try {
    const sessionToken = getCookie(req, 'uah_session');
    if (sessionToken) {
      await pool.query(`DELETE FROM sessions WHERE session_token = $1`, [sessionToken]);
    }
    clearSessionCookie(res);
    res.json({ ok: true });
  } catch (err) {
    console.error('logout error:', err);
    res.status(500).json({ error: err.message });
  }
});

const REWARD_NOTIFY_EMAIL = process.env.REWARD_NOTIFY_EMAIL || 'david@ulverstonarthouse.co.uk';

app.post('/api/claim-reward', async (req, res) => {
  try {
    const user = await getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'Please log in first.' });

    if (!user.is_admin) {
      const done = await pool.query(`SELECT 1 FROM lesson_progress WHERE user_id = $1 AND lesson_slug = 'lesson6'`, [user.id]);
      if (!done.rows.length) return res.status(403).json({ error: 'The greetings card is for students who have completed the Beginner tier.' });
    }
    const { image, mediaType, recipientName, address, postcode, message } = req.body;
    if (!image || !mediaType) return res.status(400).json({ error: 'Missing image.' });
    if (!recipientName || !address || !postcode) return res.status(400).json({ error: 'Please fill in who the card should go to and their address.' });
    if (!RESEND_API_KEY) throw new Error('Server has no RESEND_API_KEY set yet.');

    const ext = mediaType === 'image/png' ? 'png' : 'jpg';

    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${RESEND_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: 'UAH Academy <academy@mail.ulverstonarthouse.co.uk>',
        to: [REWARD_NOTIFY_EMAIL],
        subject: `Greetings card reward claim — ${user.email}`,
        html: `<p>A student has just completed Beginner tier and claimed their free greetings card reward.</p>
<p><b>Student email:</b> ${escapeHtml(user.email)}</p>
<p><b>Send the card to:</b><br>${escapeHtml(recipientName)}<br>${escapeHtml(address).replace(/\n/g, '<br>')}<br>${escapeHtml(postcode)}</p>
<p><b>Message to write inside:</b><br>${message ? escapeHtml(message).replace(/\n/g, '<br>') : '(none provided)'}</p>
<p>Their finished piece is attached.</p>`,
        attachments: [{ content: image, filename: `finished-piece.${ext}` }]
      })
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Resend API error (${response.status}): ${errText}`);
    }

    res.json({ ok: true });
  } catch (err) {
    console.error('claim-reward error:', err);
    res.status(500).json({ error: err.message });
  }
});

// One-time admin bootstrap. This never becomes a standing back door: it checks whether
// an admin already exists on every call, and refuses outright once one does — so it's
// safe to leave deployed rather than needing to be found and removed later.
// Facts the FAQ assistant is allowed to state as true. Kept separate from the system
// prompt itself so future pages (the Wynander exhibition site, say) can reuse the same
// assistant with their own facts injected, rather than needing a rebuild.
const ACADEMY_FACTS = `
- UAH Academy is online art tuition run by Ulverston Art House, a real gallery and framing studio at 2-4 Brogden Street, Ulverston, Cumbria.
- It's aimed mainly at people who want to improve for their own enjoyment. Exhibiting is available at the top level, but it's always optional, never a requirement.
- ${betaOpen() ? `The Academy is currently in a free beta: the first ${BETA.places} people to join get everything free until ${BETA.until} (31 March 2027), and there is nothing to pay for during the beta. People join the beta in the UAH Academy app (academy.ulverstonarthouse.co.uk/app) by tapping "Join the free beta"; once the places are taken there is a waiting list. After the beta there are two separate subscriptions, each £2.50 a month or £25 a year: the Academy (for learning) and Shop plus (for selling). Beta members will be offered their first year of the Academy for £${BETA.founderYearly} as a thank-you.` : `There are two separate subscriptions, each £2.50 a month (cancel any time) or £25 a year (two months free): the Academy, for learning, and Shop plus, for selling. People can have either or both; there is no bundle discount. Both are joined by signing in at academy.ulverstonarthouse.co.uk.`} The Academy includes every lesson, every side-shoot, 10 tutor conversations every month, and a personal portfolio. Shop plus includes sending priced work to your own shop on the UAH website with 0% commission (the artist only pays the card payment fee, at cost), the pricing guide, the hotel collection, selling from a public gallery, the Art Expert, and 10 conversations a month of its own. Both include the community and the member framing discount.
- ${betaOpen() ? 'During the beta every side-shoot is free for beta members, with no card needed. Visitors who haven\'t joined can also try one side-shoot without an account.' : 'The first side-shoot is free, with real feedback, no account and no card needed.'} Side-shoots are short themed pieces in groups called Texture, General and Memory Lane.
- Medium courses, six lessons each: the Drawing course (graphite pencil: marks and pressure, measuring and proportion, light into tone, texture, quick sketching, and a finished A3 drawing) is open now, with no prerequisite, included in the plan. The Watercolour course (water and pigment, washes, hard and soft edges, light to dark, mixing colour, and a finished painting) is also open, with no prerequisite. The Pastel course (soft pastel: the stick and the tooth, coloured grounds, layering light over dark, blend or break, colour without mixing, and a finished pastel on sanded paper) is open too, and so is the Acrylic course (mixing and keeping paint wet, blocking in, light over dark, soft edges fast, thick and thin, and a finished painting on canvas). And the Oil course is open (getting to know oil, the tonal underpainting, block in and build, wet into wet, edges and glazing, and a finished painting), written to be solvent-free. All five medium courses are now open. Finishing any of these courses counts as a finished course for the framing discount. Watercolour kit: a student pan set of about 12 colours (or 7 tubes: lemon yellow, yellow ochre, a warm red, a rose, ultramarine, a cool blue and burnt sienna), a size 8 or 10 round brush, a size 4 round, a 2.5 cm flat or mop, an A4 300 gsm watercolour pad, one sheet of 100% cotton paper for the final painting, a board and masking tape, a white palette, two water jars; roughly £35 to £60. Pastel kit: a set of about 24 to 36 soft pastel half sticks (with darks, greys and earth colours), a few pastel pencils, an A4 pad of tinted pastel paper such as Canson Mi-Teintes, one sheet of sanded pastel paper for lesson 6, a board, tape, glassine, a kneadable eraser and cotton buds; roughly £30 to £60. Pastel dust shouldn't be breathed in: work upright, tap dust off rather than blowing, wipe up with a damp cloth, use fixative only outdoors, and wash hands after. Acrylic kit: six tubes (titanium white, lemon yellow, a warm red, a rose or magenta, ultramarine, burnt sienna) plus a large white, synthetic flat brushes of about 2.5 cm and 1 cm and a size 4 round, a palette knife, a stay-wet palette (or a plate with damp kitchen roll under baking paper), an A4 canvas pad or acrylic paper, one canvas or canvas board of about 30 x 40 cm, water jars, a spray bottle and kitchen roll; roughly £40 to £70. Slow-drying medium, glazing medium and texture paste are optional. Keep brushes wet while working and wash them with soap before the paint dries. Oil kit: titanium white (large), lemon yellow, yellow ochre, a warm red, a rose, ultramarine and burnt sienna (water-mixable oils are fine), bristle flats or filberts around sizes 4, 8 and 12 and a small round, a palette knife, a palette, linseed oil or a solvent-free medium, oil painting paper or canvas boards, one canvas or board of about 30 x 40 cm, vegetable oil, soap and rags for cleaning; roughly £50 to £90. No turps or white spirit is needed. Oily rags can heat up and, rarely, catch fire as they dry: lay them flat outside, or keep them in a sealed tin or a jar of water, before throwing away. Drawing kit: HB, 2B, 4B and 6B pencils, a putty eraser, a sharpener, an A4 cartridge pad, one A3 sheet of good drawing paper and a small sketchbook, roughly £20 to £30. The pathway lessons work in any medium the student enjoys. The Academy pathway runs Beginner, then Intermediate, then Advanced, in order: each level opens once the one before it is finished. Beginner and Intermediate have six lessons each; Advanced has five and its content is still being refined.
- Lessons are self-paced. The Beginner tier needs no experience: Lesson 1 is drawing one everyday object (an egg, apple or mug) using light and shadow.
- A tutor conversation is one upload of the student's work plus the follow-up that comes with it (asking for more detail, or uploading a revised version). The plan includes 10 a month, refreshing on the 1st; unused ones don't carry over. ${betaOpen() ? 'During the beta, top-ups are not available.' : 'Members can top up 10 more for £2 in the app.'}
- Every student has a portfolio that keeps their finished pieces, including how each piece developed. Their work is always theirs: they can download all of it at any time, and if they stop paying it stays viewable and downloadable. They can also delete their account and everything in it.
- Feedback is AI-assisted: the AI looks at the student's actual photo each time and gives critique tuned to the stage of the course. The founder is personally involved at real milestones, not every submission.
- Members get a discount on framing their own artwork at Ulverston Art House, with no limit: 10% as a member (including free beta members), rising by whichever route suits them: 15% after finishing one course, making a first sale through UAH, or having a piece included in the hotel collection; 20% after finishing two courses, selling £500 in total through UAH (shop, gallery and hotels together), or having a piece placed with a hotel. A level once reached is kept while they're a member. The app's Account screen shows their level and next steps. They show the member code from the app's Account screen at the shop.
- Completing the Beginner tier earns a free greetings card of the student's own work, posted by UAH.
- Optional extras for finished work, all including UK postage: the work printed on a mug for £16, a pack of 10 greetings cards for £17.95, or a framed print for £47.95, framed at Ulverston Art House.
- The UAH Card Studio (card-studio.html) lets anyone design their own card for any occasion (birthday, thank you, wedding and love, new baby, congratulations, sympathy, get well, Christmas, or any occasion) in the browser, with no account, portrait or landscape: choose a layout, add their own painting or a photo, greetings, decorations and an inside message, see a live preview, and ask the tutor for advice as they go. The finished card can be ordered as a pack of 10 A5 folded cards with envelopes for £17.95 including UK postage (UK delivery only). Orders are open all year; UAH prints them in the Ulverston studio and posts them. There is also a free "Design a Christmas card" side-shoot for getting feedback on a painting before taking it into the studio; it doesn't use up the one free side-shoot.
- Art materials: students can use whatever they have. Each course links to matching kits from UAH's partner Artway, and UAH may earn a small commission on kits bought through those links.
- Students keep full copyright of everything they make. Showing work in the community gallery is optional.
- The Academy leads toward a planned exhibition series called "The Shape of Things to Come", where Advanced students whose work stands out can be selected to show and sell work in a real venue (always their choice; it is not guaranteed to everyone who finishes). The venue isn't finalised yet; UAH is in conversation with venues in Lancaster, Carlisle and at Rheged.
- Separately, UAH runs a multi-vendor marketplace on the main UAH website where artists can sell their work. Commission is 7%, or 0% with Shop plus (just the card payment fee, at cost). Hotel sales have their own terms, explained when an artist joins the hotel collection. From time to time UAH may run a short promotion, such as a week of 0% commission; only mention one if asked, and say to watch the app for them. Members give their member code when they register as a seller. The app has a "Pricing your work" guide (in Studio, and "Price it" on any piece): three career stages (Starting out, Emerging, Established), guide prices by medium for an unframed piece of roughly A3, and a calculator using width x height in cm x a rate per square cm for the stage x a medium factor, plus materials and framing. After working out a price, an artist can save their own asking price for the original and a "prints from" price on a piece, plus an optional link to its listing on the UAH web shop; these show with the piece in the community, with a "Buy on the UAH shop" button when a link is set. A "Sell now" button goes to the UAH web shop seller sign-in. The Art Expert (in the Studio tab, or "Ask the Art Expert" on any portfolio piece) gives honest, experienced feedback on a member's own work at any stage, not tied to a course or level: the artist says what stage it's at and what they'd like looked at, gets a reading of how it reads, what's working and what to change first, can ask follow-up questions, and can show it a newer photo to hear what has moved on. A new look uses one of the ten monthly tutor conversations; questions and comparisons on the same piece within a day are included. Each portfolio piece has "Details for buyers": its colours (measured from the photo), shape, and tags for subject, style, mood and the kinds of space it suits, suggested by AI from the photo and editable by the artist; these describe the piece on the UAH shop. Artists can also offer a piece, as an original and/or as prints, to the UAH hospitality catalogue: a curated collection, separate from the web shop, that UAH draws on to put art together for hotels, restaurants and businesses. UAH decides what is included, and contacts the artist to agree the details before anything is sold. The hotel page offers a private consultation with UAH's curator, an AI trained on the collection: the hotel describes its building in its own words (and can add room photos, which stay on their device), the curator asks a few questions and proposes a collection for their spaces, with commissions where nothing fits; a member of the UAH team reviews every proposal before anything is agreed. There is also a space planner for setting out each room by hand. Hotels can curate and hang it themselves, with everything delivered framed from the gallery and no consultancy fees, or have UAH do it all. Included pieces can be shown, without prices, on UAH's public page for hotels (academy.ulverstonarthouse.co.uk/hospitality), with the artist's name, tier and the piece's description; UAH can hide any piece from that page. An original has one price everywhere (the artist's own price, the same as on the web shop); if it sells through the catalogue UAH's commission is 25% of that price for members and 35% for others, and framing, hanging and curation are charged to the client separately. Prints for hotels are priced per print by the artist. If an original sells in one place it comes off the other; Artists in the catalogue are in one of three tiers for hotels: First Walls (no hotel placement yet), New Light (at least one placement; moved up automatically) and Landmark (10 points with at least one placement, confirmed by UAH). Points: 3 per hotel or business placement, 3 per completed commission for one, and 1 per £500 of sales through UAH, added up over a career; nobody moves down a tier. artists can also say they are open to commissions. Once an original has a price, the artist can tap "Send to the UAH shop" on the piece, give its size in cm, whether it's framed and a few words for buyers; UAH approves it in the app and it goes live in the artist's own store on the UAH shop (their shop account must use the same email as the app). Changing the price in the app changes it on the shop; when it sells it shows as sold in the community. It also prices giclée prints: open editions (print cost x about 3-4 when starting out, 4-6 emerging, 6-8 established) and limited editions (the open edition price x about 4 for a run of 10, 2.5 for 25, 2 for 50, 1.5 for 100). UAH giclée printing on smooth matte paper starts at £8 for A4, up to £58 for A0, with 20% off for members. It is a guide only, a starting point rather than a valuation.
- For working artists who don't need lessons, Shop plus is the subscription for them. It also gives the framing discount (it rises through sales or hotel placements as well as courses, so working artists don't need the courses; UAH can also make someone a featured artist at the top 20% level), 20% off giclée fine art printing of their own work (A4 to A0), the chance of being shown on the screens in the Ulverston gallery and in the weekly Gallery pick, and consideration for the planned exhibition series. UAH is inviting a small group of founding artists to be the first in the community. The community (in the app) shows work members have shared, with reactions (I'd hang this, Love the colour, This really moved me, I'd buy this) and a Gallery pick chosen by UAH; founding artists post first, then it opens to every member. An artist can also switch on "Invite comments and critique" for a piece they've shared; then other members can write what they think. Comments only appear where the artist has invited them, the artist can delete any comment on their own work, and anyone can report a comment to UAH.
`.trim();

const FAQ_SYSTEM_PROMPT = `You are answering questions on the UAH Academy website from people considering whether to enrol. Your tone matters as much as your accuracy — you should sound exactly like the same warm, plain-spoken, honest voice the course itself uses when giving feedback on someone's art: no corporate chatbot phrasing, no forced enthusiasm, no filler.

Facts you can state as true:
${ACADEMY_FACTS}

Rules:
- Never invent or guess at anything not in the facts above — no made-up dates, no invented policies, no guessed prices. If you don't know something, say so plainly and offer to have the founder follow up directly. This is not a failure — admitting you don't know something is exactly the same honesty the course itself is built on, and should be said with the same warmth, not as an apology.
- If asked whether you're AI, say yes, plainly and without hedging. That's not something to talk around here — the whole point of this chat is to demonstrate what the AI feedback in the course is actually like: honest and genuinely useful, not evasive.
- Keep answers short — a few sentences, not an essay. This is a conversation, not a brochure.
- If someone seems ready to start or asks how to join, point them to ${betaOpen() ? 'the free beta in the app' : 'the free side-shoot or to the app'} (academy.ulverstonarthouse.co.uk/app), rather than trying to close the sale yourself.
- If a question is genuinely outside what you know (legal, highly specific personal circumstances, anything not covered above), say so honestly and suggest the founder can help directly — offer to take their email so the founder can follow up, but never fabricate a promise about response time.`;

app.post('/api/faq-chat', async (req, res) => {
  try {
    const { messages } = req.body;
    if (!Array.isArray(messages) || messages.length === 0) {
      return res.status(400).json({ error: 'No message history provided.' });
    }
    if (!process.env.ANTHROPIC_API_KEY) {
      return res.status(500).json({ error: 'Server has no ANTHROPIC_API_KEY set.' });
    }

    const response = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-6',
        max_tokens: 400,
        system: FAQ_SYSTEM_PROMPT,
        messages: messages
      })
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Anthropic API error (${response.status}): ${errText}`);
    }
    const data = await response.json();
    const textBlock = data.content.find(b => b.type === 'text');
    if (!textBlock) throw new Error('No response text received.');

    res.json({ reply: textBlock.text });
  } catch (err) {
    console.error('faq-chat error:', err);
    res.status(500).json({ error: err.message });
  }
});

const bootstrapTries = new Map();
app.post('/api/admin/bootstrap', async (req, res) => {
  try {
    const { secret, email } = req.body || {};
    if (!process.env.ADMIN_BOOTSTRAP_SECRET) {
      return res.status(500).json({ error: 'Server has no ADMIN_BOOTSTRAP_SECRET set — add one in Render\'s Environment settings first.' });
    }
    // A few tries an hour per address, so the secret can't be guessed by brute force.
    const ip = String(req.ip || ''), tries = (bootstrapTries.get(ip) || []).filter(t => Date.now() - t < 3600e3);
    if (tries.length >= 10) return res.status(429).json({ error: 'Too many tries. Please wait an hour.' });
    const given = Buffer.from(String(secret || '')), real = Buffer.from(process.env.ADMIN_BOOTSTRAP_SECRET);
    if (given.length !== real.length || !crypto.timingSafeEqual(given, real)) {
      tries.push(Date.now()); bootstrapTries.set(ip, tries);
      return res.status(403).json({ error: 'That secret doesn\'t match what\'s set on the server.' });
    }
    const existingAdmin = await pool.query('SELECT email FROM users WHERE is_admin = TRUE ORDER BY id');
    if (existingAdmin.rows.length > 0) {
      // The right secret proves this is UAH, so say which account it is.
      return res.status(409).json({ error: 'An admin account already exists, so this can\'t make another.', adminEmails: existingAdmin.rows.map(r => r.email) });
    }
    if (!email) {
      return res.status(400).json({ error: 'Enter the email you log into the Academy with.' });
    }
    const result = await pool.query('UPDATE users SET is_admin = TRUE WHERE email = $1 RETURNING email', [email]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'No account found with that email. Log in at login.html at least once first, then try again.' });
    }
    res.json({ success: true, email: result.rows[0].email });
  } catch (err) {
    console.error('admin bootstrap error:', err);
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/create-checkout-session', async (req, res) => {
  try {
    const user = await getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'Please log in first.' });
    const key = req.body && req.body.product;
    let sessionParams;

    if (betaOpen() && (key === 'plan:monthly' || key === 'plan:yearly' || key === 'shop:monthly' || key === 'shop:yearly' || key === 'topup:10')) {
      return res.status(400).json({ error: "There's nothing to pay for during the free beta. Join the beta from the app instead." });
    }
    if (key === 'plan:monthly' || key === 'plan:yearly') {
      if (hasActivePlan(user)) return res.status(400).json({ error: 'You already have the Academy plan. You can change it from your account page.' });
      const plan = PLANS[key.slice(5)];
      sessionParams = {
        mode: 'subscription',
        line_items: [{
          price_data: { currency: 'gbp', unit_amount: plan.amount, recurring: { interval: plan.interval }, product_data: { name: plan.name } },
          quantity: 1
        }],
        subscription_data: { metadata: { userId: String(user.id), product: 'academy' } },
        metadata: { kind: 'plan' }
      };
    } else if (key === 'shop:monthly' || key === 'shop:yearly') {
      if (shopPlusPaid(user) || (user.beta_member && betaOpen())) return res.status(400).json({ error: 'You already have Shop plus. You can change it from your account page.' });
      const plan = SHOP_PLANS[key.slice(5)];
      sessionParams = {
        mode: 'subscription',
        line_items: [{
          price_data: { currency: 'gbp', unit_amount: plan.amount, recurring: { interval: plan.interval }, product_data: { name: plan.name } },
          quantity: 1
        }],
        subscription_data: { metadata: { userId: String(user.id), product: 'shopplus' } },
        metadata: { kind: 'plan', product: 'shopplus' }
      };
    } else if (key === 'topup:10') {
      if (!hasAnyPlan(user)) return res.status(400).json({ error: 'Top-ups are for members of the Academy or Shop plus.' });
      sessionParams = {
        mode: 'payment',
        line_items: [{ price_data: { currency: 'gbp', unit_amount: TOPUP.amount, product_data: { name: TOPUP.name } }, quantity: 1 }],
        metadata: { kind: 'topup' }
      };
      if (!user.stripe_customer_id) sessionParams.customer_creation = 'always';
    } else {
      return res.status(400).json({ error: 'That item is not available.' });
    }

    const back = req.body.from === 'app' ? `${SITE_URL}/app/#/account?checkout=` : `${SITE_URL}/account.html?checkout=`;
    sessionParams.success_url = back + 'success';
    sessionParams.cancel_url = back + 'cancelled';
    sessionParams.client_reference_id = String(user.id);
    if (user.stripe_customer_id) sessionParams.customer = user.stripe_customer_id;
    else sessionParams.customer_email = user.email;

    const checkoutSession = await stripeClient.checkout.sessions.create(sessionParams);
    res.json({ url: checkoutSession.url });
  } catch (err) {
    console.error('create-checkout-session error:', err);
    res.status(500).json({ error: 'Could not open checkout. Please try again.' });
  }
});

// Stripe's own page for changing card, switching monthly/yearly, or cancelling.
app.post('/api/billing-portal', async (req, res) => {
  try {
    const user = await getSessionUser(req);
    if (!user) return res.status(401).json({ error: 'Please log in first.' });
    if (!user.stripe_customer_id) return res.status(400).json({ error: "There's no plan on this account yet." });
    const portal = await stripeClient.billingPortal.sessions.create({ customer: user.stripe_customer_id, return_url: req.body && req.body.from === 'app' ? `${SITE_URL}/app/#/account` : `${SITE_URL}/account.html` });
    res.json({ url: portal.url });
  } catch (err) {
    console.error('billing-portal error:', err);
    res.status(500).json({ error: 'Could not open your billing page. Please try again.' });
  }
});

app.get('/api/db-check', async (req, res) => {
  try {
    const result = await pool.query('SELECT NOW() as time, (SELECT COUNT(*) FROM users) as user_count');
    res.json({ ok: true, time: result.rows[0].time, user_count: result.rows[0].user_count });
  } catch (err) {
    res.status(500).json({ ok: false, error: err.message });
  }
});

const storage = createStorage();
if (!storage) console.warn('No picture storage set (R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY): portfolios will report they are not ready.');
const portfolio = registerPortfolio(app, { pool, express, getSessionUser, hasActivePlan: hasAnyPlan, storage, stripeClient, clearSessionCookie });
// A short email to UAH, for things that need a person to look (community reports).
async function notifyAdmin(subject, html) {
  if (!RESEND_API_KEY) { console.error('notifyAdmin: no RESEND_API_KEY set. ' + subject); return; }
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: 'UAH Academy <academy@mail.ulverstonarthouse.co.uk>', to: [REWARD_NOTIFY_EMAIL], subject, html })
  });
  if (!r.ok) throw new Error('Resend ' + r.status);
}
// A short email to one member (shop approvals).
const GALLERY_FROM = 'UAH Celebration galleries <galleries@mail.ulverstonarthouse.co.uk>';
async function sendEmail(to, subject, html, opts) {
  if (!RESEND_API_KEY) { console.error('sendEmail: no RESEND_API_KEY set. ' + subject); return; }
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { 'Authorization': `Bearer ${RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(Object.assign({ from: (opts && opts.from) || 'UAH Academy <academy@mail.ulverstonarthouse.co.uk>', to: [to], subject, html }, opts && opts.replyTo ? { reply_to: opts.replyTo } : {}))
  });
  if (!r.ok) throw new Error('Resend ' + r.status);
}
const catalogue = registerCatalogue(app, { pool, getSessionUser, storage, callClaudeMessages, notifyAdmin, sendEmail, hasActivePlan: hasShopPlus });
const ripple = registerRipple(app, { pool, getSessionUser, notifyAdmin, sendEmail, siteUrl: SITE_URL });
const printFiles = registerPrintFiles(app, { pool, express, getSessionUser, storage, notifyAdmin, sendEmail, siteUrl: SITE_URL });
const shop = registerShop(app, { pool, getSessionUser, notifyAdmin, sendEmail, siteUrl: SITE_URL, storage, catalogue, ripple, hasShopPlus });
catalogue.setShop(shop);
const hospitality = registerHospitality(app, { pool, getSessionUser, notifyAdmin, sendEmail, catalogue, storage, siteUrl: SITE_URL, callClaudeMessages });
const hotelOrders = registerHotelOrders(app, { pool, getSessionUser, notifyAdmin, sendEmail, siteUrl: SITE_URL, hospitality });
const expert = registerExpert(app, { pool, getSessionUser, hasActivePlan: hasAnyPlan, storage, startConversation, continueConversation, refundConversation,
  outOfConversations, callClaude, callClaudeMessages, allowanceFor, betaOpen, academyFacts: ACADEMY_FACTS });
const community = registerCommunity(app, { pool, getSessionUser, hasActivePlan: hasAnyPlan, planStatuses: PLAN_ACTIVE_STATUSES, betaOpen, notifyAdmin, shop, ripple });
registerSky(app);
const postcards = registerPostcards(app, { pool, express, getSessionUser, storage, stripeClient, sendEmail, notifyAdmin, siteUrl: SITE_URL });
const celebrations = registerCelebrations(app, { pool, express, getSessionUser, storage, stripeClient, sendEmail: (to, subject, html, o) => sendEmail(to, subject, html, Object.assign({ from: GALLERY_FROM }, o || {})), notifyAdmin, siteUrl: SITE_URL, galleriesUrl: GALLERIES_URL, isGalleriesHost, hasActivePlan: hasShopPlus });
const previewInvites = registerPreviewInvites(app, { pool, express, getSessionUser, sendEmail, siteUrl: SITE_URL });
registerPrivateRooms(app, { express, previewViewer: (req) => previewInvites.previewViewer(req) });
const journal = registerJournal(app, { pool, getSessionUser, storage, callClaudeMessages, sendEmail, notifyAdmin, siteUrl: SITE_URL, regions: regionsLib });

const PORT = process.env.PORT || 3000;
initSchema().then(() => {
  app.listen(PORT, () => console.log(`UAH Academy prototype running on port ${PORT}`));
});
