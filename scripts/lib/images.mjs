// ---------------------------------------------------------------------------
//  Image pipeline.
//  Uses `sharp` (installed automatically by npm / the GitHub workflow) to make
//  small, fast, responsive WebP + JPEG versions of every photo. If sharp is not
//  available for any reason the original files are copied instead, so the site
//  still builds and works — just with bigger images.
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

let sharp = null;
let warned = false;

export async function initImages() {
  try {
    sharp = (await import('sharp')).default;
    sharp.cache(false);
    sharp.concurrency(2);
  } catch {
    sharp = null;
  }
  return !!sharp;
}

export const IMAGE_EXT = /\.(jpe?g|png|webp|avif|gif|tiff?|heic|heif)$/i;

// Every image gets AVIF (smallest), WebP and JPEG versions at the same sizes; the
// browser takes the best format it supports and the smallest size that is still
// sharp on its screen. AVIF quality 54 measured equal-or-better than WebP 78 (PSNR)
// while being 8–35 % smaller.
const AVIF = { quality: 54, effort: 4 };
const PRESETS = {
  // member cards: 4:5 smart crop + full uncropped version for the profile sheet
  portrait: { crop: [4, 5], widths: [320, 560], jpg: 560, full: 1400 },
  // PI portrait
  pi: { crop: [4, 5], widths: [480, 800], jpg: 800, full: 1600 },
  // gallery / group photos: keep full frame
  photo: { widths: [640, 1280, 2000], jpg: 1280 },
  // journal covers (in-between sizes: phones get exactly what their screen needs)
  cover: { widths: [240, 360, 480, 600, 720], jpg: 720, v: 'v6' },
  // research figures / misc images
  figure: { widths: [700, 1400], jpg: 1400 },
  // the round photo in the top bar of a signed-in member (36 px; 96 px for sharp screens), built only with signing in
  avatar: { crop: [1, 1], widths: [96], jpg: 96, noAvif: true },
  // tiny graphical abstracts
  toc: { widths: [302], jpg: 302, noAvif: true },
};

export function parseFocus(s) {
  const t = String(s || '').toLowerCase().trim();
  let fx = 0.5, fy = 0.38;
  if (!t) return [fx, fy];
  const nums = t.match(/-?\d+(\.\d+)?/g);
  if (nums && nums.length >= 2) return [clamp01(+nums[0] / 100), clamp01(+nums[1] / 100)];
  if (nums && nums.length === 1) return [fx, clamp01(+nums[0] / 100)];
  if (/top|up|head|face/.test(t)) fy = 0.2;
  if (/center|centre|middle/.test(t)) fy = 0.5;
  if (/bottom|down|low/.test(t)) fy = 0.8;
  if (/left/.test(t)) fx = 0.25;
  if (/right/.test(t)) fx = 0.75;
  return [fx, fy];
}
const clamp01 = (v) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.5);
function cropBox(W, H, ratio, fx, fy) {
  let cw = W, ch = Math.round(W * ratio);
  if (ch > H) { ch = H; cw = Math.round(H / ratio); }
  const left = Math.round(Math.min(Math.max(fx * W - cw / 2, 0), W - cw));
  const top = Math.round(Math.min(Math.max(fy * H - ch / 2, 0), H - ch));
  return { left, top, width: cw, height: ch };
}

function hashFile(abs, extra) {
  const h = crypto.createHash('sha1');
  h.update(fs.readFileSync(abs));
  h.update(String(extra));
  return h.digest('hex').slice(0, 10);
}

function slugify(s) {
  return String(s)
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'img';
}

// Minimal JPEG/PNG/WebP size reader for the no-sharp fallback.
function readSize(buf) {
  try {
    if (buf[0] === 0x89 && buf[1] === 0x50) return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;
      while (i < buf.length) {
        if (buf[i] !== 0xff) { i++; continue; }
        const marker = buf[i + 1];
        const len = buf.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
        }
        i += 2 + len;
      }
    }
    if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
      const fmt = buf.toString('ascii', 12, 16);
      if (fmt === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
      if (fmt === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
      if (fmt === 'VP8L') {
        const b = buf.readUInt32LE(21);
        return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
      }
    }
  } catch { /* ignore */ }
  return { width: 0, height: 0 };
}

/**
 * Process one image.
 * @param {string} srcAbs absolute source path
 * @param {object} o { site: abs _site dir, cache: abs cache dir, group: 'members'|..., name, preset }
 * @returns {Promise<object|null>} { src, srcset, webp, width, height, full?, color }
 */
