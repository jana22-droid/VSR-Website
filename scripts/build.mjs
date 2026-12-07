#!/usr/bin/env node
// ---------------------------------------------------------------------------
//  Builds the website into _site/ from the content folders:
//    content/      text files (lab details, publications, news, ...)
//    members/      one photo + one .txt per person, in folders per batch year
//    gallery/      photos (+ optional .txt captions)
//    assets/       journal covers, research figures, misc images
//    src/          design: CSS, JavaScript, fonts
//  Run:  npm run build      (or: node scripts/build.mjs)
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  parseRecords, get, all, aliases, parseMonthYear, isPresent, hasLeft, indiaMonth, tenureRules, lastContentChange, idChoice, MEMBER_KEYS, GALLERY_KEYS,
} from './lib/parse.mjs';
import { initImages, processImage, IMAGE_EXT, makeIcons } from './lib/images.mjs';
import { ACCOUNT_PAGES, ROUTES, accountPage, layout, pages, plain } from './lib/render.mjs';
import { APP_ICON_SVG } from './lib/icons.mjs';
import { diagram } from './lib/diagrams.mjs';
import { inlineHashes, contentSecurityPolicy, headersFile, liveSetting } from './lib/headers.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SITE = path.join(ROOT, '_site');
const CACHE = path.join(ROOT, '.cache', 'img');
const t0 = Date.now();
const warnings = [];
const warn = (m) => { warnings.push(m); console.warn('  ! ' + m); };
const rel = (abs) => path.relative(ROOT, abs).split(path.sep).join('/');

function readText(r, required = true) {
  try { return fs.readFileSync(path.join(ROOT, r), 'utf8'); } catch {
    if (required) warn(`missing file ${r}`);
    return '';
  }
}

function resolveFile(p, context, baseDir = ROOT) {
  if (!p) return null;
  const clean = String(p).trim().replace(/^\.?[\\/]/, '');
  const abs = path.resolve(baseDir, clean);
  if (!abs.startsWith(ROOT + path.sep)) { warn(`${context}: path outside the repository ignored: ${clean}`); return null; }
  if (!fs.existsSync(abs)) {
    // try relative to repo root as a fallback
    const alt = path.resolve(ROOT, clean);
    if (alt !== abs && alt.startsWith(ROOT + path.sep) && fs.existsSync(alt)) return alt;
    warn(`${context}: file not found: ${clean}`);
    return null;
  }
  return abs;
}

function walk(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name.startsWith('_')) continue; // hidden files and _TEMPLATE files
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(abs));
    else out.push(abs);
  }
  return out;
}

const hash = (s) => crypto.createHash('sha1').update(Buffer.isBuffer(s) ? s : String(s)).digest('hex');
// "js/app.js" → "js/app.3f2a9c1d.js": the name carries a fingerprint of the content, so a new version always has a
// new name and browsers may keep each file for a year (see scripts/lib/headers.mjs and src/sw.js).
const fingerprinted = (dir, file, content) => {
  const ext = path.extname(file);
  return `${dir}/${path.basename(file, ext)}.${hash(content).slice(0, 8)}${ext}`;
};
function slug(s) {
  return String(s).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'x';
}
const splitPipe = (s) => String(s || '').split('|').map((x) => x.trim());
const isEmail = (s) => /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(String(s || '').trim());
const isHttp = (s) => /^https?:\/\/\S+$/i.test(String(s || '').trim());
function parseLink(s) {
  if (!s) return null;
  const [a, b] = splitPipe(s);
  const url = isHttp(b) ? b : isHttp(a) ? a : null;
  if (!url) return null;
  return { label: isHttp(a) ? 'Link' : a, url };
}
function nameKey(n) { return String(n).toLowerCase().replace(/^(dr|prof)\.?\s+/, '').replace(/[^a-z0-9]/g, ''); }
function initials(name) {
  const w = String(name).replace(/^(dr|prof|mr|ms|mrs)\.?\s+/i, '').split(/\s+/).filter((x) => /[A-Za-z]/.test(x));
  if (!w.length) return '?';
  const first = w[0][0];
  const last = w.length > 1 ? w[w.length - 1][0] : (w[0][1] || '');
  return (first + last).toUpperCase();
}
// avatar colour: a hue picked from the name, from blue through violet to pink (first site)
const hue = (s) => 190 + (parseInt(hash(s).slice(0, 6), 16) % 140);

