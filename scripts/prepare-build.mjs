import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// 1. Embed signing secret into generated electron/signingKey.ts (never logged)
const secretPath = path.join(root, 'electron', '.signing-secret');
const outKeyTs = path.join(root, 'electron', 'signingKey.ts');
const envSecret = (process.env.MOONWEEL_SIGNING_KEY || '').trim();
const secret = envSecret
  ? envSecret
  : fs.existsSync(secretPath)
    ? fs.readFileSync(secretPath, 'utf8').trim()
    : 'dev-placeholder-secret';
const mask = crypto.randomBytes(32);
const raw = Buffer.from(secret, 'utf8');
const xored = Array.from(raw, (b, i) => b ^ mask[i % mask.length]);
const maskArr = Array.from(mask);
fs.writeFileSync(
  outKeyTs,
  `// Auto-generated at build time — do not commit\n` +
    `const M = [${maskArr.join(',')}];\n` +
    `const D = [${xored.join(',')}];\n` +
    `export function getSigningKey(): string {\n` +
    `  return Buffer.from(D.map((b, i) => b ^ M[i % M.length])).toString('utf8');\n` +
    `}\n`,
  'utf8'
);

// 2. Decode source pixel-art PNG and render crisp Moonweel Sapphire-Blue badge PNG + multi-size Windows ICO
function readPngRgba(buf) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  if (!buf.subarray(0, 8).equals(sig)) throw new Error('Invalid PNG');
  let off = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0;
  let palette = null, trns = null;
  const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    off += 12 + len;
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'PLTE') {
      palette = data;
    } else if (type === 'tRNS') {
      trns = data;
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }
  const inflated = zlib.inflateSync(Buffer.concat(idat));
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : colorType === 4 ? 2 : 1;
  const stride = Math.ceil((width * bpp * bitDepth) / 8);
  const rawPx = Buffer.alloc(height * stride);
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < height; y++) {
    const f = inflated[y * (stride + 1)];
    const srcOff = y * (stride + 1) + 1;
    const dstOff = y * stride;
    for (let x = 0; x < stride; x++) {
      const v = inflated[srcOff + x];
      const a = x >= bpp ? rawPx[dstOff + x - bpp] : 0;
      const b = y > 0 ? rawPx[dstOff - stride + x] : 0;
      const c = x >= bpp && y > 0 ? rawPx[dstOff - stride + x - bpp] : 0;
      rawPx[dstOff + x] = (
        f === 0 ? v :
        f === 1 ? v + a :
        f === 2 ? v + b :
        f === 3 ? v + Math.floor((a + b) / 2) :
        v + paeth(a, b, c)
      ) & 0xff;
    }
  }
  const rgba = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const di = (y * width + x) * 4;
      const si = y * stride + x * bpp;
      if (colorType === 6) {
        rgba[di] = rawPx[si]; rgba[di + 1] = rawPx[si + 1]; rgba[di + 2] = rawPx[si + 2]; rgba[di + 3] = rawPx[si + 3];
      } else if (colorType === 2) {
        rgba[di] = rawPx[si]; rgba[di + 1] = rawPx[si + 1]; rgba[di + 2] = rawPx[si + 2]; rgba[di + 3] = 255;
      } else if (colorType === 3 && palette) {
        const idx = rawPx[si];
        rgba[di] = palette[idx * 3]; rgba[di + 1] = palette[idx * 3 + 1]; rgba[di + 2] = palette[idx * 3 + 2];
        rgba[di + 3] = trns && idx < trns.length ? trns[idx] : 255;
      } else {
        rgba[di] = rgba[di + 1] = rgba[di + 2] = rawPx[si];
        rgba[di + 3] = colorType === 4 ? rawPx[si + 1] : 255;
      }
    }
  }
  return { width, height, rgba };
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const t = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function encodePngRgba(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  const rows = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) {
    rows[y * (width * 4 + 1)] = 0;
    rgba.copy(rows, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(rows, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

function renderBadge(logo, size) {
  const out = Buffer.alloc(size * size * 4);
  const rad = size * 0.23;
  const border = Math.max(1.5, size * 0.044);
  const half = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = Math.max(rad - x, 0, x - (size - 1 - rad));
      const dy = Math.max(rad - y, 0, y - (size - 1 - rad));
      const dist = Math.hypot(dx, dy);
      if (dist > rad + 0.8) continue;
      const alpha = dist <= rad - 0.5 ? 1 : Math.max(0, (rad + 0.8 - dist) / 1.3);
      const t = (x * 0.65 + y * 1.15) / (1.8 * size);
      let r, g, b;
      if (dist >= rad - border) {
        // Moonweel Ice Cyan (#38bdf8) -> Royal Sapphire (#2563eb) rim
        r = Math.round(56 + (37 - 56) * t);
        g = Math.round(189 + (99 - 189) * t);
        b = Math.round(248 + (235 - 248) * t);
      } else {
        // Deep midnight sapphire gradient with soft radial glow behind the M
        const cd = Math.hypot(x - half, y - half * 0.92) / half;
        const glow = Math.max(0, 1 - cd * 1.12);
        const g2 = glow * glow;
        r = Math.min(255, Math.round(10 + 10 * (1 - t) + 26 * g2));
        g = Math.min(255, Math.round(17 + 16 * (1 - t) + 64 * g2));
        b = Math.min(255, Math.round(34 + 26 * (1 - t) + 128 * g2));
      }
      const di = (y * size + x) * 4;
      out[di] = r; out[di + 1] = g; out[di + 2] = b; out[di + 3] = Math.round(alpha * 255);
    }
  }
  // Supersampled box-averaged centered crowned M so downscaled 16-256px icons stay crisp and symmetrical
  const pad = Math.round(size * 0.13);
  const box = size - pad * 2;
  const scale = Math.min(box / logo.width, box / logo.height);
  const drawW = Math.round(logo.width * scale);
  const drawH = Math.round(logo.height * scale);
  const ox = Math.floor((size - drawW) / 2);
  const oy = Math.floor((size - drawH) / 2);
  for (let y = 0; y < drawH; y++) {
    const sy0 = y / scale;
    const sy1 = Math.min(logo.height, (y + 1) / scale);
    const iy0 = Math.floor(sy0);
    const iy1 = Math.min(logo.height - 1, Math.floor(sy1 - 1e-6));
    for (let x = 0; x < drawW; x++) {
      const sx0 = x / scale;
      const sx1 = Math.min(logo.width, (x + 1) / scale);
      const ix0 = Math.floor(sx0);
      const ix1 = Math.min(logo.width - 1, Math.floor(sx1 - 1e-6));
      let sr = 0, sg = 0, sb = 0, saSum = 0, wSum = 0;
      for (let iy = iy0; iy <= iy1; iy++) {
        const wy = Math.min(sy1, iy + 1) - Math.max(sy0, iy);
        for (let ix = ix0; ix <= ix1; ix++) {
          const wx = Math.min(sx1, ix + 1) - Math.max(sx0, ix);
          const w = wx * wy;
          const si = (iy * logo.width + ix) * 4;
          const a = (logo.rgba[si + 3] / 255) * w;
          sr += logo.rgba[si] * a;
          sg += logo.rgba[si + 1] * a;
          sb += logo.rgba[si + 2] * a;
          saSum += a;
          wSum += w;
        }
      }
      const sa = wSum > 0 ? saSum / wSum : 0;
      if (sa <= 0.01) continue;
      const rSrc = saSum > 0 ? sr / saSum : 0;
      const gSrc = saSum > 0 ? sg / saSum : 0;
      const bSrc = saSum > 0 ? sb / saSum : 0;
      const di = ((oy + y) * size + (ox + x)) * 4;
      const da = out[di + 3] / 255;
      const oa = sa + da * (1 - sa);
      out[di] = Math.round((rSrc * sa + out[di] * da * (1 - sa)) / oa);
      out[di + 1] = Math.round((gSrc * sa + out[di + 1] * da * (1 - sa)) / oa);
      out[di + 2] = Math.round((bSrc * sa + out[di + 2] * da * (1 - sa)) / oa);
      out[di + 3] = Math.round(oa * 255);
    }
  }
  return encodePngRgba(size, size, out);
}

function buildIco(entries) {
  const header = Buffer.alloc(6 + entries.length * 16);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  let offset = header.length;
  entries.forEach((e, i) => {
    const o = 6 + i * 16;
    header[o] = e.size >= 256 ? 0 : e.size;
    header[o + 1] = e.size >= 256 ? 0 : e.size;
    header[o + 2] = 0;
    header[o + 3] = 0;
    header.writeUInt16LE(1, o + 4);
    header.writeUInt16LE(32, o + 6);
    header.writeUInt32LE(e.png.length, o + 8);
    header.writeUInt32LE(offset, o + 12);
    offset += e.png.length;
  });
  return Buffer.concat([header, ...entries.map((e) => e.png)]);
}

const buildDir = path.join(root, 'build');
const pubDir = path.join(root, 'public');
fs.mkdirSync(buildDir, { recursive: true });
fs.mkdirSync(pubDir, { recursive: true });

const logoSrc = path.join(root, 'assets', 'logo.png');
const logo = readPngRgba(fs.readFileSync(logoSrc));
const sizes = [16, 24, 32, 48, 64, 128, 256];
const rendered = sizes.map((size) => ({ size, png: renderBadge(logo, size) }));
const png512 = renderBadge(logo, 512);
const png256 = rendered.find((e) => e.size === 256).png;

fs.writeFileSync(path.join(buildDir, 'icon.png'), png512);
fs.writeFileSync(path.join(buildDir, 'icon.ico'), buildIco(rendered));
fs.writeFileSync(path.join(pubDir, 'icon.png'), png256);
fs.copyFileSync(logoSrc, path.join(pubDir, 'logo.png'));
console.log('prepare-build OK: generated signingKey.ts, sapphire build/icon.png (512px), build/icon.ico (16-256px)');