export async function processImage(srcAbs, o) {
  const preset = PRESETS[o.preset] || PRESETS.figure;
  const key = hashFile(srcAbs, `${o.preset}:${preset.v || 'v5'}:${o.focus || ''}`);
  const base = `${slugify(o.name || path.parse(srcAbs).name)}-${key}`;
  const relDir = `img/${o.group}`;
  const outDir = path.join(o.site, relDir);
  fs.mkdirSync(outDir, { recursive: true });
  const cacheDir = path.join(o.cache, o.group);
  fs.mkdirSync(cacheDir, { recursive: true });
  const metaPath = path.join(cacheDir, base + '.json');

  // Cached?
  if (fs.existsSync(metaPath)) {
    try {
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      let ok = true;
      for (const f of meta.files) {
        const c = path.join(cacheDir, f);
        if (!fs.existsSync(c)) { ok = false; break; }
      }
      if (ok) {
        for (const f of meta.files) fs.copyFileSync(path.join(cacheDir, f), path.join(outDir, f));
        return meta.result;
      }
    } catch { /* rebuild */ }
  }

  if (!sharp) return fallbackCopy(srcAbs, { outDir, relDir, base, o });

  try {
    const files = [];
    const input = sharp(srcAbs, { failOn: 'none' }).rotate(); // honour EXIF orientation
    const meta0 = await input.metadata();
    let W = meta0.width, H = meta0.height;
    if ([5, 6, 7, 8].includes(meta0.orientation)) [W, H] = [H, W];
    if (!W || !H) throw new Error('unreadable image');

    const stats = await sharp(srcAbs, { failOn: 'none' }).rotate().resize(32, 32, { fit: 'inside' }).stats();
    const d = stats.dominant || { r: 40, g: 40, b: 60 };
    const color = `rgb(${d.r},${d.g},${d.b})`;

    const out = async (pipeline, fname, fmt) => {
      const target = path.join(cacheDir, fname);
      if (fmt === 'webp') await pipeline.webp({ quality: 78, effort: 4 }).toFile(target);
      else if (fmt === 'avif') await pipeline.avif(AVIF).toFile(target);
      else if (fmt === 'png') await pipeline.png({ compressionLevel: 9 }).toFile(target);
      else await pipeline.flatten({ background: '#ffffff' }).jpeg({ quality: 80, progressive: true, mozjpeg: true }).toFile(target);
      files.push(fname);
    };

    const result = { color };

    if (preset.crop) {
      const [cw, ch] = preset.crop;
      const ratio = ch / cw;
      // Portrait-aware crop: keep the upper-middle of the photo (where faces
      // usually are). A member can override it with "Focus: top/center/bottom"
      // or "Focus: 50% 30%" in their .txt file.
      const [fx, fy] = parseFocus(o.focus);
      const box = cropBox(W, H, ratio, fx, fy);
      const srcset = [], avif = [];
      for (const w of [...new Set(preset.widths.map((x) => Math.min(x, box.width)))]) {
        const ww = w, hh = Math.round(ww * ratio);
        const f = `${base}-${w}.webp`;
        await out(sharp(srcAbs, { failOn: 'none' }).rotate().extract(box).resize(ww, hh, { fit: 'fill' }), f, 'webp');
        srcset.push(`${relDir}/${f} ${ww}w`);
        if (!preset.noAvif) {
          const fa = `${base}-${w}.avif`;
          await out(sharp(srcAbs, { failOn: 'none' }).rotate().extract(box).resize(ww, hh, { fit: 'fill' }), fa, 'avif');
          avif.push(`${relDir}/${fa} ${ww}w`);
        }
      }
      if (avif.length) result.avif = avif.join(', ');
      const jw = Math.min(preset.jpg, box.width), jh = Math.round(jw * ratio);
      const jf = `${base}-${preset.jpg}.jpg`;
      await out(sharp(srcAbs, { failOn: 'none' }).rotate().extract(box).resize(jw, jh, { fit: 'fill' }), jf, 'jpg');
      Object.assign(result, { webp: srcset.join(', '), src: `${relDir}/${jf}`, width: jw, height: jh });
      if (preset.full) {
        const fw = Math.min(preset.full, W, Math.round(preset.full * W / Math.max(W, H)));
        const fh = Math.round(fw * H / W);
        const ff = `${base}-full.webp`, fj = `${base}-full.jpg`, fa = `${base}-full.avif`;
        await out(sharp(srcAbs, { failOn: 'none' }).rotate().resize(fw, fh, { fit: 'inside' }), ff, 'webp');
        await out(sharp(srcAbs, { failOn: 'none' }).rotate().resize(fw, fh, { fit: 'inside' }), fj, 'jpg');
        await out(sharp(srcAbs, { failOn: 'none' }).rotate().resize(fw, fh, { fit: 'inside' }), fa, 'avif');
        result.full = { webp: `${relDir}/${ff}`, avif: `${relDir}/${fa}`, src: `${relDir}/${fj}`, width: fw, height: fh };
      }
    } else {
      const srcset = [], avif = [];
      const ws = [...new Set(preset.widths.map((w) => Math.min(w, W)))];
      for (const w of ws) {
        const f = `${base}-${w}.webp`;
        await out(sharp(srcAbs, { failOn: 'none' }).rotate().resize({ width: w }), f, 'webp');
        srcset.push(`${relDir}/${f} ${w}w`);
        if (!preset.noAvif && !o.keepPng) {
          const fa = `${base}-${w}.avif`;
          await out(sharp(srcAbs, { failOn: 'none' }).rotate().resize({ width: w }), fa, 'avif');
          avif.push(`${relDir}/${fa} ${w}w`);
        }
      }
      if (avif.length) result.avif = avif.join(', ');
      const jw = Math.min(preset.jpg, W);
      const isPng = /\.png$/i.test(srcAbs) && o.keepPng;
      const jf = `${base}-${jw}.${isPng ? 'png' : 'jpg'}`;
      await out(sharp(srcAbs, { failOn: 'none' }).rotate().resize({ width: jw }), jf, isPng ? 'png' : 'jpg');
      Object.assign(result, { webp: srcset.join(', '), src: `${relDir}/${jf}`, width: jw, height: Math.round(jw * H / W) });
    }

    fs.writeFileSync(metaPath, JSON.stringify({ files, result }));
    for (const f of files) fs.copyFileSync(path.join(cacheDir, f), path.join(outDir, f));
    return result;
  } catch (e) {
    console.warn(`  ! could not process ${path.relative(process.cwd(), srcAbs)}: ${e.message}`);
    if (/\.(heic|heif)$/i.test(srcAbs)) {
      console.warn('    HEIC photos from iPhones are not supported by browsers — please upload a JPG or PNG instead.');
      return null;
    }
    return fallbackCopy(srcAbs, { outDir, relDir, base, o });
  }
}

