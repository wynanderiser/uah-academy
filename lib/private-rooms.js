// Private rooms in the exhibition preview: a door that opens with a simple code, onto a room made
// for one person (Suki's calendar, a birthday, a wedding). Only UAH's admin account and invited
// guests can see the door; the room's contents and pictures come only after the right code.
// Each room lives in lib/exhibitions/<id>/ as room.json plus its images (<key>-w.webp, <key>-l.webp).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DIR = path.join(__dirname, 'exhibitions');
const SECRET = crypto.randomBytes(32);   // picture links last until the server restarts

function loadRooms() {
  const rooms = {};
  let ids = [];
  try { ids = fs.readdirSync(DIR); } catch (e) { return rooms; }
  ids.forEach((id) => {
    if (!/^[a-z0-9-]{1,40}$/.test(id)) return;
    try { rooms[id] = JSON.parse(fs.readFileSync(path.join(DIR, id, 'room.json'), 'utf8')); } catch (e) {}
  });
  return rooms;
}
const sign = (id) => crypto.createHmac('sha256', SECRET).update('room:' + id).digest('hex').slice(0, 32);
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };

function registerPrivateRooms(app, { express, previewViewer }) {
  const tries = new Map();   // a few wrong codes are fine; hundreds are not
  const allowTry = (key) => {
    const now = Date.now(), t = tries.get(key) || { n: 0, at: now };
    if (now - t.at > 10 * 60 * 1000) { t.n = 0; t.at = now; }
    t.n++; tries.set(key, t);
    if (tries.size > 5000) tries.clear();
    return t.n <= 20;
  };

  app.get('/api/exhibition-preview/private-rooms', async (req, res) => {
    if (!(await previewViewer(req))) return res.status(404).json({ error: 'Not found' });
    const rooms = loadRooms();
    res.setHeader('Cache-Control', 'no-store');
    res.json({ rooms: Object.keys(rooms).map((id) => ({ id, door: rooms[id].door || 'A private room', for: rooms[id].for || '' })) });
  });

  app.post('/api/exhibition-preview/private-rooms/:id/open', express.json({ limit: '2kb' }), async (req, res) => {
    if (!(await previewViewer(req))) return res.status(404).json({ error: 'Not found' });
    const id = String(req.params.id), room = loadRooms()[id];
    if (!room) return res.status(404).json({ error: 'Not found' });
    const who = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim() + '|' + id;
    if (!allowTry(who)) return res.status(429).json({ error: 'Too many tries. Please wait a few minutes.' });
    const code = String((req.body && req.body.code) || '').replace(/\D/g, '').slice(0, 12);
    if (!room.code || !same(code, String(room.code))) return res.status(403).json({ error: 'That isn\u2019t the code.' });
    const k = sign(id), base = '/api/exhibition-preview/private-rooms/' + encodeURIComponent(id) + '/img/';
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      id, title: room.title, subtitle: room.subtitle, dedication: room.dedication, artist: room.artist, for: room.for,
      rooms: (room.rooms || []).map((x) => ({ name: x.name })), cover: room.cover || null,
      pieces: (room.pieces || []).map((p) => ({ key: p.key, title: p.title, month: p.month, room: p.room || null, w: p.w, h: p.h,
        img: base + p.key + '-w.webp?k=' + k, big: base + p.key + '-l.webp?k=' + k })),
    });
  });

  app.get('/api/exhibition-preview/private-rooms/:id/img/:file', async (req, res) => {
    if (!(await previewViewer(req))) return res.status(404).end();
    const id = String(req.params.id), file = String(req.params.file);
    if (!/^[a-z0-9-]{1,40}$/.test(id) || !/^[a-z0-9-]{1,40}-(w|l)\.webp$/.test(file) || !same(req.query.k || '', sign(id))) return res.status(404).end();
    const p = path.join(DIR, id, file);
    if (!fs.existsSync(p)) return res.status(404).end();
    res.setHeader('Content-Type', 'image/webp');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    fs.createReadStream(p).pipe(res);
  });
}

module.exports = { registerPrivateRooms };
