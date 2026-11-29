#!/usr/bin/env node
// ---------------------------------------------------------------------------
//  Keeps content/publications.txt in step with the PI's publication list on
//  the IISER TVM website:
//      https://www.iisertvm.ac.in/faculty/siva/publications
//
//  What it does
//    1. Reads the "Publications from IISERTVM" part of that page.
//    2. Finds papers that are not yet in content/publications.txt
//       (matched by title, so small spelling differences don't matter).
//    3. Checks every new paper against Crossref (the official DOI registry) to
//       get the correct journal, volume, issue, pages and DOI.
//    4. Adds it at the right place in content/publications.txt.
//    5. Cover art: when the IISER page shows a new cover image, it is
//       downloaded into assets/covers/ and linked to its paper.
//    6. Papers that were added before their volume/pages were known
//       ("early view") get those numbers filled in once Crossref has them.
//
//  It never deletes or rewrites anything else. If the IISER page looks broken
//  or unusual (e.g. the page layout changed), it stops without changing files.
//
//  Run:   node scripts/update-publications.mjs            (updates the files)
//         node scripts/update-publications.mjs --dry-run  (only reports)
//  The GitHub workflow runs it automatically several times a day.
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SOURCE_URL = 'https://www.iisertvm.ac.in/faculty/siva/publications';
const CROSSREF = 'https://api.crossref.org/works';
const UA = 'publication-list-updater/1.0 (static website build script)';
const MAX_NEW = 10;              // more than this at once = something is wrong → stop
const MAX_IMAGE_BYTES = 15 * 1024 * 1024;

// ---- small text helpers ------------------------------------------------------
const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hyphen: '-', minus: '−',
  lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', hellip: '…', times: '×', middot: '·', deg: '°', micro: 'µ',
  alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', epsilon: 'ε', eta: 'η', theta: 'θ', kappa: 'κ', lambda: 'λ',
  mu: 'μ', nu: 'ν', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', phi: 'φ', chi: 'χ', psi: 'ψ', omega: 'ω',
  Delta: 'Δ', Sigma: 'Σ', Pi: 'Π', Omega: 'Ω', uuml: 'ü', ouml: 'ö', auml: 'ä', eacute: 'é', egrave: 'è',
  aacute: 'á', iacute: 'í', oacute: 'ó', uacute: 'ú', ccedil: 'ç', ntilde: 'ñ', szlig: 'ß', rarr: '→', larr: '←',
  harr: '↔', rlarr: '⇄', thinsp: ' ', ensp: ' ', emsp: ' ', shy: '', zwnj: '', zwj: '',
};
export function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return String.fromCodePoint(n); } catch { return m; }
    }
    return Object.prototype.hasOwnProperty.call(ENTITIES, e) ? ENTITIES[e] : m;
  });
}
const stripTags = (s) => String(s).replace(/<[^>]*>/g, '');
const squash = (s) => String(s).replace(/[\s ​]+/g, ' ').trim();

/** "Proton Transfer-Driven ISC in H<sub>2</sub>O" -> "protontransferdriveniscinh2o" */
export function titleKey(s) {
  return stripTags(decodeEntities(String(s)))
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '');
}
function bigrams(k) {
  const m = new Map();
  for (let i = 0; i < k.length - 1; i++) { const g = k.slice(i, i + 2); m.set(g, (m.get(g) || 0) + 1); }
  return m;
}
/** Dice similarity of two titles (0..1), robust to spacing, case, punctuation and accents. */
export function titleSimilarity(a, b) {
  const x = titleKey(a), y = titleKey(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.length < 2 || y.length < 2) return 0;
  const A = bigrams(x), B = bigrams(y);
  let common = 0;
  for (const [g, n] of A) common += Math.min(n, B.get(g) || 0);
  return (2 * common) / (x.length - 1 + y.length - 1);
}

// ---- 1. read the IISER page ----------------------------------------------------
const DOI_RE = /\b(10\.\d{4,9}\/[^\s"'<>]+)/i;
export function doiFromUrl(url) {
  let u = decodeEntities(String(url || '')).trim();
  try { u = decodeURIComponent(u); } catch { /* keep as is */ }
  const rsc = u.match(/pubs\.rsc\.org\/[a-z]{2}\/content\/article(?:html|landing|pdf)\/\d{4}\/[a-z]+\/([a-z0-9]+)/i);
  if (rsc) return `10.1039/${rsc[1]}`.toLowerCase();
  const m = u.match(DOI_RE);
  if (!m) return '';
  return m[1].replace(/[)\].,;]+$/, '').replace(/\/(full|abstract|pdf|epdf|html)$/i, '').toLowerCase();
}

/**
 * Turns the IISER page into an ordered list of items:
 *   { kind: 'year', year } | { kind: 'entry', ... } | { kind: 'image', url } | { kind: 'end' }
 */
