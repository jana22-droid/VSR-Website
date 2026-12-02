// ===========================================================================
//  Hero scene: a rotating [8]cycloparaphenylene nanohoop (ball-and-stick, 3D)
//  with small aromatic molecules drifting in depth. Photons (in the theme's glow
//  colour) strike the hoop, the excitation spreads around the ring, and the
//  molecule relaxes by emitting light (cool = fluorescence, warm = phosphorescence).
//  Drag to turn the hoop, tap to fire a photon.
//  Pure Canvas 2D. Atoms and bonds are shaded once, pixel by pixel, like a small
//  studio render (key and fill light, glossy highlight, softbox reflection,
//  Fresnel edge, rim light in the theme colour), then only copied each frame,
//  so it looks rendered but costs no more than flat sprites.
//  The molecule is always placed beside/above the text, never behind it.
// ===========================================================================

const TAU = Math.PI * 2;
// albedo in linear light, in the site's palette: indigo carbon, lavender-white hydrogen, rose oxygen
const ELEM = {
  C: { r: 0.36, albedo: [0.07, 0.095, 0.58] },
  H: { r: 0.22, albedo: [0.8, 0.82, 0.92] },
  O: { r: 0.34, albedo: [0.85, 0.05, 0.11] },
};

// ---------------------------------------------------------------- geometry --
function cpp(n = 8) {
  const atoms = [], bonds = [];
  const a = 1.40, inter = 1.49;
  const R = (2 * a + inter) / (2 * Math.sin(Math.PI / n));
  const add = (el, p) => { atoms.push({ el, p }); return atoms.length - 1; };
  const rings = [];
  for (let k = 0; k < n; k++) {
    const th = (TAU * k) / n;
    const c = [R * Math.cos(th), R * Math.sin(th), 0];
    const t = [-Math.sin(th), Math.cos(th), 0];
    const rad = [Math.cos(th), Math.sin(th), 0];
    const tilt = (k % 2 ? 1 : -1) * 0.42; // alternating ring torsion, as in real CPPs
    const u = [rad[0] * Math.sin(tilt), rad[1] * Math.sin(tilt), Math.cos(tilt)];
    const P = (s, v) => [c[0] + s * t[0] + v * u[0], c[1] + s * t[1] + v * u[1], c[2] + s * t[2] + v * u[2]];
    const hw = a * Math.sin(Math.PI / 3);
    const ids = [add('C', P(-a, 0)), add('C', P(-a / 2, hw)), add('C', P(a / 2, hw)), add('C', P(a, 0)), add('C', P(a / 2, -hw)), add('C', P(-a / 2, -hw))];
    for (let i = 0; i < 6; i++) bonds.push([ids[i], ids[(i + 1) % 6], 1]);
    const hh = hw + 0.94;
    const hs = [add('H', P(-a / 2 - 0.54, hh)), add('H', P(a / 2 + 0.54, hh)), add('H', P(a / 2 + 0.54, -hh)), add('H', P(-a / 2 - 0.54, -hh))];
    bonds.push([ids[1], hs[0], 0], [ids[2], hs[1], 0], [ids[4], hs[2], 0], [ids[5], hs[3], 0]);
    rings.push({ ids, all: [...ids, ...hs] });
  }
  for (let k = 0; k < n; k++) bonds.push([rings[k].ids[3], rings[(k + 1) % n].ids[0], 1]);
  return { atoms, bonds, rings, radius: R + 2.4 };
}

