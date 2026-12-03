// Deterministic, dependency-free PNG assets. Run from any working directory.
import { deflateSync } from 'node:zlib';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CHAR_TABLE, PALETTES, SPRITES } from '../sprites.js';
const out = fileURLToPath(new URL('../site/assets/', import.meta.url));
mkdirSync(out, { recursive: true });
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, bytes) {
  const data = Buffer.concat([Buffer.from(type), bytes]);
  const size = Buffer.alloc(4), crc = Buffer.alloc(4);
  size.writeUInt32BE(bytes.length); crc.writeUInt32BE(crc32(data));
  return Buffer.concat([size, data, crc]);
}
function canvas(width, height) {
  const rgba = Buffer.alloc(width * height * 4);
  function rect(x, y, w, h, color) {
    const rgb = color.match(/[a-f\d]{2}/gi).map(v => parseInt(v, 16));
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) {
      if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
      const offset = (yy * width + xx) * 4;
      rgba.set([...rgb.slice(0, 3), rgb[3] ?? 255], offset);
    }
  }
  rect(0, 0, width, height, '#0b1020');
  function save(name) {
    const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4);
    header[8] = 8; header[9] = 6;
    const scanlines = Buffer.alloc((width * 4 + 1) * height);
    for (let y = 0; y < height; y++) rgba.copy(scanlines, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
    writeFileSync(out + name, Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(scanlines)), chunk('IEND', Buffer.alloc(0))]));
  }
  return { rect, save };
}
// Same character-index/palette decoding as drawSprite, with integer pixel blocks.
const lineup = canvas(1280, 400), scale = 4;
const ids = ['hero', 'pioneer', 'art', 'scholar', 'sentinel', 'aide', 'observer'];
ids.forEach((id, n) => {
  const rows = SPRITES[id]['idle-1'], palette = PALETTES[id];
  const x = 36 + n * 176, y = 200 - rows.length * scale / 2;
  for (let yy = 0; yy < rows.length; yy++) for (let xx = 0; xx < rows[yy].length; xx++) {
    const i = CHAR_TABLE.indexOf(rows[yy][xx]);
    if (i > 0) lineup.rect(x + xx * scale, y + yy * scale, scale, scale, palette[i]);
  }
  lineup.rect(x, 310, 128, 4, n === 0 ? '#f2c14e' : '#2fb89a');
});
lineup.save('shot-lineup.png');
// Tiny 3x5 font, only the letters needed for the neutral labels.
const font = {
  A: '010101111101101', C: '111100100100111', D: '110101101101110',
  E: '111100110100111', G: '111100101101111', H: '101101111101101',
  I: '111010010010111', M: '101111111101101', N: '101111111111101',
  O: '111101101101111', P: '110101110100100', Q: '111101101111001',
  R: '110101110101101', S: '111100111001111', T: '111010010010010',
  U: '101101101101111', W: '101101111111101', ' ': '000000000000000',
};
function label(image, text, y, color, size = 8) {
  const x = (1280 - (text.length * 4 - 1) * size) / 2;
  [...text].forEach((letter, i) => {
    const bits = font[letter]; if (!bits) throw new Error('Missing glyph ' + letter);
    for (let j = 0; j < 15; j++) if (bits[j] === '1') image.rect(x + (i * 4 + j % 3) * size, y + Math.floor(j / 3) * size, size, size, color);
  });
}
const force = process.argv.includes('--placeholders');
for (const name of ['map', 'squad', 'settings']) {
  if (!force && existsSync(out + `shot-${name}.png`)) continue; // never overwrite real screenshots
  const image = canvas(1280, 800);
  image.rect(28, 28, 1224, 744, '#2fb89a'); image.rect(36, 36, 1208, 728, '#14213a');
  image.rect(48, 48, 1184, 704, '#1d6f66'); image.rect(52, 52, 1176, 696, '#0b1020');
  label(image, name.toUpperCase(), 308, '#f2c14e');
  label(image, 'SCREENSHOT PENDING', 408, '#e6efe9');
  image.save(`shot-${name}.png`);
}
console.log('Generated lineup; screenshot placeholders only where missing or with --placeholders');
