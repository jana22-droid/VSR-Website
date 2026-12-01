// ===========================================================================
//  Interactive Jablonski diagram: energy levels of a photoexcited molecule.
//  Each step lights up its transition and an "electron" travels along it.
//  (No url(#id) references are used, so it works with the page's <base>.)
// ===========================================================================
const NS = 'http://www.w3.org/2000/svg';
const el = (tag, attrs = {}, parent) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (parent) parent.appendChild(e);
  return e;
};

function wavy(x, y0, y1, amp = 6, waves = 4) {
  let d = `M${x} ${y0}`;
  const N = 40;
  for (let i = 1; i <= N; i++) {
    const f = i / N;
    d += ` L${(x + Math.sin(f * waves * Math.PI * 2) * amp * Math.sin(Math.PI * f)).toFixed(2)} ${(y0 + (y1 - y0) * f).toFixed(2)}`;
  }
  return d;
}

const LEVELS = [
  { x1: 40, x2: 534, y: 332, label: ['S', '0'], lx: 20, sub: 'ground state', sx: 300, sy: 352 },
  { x1: 40, x2: 196, y: 178, label: ['S', '1'], lx: 20, vib: true, sub: 'enol', sx: 92, sy: 196 },
  { x1: 40, x2: 196, y: 86, label: ['S', '2'], lx: 20, vib: true },
  { x1: 222, x2: 312, y: 208, label: ['K', '*'], lx: 318, sup: true, sub: 'keto', sx: 226, sy: 226 },
  { x1: 222, x2: 312, y: 292, label: ['K', '0'], lx: 318 },
  { x1: 352, x2: 520, y: 188, label: ['T', '2'], lx: 526, vib: true },
  { x1: 352, x2: 520, y: 250, label: ['T', '1'], lx: 526, vib: true },
];

const STEPS = [
  { paths: ['M62 332 L62 90'] },
  { paths: [wavy(104, 86, 176)] },
  { paths: ['M186 176 C 206 160, 214 186, 228 204'], proton: true },
  { paths: ['M176 176 C 232 108, 318 128, 382 184', wavy(440, 188, 248, 5, 3)], dashed: [true, false] },
  { paths: ['M150 178 L150 330', 'M270 208 L270 290'] },
  { paths: ['M476 250 L476 330'] },
];