// fused aromatic rings on a hexagonal lattice (benzene, naphthalene, pyrene …)
function pah(cells, extras = {}) {
  const a = 1.40, atoms = [], bonds = [], key = new Map(), bset = new Set();
  const vid = (x, y) => {
    const k = `${Math.round(x * 100)},${Math.round(y * 100)}`;
    if (!key.has(k)) { key.set(k, atoms.length); atoms.push({ el: 'C', p: [x, y, 0] }); }
    return key.get(k);
  };
  for (const [q, r] of cells) {
    const cx = Math.sqrt(3) * a * (q + r / 2), cy = 1.5 * a * r;
    const v = [];
    for (let i = 0; i < 6; i++) { const ang = Math.PI / 6 + (i * TAU) / 6; v.push(vid(cx + a * Math.cos(ang), cy + a * Math.sin(ang))); }
    for (let i = 0; i < 6; i++) {
      const x = Math.min(v[i], v[(i + 1) % 6]), y = Math.max(v[i], v[(i + 1) % 6]);
      if (!bset.has(`${x}-${y}`)) { bset.add(`${x}-${y}`); bonds.push([x, y, 1]); }
    }
  }
  const nC = atoms.length;
  const nb = Array.from({ length: nC }, () => []);
  for (const [i, j] of bonds) { nb[i].push(j); nb[j].push(i); }
  let hIndex = 0;
  for (let i = 0; i < nC; i++) {
    if (nb[i].length !== 2) continue;
    const p = atoms[i].p;
    const mx = (atoms[nb[i][0]].p[0] + atoms[nb[i][1]].p[0]) / 2, my = (atoms[nb[i][0]].p[1] + atoms[nb[i][1]].p[1]) / 2;
    let dx = p[0] - mx, dy = p[1] - my;
    const l = Math.hypot(dx, dy) || 1;
    dx /= l; dy /= l;
    const sub = extras[hIndex++];
    if (sub === 'OH') {
      const o = atoms.push({ el: 'O', p: [p[0] + 1.36 * dx, p[1] + 1.36 * dy, 0] }) - 1;
      const rx = dx * Math.cos(1.9) - dy * Math.sin(1.9), ry = dx * Math.sin(1.9) + dy * Math.cos(1.9);
      const h = atoms.push({ el: 'H', p: [atoms[o].p[0] + 0.97 * rx, atoms[o].p[1] + 0.97 * ry, 0] }) - 1;
      bonds.push([i, o, 1], [o, h, 0]);
    } else if (sub === 'O') {
      bonds.push([i, atoms.push({ el: 'O', p: [p[0] + 1.22 * dx, p[1] + 1.22 * dy, 0] }) - 1, 2]);
    } else {
      bonds.push([i, atoms.push({ el: 'H', p: [p[0] + 1.08 * dx, p[1] + 1.08 * dy, 0] }) - 1, 0]);
    }
  }
  let sx = 0, sy = 0;
  for (const at of atoms) { sx += at.p[0]; sy += at.p[1]; }
  sx /= atoms.length; sy /= atoms.length;
  let rad = 0;
  for (const at of atoms) { at.p[0] -= sx; at.p[1] -= sy; rad = Math.max(rad, Math.hypot(at.p[0], at.p[1])); }
  return { atoms, bonds, radius: rad + 0.6 };
}

// each bond starts and ends where it leaves the spheres of its atoms (fractions of its length),
// so a bond pointing at the viewer comes out of the sphere's surface instead of being painted across it
function bondEnds(mol) {
  for (const b of mol.bonds) {
    const P = mol.atoms[b[0]].p, Q = mol.atoms[b[1]].p, L = Math.hypot(P[0] - Q[0], P[1] - Q[1], P[2] - Q[2]);
    b.fa = Math.min(0.45, (ELEM[mol.atoms[b[0]].el].r * 1.15 * 0.92) / L);
    b.fb = Math.min(0.45, (ELEM[mol.atoms[b[1]].el].r * 1.15 * 0.92) / L);
  }
  return mol;
}

