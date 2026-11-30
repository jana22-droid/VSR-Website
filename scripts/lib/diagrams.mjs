// ---------------------------------------------------------------------------
//  Animated research diagrams (inline SVG + CSS animations).
//  Drawn from the physics: a few kilobytes each, sharp at any screen size,
//  follow the light/dark theme and need no JavaScript. Animations use only
//  opacity/transform, pause when the figure is off screen (app.js) and are
//  replaced by a complete still picture for "reduce motion" users.
//
//  Use in content/research.txt:   Figure: esipt | isc | triplet | cpp
//  (No url(#id) references: they would break with the page's <base>.)
// ---------------------------------------------------------------------------

const f1 = (n) => Number(n.toFixed(1));
const pts = (arr) => arr.map(([x, y]) => `${f1(x)},${f1(y)}`).join(' ');
// Path data in relative steps ("l dx dy"): the same shape in far fewer characters. Steps are taken
// between the already-rounded points, so rounding never adds up along a long curve.
const r10 = (n) => Math.round(n * 10);
const num = (t) => { const s = String(t / 10); return s.startsWith('0.') ? s.slice(1) : s.startsWith('-0.') ? '-' + s.slice(2) : s; };
const pathOf = (arr) => {
  const q = arr.map(([x, y]) => [r10(x), r10(y)]);
  let d = `M${num(q[0][0])} ${num(q[0][1])}`;
  if (q.length > 1) d += 'l' + q.slice(1).map(([x, y], i) => { const dx = num(x - q[i][0]), dy = num(y - q[i][1]); return dy.startsWith('-') ? `${dx}${dy}` : `${dx} ${dy}`; }).join(' ').replace(/ -/g, '-');
  return d;
};
const g = (x, mu, s) => Math.exp(-(((x - mu) / s) ** 2));
const sig = (x) => 1 / (1 + Math.exp(-x));

/** "K_1^*" -> K<tspan sub>1</tspan><tspan sup>*</tspan> */
function label(x, y, s, cls = 'dia-l', anchor = '') {
  const m = String(s).match(/^([^_^]*)(?:_([^_^]*))?(?:\^(.*))?$/);
  const [, base, sub, sup] = m;
  let inner = base;
  if (sub) inner += `<tspan class="dia-sub" dy="5">${sub}</tspan>`;
  if (sup) inner += `<tspan class="dia-sup" dy="${sub ? -13 : -8}">${sup}</tspan>`;
  return `<text x="${f1(x)}" y="${f1(y)}" class="${cls}"${anchor ? ` text-anchor="${anchor}"` : ''}>${inner}</text>`;
}
function arrowHead(x, y, ang, size = 11) {
  const p = (r, t) => [x + r * Math.cos(ang + t), y + r * Math.sin(ang + t)];
  return pts([p(1.5, 0), p(size, Math.PI - 0.42), p(size, Math.PI + 0.42)]);
}
function wavy(x0, y0, x1, y1, amp = 6, waves = 4, n = 48) {
  const dx = x1 - x0, dy = y1 - y0, L = Math.hypot(dx, dy), nx = -dy / L, ny = dx / L;
  const out = [];
  for (let i = 0; i <= n; i++) {
    const f = i / n, w = Math.sin(f * waves * Math.PI * 2) * amp * Math.sin(Math.PI * Math.min(1, f * 1.15));
    out.push([x0 + dx * f + nx * w, y0 + dy * f + ny * w]);
  }
  return out;
}
const len = (arr) => arr.slice(1).reduce((a, p, i) => a + Math.hypot(p[0] - arr[i][0], p[1] - arr[i][1]), 0);
/** glowing particle made of rings (no gradients needed) */
const blob = (cls, r = 13) => `<g class="${cls}"><circle r="${r * 1.9}" class="dia-glow1"/><circle r="${r * 1.15}" class="dia-glow2"/><circle r="${r * 0.5}" class="dia-core"/></g>`;

