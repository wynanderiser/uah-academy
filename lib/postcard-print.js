// Builds the print file Prodigi needs for the double-sided 6 × 4 in postcard: ONE image with the front
// and the back side by side (3720 × 1275 px at 300 ppi, which includes the bleed round each side).
//
//   front: the artwork, whole (never cropped), on white; a portrait piece is turned to fit the card
//   back:  title, artist and medium on the left; on the right the buyer's message, or lines to write on
//
// Which half is the front is set by PRODIGI_POSTCARD_FRONT ("left" or "right"); check it against
// Prodigi's template for the product. Text uses the open-licence fonts in lib/fonts.

const path = require('path');
let sharp = null;
try { sharp = require('sharp'); } catch (e) { sharp = null; }

const W = 3720, H = 1275, HALF = W / 2;
const BLEED_X = 30, BLEED_Y = 38, SAFE = 75;          // px; keep words and artwork well inside the cut
const FONTS = {
  serif: path.join(__dirname, 'fonts', 'CrimsonPro-Italic.ttf'),
  sans: path.join(__dirname, 'fonts', 'WorkSans-Regular.ttf'),
  bold: path.join(__dirname, 'fonts', 'WorkSans-Bold.ttf')
};
const INK = '#14181F', SOFT = '#4E473E', LINE = '#C9C0AE';
const markup = (s) => String(s == null ? '' : s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

function available() { return !!sharp; }

// One block of text as a transparent image, wrapped to a width.
async function textBlock(text, { font, family, size, width, colour = INK, align = 'left', spacing = 0 }) {
  const img = sharp({ text: { text: `<span foreground="${colour}">${markup(text)}</span>`, font: `${family} ${size}`, fontfile: font, width, dpi: 72, rgba: true, wrap: 'word', align, spacing } });
  const buf = await img.png().toBuffer();
  const meta = await sharp(buf).metadata();
  return { buf, width: meta.width, height: meta.height };
}

// art: the print file (Buffer). info: { title, artist, medium, message, credit }. front: 'left' | 'right'.
async function buildPostcard(art, info, front) {
  if (!sharp) throw new Error('The image library (sharp) is not installed on the server.');
  const frontX = front === 'right' ? HALF : 0, backX = front === 'right' ? 0 : HALF;

  // ---- front: the whole artwork, on white
  let src = sharp(art, { limitInputPixels: 300e6 }).rotate();          // apply the camera's orientation
  const m = await src.metadata();
  const portrait = (m.autoOrient ? m.autoOrient.height > m.autoOrient.width : m.height > m.width);
  const boxW = HALF - 2 * (BLEED_X + SAFE), boxH = H - 2 * (BLEED_Y + SAFE);
  if (portrait) src = sharp(await src.toBuffer()).rotate(90);
  const artBuf = await src.resize(boxW, boxH, { fit: 'inside', withoutEnlargement: false }).toColourspace('srgb').jpeg({ quality: 95 }).toBuffer();
  const am = await sharp(artBuf).metadata();
  const artLeft = frontX + Math.round((HALF - am.width) / 2), artTop = Math.round((H - am.height) / 2);

  // ---- back: left column the piece, right column the message
  const colGap = 60, inner = HALF - 2 * (BLEED_X + SAFE), colW = Math.floor((inner - colGap) / 2);
  const leftX = backX + BLEED_X + SAFE, rightX = leftX + colW + colGap, top = BLEED_Y + SAFE;
  const parts = [];
  let y = top;
  const t = await textBlock(info.title || 'Untitled', { font: FONTS.serif, family: 'Crimson Pro Italic', size: 64, width: colW });
  parts.push({ input: t.buf, left: leftX, top: y }); y += t.height + 14;
  const a = await textBlock(info.artist || '', { font: FONTS.bold, family: 'Work Sans Bold', size: 38, width: colW });
  parts.push({ input: a.buf, left: leftX, top: y }); y += a.height + 8;
  if (info.medium) { const md = await textBlock(info.medium, { font: FONTS.sans, family: 'Work Sans', size: 32, width: colW, colour: SOFT }); parts.push({ input: md.buf, left: leftX, top: y }); y += md.height; }
  const credit = await textBlock(info.credit || 'Ulverston Art House · 2–4 Brogden Street, Ulverston, Cumbria', { font: FONTS.sans, family: 'Work Sans', size: 26, width: colW, colour: SOFT });
  parts.push({ input: credit.buf, left: leftX, top: H - BLEED_Y - SAFE - credit.height });
  // the dividing rule down the middle of the back
  const rule = await sharp({ create: { width: 3, height: H - 2 * (BLEED_Y + SAFE), channels: 4, background: LINE } }).png().toBuffer();
  parts.push({ input: rule, left: leftX + colW + Math.round(colGap / 2) - 1, top });
  if (info.message) {
    const msg = await textBlock(info.message, { font: FONTS.serif, family: 'Crimson Pro Italic', size: 50, width: colW, spacing: 6 });
    parts.push({ input: msg.buf, left: rightX, top: top + 10 });
  } else {
    // lines to write on
    const line = await sharp({ create: { width: colW, height: 3, channels: 4, background: LINE } }).png().toBuffer();
    for (let i = 1; i <= 6; i++) parts.push({ input: line, left: rightX, top: top + i * 140 });
  }

  return sharp({ create: { width: W, height: H, channels: 3, background: '#FFFFFF' } })
    .composite([{ input: artBuf, left: artLeft, top: artTop }, ...parts])
    .withMetadata({ density: 300 })
    .jpeg({ quality: 92, chromaSubsampling: '4:4:4' })
    .toBuffer();
}

module.exports = { buildPostcard, available, SIZE: { width: W, height: H } };