// ----------------------------------------------------------------- shading --
// A tiny offline "renderer": every pixel of an atom or bond gets a surface normal and is lit
// like a studio shot. Screen y points down, the viewer looks along -z.
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const unit = (v) => { const l = Math.hypot(v[0], v[1], v[2]); return [v[0] / l, v[1] / l, v[2] / l]; };
const KEY = unit([-0.55, -0.62, 0.56]);   // main light, top left
const FILL = unit([0.78, 0.18, 0.6]);     // soft fill from the right
const HALF = unit([KEY[0], KEY[1], KEY[2] + 1]);
const BOX = unit([-0.4, -0.6, 0.69]);     // the softbox seen in reflections
const srgb = (v) => Math.round(255 * Math.pow(clamp01(v / (1 + 0.15 * v)), 1 / 2.2)); // soft roll-off, then gamma
function shade(nx, ny, nz, albedo, rim, out) {
  const ndl = Math.max(0, nx * KEY[0] + ny * KEY[1] + nz * KEY[2]);
  const ndf = Math.max(0, nx * FILL[0] + ny * FILL[1] + nz * FILL[2]);
  const ndh = Math.max(0, nx * HALF[0] + ny * HALF[1] + nz * HALF[2]);
  const ndv = Math.max(0, nz);
  const fres = 0.04 + 0.96 * Math.pow(1 - ndv, 5);                    // glossy plastic (Schlick)
  const rx = 2 * ndv * nx, ry = 2 * ndv * ny, rz = 2 * ndv * nz - 1;   // reflected view ray
  const box = Math.pow(clamp01((rx * BOX[0] + ry * BOX[1] + rz * BOX[2] - 0.8) / 0.16), 1.6);
  const env = 0.06 + 0.2 * clamp01(-ry) + 5 * box;                     // bright above, dark floor, softbox
  const ao = 0.7 + 0.3 * ndv;                                           // a little occlusion towards the edge
  const diff = (0.05 + 0.95 * ndl + 0.2 * ndf) * ao;
  const spec = 1.25 * Math.pow(ndh, 110) + 0.1 * Math.pow(ndh, 9);
  const rimF = 0.5 * Math.pow(1 - ndv, 3);
  for (let i = 0; i < 3; i++) out[i] = albedo[i] * diff + spec + fres * env + rim[i] * rimF;
  return out;
}
function bakeSphere(albedo, size, rim) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const img = g.createImageData(size, size), d = img.data, col = [0, 0, 0];
  const R = size / 2 - 1, mid = size / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5 - mid) / R, dy = (y + 0.5 - mid) / R, r2 = dx * dx + dy * dy;
      const cover = clamp01((1 - Math.sqrt(r2)) * R + 0.5);             // anti-aliased edge
      if (cover <= 0) continue;
      shade(dx, dy, Math.sqrt(Math.max(0, 1 - r2)), albedo, rim, col);
      const i = (y * size + x) * 4;
      d[i] = srgb(col[0]); d[i + 1] = srgb(col[1]); d[i + 2] = srgb(col[2]); d[i + 3] = Math.round(cover * 255);
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}
// a bond: a lit cylinder seen from the side (drawn stretched and rotated onto each bond)
function bakeBond(albedo, h, rim) {
  const w = 4, c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d');
  const img = g.createImageData(w, h), d = img.data, col = [0, 0, 0];
  const half = h / 2 - 0.75;
  for (let y = 0; y < h; y++) {
    const v = (y + 0.5 - h / 2) / half, cover = clamp01((1 - Math.abs(v)) * half + 0.5);
    if (cover <= 0) continue;
    shade(0, v, Math.sqrt(Math.max(0, 1 - v * v)), albedo, rim, col);
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      d[i] = srgb(col[0]); d[i + 1] = srgb(col[1]); d[i + 2] = srgb(col[2]); d[i + 3] = Math.round(cover * 255);
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}
function glowSprite(rgb, size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  const r = size / 2;
  const grd = g.createRadialGradient(r, r, 0, r, r, r);
  grd.addColorStop(0, `rgba(${rgb},0.95)`); grd.addColorStop(0.25, `rgba(${rgb},0.45)`); grd.addColorStop(1, `rgba(${rgb},0)`);
  g.fillStyle = grd;
  g.fillRect(0, 0, size, size);
  return c;
}

// ------------------------------------------------------------------ maths --
const Rx = (a) => { const c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, -s, 0, s, c]; };
const Ry = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, s, 0, 1, 0, -s, 0, c]; };
const Rz = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, s, c, 0, 0, 0, 1]; };
function mm(A, B) {
  const o = new Array(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) o[i * 3 + j] = A[i * 3] * B[j] + A[i * 3 + 1] * B[3 + j] + A[i * 3 + 2] * B[6 + j];
  return o;
}
const mul = (m, p) => [m[0] * p[0] + m[1] * p[1] + m[2] * p[2], m[3] * p[0] + m[4] * p[1] + m[5] * p[2], m[6] * p[0] + m[7] * p[1] + m[8] * p[2]];