function fallbackCopy(srcAbs, { outDir, relDir, base, o }) {
  if (!warned) {
    console.warn('  ! sharp is not available: copying original images (site still works, images are larger).');
    warned = true;
  }
  if (/\.(heic|heif|tiff?)$/i.test(srcAbs)) {
    console.warn(`  ! ${path.basename(srcAbs)}: this format cannot be shown in browsers — use JPG or PNG.`);
    return null;
  }
  const ext = path.extname(srcAbs).toLowerCase();
  const f = `${base}${ext}`;
  fs.copyFileSync(srcAbs, path.join(outDir, f));
  const { width, height } = readSize(fs.readFileSync(srcAbs));
  const r = { src: `${relDir}/${f}`, width, height, color: 'rgb(40,44,70)' };
  if (PRESETS[o.preset]?.full) r.full = { src: r.src, width, height };
  return r;
}

/** Generate PNG app icons from an SVG string (needs sharp). */
export async function makeIcons(svg, site) {
  const dir = path.join(site, 'icons');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'icon.svg'), svg);
  if (!sharp) return false;
  const buf = Buffer.from(svg);
  for (const s of [180, 192, 512]) {
    // the iPhone home-screen icon (180) gets no see-through corners: iOS would fill them with black
    const img = sharp(buf, { density: 300 }).resize(s, s);
    await (s === 180 ? img.flatten({ background: '#070a1a' }) : img).png().toFile(path.join(dir, `icon-${s}.png`));
  }
  // maskable icon: safe padding, and the rounded tile's corners filled with the same navy (they were see-through)
  await sharp(buf, { density: 300 }).resize(410, 410).flatten({ background: '#070a1a' })
    .extend({ top: 51, bottom: 51, left: 51, right: 51, background: '#070a1a' })
    .png().toFile(path.join(dir, 'icon-maskable-512.png'));
  return true;
}