export function initJablonski(root) {
  const fig = root.querySelector('[data-jab-figure]');
  const buttons = Array.from(root.querySelectorAll('[data-step]'));
  if (!fig || !buttons.length) return;
  const colors = buttons.map((b) => getComputedStyle(b).getPropertyValue('--c').trim() || '#a78bfa');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const svg = el('svg', { viewBox: '0 0 560 372', class: 'jab-svg', role: 'img', 'aria-label': 'Jablonski diagram showing absorption, internal conversion, ESIPT, intersystem crossing, fluorescence and phosphorescence' });
  // axis
  el('path', { d: 'M14 346 L14 40', class: 'jab-level', 'stroke-width': 1.4, opacity: 0.5 }, svg);
  el('path', { d: 'M9 50 L14 38 L19 50', fill: 'none', class: 'jab-level', 'stroke-width': 1.4, opacity: 0.5 }, svg);
  const ax = el('text', { x: 22, y: 40, class: 'jab-sub' }, svg);
  ax.textContent = 'Energy';

  for (const L of LEVELS) {
    el('path', { d: `M${L.x1} ${L.y} L${L.x2} ${L.y}`, class: 'jab-level' }, svg);
    if (L.vib) for (let k = 1; k <= 2; k++) el('path', { d: `M${L.x1 + 10} ${L.y - k * 9} L${L.x2 - 10} ${L.y - k * 9}`, class: 'jab-level', 'stroke-width': 1, opacity: 0.32 }, svg);
    const t = el('text', { x: L.lx, y: L.y + 5, class: 'jab-label' }, svg);
    t.appendChild(document.createTextNode(L.label[0]));
    const ts = el('tspan', { dy: L.sup ? -6 : 4, 'font-size': 11 }, t);
    ts.textContent = L.label[1];
    if (L.sub) { const s = el('text', { x: L.sx, y: L.sy, class: 'jab-sub' }, svg); s.textContent = L.sub; }
  }

  // ESIPT inset molecule (O–H···O ⇄ O···H–O)
  const mol = el('g', { class: 'jab-mol', transform: 'translate(392 18)' }, svg);
  const box = el('rect', { x: -10, y: -8, width: 160, height: 118, rx: 14, fill: 'none', class: 'jab-level', 'stroke-width': 1, opacity: 0.35 }, mol);
  void box;
  const O1 = [30, 68], O2 = [110, 68], Ca = [44, 30], Cb = [96, 30];
  for (const [a, b] of [[Ca, Cb], [Ca, O1], [Cb, O2]]) el('line', { x1: a[0], y1: a[1], x2: b[0], y2: b[1] }, mol);
  el('line', { x1: Cb[0] + 4, y1: Cb[1] + 2, x2: O2[0] + 4, y2: O2[1] - 2, opacity: 0.7 }, mol);
  el('line', { x1: Ca[0], y1: Ca[1], x2: Ca[0] - 26, y2: Ca[1] - 12, opacity: 0.6 }, mol);
  el('line', { x1: Cb[0], y1: Cb[1], x2: Cb[0] + 26, y2: Cb[1] - 12, opacity: 0.6 }, mol);
  const hb = el('line', { x1: 48, y1: 80, x2: O2[0], y2: O2[1], 'stroke-dasharray': '3 4', opacity: 0.55 }, mol);
  el('circle', { cx: Ca[0], cy: Ca[1], r: 7, class: 'jab-atom-c' }, mol);
  el('circle', { cx: Cb[0], cy: Cb[1], r: 7, class: 'jab-atom-c' }, mol);
  el('circle', { cx: O1[0], cy: O1[1], r: 9, class: 'jab-atom-o' }, mol);
  el('circle', { cx: O2[0], cy: O2[1], r: 9, class: 'jab-atom-o' }, mol);
  const H = el('circle', { cx: 48, cy: 82, r: 6, class: 'jab-atom-h' }, mol);
  const molLabel = el('text', { x: 70, y: 104, class: 'jab-sub', 'text-anchor': 'middle' }, mol);
  molLabel.textContent = 'enol  (O–H···O)';

  // transitions
  const stepEls = STEPS.map((s, i) => {
    const g = el('g', {}, svg);
    const paths = s.paths.map((d, k) => el('path', { d, class: 'jab-arrow', stroke: colors[i], 'stroke-dasharray': s.dashed && s.dashed[k] ? '7 6' : 'none' }, g));
    return { g, paths, heads: [] };
  });
  const electron = el('circle', { r: 7, cx: -20, cy: -20, class: 'jab-electron' }, svg);
  const electron2 = el('circle', { r: 7, cx: -20, cy: -20, class: 'jab-electron' }, svg);
  fig.appendChild(svg);

  // arrow heads (drawn as small triangles at the end of each path)
  stepEls.forEach((s, i) => {
    s.paths.forEach((p) => {
      const L = p.getTotalLength();
      const a = p.getPointAtLength(L), b = p.getPointAtLength(Math.max(0, L - 8));
      const ang = Math.atan2(a.y - b.y, a.x - b.x);
      const pt = (r, t) => `${(a.x + r * Math.cos(ang + t)).toFixed(1)},${(a.y + r * Math.sin(ang + t)).toFixed(1)}`;
      s.heads.push(el('polygon', { points: `${pt(2, 0)} ${pt(12, Math.PI - 0.45)} ${pt(12, Math.PI + 0.45)}`, fill: colors[i], class: 'jab-head' }, s.g));
    });
  });

  let active = -1, anim = 0, timer = null, pausedUntil = 0, visible = false;

  function setProton(f) {
    const x = 48 + (92 - 48) * f;
    H.setAttribute('cx', x);
    hb.setAttribute('x1', f < 0.5 ? x : O1[0]);
    hb.setAttribute('y1', f < 0.5 ? 80 : O1[1]);
    hb.setAttribute('x2', f < 0.5 ? O2[0] : x);
    hb.setAttribute('y2', f < 0.5 ? O2[1] : 80);
    molLabel.textContent = f < 0.5 ? 'enol  (O–H···O)' : 'keto  (O···H–O)';
  }

  function show(i) {
    active = i;
    buttons.forEach((b, k) => { b.classList.toggle('is-active', k === i); b.setAttribute('aria-pressed', k === i); });
    stepEls.forEach((s, k) => {
      s.paths.forEach((p) => p.classList.toggle('is-on', k === i));
      s.heads.forEach((h) => h.classList.toggle('is-on', k === i));
    });
    cancelAnimationFrame(anim);
    const s = stepEls[i];
    const color = colors[i];
    electron.setAttribute('fill', color); electron.style.color = color;
    electron2.setAttribute('fill', color); electron2.style.color = color;
    const p1 = s.paths[0], p2 = i === 4 ? s.paths[1] : null;
    const L1 = p1.getTotalLength(), L2 = p2 ? p2.getTotalLength() : 0;
    if (!STEPS[i].proton && i < 2) setProton(0);
    electron2.setAttribute('cx', -20);
    if (reduced) {
      const e = p1.getPointAtLength(L1);
      electron.setAttribute('cx', e.x); electron.setAttribute('cy', e.y);
      if (STEPS[i].proton) setProton(1);
      return;
    }
    const t0 = performance.now(), dur = 1300;
    const tick = (t) => {
      const f = Math.min(1, (t - t0) / dur);
      const e = f < 0.5 ? 2 * f * f : 1 - Math.pow(-2 * f + 2, 2) / 2;
      const a = p1.getPointAtLength(L1 * e);
      electron.setAttribute('cx', a.x); electron.setAttribute('cy', a.y);
      if (p2) { const b = p2.getPointAtLength(L2 * e); electron2.setAttribute('cx', b.x); electron2.setAttribute('cy', b.y); }
      if (STEPS[i].proton) setProton(e);
      if (f < 1) anim = requestAnimationFrame(tick);
    };
    anim = requestAnimationFrame(tick);
  }

  buttons.forEach((b, i) => b.addEventListener('click', () => { pausedUntil = performance.now() + 12000; show(i); }));

  function loop() {
    clearTimeout(timer);
    if (!visible || reduced || document.documentElement.dataset.route !== 'home') return;
    if (performance.now() >= pausedUntil) show((active + 1) % STEPS.length);
    timer = setTimeout(loop, 3400);
  }
  const io = new IntersectionObserver(([en]) => { visible = en.isIntersecting; if (visible) { clearTimeout(timer); timer = setTimeout(loop, 600); } else clearTimeout(timer); }, { threshold: 0.25 });
  io.observe(root);
  window.addEventListener('vsr:route', (e) => { if (e.detail.key !== 'home') clearTimeout(timer); else if (visible) loop(); });
  window.addEventListener('vsr:opening', () => clearTimeout(timer));
  window.addEventListener('vsr:settled', () => { if (visible && document.documentElement.dataset.route === 'home') { clearTimeout(timer); timer = setTimeout(loop, 600); } });
  show(0);
}
