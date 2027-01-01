/* The gallery sky window, on its own: Hoad Hill and the Barrow monument under the live sky over
   Ulverston, with clouds drifting on the real wind. Drawn the same way as the windows in the galleries
   (taken from lib/pages/exhibition-preview.html; keep the two in step).
   Use: UAHSkyWindow.paint(glassElement, skyFromApiSky) */
(function(){
var SKY = { elevation: 20, azimuth: 180, kind: 'cloudy' }, cloudTiles = {};
function streetSVG(){ return ''; }
function phaseOf(el){ return el < -6 ? 'night' : el < 0 ? 'dusk' : el < 8 ? 'golden' : el < 22 ? 'low' : 'high'; }
function moonPhase(d){ var age = ((d - Date.UTC(2000, 0, 6, 18, 14)) / 864e5) % 29.530588853; if (age < 0) age += 29.530588853; return age / 29.530588853; }
function skyLook(){
  var el = SKY.elevation, k = SKY.kind || 'cloudy', ph = SKY.phase || phaseOf(el);
  var cover = { clear: 0, partly: .4, cloudy: .68, overcast: .95, fog: .9, rain: .92, heavy: 1, snow: .85, thunder: 1 }[k]; if (cover == null) cover = .6;
  var grey = cover > .8, wet = k === 'rain' || k === 'heavy' || k === 'thunder';
  var night = ph === 'night', dusk = ph === 'dusk';
  var sky = night ? (grey ? ['#141821', '#262B35'] : ['#081026', '#1F2C52'])
        : dusk ? (grey ? ['#3A3D4A', '#6A6266'] : ['#27305E', '#D9876E'])
        : ph === 'golden' ? (grey ? ['#7C838C', '#C2A88E'] : ['#5D86B8', '#F3B776'])
        : grey ? (k === 'fog' ? ['#C3C8CC', '#DDE0E2'] : wet ? ['#69737C', '#9DA5AB'] : k === 'snow' ? ['#A4ADB6', '#D8DCE0'] : ['#8D969E', '#B9BFC4'])
        : ph === 'low' ? ['#4F86C2', '#C4DBEE'] : ['#3F7BC4', '#A9CBEA'];
  var cloud = night ? [40, 46, 58] : dusk ? [170, 138, 150] : ph === 'golden' ? [255, 224, 196] : wet ? [128, 136, 144] : grey ? [196, 200, 205] : [255, 255, 255];
  return { el: el, k: k, ph: ph, cover: cover, grey: grey, wet: wet, night: night, dusk: dusk, sky: sky, cloud: cloud };
}
var cloudTiles = {};
function cloudTile(seed, L, layer){
  // A 512x256 tile of cloud that repeats seamlessly left to right, lit from above.
  var key = [seed, L.cover, L.cloud.join(), L.grey, layer].join('|'); if (cloudTiles[key]) return cloudTiles[key];
  var Wt = 512, Ht = 256, cv = document.createElement('canvas'); cv.width = Wt; cv.height = Ht;
  var ctx = cv.getContext('2d'), img = ctx.createImageData(Wt, Ht), d = new Float32Array(Wt * Ht);
  var r = seed * 9973 + 17, rnd = function(){ r = (r * 16807) % 2147483647; return r / 2147483647; };
  var base = layer === 'far' ? 6 : 3, oct = L.grey ? 4 : 5, total = 0;
  for (var o = 0; o < oct; o++) {
    var cx = base << o, cy = Math.max(2, Math.round((base << o) * .9)), amp = Math.pow(.52, o), g = new Float32Array(cx * (cy + 1));
    for (var i = 0; i < g.length; i++) g[i] = rnd();
    total += amp;
    for (var y = 0; y < Ht; y++) {
      var fy = y / Ht * cy, iy = Math.floor(fy), ty = fy - iy; ty = ty * ty * (3 - 2 * ty);
      for (var x = 0; x < Wt; x++) {
        var fx = x / Wt * cx, ix = Math.floor(fx), tx = fx - ix; tx = tx * tx * (3 - 2 * tx);
        var x0 = ix % cx, x1 = (ix + 1) % cx;
        var a = g[iy * cx + x0], b = g[iy * cx + x1], c = g[(iy + 1) * cx + x0], e = g[(iy + 1) * cx + x1];
        d[y * Wt + x] += amp * ((a + (b - a) * tx) + ((c + (e - c) * tx) - (a + (b - a) * tx)) * ty);
      }
    }
  }
  var t = L.grey ? .3 : .64 - L.cover * .36, k = L.grey ? 1.7 : 4.5, col = L.cloud;
  if (layer === 'far') { t += L.grey ? .02 : .05; }
  for (var p = 0; p < Wt * Ht; p++) {
    var y2 = (p / Wt) | 0, v = d[p] / total, up = y2 > 5 ? d[p - 6 * Wt] / total : v;
    var al = Math.max(0, Math.min(1, (v - t) * k));
    // tops catch the light, undersides and thick cores go a little grey
    var sh = 1 + Math.max(-.28, Math.min(.16, (v - up) * 2.4)) - .16 * Math.max(0, Math.min(1, (v - t - .14) * 3));
    var q = p * 4;
    img.data[q] = Math.min(255, col[0] * sh); img.data[q + 1] = Math.min(255, col[1] * sh); img.data[q + 2] = Math.min(255, col[2] * sh);
    var fade = layer === 'far' ? Math.min(1, (Ht - y2) / (Ht * .3)) : 1;
    img.data[q + 3] = al * fade * (layer === 'far' ? 200 : 255);
  }
  ctx.putImageData(img, 0, 0);
  return (cloudTiles[key] = cv.toDataURL('image/png'));
}
function skyBackSVG(L, n){
  var W = 100, H = 200, id = 'sw' + n;
  var o = '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMidYMid slice"><defs>' +
    '<linearGradient id="' + id + 'g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + L.sky[0] + '"/><stop offset="1" stop-color="' + L.sky[1] + '"/></linearGradient>' +
    '<radialGradient id="' + id + 's"><stop offset="0" stop-color="#FFFBEA"/><stop offset=".18" stop-color="#FFF3C9"/><stop offset=".4" stop-color="rgba(255,236,180,.35)"/><stop offset="1" stop-color="rgba(255,236,180,0)"/></radialGradient></defs>' +
    '<rect width="' + W + '" height="' + H + '" fill="url(#' + id + 'g)"/>';
  if (L.night && L.cover < .8) {
    var r = 1 + (parseInt(n, 10) || 0) * 13, rnd = function(){ r = (r * 9301 + 49297) % 233280; return r / 233280; };
    for (var i = 0; i < 34 * (1 - L.cover); i++) o += '<circle cx="' + (rnd() * W).toFixed(1) + '" cy="' + (rnd() * H * .7).toFixed(1) + '" r="' + (rnd() * .7 + .25).toFixed(2) + '" fill="#fff" opacity="' + (rnd() * .6 + .3).toFixed(2) + '"/>';
    var mp = moonPhase(Date.now()), lit = 1 - Math.abs(mp - .5) * 2;
    if (lit > .06) {
      var mx = 66, my = 34, mr = 9, wax = mp < .5, kx = mr * Math.cos(Math.PI * lit);
      o += '<circle cx="' + mx + '" cy="' + my + '" r="' + (mr * 2.6) + '" fill="rgba(220,228,255,.08)"/>' +
        '<path d="M' + mx + ' ' + (my - mr) + ' A' + mr + ' ' + mr + ' 0 0 ' + (wax ? 1 : 0) + ' ' + mx + ' ' + (my + mr) + ' A' + Math.abs(kx).toFixed(2) + ' ' + mr + ' 0 0 ' + ((wax ? kx > 0 : kx < 0) ? 0 : 1) + ' ' + mx + ' ' + (my - mr) + 'Z" fill="#F4F1E4"/>';
    }
  }
  if (!L.night && !L.dusk && L.el > -1 && L.cover < .8) {
    var sx = Math.max(12, Math.min(88, (SKY.azimuth - 90) / 180 * W)), sy = Math.max(26, Math.min(160, H * .82 - L.el * 3.2));
    o += '<circle cx="' + sx.toFixed(1) + '" cy="' + sy.toFixed(1) + '" r="' + (L.ph === 'golden' ? 34 : 26) + '" fill="url(#' + id + 's)" opacity="' + (1 - L.cover * .7).toFixed(2) + '"/>';
  }
  return o + '</svg>';
}
function skyFrontSVG(L, n){
  var W = 100, H = 200, k = L.k, grey = L.grey, ph = L.ph, o = '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMidYMid slice">';
  if (k === 'snow') { var r2 = 5 + n; for (var j = 0; j < 26; j++) { r2 = (r2 * 9301 + 49297) % 233280; var fx = r2 / 233280 * W; r2 = (r2 * 9301 + 49297) % 233280; o += '<circle cx="' + fx.toFixed(1) + '" cy="' + (r2 / 233280 * H * .9).toFixed(1) + '" r=".9" fill="#fff" opacity=".85"/>'; } }
  var land = L.night ? '#0C1018' : L.dusk ? '#2E2C36' : k === 'fog' ? '#AEB4B6' : grey ? '#56605A' : ph === 'golden' ? '#3E4A3C' : '#46604A';
  var far = L.night ? '#121826' : L.dusk ? '#4A4452' : k === 'fog' ? '#C2C6C8' : grey ? '#78827E' : ph === 'golden' ? '#7E7C72' : '#7D9483';
  var slate = L.night ? '#06080D' : L.dusk ? '#22222B' : k === 'fog' ? '#9AA0A4' : grey ? '#3D434A' : ph === 'golden' ? '#2F3138' : '#3E454E';
  var ridge = L.night ? '#11141C' : k === 'fog' ? '#A9AFB2' : '#5A626C', stone = L.night ? '#0B0D12' : k === 'fog' ? '#A3A8AB' : grey ? '#5B5752' : '#6B645B';
  // Hoad Hill and the Sir John Barrow monument
  o += '<path d="M0 170 L14 164 L30 167 L48 160 L66 163 L84 157 L100 161 L100 200 L0 200Z" fill="' + far + '"/>' +
    '<path d="M0 182 C18 178 30 168 46 164 C56 162 64 163 74 168 C84 173 92 178 100 180 L100 200 L0 200Z" fill="' + land + '"/>' +
    '<path d="M51.6 163 L52.4 144 L51.6 144 L51.6 142 L52.6 142 L52.6 140 L55.4 140 L55.4 142 L56.4 142 L56.4 144 L55.6 144 L56.4 163Z" fill="' + land + '"/>' +
    '<path d="M53 140 L54 137 L55 140Z" fill="' + land + '"/>';
  if (L.night && L.cover < .8) o += '<rect x="53.2" y="141" width="1.6" height="1.6" fill="#FFD98A" opacity=".75"/>';
  if (k === 'fog') o += '<rect width="' + W + '" height="' + H + '" fill="rgba(226,229,231,.42)"/>';
  // Ulverston rooftops: slate roofs, chimney stacks and pots
  var roofs = [[-6, 181, 22], [14, 176, 26], [38, 182, 18], [54, 177, 26], [78, 180, 26]];
  roofs.forEach(function(R, i){
    var x = R[0], top = R[1], w = R[2], eave = 193;
    o += '<path d="M' + x + ' ' + eave + ' L' + (x + w * .5) + ' ' + top + ' L' + (x + w) + ' ' + eave + ' L' + (x + w) + ' 200 L' + x + ' 200Z" fill="' + slate + '"/>' +
      '<path d="M' + (x + w * .5 - .1) + ' ' + top + ' L' + (x + w * .5 + .1) + ' ' + top + '" stroke="' + ridge + '" stroke-width=".6"/>';
    var cx = x + w * (i % 2 ? .72 : .3), ct = top + (eave - top) * (i % 2 ? .62 : .38) - 7;
    o += '<rect x="' + cx.toFixed(1) + '" y="' + ct.toFixed(1) + '" width="3.6" height="10" fill="' + stone + '"/>' +
      '<rect x="' + (cx - .4).toFixed(1) + '" y="' + ct.toFixed(1) + '" width="4.2" height="1" fill="' + slate + '"/>' +
      '<rect x="' + (cx + .5).toFixed(1) + '" y="' + (ct - 1.8).toFixed(1) + '" width="1" height="1.8" fill="#8A5A44" opacity="' + (L.night ? .3 : .9) + '"/>' +
      '<rect x="' + (cx + 1.9).toFixed(1) + '" y="' + (ct - 1.5).toFixed(1) + '" width="1" height="1.5" fill="#8A5A44" opacity="' + (L.night ? .3 : .9) + '"/>';
  });
  if (L.night) o += '<rect x="44.5" y="195" width="2" height="2.2" fill="#FFCF7A" opacity=".8"/><rect x="86" y="194.5" width="2" height="2.2" fill="#FFCF7A" opacity=".7"/>';
  return o + '</svg>';
}
function cloudMotion(L){
  // speed from the wind, direction across the view (looking roughly east-north-east, towards Hoad)
  var mph = SKY.windMph != null ? SKY.windMph : 8, from = SKY.windFrom != null ? SKY.windFrom : 240;
  var lat = Math.cos((from + 90 - 70) * Math.PI / 180);
  var mag = Math.max(.6, Math.abs(lat));
  return { pxPerSec: Math.max(.5, mph * .37) * mag, right: lat >= 0 };
}
var sceneSeq = 0;
function buildScene(gl, n, L){
  var sc = document.createElement('div'); sc.className = 'sw-scene';
  // each scene gets its own ids, so an old one fading out never lends the new one its colours
  var uid = n + '_' + (++sceneSeq);
  var h = gl.clientHeight || 200, html = skyBackSVG(L, uid);
  var layers = [];
  if (L.cover > 0) ['far', 'near'].forEach(function(layer){
    var tileH = layer === 'far' ? h * .62 : h, tileW = tileH * 2;
    html += '<div class="sw-cloud sw-' + layer + '" style="height:' + tileH.toFixed(0) + 'px;width:' + (gl.clientWidth + tileW * 2).toFixed(0) + 'px;background-image:url(' + cloudTile(n * 31 + (layer === 'far' ? 7 : 3), L, layer) + ');background-size:' + tileW.toFixed(0) + 'px ' + tileH.toFixed(0) + 'px"></div>';
    layers.push({ layer: layer, tileW: tileW });
  });
  sc.innerHTML = html + (gl.dataset.view === 'street' ? streetSVG(L, uid) : gl.dataset.view === 'open' ? '' : skyFrontSVG(L, n));   // 'open': sky only, no hills
  var mot = cloudMotion(L), still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!still && sc.animate) layers.forEach(function(ly, i){
    var el = sc.querySelectorAll('.sw-cloud')[i], v = mot.pxPerSec * (ly.layer === 'far' ? .45 : 1) * (h / 230);
    var a = 'translateX(' + (-ly.tileW).toFixed(1) + 'px)', b = 'translateX(0px)';
    var start = (n * 7919 % 1000) / 1000;
    var anim = el.animate(mot.right ? [{ transform: a }, { transform: b }] : [{ transform: b }, { transform: a }], { duration: ly.tileW / v * 1000, iterations: Infinity });
    anim.currentTime = start * ly.tileW / v * 1000;
  });
  return sc;
}

window.UAHSkyWindow = { paint: function(gl, sky){
  SKY = Object.assign({}, SKY, sky || {}); if (SKY.elevation == null) SKY.elevation = 20; if (SKY.azimuth == null) SKY.azimuth = 180;
  var L = skyLook(); while (gl.firstChild) gl.removeChild(gl.firstChild); gl.appendChild(buildScene(gl, 0, L)); return L;
} };
})();