// The moment the site is built for. Normally now; SITE_TODAY=2027-07-01 builds the site as it will look on that day
// (midday in India), to try out who becomes an alumnus when (members/README.md). Never set on GitHub.
function buildMoment() {
  const day = process.env.SITE_TODAY;
  if (day === undefined || day === '') return { now: new Date(), test: false };
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  const d = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 6, 30)) : null;
  if (!d || d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[3])) {
    throw new Error(`SITE_TODAY must be a date written like 2027-07-01, not "${day}"`);
  }
  return { now: d, test: true };
}
// The commit the site is built from (40 hexadecimal characters), written into every page as
// <meta name="build-commit">, so anyone can see which version of the content a page shows (BLD-5).
function buildCommit() {
  const ok = (s) => /^[0-9a-f]{40}$/.test(s || '');
  let sha = '';
  try { sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* not a git checkout */ }
  if (!ok(sha)) sha = process.env.GITHUB_SHA || '';
  return ok(sha) ? sha : 'unknown';
}
// The folders that hold what visitors read (text, member and gallery files, photos and covers). A change anywhere
// else (code, design, docs, workflows), or to the help files in those folders (README.md), does not change the
// "Last updated" day.
const CONTENT_PATHS = ['content', 'members', 'gallery', 'assets', ':(exclude,glob)**/README.md'];
// When the last commit that changed one of those folders was made. --first-parent: on main, a merged pull request
// counts on the day it was merged, not the day its commits were written. A copy cloned with only the newest commit
// (a "shallow" clone) cannot see older changes, so the build warns and the footer shows the build day instead; the
// workflows clone the whole history for this (without the file contents of old commits, so it stays small).
function lastContentCommit() {
  const git = (args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    // checked first: in a shallow copy the oldest commit it has looks as if it added every file, so git log would
    // quietly name that commit
    if (git(['rev-parse', '--is-shallow-repository']) === 'true') return { date: null, why: 'this copy was cloned without its history' };
    const iso = git(['log', '-1', '--first-parent', '--format=%cI', '--', ...CONTENT_PATHS]);
    if (iso) return { date: new Date(iso) };
    return { date: null, why: 'no commit changed the content folders' };
  } catch {
    return { date: null, why: 'this is not a git checkout' };
  }
}
// Signing in (build context C4, D1) is switched on only for the copy that has the gatekeeper (the Cloudflare copy):
// SIGN_IN=on together with TURNSTILE_SITE_KEY, the public key of Cloudflare's bot check (nothing secret: every visitor's
// browser sees it). GitHub Pages is always built without it: it has no gatekeeper, so a "Log in" button there could never
// work. A wrongly written setting stops the build instead of publishing a half-working sign-in.
function signInSetting() {
  const v = (process.env.SIGN_IN ?? '').trim().toLowerCase();
  if (v === '' || v === 'off') return null;
  if (v !== 'on') throw new Error(`SIGN_IN must be "on" or "off", not "${process.env.SIGN_IN}"`);
  const siteKey = (process.env.TURNSTILE_SITE_KEY ?? '').trim();
  if (!/^[0-3]x[A-Za-z0-9_-]{16,64}$/.test(siteKey)) {
    throw new Error('SIGN_IN=on needs TURNSTILE_SITE_KEY, the site key of the Cloudflare Turnstile widget (it starts with 0x; docs/SIGN-IN.md)');
  }
  return { siteKey };
}

