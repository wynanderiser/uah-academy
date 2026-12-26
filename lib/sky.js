// "Lit by Ulverston's sky": the light in the online exhibition follows the real sky over the gallery.
//
// Two parts:
//   - the sun: where it is over Ulverston right now (worked out here, no service needed), which sets
//     morning, midday, golden hour, dusk and night, and which side the daylight comes from;
//   - the weather: the Met Office's site-specific forecast for Ulverston, which sets clear, cloudy,
//     rain, fog or snow. It's fetched at most every 15 minutes and shared by every visitor, so the
//     free Met Office plan (360 calls a day) is plenty.
//
// Setting (Render, Environment): METOFFICE_API_KEY, from the Met Office Weather DataHub
// (Site Specific, Global Spot, free plan). Without it the rooms still follow the sun, not the weather.

const LAT = 54.195, LON = -3.092;                 // 2–4 Brogden Street, Ulverston
const CACHE_MS = 15 * 60 * 1000;
const RAD = Math.PI / 180;

// Where the sun is: elevation above the horizon and compass bearing, in degrees.
function sunPosition(date, lat = LAT, lon = LON) {
  const d = date.getTime() / 86400000 + 2440587.5 - 2451545.0;
  const g = ((357.529 + 0.98560028 * d) % 360) * RAD;
  const q = (280.459 + 0.98564736 * d) % 360;
  const L = (q + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * RAD;
  const e = (23.439 - 0.00000036 * d) * RAD;
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L));
  const dec = Math.asin(Math.sin(e) * Math.sin(L));
  const gmst = (18.697374558 + 24.06570982441908 * d) % 24;
  const ha = ((gmst + lon / 15) * 15) * RAD - ra;
  const la = lat * RAD;
  const elev = Math.asin(Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha));
  const az = Math.atan2(-Math.sin(ha), Math.tan(dec) * Math.cos(la) - Math.sin(la) * Math.cos(ha));
  return { elevation: elev / RAD, azimuth: ((az / RAD) + 360) % 360 };
}
// Sunrise and sunset today (UTC instants), found by stepping through the day.
function sunTimes(now) {
  const start = new Date(now); start.setUTCHours(0, 0, 0, 0);
  let rise = null, set = null, prev = sunPosition(start).elevation;
  for (let m = 5; m <= 1440; m += 5) {
    const t = new Date(start.getTime() + m * 60000), el = sunPosition(t).elevation;
    if (prev < -0.833 && el >= -0.833 && !rise) rise = t;
    if (prev >= -0.833 && el < -0.833) set = t;
    prev = el;
  }
  return { sunrise: rise, sunset: set };
}

// The Met Office's weather codes, gathered into the few kinds of light that matter on a wall.
function kindOf(code) {
  if (code == null) return null;
  if (code === 0 || code === 1) return 'clear';
  if (code === 2 || code === 3) return 'partly';
  if (code === 5 || code === 6) return 'fog';
  if (code === 7) return 'cloudy';
  if (code === 8) return 'overcast';
  if (code >= 9 && code <= 12) return 'rain';
  if (code >= 13 && code <= 15) return 'heavy';
  if (code >= 16 && code <= 27) return 'snow';
  if (code >= 28) return 'thunder';
  return 'cloudy';
}
const WORDS = { clear: 'clear sky', partly: 'sun and cloud', cloudy: 'cloudy', overcast: 'overcast', fog: 'mist', rain: 'light rain', heavy: 'heavy rain', snow: 'snow', thunder: 'thunder' };

function registerSky(app) {
  let cache = null, fetching = null;
  async function weather() {
    const key = process.env.METOFFICE_API_KEY;
    if (!key) return null;
    const url = process.env.METOFFICE_URL || `https://data.hub.api.metoffice.gov.uk/sitespecific/v0/point/hourly?latitude=${LAT}&longitude=${LON}&excludeParameterMetadata=true`;
    const r = await fetch(url, { headers: { apikey: key, accept: 'application/json' } });
    if (!r.ok) throw new Error('Met Office ' + r.status);
    const j = await r.json();
    const series = j && j.features && j.features[0] && j.features[0].properties && j.features[0].properties.timeSeries;
    if (!Array.isArray(series) || !series.length) throw new Error('Met Office: no forecast in the reply');
    const now = Date.now();
    let best = series[0], gap = Infinity;
    series.forEach((s) => { const g = Math.abs(new Date(s.time).getTime() - now); if (g < gap) { gap = g; best = s; } });
    const num = (v) => (typeof v === 'number' && isFinite(v) ? v : null);
    // Met Office gives wind in metres per second; the windows want miles per hour and where it blows from.
    const ws = num(best.windSpeed10m), gust = num(best.windGustSpeed10m), dir = num(best.windDirectionFrom10m);
    return { code: best.significantWeatherCode, temp: typeof best.screenTemperature === 'number' ? Math.round(best.screenTemperature) : null, at: best.time,
      windMph: ws == null ? null : Math.round(ws * 2.237), gustMph: gust == null ? null : Math.round(gust * 2.237), windFrom: dir == null ? null : Math.round(dir) };
  }
  async function current() {
    if (cache && Date.now() - cache.at < CACHE_MS) return cache.value;
    if (!fetching) fetching = (async () => {
      let w = null, error = null;
      try { w = await weather(); } catch (e) { error = e.message; console.error('sky:', e.message); }
      const now = new Date(), sun = sunPosition(now), times = sunTimes(now);
      const kind = w ? kindOf(w.code) : null;
      const value = {
        place: 'Ulverston', elevation: Math.round(sun.elevation * 10) / 10, azimuth: Math.round(sun.azimuth),
        sunrise: times.sunrise, sunset: times.sunset, kind, words: kind ? WORDS[kind] : null, temp: w ? w.temp : null, windMph: w ? w.windMph : null, gustMph: w ? w.gustMph : null, windFrom: w ? w.windFrom : null,
        source: w ? 'Met Office' : null, checked: now.toISOString(), note: error && !w && cache && cache.value && cache.value.kind ? 'last known' : undefined
      };
      // If the Met Office is briefly unreachable, keep the last weather we had (the sun is always fresh).
      if (!w && cache && cache.value && cache.value.kind) { value.kind = cache.value.kind; value.words = cache.value.words; value.temp = cache.value.temp; value.source = cache.value.source; }
      cache = { at: Date.now(), value };
      return value;
    })().finally(() => { fetching = null; });
    return fetching;
  }
  app.get('/api/sky', async (req, res) => {
    try { res.setHeader('Cache-Control', 'public, max-age=300'); res.json(await current()); }
    catch (err) { console.error('sky error:', err); res.status(500).json({ error: 'No sky just now.' }); }
  });
  return { current };
}

module.exports = { registerSky, sunPosition, sunTimes, kindOf };
