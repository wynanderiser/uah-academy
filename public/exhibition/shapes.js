// Celebration gallery shapes, shared by the app (ordering and editing), the server (checking orders)
// and the gallery itself (its blueprint map). A shape is a set of rooms (polygons, in metres, listed in
// the order they are walked), doors on the shared walls, and plinths for doorway features.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.UAHShapes = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const rect = (x, z, w, d) => [[x, z], [x + w, z], [x + w, z + d], [x, z + d]];
  const ngon = (cx, cz, R, n, rot) => Array.from({ length: n }, (_, i) => { const a = (rot || 0) + i * 2 * Math.PI / n; return [cx + R * Math.cos(a), cz + R * Math.sin(a)]; });
  const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const S3 = Math.sqrt(3);

  // Levels: what is paid for. Prices in pence.
  const LEVELS = {
    three: { rooms: 3, name: 'Three Rooms', pence: 500, months: 12 },
    four: { rooms: 4, name: 'Four Rooms', pence: 1200, months: 24 },
    five: { rooms: 5, name: 'Five Rooms', pence: 1200, months: 24 }
  };
  const PER_ROOM = 5;

  function classic(n) {
    if (n === 3) return { rooms: [rect(0, 0, 6, 5), rect(6, 0, 6, 5), rect(12, 0, 6, 5)], doors: [[3, 5], [6, 2.5], [12, 2.5]], plinths: [[11.1, 3.9]] };
    if (n === 4) return { rooms: [rect(0, 0, 6, 5), rect(6, 0, 6, 5), rect(6, 5, 6, 5), rect(0, 5, 6, 5)], doors: [[3, 0], [6, 2.5], [9, 5], [6, 7.5], [3, 10]], plinths: [[5.1, 1.4], [10.6, 5.9], [6.9, 8.6]] };
    return { rooms: [rect(0, 9, 15, 4), rect(0, 0, 8, 9), rect(8, 0, 7, 4.5), rect(8, 4.5, 7, 4.5), rect(15, 9, 5, 4)], doors: [[7.5, 13], [4, 9], [8, 2.2], [11.5, 4.5], [11.5, 9], [15, 11]], plinths: [[2.6, 3], [5.4, 3], [4, 5.8]] };
  }
  function honeycomb(n) {
    const R = 3.2, at = (q, r) => [1.5 * R * q, S3 * R * (r + q / 2)];
    const ring = [[1, -1], [1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1]].slice(0, n - 1).map(([q, r]) => at(q, r)), heart = at(0, 0);
    const cs = ring.concat([heart]);
    const doors = [[ring[0][0], ring[0][1] - S3 / 2 * R]];
    for (let i = 0; i < cs.length - 1; i++) doors.push(mid(cs[i], cs[i + 1]));
    return { rooms: cs.map(c => ngon(c[0], c[1], R, 6, 0)), doors, plinths: [heart] };
  }
  function path(n) {
    const R = 3.2, at = (q, r) => [1.5 * R * q, S3 * R * (r + q / 2)];
    const cs = [[0, 0], [1, 0], [2, -1], [3, -1], [4, -2], [5, -2], [6, -3]].slice(0, n).map(([q, r]) => at(q, r));
    const doors = [[cs[0][0] + S3 / 2 * R * Math.cos(5 * Math.PI / 6), cs[0][1] + S3 / 2 * R * Math.sin(5 * Math.PI / 6)]];
    for (let i = 0; i < cs.length - 1; i++) doors.push(mid(cs[i], cs[i + 1]));
    return { rooms: cs.map(c => ngon(c[0], c[1], R, 6, 0)), doors, plinths: [] };
  }
  function octagons(n) {
    const Ro = 3.1, apo = Ro * Math.cos(Math.PI / 8), lk = 1.6, D = 2 * apo + lk, oct = (x, z) => ngon(x, z, Ro, 8, Math.PI / 8);
    if (n === 3) {
      return { rooms: [oct(0, 0), oct(D, 0), oct(2 * D, 0)], links: [rect(apo, -lk / 2, lk, lk), rect(D + apo, -lk / 2, lk, lk)],
        doors: [[-apo, 0], [apo, 0], [apo + lk, 0], [D + apo, 0], [D + apo + lk, 0]], plinths: [[apo + lk / 2, 0], [D + apo + lk / 2, 0]] };
    }
    return { rooms: [oct(0, 0), oct(D, 0), oct(D, D), oct(0, D)], links: [rect(apo, -lk / 2, lk, lk), rect(D - lk / 2, apo, lk, lk), rect(apo, D - lk / 2, lk, lk)],
      doors: [[0, -apo], [apo, 0], [apo + lk, 0], [D, apo], [D, apo + lk], [apo + lk, D], [apo, D]], plinths: [[apo + lk / 2, 0], [D, apo + lk / 2], [apo + lk / 2, D]] };
  }
  function long(n) {
    const Rb = 2.8, ab = Rb * S3 / 2, bays = n - 1, wd = 6.5 * bays + 1;
    const xs = Array.from({ length: bays }, (_, i) => 3.5 + i * 6.5);
    return { rooms: [rect(0, 0, wd, 6)].concat(xs.map(x => ngon(x, -ab, Rb, 6, 0))), doors: [[wd / 2, 6]].concat(xs.map(x => [x, 0])), plinths: [[wd / 2, 3]] };
  }
  function wedding() {
    const R = 3.2, Rr = 4.4, ap12 = Rr * Math.cos(Math.PI / 12), a6 = R * Math.cos(Math.PI / 6), cor = 1.8, x1 = ap12 + cor + a6, x2 = x1 + 2 * a6;
    const ph = (cx) => ngon(cx, 0, R, 6, Math.PI / 6);
    return { rooms: [ph(-x2), ph(-x1), ph(x2), ph(x1), ngon(0, 0, Rr, 12, Math.PI / 12)], links: [rect(-ap12 - cor, -.8, cor, 1.6), rect(ap12, -.8, cor, 1.6)],
      doors: [[-x2 - a6, 0], [-x1 - a6, 0], [-ap12 - cor, 0], [-ap12, 0], [x2 + a6, 0], [x1 + a6, 0], [ap12 + cor, 0], [ap12, 0]], plinths: [[0, 0]] };
  }

  // A heart, split into three rooms: two lobes that meet in the middle, and the point below.
  function clip(poly, keep) {
    // keep the part of a polygon on one side of a line (Sutherland–Hodgman); keep(p) >= 0 is inside
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length], fa = keep(a), fb = keep(b);
      if (fa >= 0) out.push(a);
      if ((fa >= 0) !== (fb >= 0)) { const t = fa / (fa - fb); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
    }
    return out;
  }
  function heartOutline(s) {
    const pts = [];
    for (let i = 0; i < 44; i++) { const t = i / 44 * 2 * Math.PI, x = 16 * Math.pow(Math.sin(t), 3), y = 13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t); pts.push([x * s, -y * s]); }
    return pts;
  }
  function heart() {
    const s = .34, H = heartOutline(s);
    const left = clip(clip(H, p => -p[0]), p => -p[1]), right = clip(clip(H, p => p[0]), p => -p[1]), point = clip(H, p => p[1]);
    return { rooms: [left, right, point], doors: [[-16 * s, -4 * s], [0, -2.4 * s], [5.5 * s, 0]], plinths: [[0, 5 * s]] };
  }

  // Shapes: what the gallery looks like. Each lists the sizes it comes in, and room names to start from.
  const SHAPES = {
    classic: { name: 'Classic rooms', kind: 'business', line: 'Straightforward rooms in a row or a loop. Clear, calm and quick to walk.', sizes: [3, 4, 5], make: classic,
      names: { 3: ['Room one', 'Room two', 'Room three'], 4: ['Winter', 'Spring', 'Summer', 'Autumn'], 5: ['The foyer', 'The hall', 'Room one', 'Room two', 'The private room'] } },
    honeycomb: { name: 'The honeycomb', kind: 'creative', line: 'A cell for every chapter, with the heart of it at the centre. Ideal for a birthday.', sizes: [3, 4, 5], make: honeycomb,
      names: { 3: ['Then', 'Since', 'Today'], 4: ['Childhood', 'Growing up', 'Making a life', 'Today'], 5: ['Childhood', 'Teens', 'Twenties', 'Since', 'Today'] } },
    path: { name: 'The long path', kind: 'creative', line: 'A winding path of rooms, walked slowly from the beginning. Right for a life story, a memorial or a retirement.', sizes: [3, 4, 5], make: path,
      names: { 3: ['Early days', 'The middle years', 'Legacy'], 4: ['Early days', 'Work', 'Family', 'Legacy'], 5: ['Early days', 'School', 'Work', 'Family', 'Legacy'] } },
    octagons: { name: 'Octagons and links', kind: 'creative', line: 'Grand eight-sided rooms joined by small vestibules that each hold a keepsake. Made for an anniversary.', sizes: [3, 4], make: octagons,
      names: { 3: ['The beginning', 'The years together', 'Today'], 4: ['The beginning', 'Home', 'Family', 'Today'] } },
    long: { name: 'The long gallery', kind: 'creative', line: 'A long hall with hexagonal bays for the standout pieces. Good for an artist\'s show.', sizes: [3, 4, 5], make: long,
      names: { 3: ['Main hall', 'Bay one', 'Bay two'], 4: ['Main hall', 'Bay one', 'Bay two', 'Bay three'], 5: ['Main hall', 'Bay one', 'Bay two', 'Bay three', 'Bay four'] } },
    heart: { name: 'The heart', kind: 'creative', line: 'Two rooms, one for each of you, that meet in the middle and lead down into a third: the two of you together. Made for Valentine\u2019s Day.', sizes: [3], make: heart,
      names: { 3: ['You', 'Me', 'Us'] } },
    wedding: { name: 'Two wings and a rotunda', kind: 'creative', line: 'Two stories walk towards each other and meet in a round hall. Made for a wedding.', sizes: [5], make: wedding,
      names: { 5: ['Your story', 'How you met', 'Their story', 'The proposal', 'The wedding'] } }
  };

  // Kinds: a picture gallery, or a multimedia gallery (sound clips on pictures and film walls) for a set amount more, at any size.
  // Always free, the Pop-up: three rooms, open straight away without UAH's check, for three weeks.
  // Another year online costs EXTEND_PENCE; a closed free gallery is kept GRACE_DAYS, then removed.
  const FREE = { rooms: 3, months: 0, days: 21, extendPence: 500, graceDays: 30, notShapes: [] };
  // Prints ordered from a gallery: the website's giclée prices (in pounds) are the cost, and the
  // gallery price adds markupPct, rounded up to a whole pound. Change the prices here when the website's change.
  const PRINT = {
    markupPct: 30,
    papers: [
      { name: 'Premium Smooth Matte 250gsm', prices: { A4: 8, A3: 13, A2: 21, A1: 34, A0: 58 } },
      { name: 'Rough Textured 310gsm', prices: { A4: 12, A3: 18, A2: 29, A1: 46, A0: 78 } },
      { name: 'Lustre Bright White Photo 180gsm', prices: { A4: 10, A3: 16, A2: 26, A1: 42, A0: 70 } },
      { name: 'Gloss Photo 190gsm', prices: { A4: 10, A3: 16, A2: 26, A1: 42, A0: 70 } }
    ]
  };
  // the gallery price of one print, in pence (null if there's no such paper or size)
  const printPence = (paper, size) => { const p = PRINT.papers.find(x => x.name === paper), c = p && p.prices[size]; return c ? Math.ceil(c * (1 + PRINT.markupPct / 100)) * 100 : null; };
  // mounts: the colour of the card, and its width as a share of the picture's short side
  const MOUNTS = { colours: { offwhite: ['Off-white', '#FBF8F2'], white: ['Bright white', '#FFFFFF'], cream: ['Cream', '#EFE5CF'], grey: ['Pale grey', '#D5D2CB'], black: ['Black', '#1E1C1A'], none: ['No mount', null] },
    widths: { slim: ['Slim', 0.05], standard: ['Standard', 0.09], deep: ['Deep', 0.15] } };
  const KINDS = {
    picture: { name: 'Picture gallery', pence: 0, line: 'Pictures on every wall, the visitors\u2019 book, hearts, group pictures and an opening date.' },
    multimedia: { name: 'Multimedia gallery', pence: 700, line: 'Everything in a picture gallery, plus a sound clip on any picture and walls that play a film.' }
  };

  // Packages: a shape and a size at a set price, some for a limited time. Prices in pence; "until" is the last day.
  const PACKAGES = {
    valentine: { name: 'Valentine\u2019s', shape: 'heart', rooms: 3, pence: 1500, until: '2000-01-01', line: 'The heart: three rooms with sound and film, online for two years, for the one you love.' },
    birthday: { name: 'Birthday', shape: 'honeycomb', rooms: 3, pence: 1500, until: '2000-01-01', line: 'The honeycomb: three rooms with sound and film, online for two years, a chapter in every cell.' }
  };
  // The tiers, as people choose them. Free (above), then two paid tiers; the offers are a Celebration Plus
  // in a set shape for less. Bigger occasions are a conversation, not a tier.
  const TIERS = {
    free: { name: 'Pop-up', pence: 0, months: 0, days: 21, rooms: [3], kind: 'picture', online: 'Online for 3 weeks', rank: 0 },
    celebration: { name: 'Permanent', pence: 500, months: 12, days: 0, rooms: [3], kind: 'picture', online: 'Online for a year', rank: 1 },
    plus: { name: 'Permanent + wing', pence: 1200, months: 24, days: 0, rooms: [3, 4, 5], kind: 'multimedia', online: 'Online for two years', rank: 2 }
  };
  const OCCASIONS = { fromPence: 3900, line: 'Weddings, events and collectives: more rooms, more floors, and our help to put it together.' };
  // which tier a gallery is, what it costs and how long it stays online (packages: the Plus tier at the offer price)
  function tierOf(g) { if (g.free) return 'free'; if (g.package) return 'plus'; const L = LEVELS[g.level]; return g.kind === 'multimedia' || (L && L.rooms > 3) ? 'plus' : 'celebration'; }
  function priceFor(g) { if (g.free || g.comp) return 0; if (g.package && PACKAGES[g.package]) return PACKAGES[g.package].pence; return TIERS[tierOf(g)].pence; }
  function monthsFor(g) { return TIERS[tierOf(g)].months; }
  function daysFor(g) { return TIERS[tierOf(g)].days || 0; }
  // moving an open gallery up a tier costs the difference from what was paid
  function upgradePence(g, to) { const T = TIERS[to]; if (!T || T.rank <= TIERS[tierOf(g)].rank) return null; if (g.comp) return 0; return Math.max(0, T.pence - (g.free ? 0 : (g.price_pence || 0))); }
  function packageOpen(k, now) { const P = PACKAGES[k]; if (!P) return false; if (!P.until) return true; return (now || new Date()).toISOString().slice(0, 10) <= P.until; }

  // Walls: a room's shape decides how many walls it has for pictures (one wall is the doorway out).
  // Each wall holds one large picture or three smaller ones.
  const PER_WALL = 3;
  function wallsFor(shape, n, ri) {
    if (shape === 'heart') return 4;
    const m = make(shape, n); if (!m || !m.rooms[ri]) return 3;
    const v = m.rooms[ri].length;
    return v <= 4 ? 3 : v <= 6 ? 5 : 6;
  }
  function maxPictures(shape, n) { let t = 0; for (let i = 0; i < n; i++) t += wallsFor(shape, n, i) * PER_WALL; return t; }

  function levelFor(rooms) { return Object.keys(LEVELS).find(k => LEVELS[k].rooms === rooms) || null; }
  function sizesFor(shape) { return (SHAPES[shape] || SHAPES.classic).sizes; }
  function make(shape, n) { const s = SHAPES[shape]; if (!s || s.sizes.indexOf(n) < 0) return null; return s.make(n); }

  // A small blueprint plan (top-down), as an SVG string: rooms, doors, labels.
  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function planSVG(shape, n, opts) {
    opts = opts || {};
    const m = make(shape, n); if (!m) return '';
    const all = m.rooms.concat(m.links || []);
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    all.forEach(p => p.forEach(([x, z]) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }));
    const pad = 1.2, vw = x1 - x0 + 2 * pad, vh = z1 - z0 + 2 * pad, T = (x, z) => [(x - x0 + pad).toFixed(2), (z - z0 + pad).toFixed(2)];
    const stroke = opts.ink || '#F2F7FF', names = opts.names || [], here = opts.here == null ? -1 : opts.here;
    let o = '<svg viewBox="0 0 ' + vw.toFixed(2) + ' ' + vh.toFixed(2) + '" ' + (opts.attrs || '') + ' xmlns="http://www.w3.org/2000/svg">';
    all.forEach((p, i) => {
      const isRoom = i < m.rooms.length, on = isRoom && i === here;
      o += '<polygon points="' + p.map(([x, z]) => T(x, z).join(',')).join(' ') + '" fill="' + (on ? (opts.hereFill || 'rgba(224,193,105,.72)') : (opts.fill || 'rgba(255,255,255,.08)')) + '" stroke="' + stroke + '" stroke-width="' + (opts.sw || 0.16) + '" stroke-linejoin="round"/>';
    });
    m.doors.forEach(([x, z]) => { const [a, b] = T(x, z); o += '<circle cx="' + a + '" cy="' + b + '" r="0.45" fill="' + (opts.bg || '#11457d') + '" stroke="' + stroke + '" stroke-width="0.1"/>'; });
    if (opts.labels !== false) m.rooms.forEach((p, i) => {
      const c = p.reduce((a, q) => [a[0] + q[0] / p.length, a[1] + q[1] / p.length], [0, 0]), [a, b] = T(c[0], c[1]);
      const t = names[i] != null ? names[i] : (SHAPES[shape].names[n] || [])[i] || 'Room ' + (i + 1);
      o += '<text x="' + a + '" y="' + b + '" text-anchor="middle" dominant-baseline="middle" font-family="Archivo Narrow, Archivo, sans-serif" font-weight="600" font-size="' + (opts.fs || 0.95) + '" fill="' + (i === here ? (opts.hereInk || '#1B2740') : stroke) + '">' + esc(t) + '</text>';
    });
    return o + '</svg>';
  }

  return { LEVELS, SHAPES, KINDS, FREE, TIERS, OCCASIONS, tierOf, priceFor, monthsFor, daysFor, upgradePence, PRINT, printPence, MOUNTS, PACKAGES, PER_ROOM, PER_WALL, wallsFor, maxPictures, packageOpen, levelFor, sizesFor, make, planSVG };
});