// =================================================================== scene ==
export function initHero(canvas) {
  const ctx = canvas.getContext('2d', { alpha: true });
  if (!ctx) return;
  const root = document.documentElement;
  const hero = canvas.closest('[data-hero]') || canvas.parentElement;
  const copy = hero.querySelector('.hero-copy');
  const tiles = hero.parentElement && hero.parentElement.querySelector('.stats');
  // glow colour of the site theme (white or a single accent), read from the CSS
  const glowRGB = () => {
    const v = getComputedStyle(root).getPropertyValue('--glow-rgb').trim().replace(/\s+/g, '');
    return /^\d{1,3},\d{1,3},\d{1,3}$/.test(v) ? v : '255,255,255';
  };
  let G = glowRGB();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const coarse = matchMedia('(pointer: coarse)').matches;
  let theme = root.dataset.theme === 'light' ? 'light' : 'dark';
  let W = 0, H = 0, dpr = 1, running = false, visible = true, raf = 0, last = 0, wide = true;
  let resting = false; // a page is opening over the home page: the molecule rests until the route changes
  let fadeFrom = 1, fadeGrad = null; // the bottom of the picture fades out from this height on (see --fade in the CSS)
  let quality = coarse || (navigator.hardwareConcurrency || 4) <= 4 ? 1 : 2;
  const frameTimes = [];

  const hoop = bondEnds(cpp(8));
  const smallDefs = [
    { mol: bondEnds(pah([[0, 0], [1, 0]], { 0: 'OH' })), d: [0.56, 0.12], m: [0.11, 0.3], z: 0.55, s: 0.45, spin: 0.25 },
    { mol: bondEnds(pah([[0, 0], [1, 0], [0, 1], [1, 1]])), d: [0.95, 0.15], m: [0.9, 0.86], z: 0.35, s: 0.4, spin: -0.18 },
    { mol: bondEnds(pah([[0, 0], [1, 0], [2, 0]], { 4: 'O', 5: 'O' })), d: [0.58, 0.9], m: null, z: 0.45, s: 0.42, spin: 0.15 },
    { mol: bondEnds(pah([[0, 0]])), d: [0.96, 0.8], m: null, z: 0.25, s: 0.55, spin: -0.3 },
  ];
  smallDefs.forEach((m, i) => { m.yaw = i; m.pitch = 0.6 * i; m.phase = i * 1.7; });

  let dust = [];
  function makeDust() {
    const n = Math.round((W * H) / (quality > 1 ? 9000 : 15000));
    dust = Array.from({ length: Math.min(n, 140) }, () => ({
      x: Math.random(), y: Math.random(), z: Math.random(), tw: Math.random() * TAU,
      vx: (Math.random() - 0.5) * 0.004, vy: (Math.random() - 0.5) * 0.004,
    }));
  }

  // glowC: excitation on the ring · glowV: incoming photon · glowF / glowP: fluorescence (cool) and
  // phosphorescence (warm), kept faintly tinted so the two kinds of emitted light stay distinguishable
  let sprites = {}, bondTex = {}, glowC, glowP, glowV, glowF;
  function buildSprites() {
    const size = Math.round(64 * dpr);
    // rim light in the theme's glow colour, so the molecule sits in the page's light
    const rim = G.split(',').map((v) => Math.pow(+v / 255, 2.2) * (theme === 'light' ? 0.35 : 0.55));
    sprites = {}; bondTex = {};
    for (const [k, v] of Object.entries(ELEM)) { sprites[k] = bakeSphere(v.albedo, size, rim); bondTex[k] = bakeBond(v.albedo, Math.round(24 * dpr), rim); }
    glowC = glowSprite(theme === 'light' ? '8,145,178' : '34,211,238', size);
    glowV = glowSprite(theme === 'light' ? '109,40,217' : '167,139,250', size);
    glowF = glowSprite(theme === 'light' ? '8,145,178' : '34,211,238', size);
    glowP = glowSprite(theme === 'light' ? '219,39,119' : '244,114,182', size);
  }

  // state
  let spin = 0, yaw = 0, vyaw = 0, tilt = -1.0, tiltX = 0, tiltY = 0, tTiltX = 0, tTiltY = 0, time = 0;
  const n = hoop.rings.length;
  const excite = new Float32Array(n), ex2 = new Float32Array(n);
  const photons = [];
  let nextPhoton = 1.0;
  let center = [0, 0], scale = 1, textBox = null, zoneB = 0;
  const proj = hoop.atoms.map(() => ({ x: 0, y: 0, z: 0, s: 1 }));
  const items = [];
  for (const b of hoop.bonds) items.push({ z: 0, b });
  for (let i = 0; i < hoop.atoms.length; i++) items.push({ z: 0, i });

  let sized = '';
  function layout() {
    const r = canvas.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return; // hidden (another page is shown): keep everything as it is
    W = r.width; H = r.height;
    dpr = Math.min(window.devicePixelRatio || 1, quality > 1 ? 2 : 1.5);
    // returning to the same size (e.g. coming back to the home page): nothing needs rebuilding
    const key = `${Math.round(W)}x${Math.round(H)}@${dpr}:${theme}:${quality}`;
    const same = key === sized;
    sized = key;
    if (!same) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
    // beside the text, unless the page gives the molecule its own space above the text (--zone, on upright tablets)
    wide = !getComputedStyle(hero).getPropertyValue('--zone').trim();
    const topH = (parseFloat(getComputedStyle(root).getPropertyValue('--topbar-h')) || 60) + 8;
    const cb = copy ? copy.getBoundingClientRect() : null;
    textBox = cb ? { l: cb.left - r.left, t: cb.top - r.top, r: cb.right - r.left, b: cb.bottom - r.top } : null;
    let radiusPx;
    if (wide) {
      const left = textBox ? Math.max(textBox.r + 40, W * 0.5) : W * 0.55;
      // between the menu bar and the number tiles (they overlap the bottom of the hero)
      const st = tiles ? tiles.getBoundingClientRect() : null;
      const floor = st && st.height ? Math.min(H, Math.max(topH + 160, st.top - r.top)) : H;
      center = [left + (W - left) / 2, (topH + floor) / 2];
      radiusPx = Math.min((W - left) / 2 * 0.9, (floor - topH) * 0.41);
    } else {
      const bottom = textBox ? textBox.t - 16 : H * 0.45;
      zoneB = bottom;
      center = [W / 2, (topH + bottom) / 2];
      radiusPx = Math.max(40, Math.min(W * 0.4, (bottom - topH) / 2 * 0.92));
    }
    scale = radiusPx / hoop.radius;
    // the fade at the bottom, drawn into the picture (as the CSS mask it replaces would show it)
    const f = parseFloat(getComputedStyle(canvas).getPropertyValue('--fade'));
    fadeFrom = f > 0 && f < 1 ? f : 1;
    if (fadeFrom < 1) {
      fadeGrad = ctx.createLinearGradient(0, fadeFrom * H, 0, H);
      fadeGrad.addColorStop(0, 'rgba(0,0,0,0)');
      fadeGrad.addColorStop(1, 'rgba(0,0,0,1)');
    }
    if (!same) { buildSprites(); makeDust(); }
  }
  const T = (dark, light) => (theme === 'light' ? light : dark);

  // ---------------------------------------------------------------- photons
  function nearestRing(x, y) {
    let best = 0, bd = Infinity;
    for (let k = 0; k < n; k++) {
      const p = proj[hoop.rings[k].ids[0]];
      const d = Math.hypot(p.x - x, p.y - y) + p.z * 2;
      if (d < bd) { bd = d; best = k; }
    }
    return best;
  }
  function firePhoton(ring, sx, sy) {
    photons.push({ kind: 'abs', ring, x0: sx, y0: sy, t: 0, dur: 1.0 + Math.random() * 0.25, phase: Math.random() * TAU });
  }
  function autoPhoton() {
    const ring = Math.floor(Math.random() * n);
    let sx, sy;
    if (wide) { sx = W + 30; sy = H * (0.1 + Math.random() * 0.5); }
    else { sx = W * (0.15 + Math.random() * 0.7); sy = -30; }
    firePhoton(ring, sx, sy);
  }
  function emit(ring) {
    const p = proj[hoop.rings[ring].ids[0]];
    let dx = p.x - center[0], dy = p.y - center[1];
    const l = Math.hypot(dx, dy) || 1;
    dx /= l; dy /= l;
    if (wide && dx < 0) dx = -dx;     // never fly across the text
    if (!wide && dy > 0) dy = -dy;
    photons.push({ kind: Math.random() < 0.65 ? 'fl' : 'ph', x0: p.x, y0: p.y, dx, dy, t: 0, dur: 1.5, phase: Math.random() * TAU });
  }

  // ---------------------------------------------------------------- drawing
  function drawWave(x0, y0, x1, y1, color, alpha, amp, phase, width) {
    const dx = x1 - x0, dy = y1 - y0, L = Math.hypot(dx, dy);
    if (L < 2) return;
    const nx = -dy / L, ny = dx / L;
    ctx.beginPath();
    const steps = Math.max(8, Math.round(L / 6));
    for (let i = 0; i <= steps; i++) {
      const f = i / steps;
      const w = Math.sin(f * L * 0.09 + phase) * amp * Math.sin(Math.PI * f);
      const x = x0 + dx * f + nx * w, y = y0 + dy * f + ny * w;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = color; ctx.globalAlpha = alpha; ctx.lineWidth = width;
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  function glow(img, x, y, r, a) {
    ctx.globalCompositeOperation = theme === 'light' ? 'source-over' : 'lighter';
    ctx.globalAlpha = a;
    ctx.drawImage(img, x - r, y - r, r * 2, r * 2);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }
  // a shaded cylinder from p to q, each half in the colour of its atom; its lit side always faces the key light
  function bond(p, q, w, alpha, elA, elB, fa, fb) {
    const dx = q.x - p.x, dy = q.y - p.y, L = Math.hypot(dx, dy);
    if (L < 0.5) return;
    const c = dx / L, s = dy / L, f = dy * KEY[0] - dx * KEY[1] < 0 ? -1 : 1;
    const x0 = L * fa, x1 = L * (1 - fb), mid = L / 2;  // from sphere surface to sphere surface
    if (x1 - x0 < 0.5) return;
    ctx.globalAlpha = alpha;
    ctx.setTransform(dpr * c, dpr * s, -dpr * s * f, dpr * c * f, dpr * p.x, dpr * p.y);
    if (elA === elB) ctx.drawImage(bondTex[elA], x0, -w / 2, x1 - x0, w); // most bonds: one piece
    else { ctx.drawImage(bondTex[elA], x0, -w / 2, mid - x0 + 0.6, w); ctx.drawImage(bondTex[elB], mid, -w / 2, x1 - mid, w); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function drawSmall(sm, dt) {
    const pos = wide ? sm.d : sm.m;
    if (!pos) return;
    sm.yaw += sm.spin * dt; sm.pitch += sm.spin * 0.6 * dt;
    const cx = pos[0] * W + tiltY * 40 * sm.z, cy = pos[1] * (wide ? H : zoneB) + Math.sin(time * 0.5 + sm.phase) * 10 + tiltX * 40 * sm.z;
    const sc = scale * sm.s;
    const m = mm(Ry(sm.yaw), Rx(sm.pitch));
    const pts = sm.mol.atoms.map((a) => { const q = mul(m, a.p); const s = 22 / (22 + q[2]); return { x: cx + q[0] * sc * s, y: cy + q[1] * sc * s, z: q[2], s }; });
    const list = [];
    for (const b of sm.mol.bonds) list.push({ z: (pts[b[0]].z + pts[b[1]].z) / 2 + 0.01, b });
    pts.forEach((p, i) => list.push({ z: p.z, i }));
    list.sort((a, b) => b.z - a.z);
    const alpha = T(0.32 + 0.4 * sm.z, 0.26 + 0.34 * sm.z);
    const at = sm.mol.atoms;
    for (const it of list) {
      if (it.b) {
        const p = pts[it.b[0]], q = pts[it.b[1]];
        bond(p, q, sc * 0.2 * ((p.s + q.s) / 2) * (it.b[2] === 0 ? 0.75 : 1), alpha, at[it.b[0]].el, at[it.b[1]].el, it.b.fa, it.b.fb);
      } else {
        const p = pts[it.i], r = ELEM[sm.mol.atoms[it.i].el].r * sc * p.s * 1.15;
        ctx.globalAlpha = alpha;
        ctx.drawImage(sprites[sm.mol.atoms[it.i].el], p.x - r, p.y - r, r * 2, r * 2);
      }
    }
    ctx.globalAlpha = 1;
  }

  function frame(dt) {
    if (!sized) return; // not laid out yet (canvas not visible)
    time += dt;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.lineCap = 'round';

    // dust
    const dustCol = T('199,210,254', '79,70,229');
    for (const d of dust) {
      d.x = (d.x + d.vx * dt + 1) % 1; d.y = (d.y + d.vy * dt + 1) % 1;
      const a = (0.25 + 0.55 * d.z) * (0.6 + 0.4 * Math.sin(time * 1.3 + d.tw)) * T(0.8, 0.35);
      ctx.fillStyle = `rgba(${dustCol},${a.toFixed(3)})`;
      const s = 0.6 + d.z * 1.6;
      ctx.fillRect(d.x * W + tiltY * 30 * d.z, d.y * H + tiltX * 30 * d.z, s, s);
    }
    if (quality > 0) for (const sm of smallDefs) drawSmall(sm, dt);

    // hoop orientation: spins about its own axis like a wheel, tilted toward the viewer
    tiltX += (tTiltX - tiltX) * Math.min(1, dt * 3);
    tiltY += (tTiltY - tiltY) * Math.min(1, dt * 3);
    if (!reduced) spin += dt * 0.32;
    yaw += vyaw * dt;
    vyaw *= Math.exp(-dt * 1.6);
    const autoYaw = reduced ? 0 : Math.sin(time * 0.23) * 0.45;
    const M = mm(Ry(yaw + autoYaw + tiltY * 0.5), mm(Rx(tilt + tiltX * 0.35), Rz(spin)));
    const F = 26;
    for (let i = 0; i < hoop.atoms.length; i++) {
      const q = mul(M, hoop.atoms[i].p);
      const s = F / (F + q[2]);
      const P = proj[i];
      P.x = center[0] + q[0] * scale * s; P.y = center[1] + q[1] * scale * s; P.z = q[2]; P.s = s;
    }
    // excitation (exciton) hops around the ring and decays
    for (let k = 0; k < n; k++) ex2[k] = excite[k] * (1 - dt * 0.85) + (excite[(k + 1) % n] + excite[(k + n - 1) % n] - 2 * excite[k]) * dt * 1.8;
    let peak = 0;
    for (let k = 0; k < n; k++) { excite[k] = Math.max(0, ex2[k]); peak = Math.max(peak, excite[k]); }

    for (const it of items) it.z = it.b ? (proj[it.b[0]].z + proj[it.b[1]].z) / 2 + 0.02 : proj[it.i].z;
    items.sort((a, b) => b.z - a.z);
    const zr = hoop.radius, ha = hoop.atoms;
    for (const it of items) {
      // far side slightly faded into the background (depth haze), near side solid
      const depth = 0.8 + 0.2 * (1 - (it.z + zr) / (2 * zr));
      if (it.b) {
        const p = proj[it.b[0]], q = proj[it.b[1]];
        bond(p, q, scale * 0.24 * ((p.s + q.s) / 2) * (it.b[2] === 0 ? 0.72 : 1), depth, ha[it.b[0]].el, ha[it.b[1]].el, it.b.fa, it.b.fb);
      } else {
        const a = hoop.atoms[it.i], p = proj[it.i];
        const r = ELEM[a.el].r * scale * p.s * 1.15;
        ctx.globalAlpha = depth;
        ctx.drawImage(sprites[a.el], p.x - r, p.y - r, r * 2, r * 2);
      }
    }
    ctx.globalAlpha = 1;

    for (let k = 0; k < n; k++) {
      const e = Math.min(1, excite[k]);
      if (e < 0.02) continue;
      for (const id of hoop.rings[k].ids) {
        const p = proj[id];
        glow(glowC, p.x, p.y, scale * 1.7 * p.s * (0.7 + e * 0.6), e * T(0.6, 0.35));
      }
    }
    const R0 = hoop.radius * scale * 1.35;
    glow(glowV, center[0], center[1], R0, (Math.min(1, peak) * 0.3 + 0.1) * T(1, 0.45));

    // photons
    for (let i = photons.length - 1; i >= 0; i--) {
      const ph = photons[i];
      ph.t += dt / ph.dur;
      if (ph.kind === 'abs') {
        const tgt = proj[hoop.rings[ph.ring].ids[0]];
        const f = Math.min(1, ph.t), e = f * f * (3 - 2 * f), tl = Math.max(0, e - 0.35);
        const hx = ph.x0 + (tgt.x - ph.x0) * e, hy = ph.y0 + (tgt.y - ph.y0) * e;
        drawWave(ph.x0 + (tgt.x - ph.x0) * tl, ph.y0 + (tgt.y - ph.y0) * tl, hx, hy, T('#c4b5fd', '#7c3aed'), 0.95, 7, ph.phase - time * 18, 2.2);
        glow(glowV, hx, hy, 16, 0.9);
        if (ph.t >= 1) {
          excite[ph.ring] = Math.min(2.2, excite[ph.ring] + 1.6);
          photons.splice(i, 1);
          ph.emitAt = time + 0.9 + Math.random() * 0.5;
          pendingEmit.push({ at: ph.emitAt, ring: (ph.ring + 2 + Math.floor(Math.random() * 4)) % n });
        }
      } else {
        const L = Math.max(W, H) * 0.6, f = ph.t;
        const hx = ph.x0 + ph.dx * L * f, hy = ph.y0 + ph.dy * L * f;
        const tf = Math.max(0, f - 0.25);
        const fade = 1 - f;
        drawWave(ph.x0 + ph.dx * L * tf, ph.y0 + ph.dy * L * tf, hx, hy, ph.kind === 'fl' ? T('#67e8f9', '#0891b2') : T('#f9a8d4', '#db2777'), fade, 6, ph.phase - time * 16, 2);
        glow(ph.kind === 'fl' ? glowF : glowP, hx, hy, 14, fade);
        if (ph.t >= 1) photons.splice(i, 1);
      }
    }
    for (let i = pendingEmit.length - 1; i >= 0; i--) if (time >= pendingEmit[i].at) { emit(pendingEmit[i].ring); pendingEmit.splice(i, 1); }

    if (!reduced) {
      nextPhoton -= dt;
      if (nextPhoton <= 0 && photons.length < 4) { autoPhoton(); nextPhoton = 2.6 + Math.random() * 1.8; }
    }
    // the fade at the bottom: what is drawn there is taken away more and more towards the bottom edge ("destination-out"
    // changes nothing outside the strip it fills)
    if (fadeFrom < 1) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = fadeGrad;
      ctx.fillRect(0, fadeFrom * H, W, H - fadeFrom * H);
      ctx.globalCompositeOperation = 'source-over';
    }
  }
  const pendingEmit = [];

  // ------------------------------------------------------------------- loop
  function loop(t) {
    raf = 0;
    if (!running) return;
    const dt = Math.min(0.05, (t - (last || t)) / 1000);
    last = t;
    frame(dt);
    frameTimes.push(dt);
    if (frameTimes.length >= 90) {
      const avg = frameTimes.reduce((a, b) => a + b, 0) / frameTimes.length;
      frameTimes.length = 0;
      if (avg > 0.026 && quality > 0) { quality--; layout(); } // simplify if a device struggles
    }
    raf = requestAnimationFrame(loop);
  }
  function start() {
    if (running || resting || !visible || document.hidden || root.dataset.route !== 'home') return;
    running = true; last = 0;
    if (!raf) raf = requestAnimationFrame(loop);
  }
  function stop() { running = false; if (raf) cancelAnimationFrame(raf); raf = 0; }

  // ----------------------------------------------------------- interaction
  let dragging = false, lastX = 0, lastY = 0, moved = 0, pid = null, lastMoveT = 0;
  canvas.addEventListener('pointerdown', (e) => {
    dragging = true; pid = e.pointerId; lastX = e.clientX; lastY = e.clientY; moved = 0; lastMoveT = performance.now();
    try { canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
  });
  canvas.addEventListener('pointermove', (e) => {
    const r = canvas.getBoundingClientRect();
    if (!coarse) {
      tTiltY = ((e.clientX - r.left) / r.width - 0.5) * 0.8;
      tTiltX = ((e.clientY - r.top) / r.height - 0.5) * 0.6;
    }
    if (!dragging || e.pointerId !== pid) return;
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    const now = performance.now(), dtm = Math.max(8, now - lastMoveT);
    lastX = e.clientX; lastY = e.clientY; lastMoveT = now;
    moved += Math.abs(dx) + Math.abs(dy);
    yaw += dx * 0.01;
    tilt = Math.max(-1.55, Math.min(-0.2, tilt + dy * 0.006));
    vyaw = Math.max(-5, Math.min(5, (dx * 0.01) / (dtm / 1000)));
    if (!running) frame(0);
  });
  const up = (e) => {
    if (!dragging || e.pointerId !== pid) return;
    dragging = false;
    if (moved < 8 && e.type === 'pointerup') {
      const r = canvas.getBoundingClientRect();
      const x = e.clientX - r.left, y = e.clientY - r.top;
      firePhoton(nearestRing(x, y), x, y);
      start();
    }
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('pointerleave', () => { tTiltX = 0; tTiltY = 0; });

  // --------------------------------------------------------------- lifecycle
  let rt = 0;
  const ro = new ResizeObserver(() => { cancelAnimationFrame(rt); rt = requestAnimationFrame(() => { layout(); if (!running) frame(0); }); });
  ro.observe(canvas);
  if (copy) ro.observe(copy);
  const io = new IntersectionObserver(([en]) => { visible = en.isIntersecting; if (visible) start(); else stop(); }, { threshold: 0.02 });
  io.observe(canvas);
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
  window.addEventListener('vsr:opening', () => { resting = true; stop(); });
  window.addEventListener('vsr:settled', () => { resting = false; start(); }); // a page has closed back into its panel
  window.addEventListener('vsr:route', (e) => { resting = false; if (e.detail.key === 'home') { layout(); start(); } else stop(); });
  window.addEventListener('vsr:theme', (e) => { theme = e.detail.theme; G = glowRGB(); buildSprites(); if (!running) frame(0); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => layout());

  layout();
  frame(0);
  if (reduced) { excite[0] = 1.2; excite[1] = 0.6; excite[n - 1] = 0.6; frame(0.016); } else start();
  requestAnimationFrame(() => canvas.classList.add('is-on')); // fade in once the first picture is drawn
}
