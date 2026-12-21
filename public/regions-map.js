/* UAH regions map: the collection county by county, as a radar scope over a tile map of the UK.
   Each county is one square, roughly where it sits. Choose one to see its radar chart.
   Usage: UAHRegions.mount(element, { mode: 'hotel' | 'artist' })
   Uses /api/hospitality/regions, which carries counts and spokes only, never names or prices. */
(function () {
  var NS = 'http://www.w3.org/2000/svg';
  var CSS = '\
.rgn{display:grid;grid-template-columns:minmax(0,1.05fr) minmax(0,1fr);gap:40px;align-items:center;margin-top:40px;}\
.rgn-scope{position:relative;aspect-ratio:1/1;max-width:560px;width:100%;}\
.rgn-scope svg{width:100%;height:100%;display:block;overflow:visible;}\
.rgn-ring{fill:none;stroke:rgba(201,162,39,.18);stroke-width:1;}\
.rgn-axis{stroke:rgba(201,162,39,.12);stroke-width:1;}\
.rgn-sweep{transform-origin:50% 50%;transform-box:view-box;animation:rgnSweep 7s linear infinite;}\
@keyframes rgnSweep{to{transform:rotate(360deg);}}\
.rgn-tile{cursor:pointer;transition:fill .25s,stroke .25s;stroke:rgba(201,162,39,.38);stroke-width:1.5;}\
.rgn-tile:hover,.rgn-tile:focus-visible{stroke:#E0C169;stroke-width:2;outline:none;}\
.rgn-tile.on{stroke:#fff;stroke-width:2.5;}\
.rgn-blip{fill:#E0C169;pointer-events:none;}\
.rgn-pulse{fill:none;stroke:#E0C169;pointer-events:none;animation:rgnPulse 2.6s ease-out infinite;transform-box:fill-box;transform-origin:center;}\
@keyframes rgnPulse{from{opacity:.9;transform:scale(.4);}to{opacity:0;transform:scale(2.4);}}\
@media (prefers-reduced-motion: reduce){.rgn-sweep,.rgn-pulse{animation:none;}.rgn-pulse{display:none;}}\
.rgn-side{min-width:0;}\
.rgn-pick{display:flex;flex-direction:column;gap:6px;margin-bottom:18px;font-size:14px;}\
.rgn-pick select{font:inherit;font-size:16px;padding:10px 12px;border-radius:2px;border:1px solid rgba(201,162,39,.45);background:rgba(255,255,255,.04);color:inherit;max-width:320px;}\
.rgn-pick select option,.rgn-pick select optgroup{color:#14181F;}\
.rgn-name{font-family:var(--serif,Georgia,serif);font-weight:500;font-size:32px;line-height:1.1;margin:0;}\
.rgn-nation{font-size:13px;letter-spacing:.14em;text-transform:uppercase;opacity:.7;margin:6px 0 0;}\
.rgn-radar{width:100%;max-width:400px;display:block;margin:14px 0 6px;overflow:visible;}\
.rgn-radar text{font:600 11px var(--sans,Arial,sans-serif);fill:currentColor;opacity:.8;letter-spacing:.04em;}\
.rgn-stats{display:flex;gap:26px;flex-wrap:wrap;margin:6px 0 0;}\
.rgn-stats b{display:block;font-family:var(--serif,Georgia,serif);font-weight:500;font-size:28px;line-height:1.1;}\
.rgn-stats span{font-size:13.5px;opacity:.75;}\
.rgn-say{margin:16px 0 0;font-size:16px;line-height:1.55;max-width:46ch;}\
.rgn-say b{color:var(--brass-light,#E0C169);font-weight:600;}\
.rgn-key{display:flex;gap:16px;flex-wrap:wrap;align-items:center;font-size:13px;opacity:.8;margin-top:12px;}\
.rgn-key i{display:inline-block;width:12px;height:12px;margin-right:6px;vertical-align:-1px;border:1px solid rgba(201,162,39,.4);}\
.rgn-cta{margin-top:18px;}\
@media (max-width:860px){.rgn{grid-template-columns:1fr;gap:24px;}.rgn-scope{max-width:440px;margin:0 auto;}}';

  function el(name, attrs, parent) {
    var e = document.createElementNS(NS, name);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function strength(c) { var r = c.radar, k = 0, n = 0; for (var s in r) { k += r[s]; n++; } return n ? k / n : 0; }
  function plural(n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); }

  function mount(root, opts) {
    opts = opts || {};
    var mode = opts.mode === 'artist' ? 'artist' : 'hotel';
    if (!document.getElementById('rgn-css')) { var st = document.createElement('style'); st.id = 'rgn-css'; st.textContent = CSS; document.head.appendChild(st); }
    fetch('/api/hospitality/regions').then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
      if (!d || !d.counties) return;
      draw(root, d, mode, opts);
    }).catch(function () {});
  }

  function draw(root, d, mode, opts) {
    var counties = d.counties, spokes = d.spokes;
    var maxX = 0, maxY = 0; counties.forEach(function (c) { maxX = Math.max(maxX, c.x); maxY = Math.max(maxY, c.y); });
    var S = 1000, cx = S / 2, cy = S / 2, R = S / 2 - 6;
    var cell = Math.floor((R * 1.84) / (maxY + 1)), gap = Math.round(cell * 0.1), tile = cell - gap;
    var ox = cx - ((maxX + 1) * cell) / 2, oy = cy - ((maxY + 1) * cell) / 2;

    root.innerHTML = '<div class="rgn"><div class="rgn-scope"></div><div class="rgn-side" aria-live="polite"></div></div>';
    var svg = el('svg', { viewBox: '0 0 ' + S + ' ' + S, role: 'group', 'aria-label': 'Map of UK counties. Choose a county to see how its part of the collection is doing.' }, root.querySelector('.rgn-scope'));
    var defs = el('defs', {}, svg);
    var g = el('linearGradient', { id: 'rgnSw', x1: '0', y1: '0', x2: '1', y2: '0' }, defs);
    el('stop', { offset: '0', 'stop-color': '#C9A227', 'stop-opacity': '0' }, g);
    el('stop', { offset: '1', 'stop-color': '#C9A227', 'stop-opacity': '.28' }, g);
    // scope: rings, axes and the sweep
    [1, 0.75, 0.5, 0.25].forEach(function (f) { el('circle', { cx: cx, cy: cy, r: R * f, 'class': 'rgn-ring' }, svg); });
    el('line', { x1: cx - R, y1: cy, x2: cx + R, y2: cy, 'class': 'rgn-axis' }, svg);
    el('line', { x1: cx, y1: cy - R, x2: cx, y2: cy + R, 'class': 'rgn-axis' }, svg);
    var a = Math.PI / 5;
    el('path', { d: 'M' + cx + ' ' + cy + ' L' + (cx + R) + ' ' + cy + ' A' + R + ' ' + R + ' 0 0 0 ' + (cx + R * Math.cos(a)) + ' ' + (cy - R * Math.sin(a)) + ' Z', fill: 'url(#rgnSw)', 'class': 'rgn-sweep', 'aria-hidden': 'true' }, svg);

    var best = counties.slice().sort(function (p, q) { return q.pieces - p.pieces; })[0];
    var start = (opts.start && counties.filter(function (c) { return c.key === opts.start; })[0]) || (best && best.pieces ? best : counties.filter(function (c) { return c.key === 'cumbria'; })[0]);
    var tiles = {};
    counties.forEach(function (c) {
      var x = ox + c.x * cell, y = oy + c.y * cell, s = strength(c);
      var fill = c.pieces ? 'rgba(201,162,39,' + (0.25 + 0.65 * s).toFixed(2) + ')' : 'rgba(237,228,211,.09)';
      var t = el('rect', { x: x, y: y, width: tile, height: tile, rx: 3, fill: fill, 'class': 'rgn-tile', tabindex: '0', role: 'button',
        'aria-label': c.name + ': ' + plural(c.pieces, 'piece') + ' of the county' }, svg);
      var tt = el('title', {}, t); tt.textContent = c.name;
      t.addEventListener('click', function () { select(c); });
      t.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); select(c); } });
      tiles[c.key] = t;
      if (c.pieces) {
        el('circle', { cx: x + tile / 2, cy: y + tile / 2, r: Math.max(4, tile * 0.12), 'class': 'rgn-blip' }, svg);
        el('circle', { cx: x + tile / 2, cy: y + tile / 2, r: tile * 0.3, 'class': 'rgn-pulse', 'stroke-width': 2, style: 'animation-delay:' + ((c.x * 0.37 + c.y * 0.21) % 2.6).toFixed(2) + 's' }, svg);
      }
    });

    var side = root.querySelector('.rgn-side');
    var by = {}; counties.forEach(function (c) { (by[c.nation] = by[c.nation] || []).push(c); });
    var options = ['England', 'Scotland', 'Wales', 'Northern Ireland'].filter(function (n) { return by[n]; }).map(function (n) {
      return '<optgroup label="' + n + '">' + by[n].slice().sort(function (p, q) { return p.name.localeCompare(q.name); }).map(function (c) {
        return '<option value="' + c.key + '">' + esc(c.name) + (c.pieces ? ' (' + c.pieces + ')' : '') + '</option>'; }).join('') + '</optgroup>';
    }).join('');

    function radarSvg(c) {
      var W = 400, H = 300, rx = W / 2, ry = H / 2 + 4, rr = 100, n = spokes.length;
      var pt = function (i, f) { var ang = -Math.PI / 2 + i * 2 * Math.PI / n; return [rx + Math.cos(ang) * rr * f, ry + Math.sin(ang) * rr * f]; };
      var out = '<svg class="rgn-radar" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(c.name) + ': ' + spokes.map(function (s) { return s.label + ' ' + Math.round(c.radar[s.key] * 100) + '%'; }).join(', ') + '">';
      [0.25, 0.5, 0.75, 1].forEach(function (f) { out += '<polygon points="' + spokes.map(function (s, i) { return pt(i, f).join(','); }).join(' ') + '" fill="none" stroke="rgba(201,162,39,' + (f === 1 ? '.45' : '.18') + ')"/>'; });
      spokes.forEach(function (s, i) { var p = pt(i, 1); out += '<line x1="' + rx + '" y1="' + ry + '" x2="' + p[0] + '" y2="' + p[1] + '" stroke="rgba(201,162,39,.18)"/>'; });
      var shape = spokes.map(function (s, i) { return pt(i, Math.max(0.03, c.radar[s.key])).join(','); }).join(' ');
      out += '<polygon points="' + shape + '" fill="rgba(201,162,39,.32)" stroke="#E0C169" stroke-width="2" stroke-linejoin="round"/>';
      spokes.forEach(function (s, i) { var p = pt(i, Math.max(0.03, c.radar[s.key])); out += '<circle cx="' + p[0] + '" cy="' + p[1] + '" r="3.5" fill="#E0C169"/>'; });
      spokes.forEach(function (s, i) {
        var p = pt(i, 1.2), anchor = Math.abs(p[0] - rx) < 8 ? 'middle' : p[0] < rx ? 'end' : 'start';
        var words = s.label.split(' '), lines = s.label.length > 12 && words.length > 1 ? [words.slice(0, Math.ceil(words.length / 2)).join(' '), words.slice(Math.ceil(words.length / 2)).join(' ')] : [s.label];
        out += '<text x="' + p[0] + '" y="' + (p[1] + 4 - (lines.length - 1) * 7) + '" text-anchor="' + anchor + '">' + lines.map(function (l, j) { return '<tspan x="' + p[0] + '" dy="' + (j ? 14 : 0) + '">' + esc(l) + '</tspan>'; }).join('') + '</text>';
      });
      return out + '</svg>';
    }

    function say(c) {
      var ranked = spokes.slice().sort(function (p, q) { return c.radar[q.key] - c.radar[p.key]; });
      var low = ranked.slice().reverse().slice(0, 2).map(function (s) { return s.label.toLowerCase(); });
      var high = ranked.slice(0, 2).filter(function (s) { return c.radar[s.key] > 0.2; }).map(function (s) { return s.label.toLowerCase(); });
      if (mode === 'artist') {
        if (!c.pieces) return 'Nothing of <b>' + esc(c.name) + '</b> is in the collection yet. If your work shows it, you\u2019d be the first: <b>every kind of work is wanted.</b>';
        return 'Most needed for ' + esc(c.name) + ': <b>' + low.join('</b> and <b>') + '</b>. If your work of the county fills a gap, it stands out.';
      }
      if (!c.pieces) return 'We\u2019re still gathering work of <b>' + esc(c.name) + '</b>. Tell our curator what you\u2019re looking for and we\u2019ll seek it out.';
      return esc(c.name) + '\u2019s part of the collection is strongest in <b>' + (high.length ? high.join('</b> and <b>') : 'its early pieces') + '</b>.';
    }

    function select(c) {
      Object.keys(tiles).forEach(function (k) { tiles[k].classList.toggle('on', k === c.key); });
      var g = c.groups || {}, kinds = [['paint', 'painting'], ['drawing', 'drawing'], ['print', 'prints and photos'], ['3d', '3D']].filter(function (k) { return g[k[0]]; }).map(function (k) { return g[k[0]] + ' ' + k[1]; });
      side.innerHTML = '<label class="rgn-pick">Choose a county<select aria-label="Choose a county">' + options + '</select></label>' +
        '<p class="rgn-name">' + esc(c.name) + '</p><p class="rgn-nation">' + esc(c.nation) + '</p>' +
        radarSvg(c) +
        '<div class="rgn-stats"><div><b>' + c.pieces + '</b><span>' + (c.pieces === 1 ? 'piece' : 'pieces') + ' of the county</span></div>' +
        '<div><b>' + c.artists + '</b><span>' + (c.artists === 1 ? 'artist has' : 'artists have') + ' shown it</span></div></div>' +
        (kinds.length ? '<p class="rgn-key" style="margin-top:10px">' + esc(kinds.join(' \u00b7 ')) + '</p>' : '') +
        '<p class="rgn-say">' + say(c) + '</p>' +
        (opts.cta ? '<div class="rgn-cta">' + opts.cta + '</div>' : '');
      var sel = side.querySelector('select'); sel.value = c.key;
      sel.addEventListener('change', function () { var n = counties.filter(function (x) { return x.key === sel.value; })[0]; if (n) select(n); });
    }
    if (start) select(start);
    var key = document.createElement('div'); key.className = 'rgn-key';
    key.innerHTML = '<span><i style="background:rgba(201,162,39,.85)"></i>Work of the county: brighter is fuller</span><span><i style="background:rgba(237,228,211,.09)"></i>Nothing yet</span>' +
      (d.anywhere ? '<span style="flex-basis:100%">Plus ' + plural(d.anywhere, 'piece') + ' not of a particular place, such as abstracts and 3D work, for hotels anywhere.</span>' : '');
    root.querySelector('.rgn-scope').appendChild(key);
  }

  window.UAHRegions = { mount: mount };
})();