// ---------------------------------------------------------------------------
async function main() {
  console.log('Building VSR lab website…');
  const sharpOK = await initImages();
  console.log(sharpOK ? '  image optimisation: on (sharp)' : '  image optimisation: OFF (sharp not installed) — originals will be used');
  const { now, test: testDay } = buildMoment();
  const month = indiaMonth(now); // this month in India: a "Left:" month counts until it has ended there
  const commit = buildCommit();
  if (testDay) console.log(`  TEST BUILD: the site is built as it will look on ${process.env.SITE_TODAY} (SITE_TODAY)`);
  console.log(`  built from commit ${commit}`);
  const signIn = signInSetting();
  if (signIn) console.log('  signing in: ON (Log in button, Profile page, password pages; only for the copy with the gatekeeper)');
  const live = liveSetting(process.env.SITE_LIVE); // checked before anything is built, like SIGN_IN
  console.log(live
    ? '  search engines: welcome on the lab\'s domain (SITE_LIVE=on); the workers.dev addresses stay hidden'
    : '  search engines: kept away from every Cloudflare address until the launch (SITE_LIVE is not on)');
  fs.rmSync(SITE, { recursive: true, force: true });
  fs.mkdirSync(SITE, { recursive: true });
  const img = (abs, group, preset, name, extra = {}) => abs ? processImage(abs, { site: SITE, cache: CACHE, group, preset, name, ...extra }) : null;

  // ---- lab -----------------------------------------------------------------
  const labRec = parseRecords(readText('content/lab.txt'))[0] || new Map();
  const L = (k, d = '') => get(labRec, k) || d;
  const lab = {
    name: L('name', 'VSR Research Group'), short: L('short', 'VSR Lab'), group: L('group', 'Theoretical Chemistry Group'),
    institute: L('institute', 'IISER Thiruvananthapuram'), instituteFull: L('institutefull', L('institute')),
    school: L('school', 'School of Chemistry'), founded: L('founded', '2015'),
    headline: L('headline', 'Watching molecules in the first femtoseconds after light.'), intro: L('intro'),
    researchIntro: L('researchintro'),
    address: L('address'), office: L('office'), phone: L('phone'), email: L('email'),
    mapLink: L('maplink'), instituteLink: L('institutelink', 'https://www.iisertvm.ac.in'), facultyPage: L('facultypage'),
    join: L('join'), siteURL: isHttp(L('siteurl')) ? L('siteurl') : '',
  };

  // ---- PI -------------------------------------------------------------------
  const piRec = parseRecords(readText('content/pi.txt'), {
    known: aliases({
      name: [], short: [], title: ['designation'], department: ['dept'], email: [], phone: [], office: [], orcid: [],
      bio: ['biography', 'about'], interest: ['interests', 'research interest'], position: ['experience', 'job'],
      education: ['degree'], award: ['awards', 'achievement', 'achievements'], teaching: ['course', 'courses'], photo: ['image'], focus: ['crop'],
    }),
  })[0] || new Map();
  const tri = (s) => { const [period, title, place] = splitPipe(s); return { period: period || '', title: title || '', place: place || '' }; };
  const piPhotoAbs = get(piRec, 'photo')
    ? resolveFile(get(piRec, 'photo'), 'pi.txt')
    : ['content/pi.jpg', 'content/pi.jpeg', 'content/pi.png', 'content/pi.webp'].map((p) => path.join(ROOT, p)).find((p) => fs.existsSync(p)) || null;
  const pi = {
    name: get(piRec, 'name'), short: get(piRec, 'short') || get(piRec, 'name'), title: get(piRec, 'title'),
    department: get(piRec, 'department'), email: isEmail(get(piRec, 'email')) ? get(piRec, 'email') : lab.email,
    phone: get(piRec, 'phone'), office: get(piRec, 'office'), orcid: get(piRec, 'orcid').replace(/^https?:\/\/orcid\.org\//, ''),
    bio: get(piRec, 'bio'), interests: all(piRec, 'interest'), positions: all(piRec, 'position').map(tri),
    education: all(piRec, 'education').map(tri), awards: all(piRec, 'award'), teaching: all(piRec, 'teaching'),
    photo: await img(piPhotoAbs, 'pi', 'pi', 'pi', { focus: get(piRec, 'focus') || '50% 45%' }),
  };
  if (!pi.photo) warn('PI photo missing (content/pi.jpg)');

  // ---- research ----------------------------------------------------------------
  const research = [];
  for (const r of parseRecords(readText('content/research.txt'), {
    known: aliases({ title: [], short: ['summary'], text: ['description', 'body'], image: ['picture', 'photo'], figure: ['diagram', 'animation'], caption: [], tag: ['tags', 'keyword'] }),
  })) {
    if (!get(r, 'title')) continue;
    const figure = get(r, 'figure');
    if (figure && !diagram(figure)) warn(`research "${get(r, 'title')}": unknown Figure "${figure}" (use esipt, isc, triplet or cpp)`);
    research.push({
      title: get(r, 'title'), short: get(r, 'short'), text: get(r, 'text'), caption: get(r, 'caption'),
      tags: all(r, 'tag').flatMap((t) => t.split(/\s*;\s*/)),
      figure: figure && diagram(figure) ? figure : '',
      image: figure && diagram(figure) ? null : await img(resolveFile(get(r, 'image'), `research "${get(r, 'title')}"`), 'research', 'figure', get(r, 'title'), { keepPng: true }),
    });
  }

  // ---- funding -------------------------------------------------------------------
  const funding = { projects: [], facilities: [], software: [] };
  for (const r of parseRecords(readText('content/funding.txt'), {
    known: aliases({ kind: ['type'], year: [], title: [], agency: ['funding agency'], budget: ['amount'], file: ['file number', 'file no'], status: [], text: ['description'], image: [], category: [], item: ['items', 'software'] }),
  })) {
    const kind = get(r, 'kind').toLowerCase();
    if (kind.startsWith('proj')) funding.projects.push({ year: get(r, 'year'), title: get(r, 'title'), agency: get(r, 'agency'), budget: get(r, 'budget'), file: get(r, 'file'), status: get(r, 'status') });
    else if (kind.startsWith('fac')) funding.facilities.push({ title: get(r, 'title'), text: get(r, 'text'), image: await img(resolveFile(get(r, 'image'), 'funding facility'), 'facility', 'figure', get(r, 'title')) });
    else if (kind.startsWith('soft')) funding.software.push({ category: get(r, 'category'), items: all(r, 'item').flatMap((x) => x.split(/\s*,\s*(?![^|]*\|)/)).map((x) => { const [n, u] = splitPipe(x); return { name: n, url: isHttp(u) ? u : '' }; }) });
  }

  // ---- publications ----------------------------------------------------------------
  const pubRecs = parseRecords(readText('content/publications.txt'), {
    known: aliases({
      year: [], authors: ['author'], title: [], journal: ['venue', 'book'], volume: ['vol'], issue: ['number', 'no'],
      pages: ['page', 'article', 'article number'], doi: [], note: ['notes', 'remark'], cover: ['cover image'],
      image: ['toc', 'graphical abstract', 'abstract image'], link: ['url'], era: [], type: [],
    }),
  });
  const pubs = [];
  for (const [i, r] of pubRecs.entries()) {
    const title = get(r, 'title');
    if (!title) { warn(`publications.txt: block ${i + 1} has no Title — skipped`); continue; }
    const yearRaw = get(r, 'year');
    const year = (yearRaw.match(/(19|20)\d{2}/) || [''])[0];
    if (!year) warn(`publications.txt: "${title.slice(0, 50)}…" has no valid Year`);
    if (!get(r, 'authors')) warn(`publications.txt: "${title.slice(0, 50)}…" has no Authors`);
    const doi = get(r, 'doi').replace(/^(https?:\/\/(dx\.)?doi\.org\/|doi:\s*)/i, '').trim();
    const era = /before|prior|previous|phd|postdoc/i.test(get(r, 'era')) ? 'Before IISER TVM' : 'IISER TVM';
    const type = /chapter|book/i.test(get(r, 'type')) ? 'Book chapter' : 'Journal article';
    pubs.push({
      year: year || 'n.d.', authors: get(r, 'authors'), title, journal: get(r, 'journal'), volume: get(r, 'volume'),
      issue: get(r, 'issue'), pages: get(r, 'pages'), doi, note: get(r, 'note'), era, type, link: parseLink(get(r, 'link')),
      coverPath: get(r, 'cover'), imagePath: get(r, 'image'),
    });
  }
  for (const era of ['IISER TVM', 'Before IISER TVM']) {
    const list = pubs.filter((p) => p.era === era);
    list.forEach((p, k) => { p.num = list.length - k; p.id = (era === 'IISER TVM' ? 't' : 'b') + p.num; });
  }
  for (const p of pubs) {
    p.cover = await img(resolveFile(p.coverPath, `publication ${p.id} cover`), 'covers', 'cover', `cover-${p.id}`);
    p.image = await img(resolveFile(p.imagePath, `publication ${p.id} image`), 'covers', 'toc', `toc-${p.id}`);
  }
  const yearsAll = pubs.map((p) => Number(p.year)).filter(Boolean);
  const minY = Math.min(...yearsAll), maxY = Math.max(...yearsAll);
  const pubStats = {
    total: pubs.length,
    iiser: pubs.filter((p) => p.era === 'IISER TVM').length,
    before: pubs.filter((p) => p.era !== 'IISER TVM').length,
    chapters: pubs.filter((p) => p.type === 'Book chapter').length,
    covers: pubs.filter((p) => p.cover).length,
    iiserFirstYear: Math.min(...pubs.filter((p) => p.era === 'IISER TVM').map((p) => Number(p.year)).filter(Boolean)),
    years: [],
  };
  for (let y = minY; y <= maxY; y++) pubStats.years.push({ year: y, count: pubs.filter((p) => Number(p.year) === y).length });

  // ---- members ------------------------------------------------------------------
  // the keys of a member file (MEMBER_KEYS) are shared with the website's editor: scripts/lib/parse.mjs
  // content/tenure.txt: how long each kind of member usually stays; the add-member form fills in "Left:" from it
  // (MEM-2). The build only checks that the file can be read, so a mistake shows up here first.
  const tenure = tenureRules(readText('content/tenure.txt'));
  for (const p of tenure.problems) warn(`content/tenure.txt ${p}`);
  const memberDir = path.join(ROOT, 'members');
  const byDir = new Map();
  for (const f of walk(memberDir)) {
    const d = path.dirname(f);
    if (!byDir.has(d)) byDir.set(d, []);
    byDir.get(d).push(f);
  }
  const people = [];
  const keyOf = (f) => path.parse(f).name.toLowerCase().replace(/[^a-z0-9]/g, '');
  for (const [dir, files] of byDir) {
    const txts = files.filter((f) => /\.(txt|md|text)$/i.test(f) && !/^readme/i.test(path.basename(f)));
    const imgs = files.filter((f) => IMAGE_EXT.test(f));
    const used = new Set();
    const pairs = [];
    for (const t of txts) {
      const m = imgs.find((i) => !used.has(i) && keyOf(i) === keyOf(t));
      if (m) used.add(m);
      pairs.push([t, m || null]);
    }
    // fuzzy pairing: "janardhan.jpg" ↔ "Kota Janardhana Sai.txt" (also checks the Name: inside the file)
    const nameKeyOf = (t) => {
      const m = fs.readFileSync(t, 'utf8').match(/^\s*(?:full\s*)?name\s*[:=]\s*(.+)$/im);
      return m ? m[1].toLowerCase().replace(/^(dr|prof)\.?\s+/, '').replace(/[^a-z0-9]/g, '') : '';
    };
    for (const im of imgs.filter((i) => !used.has(i))) {
      const k = keyOf(im).replace(/(photo|pic|image|img|dsc|portrait)$/,'');
      if (k.length < 4) continue;
      const cands = pairs.filter(([t, i]) => t && !i && [keyOf(t), nameKeyOf(t)].some((x) => x && (x.includes(k) || k.includes(x))));
      if (cands.length === 1) { cands[0][1] = im; used.add(im); }
    }
    const loneT = pairs.filter(([, i]) => !i);
    const loneI = imgs.filter((i) => !used.has(i));
    if (loneT.length === 1 && loneI.length === 1) { loneT[0][1] = loneI[0]; used.add(loneI[0]); }
    for (const i of imgs) if (!used.has(i)) pairs.push([null, i]);
    for (const [t, i] of pairs) people.push({ txt: t, img: i, dir });
  }

  const members = [];
  const lefts = []; // every "Left:" line, for the day a member last moved to the alumni (the footer's "Last updated")
  const avatarSources = []; // { key: 'members/2022/Name.txt' (as the database names the login's member file), abs, name, focus }
  for (const p of people) {
    const where = rel(p.txt || p.img);
    let rec = new Map();
    if (p.txt) rec = parseRecords(fs.readFileSync(p.txt, 'utf8'), { known: MEMBER_KEYS })[0] || new Map();
    let name = get(rec, 'name'), role = get(rec, 'role'), about = get(rec, 'about');
    if (!name && rec.has('_text')) {
      // plain text file: line 1 = name, line 2 = role, rest = about
      const lines = rec.get('_text');
      name = lines[0] || ''; role = role || lines[1] || ''; about = about || lines.slice(2).join(' ');
    }
    if (!name) {
      const base = path.parse(p.txt || p.img).name;
      name = /^(info|details|about|profile|bio)$/i.test(base) ? path.basename(p.dir) : base.replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
      if (p.txt) warn(`${where}: no "Name:" line — using "${name}"`);
    }
    if (!role) { role = 'Member'; warn(`${where}: no "Role:" line — showing "Member"`); }
    let photoAbs = p.img;
    if (get(rec, 'photo')) photoAbs = resolveFile(get(rec, 'photo'), where, path.dirname(p.txt)) || photoAbs;
    const relParts = path.relative(memberDir, p.dir).split(path.sep).filter(Boolean);
    const batch = relParts.find((x) => /^(19|20)\d{2}$/.test(x)) || ((get(rec, 'joined').match(/(19|20)\d{2}/) || [''])[0]);
    const left = get(rec, 'left');
    const status = get(rec, 'status').toLowerCase();
    // a "Left:" month that has not ended yet in India means a current member until it ends (BLD-2); the daily build
    // just after midnight moves them to the alumni (MEM-3)
    const leftAlready = hasLeft(left, month);
    lefts.push(left);
    if (!isPresent(left) && parseMonthYear(left) === null) warn(`${where}: "Left: ${left}" is not a month and year (like June 2027), so this member is shown as an alumnus`);
    else if (left && !leftAlready) console.log(`  · ${name} stays a current member until the end of ${left}`);
    const alumni = leftAlready || /alum|former|past/.test(status) || relParts.some((x) => /^(alumni|past|former)/i.test(x));
    const r = role.toLowerCase();
    const forced = get(rec, 'group').toLowerCase();
    let category = 'other';
    if (/princip|^pi$/.test(forced || r)) category = 'pi';
    else if (/post-?doc/.test(forced || r)) category = 'postdoc';
    else if (/visit|intern|summer|winter/.test(forced || r)) category = 'visiting';
    else if (/project|bs-?ms|m\.?sc|ims|minor|major|undergrad|b\.?sc/.test(forced || r)) category = 'project';
    else if (/ph\.?\s?d|doctoral|research scholar|jrf|srf/.test(forced || r)) category = 'phd';
    else if (/staff|assistant|engineer|technician|scientist/.test(forced || r)) category = 'other';
    const email = all(rec, 'email').find(isEmail) || '';
    const website = all(rec, 'website').find(isHttp) || '';
    if (all(rec, 'email').length && !email) warn(`${where}: email address looks invalid — not shown`);
    const id = `${slug(name)}-${hash(where).slice(0, 5)}`;
    // each person decides whether their roll number is shown ("Show ID: no" hides it); hidden, it never reaches a page
    const idShown = idChoice(get(rec, 'showid'));
    if (!idShown.understood) warn(`${where}: "Show ID: ${get(rec, 'showid')}" is not yes or no, so the roll number is hidden to be safe`);
    if (p.txt && photoAbs) avatarSources.push({ key: rel(p.txt), abs: photoAbs, name, focus: get(rec, 'focus') });
    members.push({
      id, name, role, category, idno: idShown.show ? get(rec, 'id') : '', joined: get(rec, 'joined'), left: alumni ? (left || '') : '',
      joinedKey: parseMonthYear(get(rec, 'joined')) || (batch ? Number(batch) * 100 : 999999),
      leftKey: parseMonthYear(left) || 0,
      from: get(rec, 'from'), about, email, thesis: get(rec, 'thesis'), now: get(rec, 'now'),
      awards: all(rec, 'award'), website, aliases: all(rec, 'alias').flatMap((a) => a.split(/\s*;\s*/)),
      batch, alumni, initials: initials(name), hue: hue(name),
      photo: photoAbs ? await img(photoAbs, 'members', 'portrait', name, { focus: get(rec, 'focus') }) : null,
    });
  }
  const RANK = { pi: 0, postdoc: 1, phd: 2, project: 3, visiting: 4, other: 5 };
  const current = members.filter((m) => !m.alumni && m.category !== 'pi')
    .sort((a, b) => RANK[a.category] - RANK[b.category] || a.joinedKey - b.joinedKey || a.name.localeCompare(b.name));
  const alumniAll = members.filter((m) => m.alumni).sort((a, b) => b.leftKey - a.leftKey || a.name.localeCompare(b.name));
  const membersData = {
    current,
    phdAlumni: alumniAll.filter((m) => m.category === 'phd'),
    otherAlumni: alumniAll.filter((m) => m.category !== 'phd'),
    alumniWithProfile: alumniAll,
    batches: [...new Set(current.map((m) => m.batch).filter(Boolean))].sort((a, b) => b.localeCompare(a)),
  };
  for (const m of current) if (!m.photo) console.log(`  · no photo yet for ${m.name} (an avatar with initials is shown)`);

  // ---- past members ------------------------------------------------------------------
  const past = [];
  for (const line of readText('content/past-members.txt').replace(/\r\n?/g, '\n').split('\n')) {
    const t = line.trim();
    if (!t || (t.startsWith('#') && !t.startsWith('##'))) continue;
    if (t.startsWith('##')) { past.push({ heading: t.replace(/^#+\s*/, ''), lines: [] }); continue; }
    if (!past.length) past.push({ heading: 'Past members', lines: [] });
    past[past.length - 1].lines.push(t);
  }

  // group author names for highlighting in publications
  const nameSet = new Set();
  for (const m of members) {
    nameSet.add(m.name.replace(/^(dr|prof)\.?\s+/i, ''));
    for (const a of m.aliases) nameSet.add(a);
  }
  for (const s of past) {
    if (/visit/i.test(s.heading)) continue;
    for (const l of s.lines) { const n = l.split(/\s*[(,]/)[0].trim(); if (n.length > 3) nameSet.add(n); }
  }
  const groupAuthorNames = [...nameSet].filter((n) => n.length > 3).sort((a, b) => b.length - a.length);

  // ---- collaborators -------------------------------------------------------------------
  const collaborators = [];
  for (const r of parseRecords(readText('content/collaborators.txt'), {
    known: aliases({ name: [], affiliation: ['institute', 'institution', 'university'], link: ['website', 'url'], match: ['matches', 'search'] }),
  })) {
    const name = get(r, 'name');
    if (!name) continue;
    const alts = splitPipe(get(r, 'match') || name.split(/\s+/).pop()).filter(Boolean)
      .map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const re = new RegExp(`(${alts.join('|')})`, 'i');
    const papers = pubs.filter((p) => re.test(p.authors));
    const clean = name.replace(/^(dr|prof)\.?\s+/i, '');
    const words = clean.split(/\s+/);
    collaborators.push({
      name, affiliation: get(r, 'affiliation'), link: isHttp(get(r, 'link')) ? get(r, 'link') : '',
      count: papers.length, papers, initials: initials(clean), short: words[words.length - 1],
    });
  }

  // ---- news ------------------------------------------------------------------------------
  const news = [];
  for (const r of parseRecords(readText('content/news.txt'), {
    known: aliases({ date: ['when'], kind: ['type', 'category'], title: ['headline'], text: ['body', 'description'], image: ['photo', 'picture'], link: ['url'] }),
  })) {
    if (!get(r, 'title')) continue;
    news.push({
      date: get(r, 'date'), kind: get(r, 'kind').toLowerCase(), title: get(r, 'title'), text: get(r, 'text'),
      link: parseLink(get(r, 'link')),
      image: await img(resolveFile(get(r, 'image'), `news "${get(r, 'title')}"`), 'news', 'cover', get(r, 'title')),
    });
  }

  // ---- gallery -------------------------------------------------------------------------------
  const gallery = [];
  const galDir = path.join(ROOT, 'gallery');
  const galFiles = walk(galDir);
  for (const f of galFiles.filter((x) => IMAGE_EXT.test(x))) {
    const base = path.parse(f).name;
    const txt = galFiles.find((x) => /\.(txt|md)$/i.test(x) && path.dirname(x) === path.dirname(f) && keyOf(x) === keyOf(f));
    // GALLERY_KEYS (scripts/lib/parse.mjs) also knows "Added-by:", who uploaded a photo; it is never shown (BLD-6)
    const rec = txt ? (parseRecords(fs.readFileSync(txt, 'utf8'), { known: GALLERY_KEYS })[0] || new Map()) : new Map();
    const prefix = base.match(/^((?:19|20)\d{2})(?:[-_ .](\d{1,2}))?/);
    const date = get(rec, 'date') || (prefix ? (prefix[2] ? new Date(Number(prefix[1]), Number(prefix[2]) - 1, 1).toLocaleString('en-GB', { month: 'long', year: 'numeric' }) : prefix[1]) : '');
    const title = get(rec, 'title') || base.replace(/^((?:19|20)\d{2})([-_ .]\d{1,2})?[-_ .]*/, '').replace(/[_-]+/g, ' ').trim() || 'Photo';
    const im = await img(f, 'gallery', 'photo', base);
    if (!im) continue;
    const year = ((date + ' ' + base).match(/(19|20)\d{2}/) || [''])[0];
    gallery.push({ title, date, caption: get(rec, 'caption'), img: im, year, sort: parseMonthYear(date) || (prefix ? Number(prefix[1]) * 100 : 0), base });
  }
  gallery.sort((a, b) => b.sort - a.sort || a.base.localeCompare(b.base, undefined, { numeric: true }));

  const campusAbs = path.join(ROOT, 'assets/images/campus.jpg');
  const campus = fs.existsSync(campusAbs) ? await img(campusAbs, 'misc', 'figure', 'campus') : null;

  // ---- the footer's "Last updated": the latest content change, not the build day ----------------------------------
  const contentCommit = lastContentCommit();
  if (!contentCommit.date) warn(`"Last updated" cannot see when the content last changed (${contentCommit.why}), so it shows the build day`);
  const updated = lastContentChange({ commitDate: contentCommit.date, lefts, now });
  console.log(`  last content change: ${updated.toISOString()}`);

  // ---- assemble -----------------------------------------------------------------------------------
  // dates in India time: the daily build runs at 00:20 there, when it is still the day before on GitHub's clock
  const d = {
    lab, pi, research, funding, pubs, pubStats, members: membersData, past, collaborators, news, gallery, campus,
    groupAuthorNames, year: Math.floor(month / 100), commit, signIn: !!signIn,
    lastUpdated: updated.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' }),
    descriptions: {
      home: lab.intro,
      research: lab.researchIntro || 'We explore the early events taking place in photoexcited molecules using computational studies.',
      funding: 'Research projects, computing facilities and software used by the VSR group.',
      people: `Current members of the ${lab.name} at ${lab.institute}.`,
      pi: `${pi.name}, ${pi.title}, ${pi.department}.`,
      alumni: `PhD alumni, project students and visitors of the ${lab.name}.`,
      publications: `${pubStats.total} publications of the ${lab.name}, ${lab.institute}: ${pubStats.iiser} from IISER TVM since ${pubStats.iiserFirstYear}, and ${pubStats.covers} journal covers.`,
      collaborators: `Collaborators of the ${lab.name}.`,
      gallery: `Photos of the ${lab.name} over the years.`,
      news: `News, awards and cover articles from the ${lab.name}.`,
      contact: `Contact the ${lab.name}: ${lab.address}`,
    },
  };

  // ---- static assets ---------------------------------------------------------------------------------
  const copyDir = (from, to, filter = () => true) => {
    if (!fs.existsSync(from)) return;
    for (const f of walk(from)) {
      if (!filter(f)) continue;
      const out = path.join(to, path.relative(from, f));
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.copyFileSync(f, out);
    }
  };
  copyDir(path.join(ROOT, 'assets/images'), path.join(SITE, 'assets/images'), (f) => /iiser-logo/i.test(f));
  copyDir(path.join(ROOT, 'src/fonts'), path.join(SITE, 'fonts'), (f) => !/\.woff2$/i.test(f)); // licences

  const secs = pages(d);
  const jsDir = path.join(ROOT, 'src/js');
  const jsFiles = fs.readdirSync(jsDir).filter((f) => f.endsWith('.js'));
  const jsSrc = Object.fromEntries(jsFiles.map((f) => [f, fs.readFileSync(path.join(jsDir, f), 'utf8')]));
  let cssSrc = fs.readFileSync(path.join(ROOT, 'src/css/style.css'), 'utf8');

  // fonts: keep only the letters this website uses — same look, a fraction of the download
  // (the sign-in code's own letters, such as • and “ ”, only in the copy built with signing in)
  const usedText = secs.map((x) => x.inner).join('') + layout(d, 'home', '', { css: '', js: '', preload: [] }) + notFound(lab, commit)
    + Object.entries(jsSrc).filter(([f]) => signIn || !f.startsWith('account-')).map(([, t]) => t).join('') + cssSrc
    + (signIn ? fs.readFileSync(path.join(ROOT, 'src/css/account.css'), 'utf8') + Object.keys(ACCOUNT_PAGES).map((k) => accountPage(k, d)).join('') : '');
  const fontURL = await buildFonts(path.join(ROOT, 'src/fonts'), usedText);
  cssSrc = cssSrc.replace(/url\(\.\.\/fonts\/([\w.-]+\.woff2)\)/g, (m, f) => `url(../${fontURL[f] || 'fonts/' + f})`);

  // CSS and JavaScript: minified (smaller downloads), with ?v=hash addresses for safe caching
  const esbuild = await import('esbuild').catch(() => null);
  if (!esbuild) warn('esbuild not installed — CSS/JS are published unminified (site still works)');
  const minify = async (code, loader, name) => {
    if (!esbuild) return loader === 'css' ? code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\n\s*\n+/g, '\n') : code;
    try { return (await esbuild.transform(code, { loader, minify: true, legalComments: 'none', ...(loader === 'js' ? { format: 'esm' } : {}) })).code; } catch (e) { warn(`could not minify ${name}: ${e.message}`); return code; }
  };
  fs.mkdirSync(path.join(SITE, 'js'), { recursive: true });
  // Each file is written after the files it imports, so that its imports can name their fingerprinted files
  // (app.js imports hero.js; account-passwords.js imports account-common-passwords.js). A missing file or two files
  // importing each other stops the build instead of publishing a page with a broken import.
  const LOCAL_IMPORT = /(from\s+|import\()(['"])\.\/([\w-]+\.js)\2/g;
  const jsOrder = [];
  const seen = {};
  const visit = (f, trail) => {
    if (seen[f] === 'done') return;
    if (!(f in jsSrc)) throw new Error(`src/js/${trail.at(-1)} imports ./${f}, which is not in src/js`);
    if (seen[f] === 'busy') throw new Error(`src/js: these files import each other in a circle: ${[...trail, f].join(' → ')}`);
    seen[f] = 'busy';
    for (const m of jsSrc[f].matchAll(LOCAL_IMPORT)) visit(m[3], [...trail, f]);
    seen[f] = 'done';
    jsOrder.push(f);
  };
  for (const f of [...jsFiles].sort()) visit(f, []);
  const jsURL = {};
  for (const f of jsOrder) {
    let code = jsSrc[f].replace(LOCAL_IMPORT, (m, a, q, file) => `${a}${q}./${jsURL[file].replace(/^js\//, '')}${q}`);
    code = await minify(code, 'js', f);
    jsURL[f] = fingerprinted('js', f, code);
    fs.writeFileSync(path.join(SITE, jsURL[f]), code);
  }
  const css = await minify(cssSrc, 'css', 'style.css');
  fs.mkdirSync(path.join(SITE, 'css'), { recursive: true });
  const cssURL = fingerprinted('css', 'style.css', css);
  fs.writeFileSync(path.join(SITE, cssURL), css);
  // the sign-in window, the Profile page and the password pages have their own styles, downloaded only with them
  const accountCss = await minify(fs.readFileSync(path.join(ROOT, 'src/css/account.css'), 'utf8'), 'css', 'account.css');
  const accountCssURL = fingerprinted('css', 'account.css', accountCss);
  fs.writeFileSync(path.join(SITE, accountCssURL), accountCss);
  const assets = {
    css: cssURL, js: jsURL['app.js'],
    preload: ['source-sans-3-latin-wght-normal.woff2', 'source-serif-4-latin-wght-normal.woff2'].filter((f) => fontURL[f]).map((f) => fontURL[f]),
    signIn: signIn ? { siteKey: signIn.siteKey, css: accountCssURL, pi: pi.short || 'the PI' } : null,
  };

  // icons + manifest + social image
  const iconsOK = await makeIcons(APP_ICON_SVG, SITE);
  if (!iconsOK) warn('app icons were not generated as PNG (sharp missing) — SVG icon only');
  try {
    if (sharpOK && gallery[0]) {
      const { default: sharp } = await import('sharp');
      const src = path.join(SITE, gallery[0].img.src);
      await sharp(src).resize(1200, 630, { fit: 'cover', position: 'attention' }).jpeg({ quality: 80 }).toFile(path.join(SITE, 'icons/og.jpg'));
    }
  } catch (e) { warn('could not create social preview image: ' + e.message); }
  fs.writeFileSync(path.join(SITE, 'manifest.webmanifest'), JSON.stringify({
    name: `${lab.name} · ${lab.institute}`, short_name: lab.short, description: plain(lab.intro).slice(0, 200),
    start_url: './', scope: './', display: 'standalone', orientation: 'any',
    background_color: '#070a1a', theme_color: '#070a1a',
    icons: [
      { src: 'icons/icon.svg', sizes: 'any', type: 'image/svg+xml' },
      ...(iconsOK ? [
        { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
        { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
      ] : []),
    ],
  }, null, 2));

  // ---- HTML --------------------------------------------------------------------------------------------
  // Each page file contains its own page; the other pages are small separate files (parts/) that the
  // browser fetches quietly in the background, so switching pages stays instant while the first
  // visit downloads far less. Without JavaScript every page still works as a normal web page.
  // Each part is a folder's index page (parts/research/), an address every host serves directly: Cloudflare would
  // first redirect parts/research.html to parts/research, costing a round trip on every background fetch.
  const partURL = {};
  for (const x of secs) {
    const inner = minHTML(x.inner);
    fs.mkdirSync(path.join(SITE, 'parts', x.key), { recursive: true });
    fs.writeFileSync(path.join(SITE, 'parts', x.key, 'index.html'), inner);
    partURL[x.key] = `parts/${x.key}/?v=${hash(inner).slice(0, 8)}`;
  }
  for (const [key, r] of Object.entries(ROUTES)) {
    const body = secs.map((x) => (x.key === key ? `${x.tag(true)}${x.inner}</section>` : `${x.tag(false, partURL[x.key])}</section>`)).join('\n');
    const html = minHTML(layout(d, key, body, assets));
    const out = key === 'home' ? path.join(SITE, 'index.html') : path.join(SITE, r.path, 'index.html');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, html);
  }

  // signing in: the Profile page and the two password pages (account/welcome/ for a new login, account/reset/ after
  // "Forgot password?"), and each login's small round photo for the avatar in the top bar (account/avatars.json: the
  // member file the database names a login by, and its photo; the Master's is the PI photo). Never on GitHub Pages.
  if (signIn) {
    for (const [key, r] of Object.entries(ACCOUNT_PAGES)) {
      const out = path.join(SITE, r.path, 'index.html');
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, minHTML(layout(d, key, accountPage(key, d), assets)));
    }
    const avatar = async (abs, name, focus) => {
      const r = await img(abs, 'avatars', 'avatar', name, { focus });
      return r ? (r.webp ? r.webp.split(' ')[0] : r.src) : null;
    };
    const avatars = {};
    if (piPhotoAbs) avatars[''] = await avatar(piPhotoAbs, 'pi', get(piRec, 'focus') || '50% 45%');
    for (const a of avatarSources) avatars[a.key] = await avatar(a.abs, a.name, a.focus);
    for (const k of Object.keys(avatars)) if (!avatars[k]) delete avatars[k];
    fs.writeFileSync(path.join(SITE, 'account', 'avatars.json'), JSON.stringify(avatars));
  }

  // service worker (needs to know the version + core files). Pages visited (or fetched in the
  // background) are kept too, so the site keeps working offline.
  const version = hash(css + Object.values(jsURL).join() + Object.values(partURL).join() + Object.values(fontURL).join() + now.toISOString().slice(0, 13)).slice(0, 10);
  // account-*.js files are only for signing in (the sign-in window, the set-password pages, the password rules with their
  // 83 kB list of common passwords): visitors never download them, so they are not pre-loaded either
  const visitorJS = Object.entries(jsURL).filter(([f]) => !f.startsWith('account-')).map(([, u]) => u);
  const core = ['./', assets.css, ...visitorJS, ...assets.preload, 'manifest.webmanifest', 'icons/icon.svg'];
  const sw = fs.readFileSync(path.join(ROOT, 'src/sw.js'), 'utf8')
    .split('__VERSION__').join(version).split('__CORE__').join(JSON.stringify(core)).split('__PARTS__').join(JSON.stringify(Object.values(partURL)));
  fs.writeFileSync(path.join(SITE, 'sw.js'), sw);

  fs.writeFileSync(path.join(SITE, '404.html'), notFound(lab, commit));
  fs.writeFileSync(path.join(SITE, '.nojekyll'), '');
  fs.writeFileSync(path.join(SITE, 'robots.txt'), 'User-agent: *\nAllow: /\n');

  // security and caching headers for Cloudflare (scripts/lib/headers.mjs): the policy allows exactly the inline
  // scripts and styles of every page, page part and the "not found" page, found by reading the finished files
  const htmlFiles = walk(SITE).filter((f) => f.endsWith('.html'));
  const inline = inlineHashes(htmlFiles.map((f) => fs.readFileSync(f, 'utf8')));
  fs.writeFileSync(path.join(SITE, '_headers'), headersFile(contentSecurityPolicy({ ...inline, turnstile: !!signIn }), { live }));

  // ---- report ---------------------------------------------------------------------------------------------
  const size = walk(SITE).reduce((a, f) => a + fs.statSync(f).size, 0);
  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)} s → _site/ (${(size / 1048576).toFixed(1)} MB)`);
  console.log(`  ${pubs.length} publications (${pubStats.covers} with covers) · ${current.length} current members · ${alumniAll.length} alumni profiles · ${gallery.length} gallery photos · ${news.length} news items`);
  if (warnings.length) {
    console.log(`\n${warnings.length} note(s) about the content (the site was still built):`);
    for (const w of warnings) console.log('  - ' + w);
  }
}

/** Removes indentation (not the spaces between words) from generated HTML. */
function minHTML(html) {
  return html.replace(/\n[ \t]+/g, '\n').replace(/\n{2,}/g, '\n');
}

/**
 * Copies the fonts into _site/fonts, keeping only the characters that appear on the website
 * (needs the optional "subset-font" package; otherwise the full fonts are used).
 * Returns { file: 'fonts/file.<fingerprint>.woff2' }.
 */
async function buildFonts(dir, text) {
  const subset = (await import('subset-font').catch(() => null))?.default;
  const chars = new Set([...text].filter((c) => c.codePointAt(0) >= 32));
  for (let c = 32; c < 127; c++) chars.add(String.fromCharCode(c)); // every plain letter, digit and sign
  for (const c of '–—‘’“”…·×→←↑↓°±') chars.add(c);
  const want = [...chars].join('');
  const out = {};
  fs.mkdirSync(path.join(SITE, 'fonts'), { recursive: true });
  for (const f of fs.readdirSync(dir).filter((x) => /\.woff2$/i.test(x))) {
    let buf = fs.readFileSync(path.join(dir, f));
    if (subset) {
      try {
        const small = await subset(buf, want, { targetFormat: 'woff2' });
        if (small && small.length > 100) buf = small;
      } catch (e) { warn(`font ${f}: could not be reduced (${e.message}) — the full font is used`); }
    }
    out[f] = fingerprinted('fonts', f, buf);
    fs.writeFileSync(path.join(SITE, out[f]), buf);
  }
  if (!subset) warn('subset-font not installed — full fonts are published (site still works, downloads are larger)');
  return out;
}

function notFound(lab, commit) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="build-commit" content="${commit}">
<title>Page not found · ${lab.name.replace(/[<>&"]/g, '')}</title>
<style>:root{--bg:#070a1a;--text:#eef1ff;--muted:#8f98c4;--glow:139,92,246;--btn:linear-gradient(120deg,#7c3aed,#4f46e5 45%,#0e7490)}:root.light{--bg:#f5f6fd;--text:#0b1026;--muted:#5b6590;--glow:109,40,217}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:radial-gradient(60vmax 60vmax at 70% 30%,rgba(var(--glow),.14),transparent 60%),var(--bg);color:var(--text);font:17px/1.6 system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;text-align:center;padding:24px}
h1{font:500 clamp(2rem,6vw,3.4rem)/1.1 Georgia,'Times New Roman',serif;margin:.2em 0;text-shadow:0 0 24px rgba(var(--glow),.45)}p{color:var(--muted)}p:first-child{color:rgb(var(--glow));font-weight:600}
a{display:inline-block;margin-top:8px;padding:.75em 1.4em;border-radius:999px;background:var(--btn);color:#fff;font-weight:600;text-decoration:none;box-shadow:0 0 0 1px rgba(var(--glow),.3),0 0 16px rgba(var(--glow),.3)}</style>
<script>try{if(localStorage.getItem('vsr-theme')==='light')document.documentElement.className='light';}catch(e){}</script>
<script>
(function(){var p=location.pathname.split('/').filter(Boolean);var base=/github\\.io$/.test(location.hostname)&&p.length?'/'+p[0]+'/':'/';
document.addEventListener('DOMContentLoaded',function(){var a=document.getElementById('home');a.href=base;setTimeout(function(){location.replace(base)},4000);});})();
</script></head><body><main><p>404</p><h1>Lost in an excited state</h1><p>This page relaxed back to the ground state. Taking you home…</p><p><a id="home" href="/">Go to the home page</a></p></main></body></html>`;
}

main().catch((e) => { console.error(e); process.exit(1); });