export function readIiserPage(html) {
  const start = html.indexOf('faculty_page_content');
  if (start < 0) throw new Error('could not find the publication list on the IISER page (page layout changed?)');
  let body = html.slice(start);
  const end = body.indexOf('end of faculty_page_content');
  if (end > 0) body = body.slice(0, end);

  // one "line" per paragraph / heading / line break group
  const chunks = body
    .replace(/\s+/g, ' ')
    .split(/<(?:\/?(?:p|h[1-6]|div|li|ul|ol|table|tr|td)\b)[^>]*>/i);
  const items = [];
  let inIiser = false;
  for (const raw of chunks) {
    const imgs = [...raw.matchAll(/<img\b[^>]*?\bsrc\s*=\s*["']([^"']+)["']/gi)].map((m) => decodeEntities(m[1]).trim());
    const links = [...raw.matchAll(/<a\b[^>]*?\bhref\s*=\s*["']([^"']+)["'][^>]*>/gi)].map((m) => decodeEntities(m[1]).trim());
    // keep the position of the first link in the text (the venue normally starts there)
    const marked = raw.replace(/<a\b[^>]*>/i, '\u0001');
    const text = squash(decodeEntities(stripTags(marked.replace(/<br\s*\/?>/gi, ' '))));
    const plainText = text.replace(/\u0001/g, '');

    if (/publications\s+from\s+iiser/i.test(plainText)) { inIiser = true; continue; }
    if (inIiser && /^(previous|earlier)\s+publications|^before\s+iiser|^publications\s+before/i.test(plainText)) {
      items.push({ kind: 'end' });
      inIiser = false;
      continue;
    }
    if (!inIiser) continue;
    const yr = plainText.match(/^((?:19|20)\d{2})$/);
    if (yr) { items.push({ kind: 'year', year: yr[1] }); }
    const em = text.match(/^(\d{1,3})\s*\.\s*(.+)$/s);
    if (em && /[“"”]/.test(em[2])) items.push({ kind: 'entry', num: Number(em[1]), ...parseEntryText(em[2]), links });
    for (const src of imgs) if (/^https?:\/\//i.test(src) || src.startsWith('/')) items.push({ kind: 'image', url: new URL(src, SOURCE_URL).href });
  }
  // year context
  let year = '';
  for (const it of items) { if (it.kind === 'year') year = it.year; else if (it.kind === 'entry') it.year = year; }
  return items;
}

/** "Authors, “Title" <link>Venue</link> (IF=2.9) (Invited article ...)" -> parts */
function parseEntryText(t) {
  const q = t.search(/[“"”]/);
  const authorsText = t.slice(0, q).replace(/\u0001/g, '').replace(/[\s,;.:]+$/, '').trim();
  let rest = t.slice(q + 1);
  const linkAt = rest.indexOf('\u0001');
  const region = linkAt >= 0 ? rest.slice(0, linkAt) : rest;
  // title ends at the last closing quote before the venue link
  let close = -1;
  for (let i = region.length - 1; i >= 0; i--) if (/[“"”]/.test(region[i])) { close = i; break; }
  if (close < 0) { // no closing quote: title runs to the first sentence end before the link
    close = region.length;
  }
  const title = squash(region.slice(0, close)).replace(/[\s,.;:]+$/, '');
  rest = (region.slice(close + 1) + ' ' + (linkAt >= 0 ? rest.slice(linkAt) : '')).replace(/\u0001/g, ' ');
  const notes = [];
  rest = rest.replace(/\(([^()]*)\)/g, (m, inner) => {
    const s = squash(inner);
    if (/^IF\s*[=:]/i.test(s)) return ' ';
    if (/invited|special|cover|hot paper|highlight|featured|editor'?s? (choice|pick)/i.test(s) && s.length > 6) { notes.push(s); return ' '; }
    return m;
  });
  return { authorsText, title, venueText: squash(rest).replace(/^[\s,.;:]+/, ''), note: notes.join('; ') };
}

// ---- authors ---------------------------------------------------------------------
const PI_FORMS = ['Sivaranjana Reddy Vennapusa', 'Vennapusa Sivaranjana Reddy', 'V. Sivaranjana Reddy', 'V. S. Reddy'];
const nameKey = (s) => String(s).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]/g, '');

/** Splits an author list as written on the IISER page into [{ name, star }]. */
export function splitAuthors(raw) {
  const s = squash(String(raw).replace(/[∗⁎]/g, '*').replace(/\s+\*/g, '*').replace(/\(\s*(?:19|20)\d{2}\s*\)/g, ' '));
  let parts;
  const semi = s.split(/\s*;\s*/).filter(Boolean);
  const familyFirst = semi.length > 1 && semi.every((p) => /^[^,]+,[^,]+$/.test(p.replace(/\s+and\s+.*$/i, '')));
  if (familyFirst) { // "Kumar, Prince; Sarkar, Sayantan; …"
    parts = semi.flatMap((p) => p.split(/\s+(?:and|&)\s+/i)).map((p) => {
      const star = p.includes('*');
      const [fam, giv] = p.replace(/\*/g, '').split(',').map((x) => x.trim());
      return giv ? `${giv} ${fam}${star ? '*' : ''}` : `${fam}${star ? '*' : ''}`;
    });
  } else {
    parts = s.split(/\s*[;,]\s*|\s+(?:and|&)\s+/i);
  }
  const out = [];
  for (let p of parts) {
    p = squash(p).replace(/^(and|&)\s+/i, '');
    if (!p || p === '*') continue;
    const star = p.includes('*');
    p = p.replace(/\*/g, '').replace(/([A-Za-z])\d+\b/g, '$1').trim(); // "Maitra5" (affiliation number) -> "Maitra"
    // "Jaiswal-Nagar Jaiswal-Nagar" -> "Jaiswal-Nagar" (initials such as "C C" are kept)
    const w = p.split(' ');
    for (let i = w.length - 1; i > 0; i--) if (w[i].length > 2 && w[i].toLowerCase() === w[i - 1].toLowerCase()) w.splice(i, 1);
    // "kumar" -> "Kumar"
    p = w.map((x) => (/^[a-z][a-z'-]+$/.test(x) ? x[0].toUpperCase() + x.slice(1) : x)).join(' ');
    // the PI's name, typos included ("Vennapusaa")
    if (/sivaranjana/i.test(p) && !PI_FORMS.includes(p)) p = /^vennapus/i.test(p) ? 'Vennapusa Sivaranjana Reddy' : 'Sivaranjana Reddy Vennapusa';
    // "Sivaranjana Reddy, Vennapusa" (a name split by a stray comma)
    const prev = out[out.length - 1];
    if (prev && !p.includes(' ') && nameKey(prev.name).includes(nameKey(p)) && nameKey(p).length > 2) { prev.star ||= star; continue; }
    out.push({ name: p, star });
  }
  return out;
}

const titleCase = (s) => (s === s.toUpperCase() && /[A-Z]{2}/.test(s) ? s.toLowerCase().replace(/(^|[\s-])\S/g, (m) => m.toUpperCase()) : s);
/**
 * Author line in the website's style ("A, B and C*").
 * The IISER list is used as written (it has the group's own spelling and the * marks);
 * if Crossref knows a different number of authors, Crossref's complete list is used and
 * the IISER spelling and * marks are carried over wherever a name clearly matches.
 */
export function formatAuthors(raw, crAuthors = null) {
  let list = splitAuthors(raw);
  const cr = (crAuthors || []).map((a) => ({ given: squash(a.given || ''), family: squash(a.family || a.name || '') })).filter((a) => a.family);
  if (cr.length && cr.length !== list.length) {
    const used = new Set();
    list = cr.map((c) => {
      const fam = nameKey(c.family);
      const crTokens = `${c.given} ${c.family}`.split(/\s+/).filter(Boolean).length;
      const match = list.find((i) => {
        if (used.has(i)) return false;
        const toks = i.name.split(/[\s]+/).map(nameKey);
        if (!(toks.includes(fam) || (fam.length > 5 && nameKey(i.name).includes(fam)))) return false;
        if (Math.abs(toks.length - crTokens) > 1) return false;
        const g = nameKey(c.given)[0];
        return !g || toks.some((t) => t !== fam && t[0] === g);
      });
      if (match) used.add(match);
      const star = list.some((i) => i.star && i.name.split(/\s+/).map(nameKey).includes(fam));
      let name = match ? match.name : titleCase(squash(`${c.given} ${c.family}`));
      if (/sivaranjana/i.test(name) && !PI_FORMS.includes(name)) name = 'Sivaranjana Reddy Vennapusa';
      return { name, star: (match && match.star) || star };
    });
  }
  const out = list.map((a) => a.name + (a.star ? '*' : ''));
  if (out.length < 2) return out.join('');
  return `${out.slice(0, -1).join(', ')} and ${out[out.length - 1]}`;
}

// ---- Crossref ------------------------------------------------------------------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function getJSON(url, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
      if (res.status === 404) return null;
      if (res.ok) return await res.json();
      last = new Error(`HTTP ${res.status}`);
    } catch (e) { last = e; }
    await sleep(1500 * (i + 1));
  }
  throw last;
}
export async function crossrefByDoi(doi) {
  const j = await getJSON(`${CROSSREF}/${encodeURIComponent(doi)}`);
  return j && j.message ? j.message : null;
}
export async function crossrefSearch(title, author = 'Vennapusa') {
  const q = new URLSearchParams({ 'query.bibliographic': stripTags(title), 'query.author': author, rows: '5' });
  const j = await getJSON(`${CROSSREF}?${q}`);
  return (j && j.message && j.message.items) || [];
}
const crTitle = (w) => (w && w.title && w.title[0]) || '';

const SUB = { 0: '₀', 1: '₁', 2: '₂', 3: '₃', 4: '₄', 5: '₅', 6: '₆', 7: '₇', 8: '₈', 9: '₉', '+': '₊', '-': '₋' };
const SUP = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '+': '⁺', '-': '⁻', '−': '⁻' };
/** Crossref titles may contain JATS/MathML markup; keep <i>/<b>, turn simple sub/superscripts into characters. */
export function cleanTitle(t) {
  // "H <sub>2</sub> O" -> "H₂O", but keep the space in "CO₂ capture" and "S₁ → T₁"
  const script = (map) => (m, x, after) => [...x].map((c) => map[c]).join('') + (/^\s+[A-Z0-9(\[,.;:)\]–-]/.test(after) ? after.trimStart() : after);
  let s = decodeEntities(String(t))
    .replace(/[‐‑]/g, '-') // Wiley's special hyphens
    // small caps: oxidation states are written in capitals, copper(<scp>ii</scp>) -> copper(II); other text stays as it is
    .replace(/<(?:jats:)?scp?>(.*?)<\/(?:jats:)?scp?>/gi, (m, x) => (/^\s*(i{1,3}|iv|vi{0,3}|ix|x)\s*$/i.test(x) ? x.trim().toUpperCase() : x))
    .replace(/<\/?(?:jats:|mml:)?(italic|i|em)>/gi, (m) => (m[1] === '/' ? '</i>' : '<i>'))
    .replace(/<\/?(?:jats:|mml:)?(bold|b|strong)>/gi, (m) => (m[1] === '/' ? '</b>' : '<b>'))
    .replace(/\s*<(?:jats:)?sub>\s*([0-9+\-]+)\s*<\/(?:jats:)?sub>(\s*[^\s<]?)/gi, script(SUB))
    .replace(/\s*<(?:jats:)?sup>\s*([0-9+\-−]+)\s*<\/(?:jats:)?sup>(\s*[^\s<]?)/gi, script(SUP))
    .replace(/<(\/?)(?:jats:)?(sub|sup)>/gi, '<$1$2>')
    .replace(/<(?!\/?(i|b|sub|sup)>)[^>]*>/gi, '');
  return squash(s)
    .replace(/(<\/(?:i|b|sub|sup)>)\s+(?=[-–,.;:)])/g, '$1') // "<i>para</i> -quinone" -> "<i>para</i>-quinone"
    .replace(/\(\s+/g, '(').replace(/\s+\)/g, ')');
}

const STOP = new Set(['the', 'of', 'and', 'for', 'in', 'on', 'a', 'an', 'to', 'de', 'der', 'und', 'fur', 'für', '&']);
const words = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);
// stop words are dropped, except a section letter at the end ("…Photobiology A")
const keep = (w, i, arr) => !STOP.has(w.toLowerCase()) || (w.length === 1 && i === arr.length - 1);
/** Is "J. Phys. Chem. A" a plausible abbreviation of "The Journal of Physical Chemistry A"? */
export function abbreviates(abbr, full) {
  const a = words(abbr);
  return [full, String(full).split(':')[0]].some((f0) => {
    const f = words(f0).filter(keep);
    return a.length > 0 && a.length === f.length && a.every((w, i) => f[i].startsWith(w));
  });
}

// The usual (ISO 4) abbreviations of words in chemistry/physics journal names.
const ABBR = {
  journal: 'J.', chemistry: 'Chem.', chemical: 'Chem.', physics: 'Phys.', physical: 'Phys.', materials: 'Mater.', material: 'Mater.',
  molecular: 'Mol.', applied: 'Appl.', sciences: 'Sci.', science: 'Sci.', engineering: 'Eng.', letters: 'Lett.', communications: 'Commun.',
  international: 'Int.', edition: 'Ed.', european: 'Eur.', american: 'Am.', society: 'Soc.', photochemistry: 'Photochem.',
  photochemical: 'Photochem.', photobiology: 'Photobiol.', photobiological: 'Photobiol.', macromolecular: 'Macromol.', organic: 'Org.',
  inorganic: 'Inorg.', theoretical: 'Theor.', computational: 'Comput.', computer: 'Comput.', research: 'Res.', advances: 'Adv.',
  advanced: 'Adv.', liquids: 'Liq.', spectroscopy: 'Spectrosc.', structure: 'Struct.', structural: 'Struct.', analytical: 'Anal.',
  environmental: 'Environ.', biological: 'Biol.', biology: 'Biol.', biochemistry: 'Biochem.', polymer: 'Polym.', polymers: 'Polym.',
  catalysis: 'Catal.', medicinal: 'Med.', discover: 'Discov.', reports: 'Rep.', reviews: 'Rev.', crystal: 'Cryst.', microchemical: 'Microchem.',
  sensors: 'Sens.', condensed: 'Condens.', dynamics: 'Dyn.', biophysical: 'Biophys.', biophysics: 'Biophys.', nature: 'Nat.',
  proceedings: 'Proc.', national: 'Natl.', academy: 'Acad.', transactions: 'Trans.', surface: 'Surf.', surfaces: 'Surf.',
  electrochemistry: 'Electrochem.', electrochemical: 'Electrochem.', technology: 'Technol.', frontiers: 'Front.', mechanics: 'Mech.',
  simulation: 'Simul.', atomic: 'At.', nuclear: 'Nucl.', optical: 'Opt.', optics: 'Opt.', biomolecular: 'Biomol.', pharmaceutical: 'Pharm.',
  coordination: 'Coord.', synthesis: 'Synth.', heterocyclic: 'Heterocycl.', energetic: 'Energ.', environment: 'Environ.', angewandte: 'Angew.',
  chemie: 'Chem.', dyes: 'Dyes', pigments: 'Pigm.', progress: 'Prog.', annual: 'Annu.', review: 'Rev.', molecules: 'Molecules',
};
function iso4(full) {
  const ws = String(full).split(':')[0].replace(/[–—]/g, ' ').split(/\s+/).filter(Boolean).filter(keep);
  if (ws.length < 2) return '';
  let changed = false;
  const out = ws.map((w) => { const k = w.toLowerCase().replace(/[^a-z]/g, ''); if (ABBR[k]) { changed ||= ABBR[k] !== w; return ABBR[k]; } return w; });
  return changed ? out.join(' ') : '';
}

function pickJournal(work, knownJournals) {
  const full = decodeEntities((work['container-title'] || [])[0] || '');
  const short = decodeEntities((work['short-container-title'] || [])[0] || '');
  if (full) {
    const hit = knownJournals.find((j) => abbreviates(j, full));
    if (hit) return hit; // same journal as an earlier paper: write it the same way
  }
  if (short && /\./.test(short)) return short;
  return iso4(full) || full.replace(/^the\s+/i, '') || short;
}

const yearOf = (w) => {
  for (const k of ['published-print', 'published', 'issued', 'published-online']) {
    const y = w && w[k] && w[k]['date-parts'] && w[k]['date-parts'][0] && w[k]['date-parts'][0][0];
    if (y) return String(y);
  }
  return '';
};
const pagesOf = (w) => decodeEntities(String(w.page || w['article-number'] || '')).replace(/\s*[-‐‑–]\s*/g, '–');

// ---- 2. the publications file ------------------------------------------------------------
const SEP = /^\s*-{3,}\s*$/;
const KEYLINE = /^\s*([A-Za-z][A-Za-z ]{0,30}?)\s*:\s*(.*)$/;
/** Splits content/publications.txt into blocks, remembering their line positions. */
export function readPubFile(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let cur = null;
  const close = () => { if (cur && cur.first !== -1) blocks.push(cur); cur = null; };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (SEP.test(l)) { close(); continue; }
    if (!cur) cur = { first: -1, last: -1, f: {} };
    if (/^\s*#/.test(l) || !l.trim()) continue;
    const m = l.match(KEYLINE);
    if (cur.first === -1) { if (!m) continue; cur.first = i; }
    cur.last = i;
    if (m) {
      const k = m[1].toLowerCase().replace(/\s+/g, '');
      if (!(k in cur.f)) cur.f[k] = m[2].trim();
    }
  }
  close();
  for (const b of blocks) {
    b.title = b.f.title || '';
    b.doi = (b.f.doi || '').replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:\s*)/i, '').trim().toLowerCase();
    b.iiser = !/before|prior|previous|phd|postdoc/i.test(b.f.era || '');
  }
  return { lines, blocks };
}

// ---- 3. matching -----------------------------------------------------------------------------
export function matchEntries(entries, blocks) {
  const used = new Set();
  for (const e of entries) {
    let best = null, bestS = 0;
    for (const b of blocks) {
      if (used.has(b)) continue;
      let s = titleSimilarity(e.title, b.title);
      if (b.doi && e.dois.includes(b.doi) && s >= 0.5) s = Math.max(s, 0.95);
      if (s > bestS) { bestS = s; best = b; }
    }
    if (best && bestS >= 0.85) { e.block = best; e.score = bestS; used.add(best); }
  }
}

// ---- 4. cover images ---------------------------------------------------------------------------
const JOURNAL_CODES = [
  [/^jpcafh|^jp[a-z]?\d?[a-z]?\d{5}/, /phys\.? chem\.? a\b/i], [/^jpcbfk/, /phys\.? chem\.? b\b/i], [/^jpccck/, /phys\.? chem\.? c\b/i],
  [/^jpclcd/, /phys\.? chem\.? lett/i], [/^orlef7|^ol\d/, /org\.? lett/i], [/^aapmcd/, /appl\.? polym/i], [/^aamick/, /appl\.? mater\.? interfaces/i],
  [/^aaembp/, /appl\.? energy/i], [/^inocaj/, /inorg\.? chem\b/i], [/^jctcce/, /theory comput/i], [/^jacsat/, /j\.? am\.? chem/i],
  [/^joceah/, /j\.? org\.? chem/i], [/^acsodf/, /acs omega/i], [/^qua|-qua/, /quantum chem/i], [/^jcc|-jcc/, /comput\.? chem/i],
  [/^pccp|^cp\d/, /phys\.? chem\.? chem\.? phys/i], [/^njc|^nj\d/, /new j\.? chem/i], [/^cc\d|^chemcomm/, /chem\.? commun/i],
  [/^ta\d|^jmca/, /mater\.? chem\.? a/i], [/^cptc/, /chemphotochem/i], [/^chem\d|^chemeur/, /chem\.? eur/i], [/^jcp|^jchemphys/, /j\.? chem\.? phys/i],
];
export function coverKey(url) {
  let base = decodeURIComponent(String(url).split(/[?#]/)[0].split('/').pop() || '').toLowerCase();
  base = base.replace(/\.(jpe?g|png|webp|gif)$/i, '').replace(/\.(jpe?g|jp|png)$/i, '');
  return base.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
}
export function coverFileName(url) {
  const ext = (String(url).split(/[?#]/)[0].match(/\.(jpe?g|png|webp|gif)$/i) || ['', 'jpg'])[1].toLowerCase().replace('jpeg', 'jpg');
  return `${coverKey(url) || 'cover'}.${ext}`;
}
const isToc = (url) => /^toc\b/.test(coverKey(url));
const journalHint = (url) => { const k = coverKey(url); const hit = JOURNAL_CODES.find(([re]) => re.test(k)); return hit ? hit[1] : null; };
/** ACS file names carry year, volume and issue: jpcafh.2022.126.issue-37.xlargecover */
const acsIssue = (url) => { const m = coverKey(url).match(/-(\d{4})-(\d{1,4})-issue-(\d{1,4})/); return m ? { volume: m[2], issue: m[3] } : null; };

/** Decide which paper an image on the IISER page belongs to (the one before or after it). */
export function assignImages(items) {
  const out = [];
  items.forEach((it, i) => {
    if (it.kind !== 'image') return;
    let before = null, after = null;
    for (let k = i - 1; k >= 0; k--) { if (items[k].kind === 'entry') { before = items[k]; break; } if (items[k].kind === 'end') break; }
    for (let k = i + 1; k < items.length; k++) { if (items[k].kind === 'entry') { after = items[k]; break; } if (items[k].kind === 'end') break; }
    const cands = [before, after].filter(Boolean);
    if (!cands.length) return;
    const info = (e) => ({ journal: (e.block && e.block.f.journal) || e.journal || e.venueText || '', volume: (e.block && e.block.f.volume) || e.volume || '', issue: (e.block && e.block.f.issue) || e.issue || '' });
    let pick = null, sure = false;
    const iss = acsIssue(it.url);
    if (iss) {
      const hit = cands.filter((e) => info(e).volume === iss.volume && info(e).issue === iss.issue);
      if (hit.length === 1) { pick = hit[0]; sure = true; }
    }
    const hint = journalHint(it.url);
    if (!pick && hint) {
      const hit = cands.filter((e) => hint.test(info(e).journal));
      if (hit.length === 1) { pick = hit[0]; sure = true; }
    }
    if (!pick) pick = before || after; // the page usually puts the picture under its paper
    out.push({ url: it.url, entry: pick, toc: isToc(it.url), sure });
  });
  return out;
}

async function download(url) {
  const u = new URL(url);
  if (u.protocol === 'http:' && /(^|\.)iisertvm\.ac\.in$/i.test(u.hostname)) u.protocol = 'https:'; // the http address often fails
  let buf, last;
  for (let i = 0; i < 3 && !buf; i++) {
    if (i) await sleep(3000 * i);
    try {
      const res = await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(90000) });
      if (!res.ok) { last = new Error(`HTTP ${res.status}`); continue; }
      buf = Buffer.from(await res.arrayBuffer());
    } catch (e) { last = e; }
  }
  if (!buf) throw last;
  if (buf.length < 500 || buf.length > MAX_IMAGE_BYTES) throw new Error(`unexpected size ${buf.length} bytes`);
  const jpg = buf[0] === 0xff && buf[1] === 0xd8, png = buf[0] === 0x89 && buf[1] === 0x50;
  const webp = buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
  const gif = buf.toString('ascii', 0, 3) === 'GIF';
  if (!jpg && !png && !webp && !gif) throw new Error('not an image');
  return { buf, ext: png ? 'png' : webp ? 'webp' : gif ? 'gif' : 'jpg' };
}

/** Publisher cover files are huge (up to ~4 MB, 3000 px); keep a 1200 px copy like the other covers. */
async function shrink({ buf, ext }) {
  let sharp;
  try { sharp = (await import('sharp')).default; } catch { return { buf, ext }; }
  try {
    const img = sharp(buf, { failOn: 'none' }).rotate();
    const meta = await img.metadata();
    if (Math.max(meta.width || 0, meta.height || 0) <= 1200 && buf.length < 400 * 1024) return { buf, ext };
    const resized = img.resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true });
    if (ext === 'png' && meta.hasAlpha) return { buf: await resized.png({ compressionLevel: 9 }).toBuffer(), ext: 'png' };
    return { buf: await resized.flatten({ background: '#ffffff' }).jpeg({ quality: 86, mozjpeg: true }).toBuffer(), ext: 'jpg' };
  } catch { return { buf, ext }; }
}

/** Saves a downloaded picture into assets/covers/ without overwriting a different file. */
async function saveCover(url, coverDir) {
  const got = await shrink(await download(url));
  fs.mkdirSync(coverDir, { recursive: true });
  const base = coverFileName(url).replace(/\.\w+$/, '');
  let file = `${base}.${got.ext}`, n = 2;
  while (fs.existsSync(path.join(coverDir, file))) {
    if (fs.readFileSync(path.join(coverDir, file)).equals(got.buf)) return file;
    file = `${base}-${n++}.${got.ext}`;
  }
  fs.writeFileSync(path.join(coverDir, file), got.buf);
  return file;
}

// ---- 5. building a new entry ---------------------------------------------------------------------
async function verify(entry) {
  for (const doi of entry.dois) {
    const w = await crossrefByDoi(doi).catch(() => null);
    if (w && titleSimilarity(crTitle(w), entry.title) >= 0.8) return w;
    await sleep(200);
  }
  const items = await crossrefSearch(entry.title).catch(() => []);
  let best = null, bestS = 0;
  for (const w of items) { const s = titleSimilarity(crTitle(w), entry.title); if (s > bestS) { bestS = s; best = w; } }
  if (best && bestS >= 0.9) return best;
  return null;
}

/** Builds the publications.txt fields of a paper from the IISER entry, confirmed by Crossref. */
export async function entryFields(e, knownJournals) {
  const w = await verify(e);
  if (!w && e.dois.length) return { status: 'unconfirmed' };
  const doi = w ? String(w.DOI).toLowerCase() : '';
  const fields = {
    Year: e.year || yearOf(w),
    Authors: formatAuthors(e.authorsText, w && w.author),
    Title: w ? cleanTitle(crTitle(w)) : e.title,
    Journal: w ? pickJournal(w, knownJournals) : e.venueText,
    Volume: w ? decodeEntities(w.volume || '') : '',
    Issue: w ? decodeEntities(w.issue || '') : '',
    Pages: w ? pagesOf(w) : '',
    DOI: doi,
    Note: e.note,
  };
  return { status: w ? 'confirmed' : 'no-doi', fields };
}

function blockText(fields) {
  const order = ['Year', 'Authors', 'Title', 'Journal', 'Volume', 'Issue', 'Pages', 'DOI', 'Note', 'Cover', 'Image'];
  return order.filter((k) => fields[k]).map((k) => `${k}: ${String(fields[k]).replace(/\s*\n\s*/g, ' ')}`);
}

// ---- main ----------------------------------------------------------------------------------------
export async function run({ root, dryRun = false, html = null, log = console.log }) {
  const pubPath = path.join(root, 'content', 'publications.txt');
  const coverDir = path.join(root, 'assets', 'covers');
  const original = fs.readFileSync(pubPath, 'utf8');
  const { lines, blocks } = readPubFile(original);
  const iiserBlocks = blocks.filter((b) => b.iiser);
  const report = { added: [], covers: [], filled: [], skipped: [], notes: [] };

  if (html === null) {
    const res = await fetch(SOURCE_URL, { headers: { 'User-Agent': UA, Accept: 'text/html' }, signal: AbortSignal.timeout(60000) });
    if (!res.ok) throw Object.assign(new Error(`IISER page answered HTTP ${res.status}`), { transient: true });
    html = await res.text();
  }
  const items = readIiserPage(html);
  const entries = items.filter((x) => x.kind === 'entry');
  for (const e of entries) e.dois = [...new Set(e.links.map(doiFromUrl).filter(Boolean))];

  // sanity checks: never act on a page we don't understand
  if (entries.length < Math.max(20, iiserBlocks.length * 0.5)) {
    throw new Error(`only ${entries.length} papers found on the IISER page (expected about ${iiserBlocks.length}) — page layout may have changed; nothing was changed`);
  }
  matchEntries(entries, iiserBlocks);
  const fresh = entries.filter((e) => !e.block);
  if (fresh.length > MAX_NEW || fresh.length > entries.length * 0.25) {
    throw new Error(`${fresh.length} papers on the IISER page look new — too many to be right (page layout may have changed); nothing was changed`);
  }

  // edits are collected as line operations and applied from the bottom up
  const inserts = []; // { at: lineIndex, lines: [...] }
  const knownJournals = [...new Set(blocks.map((b) => b.f.journal).filter(Boolean))];
  const newBlocks = new Map(); // entry -> fields

  // new papers
  for (const e of fresh.sort((a, b) => b.num - a.num)) {
    const r = await entryFields(e, knownJournals);
    if (r.status === 'unconfirmed') { report.skipped.push(`#${e.num} “${e.title}” — not yet confirmed by Crossref, will try again next time`); continue; }
    if (r.status === 'no-doi') report.notes.push(`#${e.num} “${e.title}” has no DOI link — added as written on the IISER page`);
    const fields = r.fields, doi = fields.DOI;
    if (doi && blocks.some((b) => b.doi === doi)) { report.skipped.push(`#${e.num} “${e.title}” — DOI ${doi} is already in the list`); continue; }
    if (!fields.Year || !fields.Authors || !fields.Title || !fields.Journal) { report.skipped.push(`#${e.num} “${e.title}” — incomplete details, not added`); continue; }
    newBlocks.set(e, fields);
    e.journal = fields.Journal; e.volume = fields.Volume; e.issue = fields.Issue;
  }

  // cover art / graphical abstracts
  const haveFiles = new Map();
  if (fs.existsSync(coverDir)) for (const f of fs.readdirSync(coverDir)) haveFiles.set(coverKey(f), f);
  const usedImages = new Set(blocks.flatMap((b) => [b.f.cover, b.f.image]).filter(Boolean).map((p) => coverKey(p)));
  const assigned = assignImages(items);
  // a picture that is listed in publications.txt but whose file has gone missing: fetch it again
  for (const b of blocks) {
    for (const p of [b.f.cover, b.f.image].filter(Boolean)) {
      if (!/^assets\/covers\/[^/]+$/.test(p) || fs.existsSync(path.join(root, p))) continue;
      const src = assigned.find((a) => coverKey(a.url) === coverKey(p));
      if (!src || dryRun) { if (src) report.covers.push(`missing file ${p} would be downloaded again`); continue; }
      try {
        const got = await shrink(await download(src.url));
        fs.mkdirSync(coverDir, { recursive: true });
        fs.writeFileSync(path.join(root, p), got.buf);
        report.covers.push(`missing file ${p} downloaded again`);
      } catch (err) { report.skipped.push(`missing file ${p} could not be downloaded (${err.message})`); }
    }
  }
  for (const a of assigned) {
    const key = coverKey(a.url);
    if (usedImages.has(key)) continue; // already on the website
    const e = a.entry;
    const target = e.block ? e.block : newBlocks.get(e);
    if (!target) continue;
    const field = a.toc ? 'Image' : 'Cover';
    const has = e.block ? (e.block.f[field.toLowerCase()]) : target[field];
    if (has) { report.notes.push(`image ${path.basename(a.url)} not used: #${e.num} already has a ${field.toLowerCase()}`); continue; }
    let file = haveFiles.get(key);
    if (!file) {
      file = coverFileName(a.url);
      if (!dryRun) {
        try { file = await saveCover(a.url, coverDir); } catch (err) { report.skipped.push(`image ${a.url} could not be downloaded (${err.message}) — will try again next time`); continue; }
      }
    }
    const rel = `assets/covers/${file}`;
    usedImages.add(key);
    if (e.block) {
      inserts.push({ at: e.block.last + 1, lines: [`${field}: ${rel}`] });
      e.block.f[field.toLowerCase()] = rel;
    } else target[field] = rel;
    report.covers.push(`${field === 'Cover' ? 'cover art' : 'graphical abstract'} for #${e.num} “${e.title}”${a.sure || a.toc ? '' : ' (placed by its position on the IISER page — please check it is on the right paper)'}`);
  }

  // place new blocks: just before the next-older paper that is already in the file
  for (const [e, fields] of newBlocks) {
    const older = entries.filter((x) => x.block && x.num < e.num).sort((a, b) => b.num - a.num)[0];
    let at;
    if (older) at = older.block.first;
    else {
      const lastIiser = iiserBlocks[iiserBlocks.length - 1];
      const firstBefore = blocks.find((b) => !b.iiser);
      at = firstBefore ? firstBefore.first : (lastIiser ? lastIiser.last + 1 : lines.length);
    }
    inserts.push({ at, lines: [...blockText(fields), '---'], order: e.num });
    report.added.push(`#${e.num} ${fields.Journal} ${fields.Year}: “${fields.Title}”${fields.Cover ? ' (with cover art)' : ''}`);
  }

  // early-view papers: fill in volume / issue / pages once they exist
  for (const b of iiserBlocks) {
    if (!b.doi || (b.f.volume && b.f.pages)) continue;
    const w = await crossrefByDoi(b.doi).catch(() => null);
    if (!w || !w.volume) continue;
    const add = [];
    if (!b.f.volume) add.push(`Volume: ${decodeEntities(w.volume)}`);
    if (!b.f.issue && w.issue) add.push(`Issue: ${decodeEntities(w.issue)}`);
    if (!b.f.pages && pagesOf(w)) add.push(`Pages: ${pagesOf(w)}`);
    if (add.length) { inserts.push({ at: b.last + 1, lines: add }); report.filled.push(`“${b.title}”: ${add.join(', ')}`); }
  }

  const changed = inserts.length > 0;
  if (changed && !dryRun) {
    // apply from the bottom so earlier line numbers stay valid; for the same spot keep newest paper first
    inserts.sort((a, b) => b.at - a.at || (a.order || 0) - (b.order || 0));
    const out = lines.slice();
    for (const ins of inserts) out.splice(ins.at, 0, ...ins.lines);
    const text = out.join('\n');
    // final check: the new file must still parse and contain everything it had before
    const again = readPubFile(text);
    if (again.blocks.length !== blocks.length + newBlocks.size) throw new Error('internal check failed — publications.txt was not changed');
    fs.writeFileSync(pubPath, text);
  }

  log(`IISER page: ${entries.length} papers found, ${entries.length - fresh.length} already on the website.`);
  for (const [k, title] of [['added', 'New papers added'], ['covers', 'Images added'], ['filled', 'Details filled in'], ['skipped', 'Not done yet'], ['notes', 'Notes']]) {
    if (report[k].length) { log(`\n${title}:`); for (const l of report[k]) log(`  - ${l}`); }
  }
  if (!changed) log('\nNothing to update — the website already has everything.');
  else if (dryRun) log('\n(dry run: no files were changed)');
  return { changed, report };
}

// ---- command line --------------------------------------------------------------------------------
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const rootArg = args.find((a) => a.startsWith('--root='));
  const htmlArg = args.find((a) => a.startsWith('--html='));
  const root = rootArg ? path.resolve(rootArg.slice(7)) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const html = htmlArg ? fs.readFileSync(htmlArg.slice(7), 'utf8') : null;
  run({ root, dryRun: args.includes('--dry-run'), html })
    .then(({ changed }) => {
      if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed}\n`);
    })
    .catch((e) => {
      if (e.transient || e.name === 'TimeoutError' || /fetch failed|ENOTFOUND|ECONNRESET|ETIMEDOUT/i.test(String(e.message))) {
        console.log(`Could not reach the IISER website right now (${e.message}). Nothing was changed; it will try again next time.`);
        if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'changed=false\n');
        return;
      }
      console.error(`Publication update stopped: ${e.message}`);
      process.exit(1);
    });
}