/** keyframes moving an element through points; segments = [[pct0, pct1, points[]], ...] holds in between */
function moveKeyframes(name, stops) {
  return `@keyframes ${name}{${stops.map(([p, x, y, o]) => `${f1(p)}%{transform:translate(${f1(x)}px,${f1(y)}px)${o === undefined ? '' : `;opacity:${o}`}}`).join('')}}`;
}
function along(points, p0, p1, n = 14) {
  // eased sampling so the motion speeds up and slows down smoothly
  const L = [0];
  for (let i = 1; i < points.length; i++) L.push(L[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  const total = L[L.length - 1];
  const at = (d) => {
    let i = 1;
    while (i < L.length - 1 && L[i] < d) i++;
    const t = (d - L[i - 1]) / (L[i] - L[i - 1] || 1);
    return [points[i - 1][0] + (points[i][0] - points[i - 1][0]) * t, points[i - 1][1] + (points[i][1] - points[i - 1][1]) * t];
  };
  const out = [];
  for (let k = 0; k <= n; k++) {
    const u = k / n, e = u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2;
    out.push([p0 + (p1 - p0) * u, ...at(total * e)]);
  }
  return out;
}

// ============================================================================
//  1. ESIPT and white-light emission
// ============================================================================
function esipt() {
  const T = 12; // seconds per cycle
  const W = (x) => 54 * (sig((98 - x) / 9) + sig((x - 548) / 9)); // steep walls at both ends
  const y1 = (x) => 96 + 40 * g(x, 150, 56) + 50 * g(x, 322, 56) + 62 * g(x, 488, 60) - W(x);
  const y0 = (x) => 252 + 70 * g(x, 150, 50) + 52 * g(x, 322, 50) + 38 * g(x, 488, 54) - 1.25 * W(x);
  const curve = (fn) => { const a = []; for (let x = 84; x <= 562; x += 4) a.push([x, fn(x)]); return a; };
  const S1 = curve(y1), S0 = curve(y0);
  const wells = [[150, 'E^*', 'E', 'b'], [322, 'K_1^*', 'K_1', 'g'], [488, 'K_2^*', 'K_2', 'o']];
  const lift = 15; // the wavepacket rides just above the curve

  // wavepacket path E* -> K1* -> K2*
  const seg = (a, b) => { const out = []; for (let x = a; (b > a ? x <= b : x >= b); x += b > a ? 4 : -4) out.push([x, y1(x) - lift]); return out; };
  const E = [150, y1(150) - lift], K1 = [322, y1(322) - lift], K2 = [488, y1(488) - lift];
  const wp = [[0, ...E, 0], [11, ...E, 0], [14, ...E, 1], [24, ...E, 1], ...along(seg(150, 322), 24, 36).slice(1), [48, ...K1, 1], ...along(seg(322, 488), 48, 60).slice(1), [86, ...K2, 1], [91, ...K2, 0], [100, ...E, 0]];

  const emis = wells.map(([x, , , c], i) => {
    const xa = x + (i === 0 ? 16 : 0), top = y1(xa) + 6, bot = y0(xa) - 8;
    return `<g class="dia-em dia-em${i + 1} dia-${c}"><path d="M${xa} ${f1(top)} L${xa} ${f1(bot)}" class="dia-arrow"/><polygon points="${arrowHead(xa, bot + 1, Math.PI / 2)}" class="dia-fill"/></g>`;
  }).join('');

  // molecule: 1,5-dihydroxyanthraquinone-like core with two O–H···O=C bridges
  const r = 23, c30 = Math.cos(Math.PI / 6), cy = 432, cxm = 186, step = r * Math.sqrt(3);
  const cxs = [cxm - step, cxm, cxm + step];
  const hex = (cx) => [[cx, cy - r], [cx + r * c30, cy - r / 2], [cx + r * c30, cy + r / 2], [cx, cy + r], [cx - r * c30, cy + r / 2], [cx - r * c30, cy - r / 2]];
  const bonds = new Set();
  const lines = [];
  for (const cx of cxs) {
    const v = hex(cx);
    for (let i = 0; i < 6; i++) {
      const a = v[i], b = v[(i + 1) % 6], k = [a, b].map((p) => `${Math.round(p[0])},${Math.round(p[1])}`).sort().join('|');
      if (bonds.has(k)) continue;
      bonds.add(k);
      lines.push(`<line x1="${f1(a[0])}" y1="${f1(a[1])}" x2="${f1(b[0])}" y2="${f1(b[1])}"/>`);
    }
  }
  // inner double bonds of the two outer rings (aromatic look)
  const inner = (cx, idx) => idx.map(([i, j]) => { const v = hex(cx), s = 0.72; const a = [cx + (v[i][0] - cx) * s, cy + (v[i][1] - cy) * s], b = [cx + (v[j][0] - cx) * s, cy + (v[j][1] - cy) * s]; return `<line x1="${f1(a[0])}" y1="${f1(a[1])}" x2="${f1(b[0])}" y2="${f1(b[1])}" class="dia-thin"/>`; }).join('');
  const C1 = [cxs[0], cy - r], C9 = [cxm, cy - r], C5 = [cxs[2], cy + r], C10 = [cxm, cy + r];
  const O1 = [C1[0], C1[1] - 18], O9 = [C9[0], C9[1] - 18], O5 = [C5[0], C5[1] + 18], O10 = [C10[0], C10[1] + 18];
  const hT = 9; // H offset towards the other oxygen
  const H1a = [O1[0] + 11, O1[1] - hT], H1b = [O9[0] - 11, O9[1] - hT];
  const H2a = [O5[0] - 11, O5[1] + hT], H2b = [O10[0] + 11, O10[1] + hT];
  const ln = (a, b, cls = '') => `<line x1="${f1(a[0])}" y1="${f1(a[1])}" x2="${f1(b[0])}" y2="${f1(b[1])}"${cls ? ` class="${cls}"` : ''}/>`;
  const molecule = `<g class="dia-mol">
    ${lines.join('')}${inner(cxs[0], [[1, 2], [3, 4], [5, 0]])}${inner(cxs[2], [[1, 2], [3, 4], [5, 0]])}
    ${ln(C1, O1)}${ln(C5, O5)}${ln(C9, O9)}${ln([C9[0] + 3, C9[1] - 2], [O9[0] + 3, O9[1] + 1], 'dia-thin dia-k1')}${ln(C10, O10)}${ln([C10[0] - 3, C10[1] + 2], [O10[0] - 3, O10[1] - 1], 'dia-thin dia-k2')}
    ${ln(O1, H1a, 'dia-oh dia-p1a')}${ln(H1b, O9, 'dia-oh dia-p1b')}${ln(H1a, O9, 'dia-hb dia-p1a')}${ln(O1, H1b, 'dia-hb dia-p1b')}
    ${ln(O5, H2a, 'dia-oh dia-p2a')}${ln(H2b, O10, 'dia-oh dia-p2b')}${ln(H2a, O10, 'dia-hb dia-p2a')}${ln(O5, H2b, 'dia-hb dia-p2b')}
    ${[O1, O9, O5, O10].map((o) => `<circle cx="${f1(o[0])}" cy="${f1(o[1])}" r="6.5" class="dia-oxy"/>`).join('')}
    <circle cx="${f1(H1a[0])}" cy="${f1(H1a[1])}" r="4.6" class="dia-h dia-h1"/>
    <circle cx="${f1(H2a[0])}" cy="${f1(H2a[1])}" r="4.6" class="dia-h dia-h2"/>
  </g>`;
  const d1 = [f1(H1b[0] - H1a[0]), f1(H1b[1] - H1a[1])], d2 = [f1(H2b[0] - H2a[0]), f1(H2b[1] - H2a[1])];

  // emission spectrum panel (400–700 nm)
  const px0 = 372, px1 = 572, py = 458, sx = (nm) => px0 + ((nm - 400) / 300) * (px1 - px0), bh = 46;
  const bands = [[455, 30, 0.78, 'b'], [528, 32, 0.9, 'g'], [606, 38, 1, 'o']];
  const band = ([mu, s, a]) => { const a1 = [[px0, py]]; for (let nm = 400; nm <= 700; nm += 5) a1.push([sx(nm), py - bh * a * g(nm, mu, s)]); a1.push([px1, py]); return a1; };
  const sum = []; for (let nm = 400; nm <= 700; nm += 5) sum.push([sx(nm), py - bh * Math.min(1.12, bands.reduce((t, [mu, s, a]) => t + a * g(nm, mu, s), 0))]);
  const strip = Array.from({ length: 30 }, (_, i) => { const nm = 400 + i * 10, h = nm < 440 ? 265 : nm < 490 ? 265 - (nm - 440) * 1.5 : nm < 580 ? 190 - (nm - 490) * 1.7 : Math.max(0, 37 - (nm - 580) * 0.31); return `<rect x="${f1(sx(nm))}" y="${py + 3}" width="${f1(sx(nm + 10) - sx(nm) + 0.4)}" height="4" fill="hsl(${f1(h)} 85% 60%)"/>`; }).join('');

  const photonIn = wavy(70, 470, 146, 380, 5, 4);
  const absPath = `M150 ${f1(y0(150) - 6)} L150 ${f1(y1(150) + 8)}`;
  const absLen = f1(y0(150) - y1(150) - 14);
  const sumLen = f1(len(sum));
  const css = `
.dia-esipt{--T:${T}s}
.dia-esipt .dia-wp{transform:translate(${E[0]}px,${f1(E[1])}px);animation:dia1-wp var(--T) linear infinite}
${moveKeyframes('dia1-wp', wp)}
.dia-esipt .dia-photon{stroke-dasharray:${f1(len(photonIn))};animation:dia1-ph var(--T) linear infinite}
@keyframes dia1-ph{0%{stroke-dashoffset:${f1(len(photonIn))};opacity:1}7%{stroke-dashoffset:0;opacity:1}11%,100%{stroke-dashoffset:0;opacity:0}}
.dia-esipt .dia-abs .dia-arrow{stroke-dasharray:${absLen};animation:dia1-abs var(--T) linear infinite}
.dia-esipt .dia-abs polygon{animation:dia1-absh var(--T) linear infinite}
@keyframes dia1-abs{0%,6%{stroke-dashoffset:${absLen};opacity:1}13%{stroke-dashoffset:0;opacity:1}22%,100%{stroke-dashoffset:0;opacity:.28}}
@keyframes dia1-absh{0%,12%{opacity:0}13%{opacity:1}22%,100%{opacity:.28}}
${[15, 38, 61].map((t, i) => `.dia-esipt .dia-em${i + 1}{animation:dia1-em${i + 1} var(--T) linear infinite}@keyframes dia1-em${i + 1}{0%,${t}%{opacity:.2}${t + 2}%,${t + 10}%{opacity:1}${t + 16}%,100%{opacity:.2}}.dia-esipt .dia-band${i + 1}{animation:dia1-band${i + 1} var(--T) linear infinite}@keyframes dia1-band${i + 1}{0%,${t + 2}%{opacity:0;transform:scaleY(.15)}${t + 7}%,89%{opacity:1;transform:none}95%,100%{opacity:0;transform:scaleY(.15)}}`).join('\n')}
.dia-esipt .dia-band{transform-origin:0 ${py}px}
.dia-esipt .dia-sum{stroke-dasharray:${sumLen};animation:dia1-sum var(--T) linear infinite}
@keyframes dia1-sum{0%,70%{stroke-dashoffset:${sumLen};opacity:0}71%{opacity:1}82%{stroke-dashoffset:0;opacity:1}90%{stroke-dashoffset:0;opacity:1}95%,100%{stroke-dashoffset:0;opacity:0}}
.dia-esipt .dia-white{animation:dia1-white var(--T) linear infinite}
@keyframes dia1-white{0%,76%{opacity:0;transform:scale(.4)}82%{opacity:1;transform:none}90%{opacity:1;transform:none}95%,100%{opacity:0;transform:scale(.4)}}
.dia-esipt .dia-white{transform-origin:570px 393px}
.dia-esipt .dia-h1{animation:dia1-h1 var(--T) linear infinite}
.dia-esipt .dia-h2{animation:dia1-h2 var(--T) linear infinite}
@keyframes dia1-h1{0%,26%{transform:none}34%,90%{transform:translate(${d1[0]}px,${d1[1]}px)}98%,100%{transform:none}}
@keyframes dia1-h2{0%,50%{transform:none}58%,90%{transform:translate(${d2[0]}px,${d2[1]}px)}98%,100%{transform:none}}
.dia-esipt .dia-p1a{animation:dia1-p1a var(--T) linear infinite}.dia-esipt .dia-p1b{animation:dia1-p1b var(--T) linear infinite}
.dia-esipt .dia-p2a{animation:dia1-p2a var(--T) linear infinite}.dia-esipt .dia-p2b{animation:dia1-p2b var(--T) linear infinite}
@keyframes dia1-p1a{0%,27%{opacity:1}31%,92%{opacity:0}97%,100%{opacity:1}}
@keyframes dia1-p1b{0%,29%{opacity:0}33%,90%{opacity:1}95%,100%{opacity:0}}
@keyframes dia1-p2a{0%,51%{opacity:1}55%,92%{opacity:0}97%,100%{opacity:1}}
@keyframes dia1-p2b{0%,53%{opacity:0}57%,90%{opacity:1}95%,100%{opacity:0}}
.dia-esipt .dia-k1{animation:dia1-p1a var(--T) linear infinite}.dia-esipt .dia-k2{animation:dia1-p2a var(--T) linear infinite}
.dia-esipt .dia-st1{animation:dia1-st1 var(--T) linear infinite}.dia-esipt .dia-st2{animation:dia1-st2 var(--T) linear infinite}.dia-esipt .dia-st3{animation:dia1-st3 var(--T) linear infinite}
@keyframes dia1-st1{0%,30%{opacity:1}33%,93%{opacity:0}97%,100%{opacity:1}}
@keyframes dia1-st2{0%,30%{opacity:0}33%,54%{opacity:1}57%,100%{opacity:0}}
@keyframes dia1-st3{0%,54%{opacity:0}57%,90%{opacity:1}94%,100%{opacity:0}}
.dia-esipt .dia-esipt-arc1{animation:dia1-arc1 var(--T) linear infinite}.dia-esipt .dia-esipt-arc2{animation:dia1-arc2 var(--T) linear infinite}
@keyframes dia1-arc1{0%,21%{opacity:.3}25%,36%{opacity:1}41%,100%{opacity:.3}}
@keyframes dia1-arc2{0%,45%{opacity:.3}49%,60%{opacity:1}65%,100%{opacity:.3}}
`;
  const arc = (xa, xb, cls) => {
    const ya = y1(xa) - 34, yb = y1(xb) - 34, mx = (xa + xb) / 2, my = Math.min(ya, yb) - 26;
    const d = `M${xa + 8} ${f1(ya)} Q${mx} ${f1(my)} ${xb - 10} ${f1(yb)}`;
    const ang = Math.atan2(yb - my, xb - 10 - mx);
    return `<g class="${cls}"><path d="${d}" class="dia-dash"/><polygon points="${arrowHead(xb - 10, yb, ang, 9)}" class="dia-fill-muted"/>${label(mx, my - 4, 'ESIPT', 'dia-s', 'middle')}</g>`;
  };

  return `<svg viewBox="0 0 600 500" class="dia dia-esipt" role="img" aria-label="Animated potential energy diagram: light lifts the enol form E to its excited state E*; two successive proton transfers lead to the keto forms K1* and K2*. Each form emits a different colour (blue, green, orange) and together the emission covers the visible range — white light.">
<style>${css}</style>
<path d="M30 330 L30 42" class="dia-axis"/><polygon points="${arrowHead(30, 38, -Math.PI / 2, 9)}" class="dia-fill-axis"/>
<text x="40" y="44" class="dia-s">Energy</text>
<text x="560" y="356" class="dia-s" text-anchor="end">proton-transfer coordinate →</text>
<path d="${pathOf(S1)}" class="dia-curve dia-curve1"/>
<path d="${pathOf(S0)}" class="dia-curve dia-curve0"/>
${label(64, y1(84) + 4, 'S_1', 'dia-L', 'end')}
${label(64, y0(84) + 34, 'S_0', 'dia-L', 'end')}
${wells.map(([x, ex, gr]) => (x === 150 ? label(x - 12, y1(x) + 30, ex, 'dia-l', 'end') : label(x + 12, y1(x) + 32, ex, 'dia-l')) + label(x, y0(x) + 26, gr, 'dia-l', 'middle')).join('')}
${arc(150, 322, 'dia-esipt-arc1')}${arc(322, 488, 'dia-esipt-arc2')}
<path d="${pathOf(photonIn)}" class="dia-photon dia-v"/>
<g class="dia-abs dia-v"><path d="${absPath}" class="dia-arrow"/><polygon points="${arrowHead(150, y1(150) + 7, -Math.PI / 2)}" class="dia-fill"/></g>
${emis}
${blob('dia-wp')}
<rect x="14" y="376" width="330" height="112" rx="14" class="dia-panel"/>
<text x="28" y="404" class="dia-s">two proton</text><text x="28" y="421" class="dia-s">jumps</text>
${molecule}
<g class="dia-state">${label(300, 440, 'E', 'dia-L dia-st1', 'middle')}${label(300, 440, 'K_1', 'dia-L dia-st2', 'middle')}${label(300, 440, 'K_2', 'dia-L dia-st3', 'middle')}</g>
<rect x="356" y="376" width="230" height="112" rx="14" class="dia-panel"/>
<text x="370" y="398" class="dia-s">emission</text>
${strip}
${bands.map((b, i) => `<path d="${pathOf(band(b))}Z" class="dia-band dia-band${i + 1} dia-${b[3]}"/>`).join('')}
<path d="${pathOf(sum)}" class="dia-sum"/>
<g class="dia-white"><circle cx="570" cy="393" r="12" class="dia-glow1 dia-w"/><circle cx="570" cy="393" r="5.5" class="dia-core dia-w"/></g>
<text x="554" y="398" class="dia-s dia-strong" text-anchor="end">→ white light</text>
<text x="${px0}" y="${py + 23}" class="dia-xs">400</text><text x="${px1}" y="${py + 23}" class="dia-xs" text-anchor="end">700 nm</text>
</svg>`;
}

// ============================================================================
//  2. Ultrafast intersystem crossing via a higher triplet state
// ============================================================================
function isc() {
  const T = 10;
  const plane = (x, y, w, cls, skew = 44, depth = 30) => `<polygon points="${pts([[x, y], [x + w, y], [x + w + skew, y - depth], [x + skew, y - depth]])}" class="dia-plane ${cls}"/>`;
  // level geometry: [x, y(front edge), width]
  const L = { S0: [36, 452, 470], S2: [92, 120, 176], S1: [52, 262, 176], Tn: [338, 146, 176], T1: [350, 306, 176] };
  const mid = (k, dx = 0) => [L[k][0] + L[k][2] / 2 + 22 + dx, L[k][1] - 15];
  const absX = 214;
  const pS0 = [absX, 437], pS2 = [absX, 105];
  const pTn = [420, mid('Tn')[1]], pT1 = [420, mid('T1')[1]];
  const pEnd = [470, 437];
  const arcP = (t) => { const p0 = [pS2[0] + 30, pS2[1] - 4], c = [318, 34], p1 = [pTn[0] - 34, pTn[1] - 6]; return [(1 - t) ** 2 * p0[0] + 2 * (1 - t) * t * c[0] + t * t * p1[0], (1 - t) ** 2 * p0[1] + 2 * (1 - t) * t * c[1] + t * t * p1[1]]; };
  const arcPts = Array.from({ length: 31 }, (_, i) => arcP(i / 30));
  const icPts = wavy(pTn[0], pTn[1] + 8, pT1[0], pT1[1] - 6, 6, 4, 40);
  const phosPts = [[pEnd[0], pT1[1] + 4], [pEnd[0], pEnd[1]]];
  const pk = [
    [0, ...pS0, 0], [4, ...pS0, 0], [5, ...pS0, 1], ...along([pS0, pS2], 5, 13).slice(1),
    [22, ...pS2, 1], [23, ...arcPts[0], 1], ...along(arcPts, 23, 34).slice(1), [35, ...pTn, 1], [42, ...pTn, 1],
    ...along(icPts, 42, 52).slice(1), [53, ...pT1, 1], [60, ...pT1, 1], [61, pEnd[0], pT1[1] + 4, 1], ...along(phosPts, 61, 72).slice(1), [76, ...pEnd, 0], [100, ...pS0, 0],
  ];
  const photonIn = wavy(48, 492, absX - 6, 441, 5, 4);
  const absLen = f1(pS0[1] - pS2[1] - 8);
  const arcLen = f1(len(arcPts));
  const phEm = wavy(pEnd[0] + 10, 400, 586, 352, 5, 4);
  const spin = (x, y, flip) => `<g class="dia-spin"><rect x="${x - 26}" y="${y - 20}" width="52" height="40" rx="12" class="dia-panel"/><path d="M${x - 9} ${y + 11} L${x - 9} ${y - 11} M${x - 14} ${y - 5} L${x - 9} ${y - 12} L${x - 4} ${y - 5}" class="dia-spin-a"/><g class="${flip}"><path d="M${x + 9} ${y - 11} L${x + 9} ${y + 11} M${x + 4} ${y + 5} L${x + 9} ${y + 12} L${x + 14} ${y + 5}" class="dia-spin-a"/></g></g>`;
  const css = `
.dia-isc{--T:${T}s}
.dia-isc .dia-pk{transform:translate(${pT1[0]}px,${f1(pT1[1])}px);animation:dia2-pk var(--T) linear infinite}
${moveKeyframes('dia2-pk', pk)}
.dia-isc .dia-photon{stroke-dasharray:${f1(len(photonIn))};animation:dia2-ph var(--T) linear infinite}
@keyframes dia2-ph{0%{stroke-dashoffset:${f1(len(photonIn))};opacity:1}5%{stroke-dashoffset:0;opacity:1}9%,100%{stroke-dashoffset:0;opacity:0}}
.dia-isc .dia-abs .dia-arrow{stroke-dasharray:${absLen};animation:dia2-abs var(--T) linear infinite}
.dia-isc .dia-abs polygon{animation:dia2-absh var(--T) linear infinite}
@keyframes dia2-abs{0%,5%{stroke-dashoffset:${absLen};opacity:1}13%{stroke-dashoffset:0;opacity:1}24%,100%{stroke-dashoffset:0;opacity:.3}}
@keyframes dia2-absh{0%,12%{opacity:0}13%{opacity:1}24%,100%{opacity:.3}}
.dia-isc .dia-iscarc .dia-arrow{stroke-dasharray:${arcLen};animation:dia2-arc var(--T) linear infinite}
.dia-isc .dia-iscarc polygon{animation:dia2-arch var(--T) linear infinite}
@keyframes dia2-arc{0%,22%{stroke-dashoffset:${arcLen};opacity:1}34%{stroke-dashoffset:0;opacity:1}46%,100%{stroke-dashoffset:0;opacity:.35}}
@keyframes dia2-arch{0%,33%{opacity:.35}34%,44%{opacity:1}46%,100%{opacity:.35}}
.dia-isc .dia-flip{transform-box:fill-box;transform-origin:center;animation:dia2-flip var(--T) var(--ease, ease) infinite}
@keyframes dia2-flip{0%,25%{transform:none}31%,90%{transform:rotate(180deg)}96%,100%{transform:none}}
.dia-isc .dia-spinlbl1{animation:dia2-s1 var(--T) linear infinite}.dia-isc .dia-spinlbl2{animation:dia2-s2 var(--T) linear infinite}
@keyframes dia2-s1{0%,27%{opacity:1}30%,92%{opacity:0}96%,100%{opacity:1}}
@keyframes dia2-s2{0%,27%{opacity:0}30%,92%{opacity:1}96%,100%{opacity:0}}
.dia-isc .dia-ic2{animation:dia2-ic var(--T) linear infinite}
@keyframes dia2-ic{0%,42%{opacity:.35}45%,53%{opacity:1}57%,100%{opacity:.35}}
.dia-isc .dia-phos{animation:dia2-phos var(--T) linear infinite}
@keyframes dia2-phos{0%,60%{opacity:.45}63%,74%{opacity:1}80%,100%{opacity:.45}}
.dia-isc .dia-phem{stroke-dasharray:${f1(len(phEm))};animation:dia2-phem var(--T) linear infinite}
@keyframes dia2-phem{0%,64%{stroke-dashoffset:${f1(len(phEm))};opacity:0}65%{opacity:1}74%{stroke-dashoffset:0;opacity:1}80%,100%{stroke-dashoffset:0;opacity:0}}
.dia-isc .dia-minor{animation:dia2-minor var(--T) linear infinite}
@keyframes dia2-minor{0%,14%{opacity:.35}18%,26%{opacity:.8}32%,100%{opacity:.35}}
.dia-isc .dia-pl-S2{animation:dia2-glS2 var(--T) linear infinite}.dia-isc .dia-pl-Tn{animation:dia2-glTn var(--T) linear infinite}.dia-isc .dia-pl-T1{animation:dia2-glT1 var(--T) linear infinite}
@keyframes dia2-glS2{0%,11%{fill-opacity:.16}14%,22%{fill-opacity:.5}28%,100%{fill-opacity:.16}}
@keyframes dia2-glTn{0%,32%{fill-opacity:.16}35%,42%{fill-opacity:.5}48%,100%{fill-opacity:.16}}
@keyframes dia2-glT1{0%,51%{fill-opacity:.16}54%,62%{fill-opacity:.5}70%,100%{fill-opacity:.16}}
`;
  const lvl = (k, name, cls) => plane(L[k][0], L[k][1], L[k][2], `dia-pl-${k} ${cls}`);
  const icMinor = wavy(146, 112, 120, 244, 5, 3, 34);
  const flX = 104;
  return `<svg viewBox="0 0 600 500" class="dia dia-isc" role="img" aria-label="Animated diagram of indirect intersystem crossing: light excites the molecule to S2; spin–orbit coupling flips an electron spin and the molecule crosses to the nearly degenerate triplet state Tn within femtoseconds; internal conversion takes it to T1, which emits phosphorescence. A minor path goes S2 to S1 and fluorescence.">
<style>${css}</style>
${lvl('S0', 'S_0', 'dia-c-s0')}
${lvl('S1', 'S_1', 'dia-c-s1')}
${lvl('T1', 'T_1', 'dia-c-t1')}
${lvl('S2', 'S_2', 'dia-c-s2')}
${lvl('Tn', 'T_n', 'dia-c-tn')}
${label(L.S0[0] + L.S0[2] + 58, L.S0[1] - 10, 'S_0', 'dia-L')}
${label(L.S1[0] - 6, L.S1[1] - 2, 'S_1', 'dia-L', 'end')}
${label(L.S2[0] - 6, L.S2[1] - 2, 'S_2', 'dia-L', 'end')}
${label(L.Tn[0] + L.Tn[2] + 52, L.Tn[1] - 10, 'T_n', 'dia-L')}
${label(L.T1[0] + L.T1[2] + 52, L.T1[1] - 10, 'T_1', 'dia-L')}
<path d="${pathOf(photonIn)}" class="dia-photon dia-v"/>
<g class="dia-abs dia-v"><path d="M${pS0[0]} ${pS0[1]} L${pS2[0]} ${pS2[1] + 8}" class="dia-arrow"/><polygon points="${arrowHead(pS2[0], pS2[1] + 7, -Math.PI / 2)}" class="dia-fill"/></g>
<g class="dia-minor dia-ic1"><path d="${pathOf(icMinor)}" class="dia-arrow dia-thinarrow"/><polygon points="${arrowHead(icMinor.at(-1)[0], icMinor.at(-1)[1], Math.atan2(icMinor.at(-1)[1] - icMinor.at(-4)[1], icMinor.at(-1)[0] - icMinor.at(-4)[0]), 9)}" class="dia-fill"/>${label(98, 182, 'IC', 'dia-s', 'end')}</g>
<g class="dia-minor dia-fl"><path d="M${flX} ${L.S1[1] + 2} L${flX} ${L.S0[1] - 16}" class="dia-arrow dia-thinarrow"/><polygon points="${arrowHead(flX, L.S0[1] - 15, Math.PI / 2, 9)}" class="dia-fill"/><text x="${flX + 10}" y="${L.S1[1] + 92}" class="dia-s">fluorescence</text></g>
<g class="dia-iscarc dia-y"><path d="${pathOf(arcPts)}" class="dia-arrow"/><polygon points="${arrowHead(arcPts.at(-1)[0], arcPts.at(-1)[1], Math.atan2(arcPts.at(-1)[1] - arcPts.at(-3)[1], arcPts.at(-1)[0] - arcPts.at(-3)[0]))}" class="dia-fill"/></g>
<text x="284" y="35" class="dia-s dia-strong" text-anchor="end">ultrafast ISC</text>
<text x="284" y="52" class="dia-xs" text-anchor="end">spin–orbit coupling</text>
${spin(318, 36, 'dia-flip')}
<text x="352" y="33" class="dia-xs dia-spinlbl1">singlet</text><text x="352" y="33" class="dia-xs dia-spinlbl2">triplet</text>
<text x="352" y="48" class="dia-xs">spin flip</text>
<g class="dia-ic2 dia-lb"><path d="${pathOf(icPts)}" class="dia-arrow"/><polygon points="${arrowHead(icPts.at(-1)[0], icPts.at(-1)[1], Math.PI / 2, 9)}" class="dia-fill"/>${label(434, (pTn[1] + pT1[1]) / 2 + 4, 'IC', 'dia-s')}</g>
<g class="dia-phos dia-p"><path d="M${pEnd[0]} ${pT1[1] + 4} L${pEnd[0]} ${pEnd[1] - 6}" class="dia-arrow"/><polygon points="${arrowHead(pEnd[0], pEnd[1] - 5, Math.PI / 2)}" class="dia-fill"/><text x="${pEnd[0] - 10}" y="${pT1[1] + 64}" class="dia-s" text-anchor="end">phosphorescence</text></g>
<path d="${pathOf(phEm)}" class="dia-phem dia-p"/>
<text x="${L.Tn[0] + 112}" y="${L.Tn[1] - 40}" class="dia-xs dia-muted" text-anchor="middle">close in energy to S₂</text>
${blob('dia-pk', 12)}
</svg>`;
}

// ============================================================================
//  4. [n]Cycloparaphenylenes: size-dependent emission, exciton around the hoop
// ============================================================================
function cpp() {
  const T = 3.2; // exciton round trip
  const h = 16, tilt = 0.5, F = 900; // hexagon radius, view tilt (rad), perspective
  const hoops = [[6, 100, 156, 'o', 600, 0.42], [8, 262, 156, 'g', 533, 0.75], [12, 468, 156, 'b', 450, 1]];
  const ca = Math.cos(tilt), sa = Math.sin(tilt);
  const proj = (cx, cy, [x, y, z]) => { const y2 = y * ca + z * sa, z2 = -y * sa + z * ca, s = F / (F - z2); return [cx + x * s, cy + y2 * s, z2]; };
  let svgHoops = '', css = '';
  hoops.forEach(([n, cx, cy, col], hi) => {
    const R = (2 * h + 1.06 * h) / (2 * Math.sin(Math.PI / n));
    const rings = [];
    for (let k = 0; k < n; k++) {
      const th = (2 * Math.PI * k) / n + Math.PI / 2;
      const c = [R * Math.cos(th), 0, R * Math.sin(th)], t = [-Math.sin(th), 0, Math.cos(th)], a = [0, 1, 0];
      const tw = (k % 2 ? 1 : -1) * 0.38; // alternating ring torsion
      const ax = [a[0] * Math.cos(tw) + Math.cos(th) * Math.sin(tw), a[1] * Math.cos(tw), a[2] * Math.cos(tw) + Math.sin(th) * Math.sin(tw)];
      const v = Array.from({ length: 6 }, (_, j) => { const p = (j * Math.PI) / 3; return [c[0] + h * (Math.cos(p) * t[0] + Math.sin(p) * ax[0]), c[1] + h * (Math.cos(p) * t[1] + Math.sin(p) * ax[1]), c[2] + h * (Math.cos(p) * t[2] + Math.sin(p) * ax[2])]; }).map((p) => proj(cx, cy, p));
      rings.push({ k, v, z: proj(cx, cy, c)[2] });
    }
    const items = [];
    rings.forEach((r, k) => {
      const nx = rings[(k + 1) % n];
      items.push({ z: (r.z + nx.z) / 2 - 0.1, s: `<line x1="${f1(r.v[0][0])}" y1="${f1(r.v[0][1])}" x2="${f1(nx.v[3][0])}" y2="${f1(nx.v[3][1])}" class="dia-cbond" style="opacity:${f1(0.45 + 0.55 * (r.z + R) / (2 * R))}"/>` });
      const depth = 0.4 + 0.6 * (r.z + R) / (2 * R);
      items.push({ z: r.z, s: `<g style="opacity:${depth.toFixed(2)}"><polygon points="${pts(r.v)}" class="dia-ex dia-ex${hi}" style="animation-delay:${f1((-T * k) / n * 10) / 10}s"/><polygon points="${pts(r.v)}" class="dia-ring"/></g>` });
    });
    items.sort((a, b) => a.z - b.z);
    const top = cy - R * sa - 20;
    const em = wavy(cx, top - 4, cx + (hi === 0 ? -18 : hi === 2 ? 18 : 0), top - 62, 5, 3, 36);
    svgHoops += `<g class="dia-hoop dia-${col}"><ellipse cx="${cx}" cy="${cy}" rx="${f1(R * 1.25)}" ry="${f1(R * 1.25 * Math.max(0.42, sa))}" class="dia-halo dia-halo${hi}"/>${items.map((i) => i.s).join('')}<path d="${pathOf(em)}" class="dia-emit dia-emit${hi}"/>${label(cx, cy + R * sa + 44, `[${n}]CPP`, 'dia-l', 'middle')}</g>`;
    css += `.dia-cpp .dia-emit${hi}{stroke-dasharray:${f1(len(em))};--l:${f1(len(em))};animation-delay:${f1(-hi * 1.1)}s}`;
  });

  // emission spectra with a vibronic progression
  const px0 = 56, px1 = 568, py = 452, sx = (nm) => px0 + ((nm - 400) / 300) * (px1 - px0);
  const spec = hoops.map(([n, , , col, peak, amp], hi) => {
    const a = [];
    for (let nm = 400; nm <= 700; nm += 3) {
      const e = 1e7 / nm, e0 = 1e7 / peak; // work in wavenumbers: vibronic spacing ~1300 cm-1
      const v = [1, 0.62, 0.22].reduce((t, w, i) => t + w * Math.exp(-(((e - (e0 - i * 1300)) / 650) ** 2)), 0);
      a.push([sx(nm), py - 74 * amp * v]);
    }
    return `<path d="${pathOf([[px0, py], ...a, [px1, py]])}Z" class="dia-spec dia-spec${hi} dia-${col}"/><path d="${pathOf(a)}" class="dia-specline dia-${col}"/>`;
  }).join('');
  const axis = [400, 500, 600, 700].map((nm) => `<text x="${f1(sx(nm))}" y="${py + 22}" class="dia-xs" text-anchor="${nm === 400 ? 'start' : nm === 700 ? 'end' : 'middle'}">${nm}${nm === 700 ? ' nm' : ''}</text>`).join('');
  css = `
.dia-cpp{--T:${T}s}
.dia-cpp .dia-ex{animation:dia3-ex var(--T) linear infinite}
@keyframes dia3-ex{0%{fill-opacity:.95}12%{fill-opacity:.55}30%,100%{fill-opacity:0}}
.dia-cpp .dia-emit{animation:dia3-emit 3.3s linear infinite}
@keyframes dia3-emit{0%{stroke-dashoffset:var(--l,120);opacity:0}8%{opacity:1}40%{stroke-dashoffset:0;opacity:1}55%,100%{stroke-dashoffset:0;opacity:0}}
.dia-cpp .dia-halo{animation:dia3-halo 3.3s ease-in-out infinite}
.dia-cpp .dia-halo1{animation-delay:-1.1s}.dia-cpp .dia-halo2{animation-delay:-2.2s}
@keyframes dia3-halo{0%,100%{opacity:.35}25%{opacity:.85}}
.dia-cpp .dia-spec{animation:dia3-spec 3.3s ease-in-out infinite}
.dia-cpp .dia-spec1{animation-delay:-1.1s}.dia-cpp .dia-spec2{animation-delay:-2.2s}
@keyframes dia3-spec{0%,100%{fill-opacity:.12}25%{fill-opacity:.42}}
${css}`;
  return `<svg viewBox="0 0 600 500" class="dia dia-cpp" role="img" aria-label="Animated drawing of three cycloparaphenylene nanohoops, [6], [8] and [12]CPP. An excitation travels around each hoop and is emitted as light; the emission spectra below show that the smaller the hoop, the redder its light.">
<style>${css}</style>
${svgHoops}
<rect x="24" y="312" width="560" height="176" rx="14" class="dia-panel"/>
<text x="42" y="338" class="dia-s">emission</text>
<text x="568" y="338" class="dia-s dia-muted" text-anchor="end">smaller hoop → redder light</text>
${spec}
<path d="M${px0} ${py} L${px1} ${py}" class="dia-axis"/>
${axis}
</svg>`;
}

// shared look (one copy per page)
export const DIAGRAM_CSS = `
.dia{display:block;width:100%;height:auto;overflow:visible}
.dia text{font-family:var(--font);fill:var(--text-2)}
.dia .dia-L{font-size:22px;font-weight:600;fill:var(--text)}
.dia .dia-l{font-size:18px;font-weight:600}
.dia .dia-s{font-size:15px;fill:var(--muted)}
.dia .dia-xs{font-size:13px;fill:var(--muted)}
.dia .dia-strong{fill:var(--text-2);font-weight:600}
.dia .dia-sub,.dia .dia-sup{font-size:.68em}
.dia-axis{stroke:var(--muted);stroke-width:1.4;fill:none;opacity:.7}
.dia-fill-axis{fill:var(--muted);opacity:.7}
.dia-curve{fill:none;stroke-width:3;stroke-linecap:round}
.dia-curve1{stroke:#a78bfa}
:root[data-theme="light"] .dia-curve1{stroke:#7c3aed}
.dia-curve0{stroke:var(--text-2);opacity:.75}
.dia-arrow{fill:none;stroke:currentColor;stroke-width:3.2;stroke-linecap:round;stroke-linejoin:round}
.dia-thinarrow{stroke-width:2.2}
.dia-fill{fill:currentColor}
.dia-fill-muted{fill:var(--muted)}
.dia-dash{fill:none;stroke:var(--muted);stroke-width:1.6;stroke-dasharray:4 5}
.dia-photon,.dia-phem,.dia-emit{fill:none;stroke:currentColor;stroke-width:2.6;stroke-linecap:round}
.dia-v{color:#a78bfa}.dia-b{color:#60a5fa}.dia-g{color:#34d399}.dia-o{color:#fb923c}.dia-y{color:#fbbf24}.dia-p{color:#f472b6}.dia-lb{color:#93c5fd}
:root[data-theme="light"] .dia-v{color:#7c3aed}:root[data-theme="light"] .dia-b{color:#2563eb}:root[data-theme="light"] .dia-g{color:#059669}:root[data-theme="light"] .dia-o{color:#ea580c}:root[data-theme="light"] .dia-y{color:#b45309}:root[data-theme="light"] .dia-p{color:#db2777}:root[data-theme="light"] .dia-lb{color:#3b82f6}
.dia-glow1{fill:#67e8f9;opacity:.16}.dia-glow2{fill:#a5f3fc;opacity:.38}.dia-core{fill:#f0fdff}
:root[data-theme="light"] .dia-glow1{fill:#0891b2;opacity:.14}:root[data-theme="light"] .dia-glow2{fill:#06b6d4;opacity:.32}:root[data-theme="light"] .dia-core{fill:#0e7490}
.dia-w.dia-glow1{fill:#fff;opacity:.35}.dia-w.dia-core{fill:#fff}
:root[data-theme="light"] .dia-w.dia-glow1{fill:#94a3b8;opacity:.35}:root[data-theme="light"] .dia-w.dia-core{fill:#fff;stroke:#94a3b8}
.dia-panel{fill:var(--surface);stroke:var(--border-2);stroke-width:1}
.dia-mol line{stroke:var(--text-2);stroke-width:2.4;stroke-linecap:round}
.dia-mol .dia-thin{stroke-width:1.5;opacity:.75}
.dia-mol .dia-hb{stroke-dasharray:2.5 3.5;stroke-width:1.6;opacity:.7}
.dia-mol .dia-p1b,.dia-mol .dia-p2b,.dia-st2,.dia-st3,.dia-spinlbl2{opacity:0}
.dia-oxy{fill:#fb7185}.dia-h{fill:#f8fafc;stroke:#94a3b8;stroke-width:1}
.dia-band{fill:currentColor;fill-opacity:.45;stroke:currentColor;stroke-width:1.6}
.dia-sum{fill:none;stroke:var(--text);stroke-width:2;stroke-dasharray:none}
.dia-plane{stroke-width:1.6;fill-opacity:.16;stroke-linejoin:round}
.dia-c-s0{fill:#818cf8;stroke:#818cf8}.dia-c-s1{fill:#22d3ee;stroke:#22d3ee}.dia-c-s2{fill:#a78bfa;stroke:#a78bfa}.dia-c-tn{fill:#fbbf24;stroke:#fbbf24}.dia-c-t1{fill:#f472b6;stroke:#f472b6}
:root[data-theme="light"] .dia-c-s0{fill:#6366f1;stroke:#6366f1}:root[data-theme="light"] .dia-c-s1{fill:#0891b2;stroke:#0891b2}:root[data-theme="light"] .dia-c-s2{fill:#7c3aed;stroke:#7c3aed}:root[data-theme="light"] .dia-c-tn{fill:#d97706;stroke:#d97706}:root[data-theme="light"] .dia-c-t1{fill:#db2777;stroke:#db2777}
.dia-ic1{color:#93c5fd}.dia-fl{color:#22d3ee}
:root[data-theme="light"] .dia-ic1{color:#3b82f6}:root[data-theme="light"] .dia-fl{color:#0891b2}
.dia-spin-a{fill:none;stroke:var(--text);stroke-width:2.4;stroke-linecap:round;stroke-linejoin:round}
.dia-muted{opacity:.85}
.dia-ring{fill:none;stroke:var(--text-2);stroke-width:1.7;stroke-linejoin:round}
.dia-cbond{stroke:var(--text-2);stroke-width:1.7}
.dia-ex{fill:currentColor;fill-opacity:0;stroke:none}
.dia-halo{fill:currentColor;opacity:.5}
.dia-hoop .dia-halo{fill-opacity:.12}
.dia-spec{fill:currentColor;fill-opacity:.2;stroke:none}
.dia-specline{fill:none;stroke:currentColor;stroke-width:2.2;stroke-linejoin:round}
.dia-t{color:#2dd4bf}:root[data-theme="light"] .dia-t{color:#0d9488}
.dia-holes{fill:var(--border-2)}
.dia-frame{fill:var(--bg-2);stroke:var(--border-2);stroke-width:1}
.dia-fhl{fill:currentColor;fill-opacity:.1;stroke:currentColor;stroke-width:2.2;opacity:0}
.dia-tglow{fill:currentColor;opacity:.14}
.dia-mol-s line{stroke-width:2}
.dia-cdot{fill:var(--text-2)}
.dia-sul{fill:#facc15}:root[data-theme="light"] .dia-sul{fill:#eab308}
.dia-spin-s{stroke-width:2}
.dia-bar{fill:none;stroke:var(--text-2);stroke-width:3;stroke-linecap:round;opacity:.75}
.dia-bar.dia-p{stroke:currentColor}
.dia-ch{opacity:.8}
.dia-wp,.dia-pk{transform-box:view-box}
.dia-band,.dia-white{transform-box:view-box}
figure.is-paused .dia *,.dia-paused *{animation-play-state:paused!important}
@media (prefers-reduced-motion: reduce){.dia *{animation:none!important}}
`;

// ============================================================================
//  3. ESIPT-induced triplet formation (3-mercaptopyran-4-one)
//     Top: a film strip like the 2022 J. Phys. Chem. A cover — normal form at
//     0 fs, tautomer at ~50 fs, triplet at ~100 fs. Bottom: the pathways of the
//     proton-transferred tautomer: (i) decay to its ground state, (ii) ISC to a
//     close-lying higher triplet and on to T1, (iii) reverse ISC.
// ============================================================================
function triplet() {
  const T = 11;
  // --- film strip -----------------------------------------------------------
  const holes = [];
  for (let x = 30; x <= 562; x += 22) holes.push(`M${x} 21h12v6h-12zM${x} 173h12v6h-12z`);
  const frames = [[34, '0 fs', 'normal', 'v', false, false], [216, '≈ 50 fs', 'tautomer', 't', true, false], [398, '≈ 100 fs', 'triplet', 'p', true, true]];
  // 3-mercaptopyran-4-one as ball-and-stick (like the cover art): ring O at the top,
  // C=O at the bottom, S–H beside it; ESIPT moves the proton from S to O.
  const mol = (cx, cy, moved) => {
    const r = 22, c = Math.cos(Math.PI / 6) * r, k = r / 19;
    const V = [[0, -r], [c, -r / 2], [c, r / 2], [0, r], [-c, r / 2], [-c, -r / 2]].map(([x, y]) => [cx + x, cy + y]);
    const S = [V[4][0] - 20.8 * k, V[4][1] + 12 * k], O = [V[3][0], V[3][1] + 17 * k];
    const at = (f) => [S[0] + (O[0] - S[0]) * f, S[1] + (O[1] - S[1]) * f + 5];
    const H = moved ? at(0.68) : at(0.36);
    const ln = (a, b, cls = '') => `<line x1="${f1(a[0])}" y1="${f1(a[1])}" x2="${f1(b[0])}" y2="${f1(b[1])}"${cls ? ` class="${cls}"` : ''}/>`;
    return `<g class="dia-mol dia-mol-s">${V.map((v, i) => ln(v, V[(i + 1) % 6])).join('')}${ln(V[4], S)}${ln(V[3], O)}${moved ? ln(O, H) + ln(S, H, 'dia-hb') : ln(S, H) + ln(H, O, 'dia-hb')}${V.slice(1).map((v) => `<circle cx="${f1(v[0])}" cy="${f1(v[1])}" r="3.4" class="dia-cdot"/>`).join('')}<circle cx="${f1(V[0][0])}" cy="${f1(V[0][1])}" r="5.6" class="dia-oxy"/><circle cx="${f1(O[0])}" cy="${f1(O[1])}" r="6" class="dia-oxy"/><circle cx="${f1(S[0])}" cy="${f1(S[1])}" r="7" class="dia-sul"/><circle cx="${f1(H[0])}" cy="${f1(H[1])}" r="4.2" class="dia-h"/></g>`;
  };
  const spinPair = (x, y, up2) => `<path d="M${x - 6} ${y + 8}V${y - 8}M${x - 10} ${y - 3}L${x - 6} ${y - 8}L${x - 2} ${y - 3}${up2 ? `M${x + 6} ${y + 8}V${y - 8}M${x + 2} ${y - 3}L${x + 6} ${y - 8}L${x + 10} ${y - 3}` : `M${x + 6} ${y - 8}V${y + 8}M${x + 2} ${y + 3}L${x + 6} ${y + 8}L${x + 10} ${y + 3}`}" class="dia-spin-a dia-spin-s"/>`;
  const strip = `<rect x="16" y="14" width="568" height="172" rx="14" class="dia-panel"/><path d="${holes.join('')}" class="dia-holes"/>
${frames.map(([x, time, state, col, moved, trip], i) => `<g class="dia-${col}">${trip ? `<circle cx="${x + 92}" cy="${36 + 58}" r="40" class="dia-tglow"/>` : ''}<rect x="${x}" y="36" width="168" height="128" rx="10" class="dia-frame"/><rect x="${x}" y="36" width="168" height="128" rx="10" class="dia-fhl dia4-f${i + 1}"/>
<text x="${x + 10}" y="56" class="dia-s dia-strong">${time}</text>${mol(x + 100, 36 + 50, moved)}<text x="${x + 10}" y="154" class="dia-s">${state}</text>${spinPair(x + 148, 36 + 104, trip)}</g>`).join('\n')}`;

  // --- pathways -------------------------------------------------------------
  const bar = (x1, x2, y) => `<path d="M${x1} ${y}H${x2}" class="dia-bar"/>`;
  const head = (p, q, size = 10) => `<polygon points="${arrowHead(q[0], q[1], Math.atan2(q[1] - p[1], q[0] - p[0]), size)}" class="dia-fill"/>`;
  const quad = (a, c, b, n = 28) => Array.from({ length: n + 1 }, (_, i) => { const t = i / n; return [(1 - t) ** 2 * a[0] + 2 * (1 - t) * t * c[0] + t * t * b[0], (1 - t) ** 2 * a[1] + 2 * (1 - t) * t * c[1] + t * t * b[1]]; });
  const pS0 = [110, 458], pE = [110, 254], pK = [305, 294], pT2 = [490, 302], pT1 = [490, 392];
  const photonIn = wavy(24, 494, 104, 472, 5, 3, 30);
  const esiptArc = quad([186, 258], [226, 232], [262, 294]);
  const iscArc = quad([334, 294], [385, 258], [430, 298]);
  const risc = quad([434, 322], [392, 352], [348, 318]);
  const icI = wavy(300, 312, 300, 418, 5, 3, 36);
  const icT = wavy(500, 318, 500, 394, 5, 3, 30);
  const back = [[248, 432], [186, 462]];
  const pk = [
    [0, ...pS0, 0], [4, ...pS0, 0], [5, ...pS0, 1], ...along([pS0, pE], 5, 12).slice(1), [20, ...pE, 1],
    ...along([pE, [180, 256], ...esiptArc, pK], 20, 32).slice(1), [40, ...pK, 1],
    ...along([pK, ...iscArc, pT2], 40, 52).slice(1), [58, ...pT2, 1],
    ...along([pT2, ...icT.map(([x, y]) => [x - 10, y]), pT1], 58, 68).slice(1), [88, ...pT1, 1], [93, ...pT1, 0], [100, ...pS0, 0],
  ];
  const absLen = f1(pS0[1] - pE[1] - 10);
  const chan = (name, t0, t1, lo = 0.3) => `@keyframes ${name}{0%,${t0}%{opacity:${lo}}${t0 + 3}%,${t1}%{opacity:1}${t1 + 5}%,100%{opacity:${lo}}}`;
  const css = `
.dia-trip{--T:${T}s}
.dia-trip .dia-pk{transform:translate(${pT1[0]}px,${pT1[1]}px);animation:dia4-pk var(--T) linear infinite}
${moveKeyframes('dia4-pk', pk)}
.dia-trip .dia-photon{stroke-dasharray:${f1(len(photonIn))};animation:dia4-ph var(--T) linear infinite}
@keyframes dia4-ph{0%{stroke-dashoffset:${f1(len(photonIn))};opacity:1}4%{stroke-dashoffset:0;opacity:1}8%,100%{stroke-dashoffset:0;opacity:0}}
.dia-trip .dia-abs .dia-arrow{stroke-dasharray:${absLen};animation:dia4-abs var(--T) linear infinite}
.dia-trip .dia-abs polygon{animation:dia4-absh var(--T) linear infinite}
@keyframes dia4-abs{0%,4%{stroke-dashoffset:${absLen};opacity:1}12%{stroke-dashoffset:0;opacity:1}24%,100%{stroke-dashoffset:0;opacity:.3}}
@keyframes dia4-absh{0%,11%{opacity:0}12%{opacity:1}24%,100%{opacity:.3}}
.dia-trip .dia4-esipt{animation:dia4-esipt var(--T) linear infinite}${chan('dia4-esipt', 18, 34)}
.dia-trip .dia4-i{animation:dia4-i var(--T) linear infinite}${chan('dia4-i', 33, 44)}
.dia-trip .dia4-back{animation:dia4-back var(--T) linear infinite}${chan('dia4-back', 42, 52, 0.25)}
.dia-trip .dia4-isc{animation:dia4-isc var(--T) linear infinite}${chan('dia4-isc', 38, 54)}
.dia-trip .dia4-risc{animation:dia4-risc var(--T) linear infinite}${chan('dia4-risc', 52, 60)}
.dia-trip .dia4-ic{animation:dia4-ic var(--T) linear infinite}${chan('dia4-ic', 57, 70)}
.dia-trip .dia4-f1{animation:dia4-f1 var(--T) linear infinite}.dia-trip .dia4-f2{animation:dia4-f2 var(--T) linear infinite}.dia-trip .dia4-f3{animation:dia4-f3 var(--T) linear infinite}
@keyframes dia4-f1{0%,4%{opacity:0}7%,26%{opacity:1}30%,100%{opacity:0}}
@keyframes dia4-f2{0%,26%{opacity:0}30%,46%{opacity:1}50%,100%{opacity:0}}
@keyframes dia4-f3{0%,46%{opacity:0}50%,90%{opacity:1}95%,100%{opacity:0}}
.dia-trip .dia4-t1{animation:dia4-t1 var(--T) linear infinite}
@keyframes dia4-t1{0%,64%{opacity:.6}70%,88%{opacity:1;stroke-width:5}94%,100%{opacity:.6}}
`;
  return `<svg viewBox="0 0 600 500" class="dia dia-trip" role="img" aria-label="Animated diagram of ESIPT-induced triplet formation in 3-mercaptopyran-4-one. A film strip shows the normal form at 0 femtoseconds, the proton-transferred tautomer at about 50 femtoseconds and the triplet at about 100 femtoseconds. Below, light excites the normal form; ESIPT within 50 femtoseconds gives the tautomer, which can (i) decay to its ground state, (ii) cross to a close-lying higher triplet T2 and relax to T1, or (iii) cross back.">
<style>${css}</style>
${strip}
<text x="125" y="214" class="dia-xs dia-muted" text-anchor="middle">normal</text>
<text x="305" y="214" class="dia-xs dia-muted" text-anchor="middle">tautomer</text>
<text x="475" y="214" class="dia-xs dia-muted" text-anchor="middle">triplets</text>
${bar(70, 180, 262)}${bar(70, 180, 468)}${bar(250, 360, 304)}${bar(250, 360, 426)}${bar(420, 530, 312)}<path d="M420 402H530" class="dia-bar dia-p dia4-t1"/>
${label(62, 267, 'S_1', 'dia-L', 'end')}${label(62, 473, 'S_0', 'dia-L', 'end')}${label(366, 309, 'S_1', 'dia-L')}${label(366, 431, 'S_0', 'dia-L')}${label(538, 317, 'T_2', 'dia-L')}${label(538, 407, 'T_1', 'dia-L')}
<path d="${pathOf(photonIn)}" class="dia-photon dia-v"/>
<g class="dia-abs dia-v"><path d="M110 462V${pE[1] + 14}" class="dia-arrow"/><polygon points="${arrowHead(110, pE[1] + 13, -Math.PI / 2)}" class="dia-fill"/></g>
<g class="dia4-esipt dia-t dia-ch"><path d="${pathOf(esiptArc)}" class="dia-arrow"/>${head(esiptArc.at(-3), esiptArc.at(-1))}<text x="222" y="230" class="dia-s dia-strong" text-anchor="middle">ESIPT <tspan class="dia-xs">&lt; 50 fs</tspan></text></g>
<g class="dia4-i dia-lb dia-ch"><path d="${pathOf(icI)}" class="dia-arrow dia-thinarrow"/>${head(icI.at(-4), icI.at(-1), 9)}<text x="290" y="372" class="dia-s" text-anchor="end">(i)</text></g>
<g class="dia4-back dia-ch"><path d="${pathOf(back)}" class="dia-dash"/>${head(back[0], back[1], 8).replace('dia-fill', 'dia-fill-muted')}</g>
<g class="dia4-isc dia-y dia-ch"><path d="${pathOf(iscArc)}" class="dia-arrow"/>${head(iscArc.at(-3), iscArc.at(-1))}<text x="384" y="258" class="dia-s dia-strong" text-anchor="middle">(ii) ISC</text></g>
<g class="dia4-risc dia-y dia-ch"><path d="${pathOf(risc)}" class="dia-arrow dia-thinarrow" stroke-dasharray="5 5"/>${head(risc.at(-3), risc.at(-1), 9)}<text x="392" y="366" class="dia-s" text-anchor="middle">(iii) reverse ISC</text></g>
<g class="dia4-ic dia-lb dia-ch"><path d="${pathOf(icT)}" class="dia-arrow dia-thinarrow"/>${head(icT.at(-4), icT.at(-1), 9)}<text x="510" y="360" class="dia-s">IC</text></g>
${blob('dia-pk', 12)}
</svg>`;
}

export const DIAGRAMS = { esipt, isc, cpp, triplet };
export function diagram(name) {
  const k = String(name || '').toLowerCase().replace(/[^a-z]/g, '');
  const key = k.includes('triplet') ? 'triplet'
    : k.startsWith('esipt') || k.includes('white') ? 'esipt'
      : k.startsWith('isc') || k.includes('intersystem') ? 'isc'
        : k.startsWith('cpp') || k.includes('cyclo') || k.includes('hoop') ? 'cpp' : '';
  return key ? DIAGRAMS[key]() : '';
}
