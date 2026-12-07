// ---------------------------------------------------------------------------
//  The content files' reader and writer (build context D13, BLD-1 to BLD-3).
//  One module for the build, the gatekeeper and the Edge Functions: plain JavaScript without imports, so it runs
//  the same in Node, Cloudflare Workers and Deno.
//
//  Reading: a forgiving "Key: value" format used for every content file.
//  - A file can hold several records separated by a line of three or more
//    dashes (---).
//  - "Key: value" lines set a field. Repeating a key makes a list.
//  - Lines that are not "Key: value" continue the previous field, so long
//    texts can be wrapped over several lines (a blank line = new paragraph).
//  - Lines starting with # are comments.
//  - Keys are case-insensitive; spaces, dashes and underscores are ignored
//    ("Thesis title", "thesis_title" and "THESISTITLE" are the same key).
//  - If a list of known keys is given, unknown "Something: ..." lines inside a
//    text are treated as part of the text, not as a new key.
//
//  Writing: updateRecord() changes single fields of one record and leaves every other line exactly as it was
//  (comments, blank lines, order, the spelling of each key, line endings). It then reads its own result back and
//  refuses (throws) if the file would not read back exactly as intended, so a change can never damage a file.
//  Reading a file and writing it back without changes gives the same bytes.
// ---------------------------------------------------------------------------

export function normalizeKey(k) {
  return String(k).toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function cleanText(raw) {
  return String(raw)
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u00A0/g, ' ');
}

// the key, with what stands before it and between it and the value kept, so a rewritten line keeps its spelling
const KEY_RE = /^(\s*)([A-Za-z][A-Za-z0-9 _\-/()'.]{0,40}?)(\s*[:=]\s*)(.*)$/;
const SEP_RE = /^\s*-{3,}\s*$/;
// every line with its own line ending (\r\n, \r or \n); joined together they give the text back byte for byte
const LINE_RE = /[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g;
const EOL_RE = /(?:\r\n|\r|\n)$/;
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

function splitLines(text) {
  return String(text).match(LINE_RE) || [];
}

/**
 * Reads a file into its lines and records. Each record lists its fields in file order, each with its canonical key,
 * its value (as the build reads it) and the numbers of the lines it occupies.
 * @param {string} text  file contents
 * @param {object} opts  { known: {alias: canonical} | null }
 */
export function parseDocument(text, opts = {}) {
  const known = opts.known || null;
  const lines = splitLines(text);
  const records = [];
  const fresh = () => ({ fields: [], text: [], textLines: [] });
  let rec = fresh();
  let last = null;
  let pendingBlank = false;
  let blanks = [];

  const push = () => {
    for (const f of rec.fields) f.value = f.value.trim();
    if (rec.fields.length || rec.text.length) records.push(rec);
    rec = fresh();
    last = null;
    pendingBlank = false;
    blanks = [];
  };

  lines.forEach((raw, i) => {
    let line = raw.replace(EOL_RE, '').replace(/\u00A0/g, ' ');
    if (i === 0) line = line.replace(/^\uFEFF/, '');
    if (SEP_RE.test(line)) { push(); return; }
    if (/^\s*#/.test(line)) return;
    if (!line.trim()) {
      if (last) { pendingBlank = true; blanks.push(i); }
      return;
    }
    const m = line.match(KEY_RE);
    let key = null;
    if (m) {
      const nk = normalizeKey(m[2]);
      if (!known) key = nk;
      else if (has(known, nk)) key = known[nk];
    }
    if (key) {
      last = { key, label: m[2], indent: m[1], sep: m[3], value: m[4], lines: [i] };
      rec.fields.push(last);
      pendingBlank = false;
      blanks = [];
    } else if (last) {
      last.value = (last.value + (pendingBlank ? '\n\n' : ' ') + line.trim()).trim();
      last.lines.push(...blanks, i);
      blanks = [];
      pendingBlank = false;
    } else {
      rec.text.push(line.trim());
      rec.textLines.push(i);
    }
  });
  push();
  const eol = (lines.find((l) => EOL_RE.test(l)) || '\n').match(EOL_RE)?.[0] || '\n';
  return { lines, records, known, eol };
}

/** A record as a Map of canonical key -> array of values (plain text lines before any key under "_text"). */
function asMap(rec) {
  const map = new Map();
  if (rec.text.length) map.set('_text', rec.text.slice());
  for (const f of rec.fields) {
    if (!map.has(f.key)) map.set(f.key, []);
    map.get(f.key).push(f.value);
  }
  return map;
}

/**
 * @param {string} text  file contents
 * @param {object} opts  { known: {alias: canonical} | null }
 * @returns {Array<Map>} records; each record maps canonical key -> array of strings
 */
export function parseRecords(text, opts = {}) {
  return parseDocument(text, opts).records.map(asMap);
}

/** The file again, byte for byte. */
export function serializeDocument(doc) {
  return doc.lines.join('');
}

/** first value of a key ('' if missing) */
export function get(rec, key) {
  const v = rec.get(key);
  return v && v.length ? v[0] : '';
}

/** all non-empty values of a key */
export function all(rec, key) {
  return (rec.get(key) || []).filter((v) => v !== '');
}

/** Build an alias table: { canonical: [aliases...] } -> { normalizedAlias: canonical } */
export function aliases(table) {
  const out = {};
  for (const [canon, list] of Object.entries(table)) {
    out[normalizeKey(canon)] = canon;
    for (const a of list) out[normalizeKey(a)] = canon;
  }
  return out;
}

// ---- the keys of member and gallery files (the build and the website's editor use the same lists) -------------
export const MEMBER_KEYS = aliases({
  name: ['full name', 'fullname'],
  role: ['position', 'designation', 'program', 'programme', 'title', 'lab role', 'course'],
  id: ['roll', 'roll no', 'rollno', 'roll number', 'registration', 'reg no', 'registration number', 'student id', 'id no', 'id number'],
  joined: ['since', 'start', 'started', 'joining', 'joining date', 'date of joining', 'year joined', 'joined on', 'join date', 'batch'],
  left: ['until', 'till', 'end', 'ended', 'graduated', 'completed', 'leaving', 'left on', 'end date'],
  about: ['bio', 'description', 'research', 'work', 'info', 'details', 'research interest', 'research interests', 'interests', 'project', 'working on'],
  from: ['hometown', 'native', 'place', 'home', 'state', 'native place'],
  email: ['mail', 'e-mail', 'email id'],
  thesis: ['thesis title'],
  now: ['current position', 'currently', 'now at', 'present position', 'current'],
  award: ['awards', 'achievement', 'achievements', 'honour', 'honor', 'fellowship', 'honours'],
  photo: ['image', 'picture', 'pic'],
  group: ['category', 'section'],
  status: [],
  website: ['web', 'homepage', 'link', 'linkedin', 'scholar', 'google scholar', 'orcid', 'url'],
  alias: ['aliases', 'also known as', 'publishes as'],
  focus: ['crop', 'photo focus', 'face'],
  showid: ['show roll', 'show roll no', 'show roll number', 'show registration', 'show registration number', 'show student id', 'id shown', 'id visible'],
});
/** How a new line for each member key is written. */
export const MEMBER_LABELS = {
  name: 'Name', role: 'Role', id: 'ID', joined: 'Joined', left: 'Left', from: 'From', about: 'About', email: 'Email',
  website: 'Website', award: 'Award', thesis: 'Thesis', now: 'Now', photo: 'Photo', alias: 'Alias', focus: 'Focus',
  group: 'Group', status: 'Status', showid: 'Show ID',
};
// "Added-by" (BLD-6) records who uploaded a photo through the website; it is never shown on the site.
export const GALLERY_KEYS = aliases({ title: [], date: ['when'], caption: ['description', 'text', 'people'], addedby: [] });
export const GALLERY_LABELS = { title: 'Title', date: 'Date', caption: 'Caption', addedby: 'Added-by' };
// The PI page's file (content/pi.txt). Education and Position lines read "period | title | place".
export const PI_KEYS = aliases({
  name: [], short: [], title: ['designation'], department: ['dept'], email: [], phone: [], office: [], orcid: [],
  bio: ['biography', 'about'], interest: ['interests', 'research interest'], position: ['experience', 'job'],
  education: ['degree'], award: ['awards', 'achievement', 'achievements'], teaching: ['course', 'courses'], photo: ['image'], focus: ['crop'],
});
export const PI_LABELS = {
  name: 'Name', short: 'Short', title: 'Title', department: 'Department', email: 'Email', phone: 'Phone', office: 'Office',
  orcid: 'ORCID', bio: 'Bio', interest: 'Interest', position: 'Position', education: 'Education', award: 'Award',
  teaching: 'Teaching', photo: 'Photo', focus: 'Focus',
};

// ---- member files and their photos (the build and the publish function pair them the same way) -----------------
/** The photo files the build knows (scripts/lib/images.mjs reads the same list). */
export const IMAGE_FILE = /\.(jpe?g|png|webp|avif|gif|tiff?|heic|heif)$/i;
/** A member text file (README files and files starting with "_" or "." are not members). */
export const MEMBER_TEXT = /\.(txt|md|text)$/i;

/**
 * Which photo belongs to which member file, in one folder of members/:
 *  1. a photo with the same name as the text file ("Anu Raj.jpg" and "Anu Raj.txt");
 *  2. otherwise a photo whose name is part of the file name or of its "Name:" line ("janardhan.jpg" and
 *     "Kota Janardhana Sai.txt"), when exactly one text file fits;
 *  3. otherwise, if one text file and one photo are left, they belong together.
 * A photo that belongs to no text file is a member of its own (a card with the photo's name).
 *  - names: the file names in the folder (without the folder); they are taken in sorted order
 *  - textOf(name): a text file's content (only asked for in step 2)
 * Returns [[text file or null, photo or null], ...].
 */
export function pairMemberFiles(names, textOf) {
  const files = [...names].filter((n) => !n.startsWith('.') && !n.startsWith('_')).sort();
  const keyOf = (f) => f.replace(/\.[^.]*$/, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const txts = files.filter((f) => MEMBER_TEXT.test(f) && !/^readme/i.test(f));
  const imgs = files.filter((f) => IMAGE_FILE.test(f));
  const used = new Set();
  const pairs = [];
  for (const t of txts) {
    const m = imgs.find((i) => !used.has(i) && keyOf(i) === keyOf(t));
    if (m) used.add(m);
    pairs.push([t, m || null]);
  }
  const nameKeyOf = (t) => {
    const m = String(textOf(t) || '').match(/^\s*(?:full\s*)?name\s*[:=]\s*(.+)$/im);
    return m ? m[1].toLowerCase().replace(/^(dr|prof)\.?\s+/, '').replace(/[^a-z0-9]/g, '') : '';
  };
  for (const im of imgs.filter((i) => !used.has(i))) {
    const k = keyOf(im).replace(/(photo|pic|image|img|dsc|portrait)$/, '');
    if (k.length < 4) continue;
    const cands = pairs.filter(([t, i]) => t && !i && [keyOf(t), nameKeyOf(t)].some((x) => x && (x.includes(k) || k.includes(x))));
    if (cands.length === 1) { cands[0][1] = im; used.add(im); }
  }
  const loneT = pairs.filter(([, i]) => !i);
  const loneI = imgs.filter((i) => !used.has(i));
  if (loneT.length === 1 && loneI.length === 1) { loneT[0][1] = loneI[0]; used.add(loneI[0]); }
  for (const i of imgs) if (!used.has(i)) pairs.push([null, i]);
  return pairs;
}

/**
 * The first part of a member card's id (the build adds the first 5 hex digits of the SHA-1 of the member file):
 * "Kota Janardhana Sai" -> "kota-janardhana-sai". Accents are dropped ("Ana" + "\u00ef" + "s" -> "anais").
 */
export function slugOf(s) {
  return String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'x';
}

// ---- writing ---------------------------------------------------------------------------------------------------

/**
 * One value as the reader will see it: paragraphs (separated by an empty line) with their line breaks and runs of
 * spaces at the ends removed. Refuses control characters, which have no place in a content file.
 */
function paragraphsOf(v) {
  const paragraphs = v.replace(/\u00A0/g, ' ').split(/\n[ \t]*\n\s*/)
    .map((p) => p.split('\n').map((l) => l.trim()).filter(Boolean).join(' '))
    .filter(Boolean);
  return paragraphs;
}
function cleanValue(key, v) {
  if (typeof v !== 'string') throw new TypeError(`"${key}" must be text`);
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\r\u2028\u2029]/.test(v)) throw new TypeError(`"${key}" contains a control character`);
  return paragraphsOf(v);
}
/** A value as read from the file, in the form the writer would give it (the site shows both the same way). */
const tidy = (v) => paragraphsOf(v).join('\n\n');
/** A value in the writer's form (what the editor shows and compares): paragraphs, each on one line. */
export const tidyValue = (v) => tidy(String(v ?? ''));

/**
 * Changes fields of one record and returns the new file text. Every line the change does not touch stays as it was.
 *  - changes: { key: 'text' } sets the first value of a key (adds the key if it is missing; further values stay);
 *             { key: ['a', 'b'] } sets the whole list (Award); { key: null } or { key: '' } removes every line of the
 *             key; undefined: no change. Asking for what the file already says changes nothing, byte for byte.
 *    Keys may be written in any spelling the known list allows (MEMBER_KEYS, GALLERY_KEYS): "Thesis title" = "thesis".
 *  - opts: { known, labels (how a new key is written), record (which record, from 0) }
 * A value with several paragraphs is written as the key line plus one line per further paragraph, each after an
 * empty line. A new key goes after the record's last field.
 */
export function updateRecord(text, changes, opts = {}) {
  const { known = null, labels = {}, record = 0 } = opts;
  const doc = parseDocument(text, { known });
  const rec = doc.records[record];
  if (!rec) throw new RangeError(`the file has no record ${record + 1}`);
  const before = doc.records.map(asMap);
  const want = new Map(before[record]);
  const slot = doc.lines.map((l) => [l]); // what each original line becomes
  const after = doc.lines.map(() => []); // new lines added after an original line
  const lastLine = (f) => f.lines[f.lines.length - 1];
  const render = (f, key, paragraphs, eol) => {
    const label = f ? f.label : labels[key] || key;
    const sep = f ? f.sep : ': ';
    const out = [`${f ? f.indent : ''}${label}${sep}${paragraphs[0]}${eol}`];
    for (const p of paragraphs.slice(1)) out.push(eol, `${p}${eol}`);
    return out;
  };
  const eolOf = (i) => (doc.lines[i].match(EOL_RE) || [doc.eol])[0];
  // a new key goes after the record's last field (or, in a record of plain text only, after its last line)
  const recordEnd = rec.fields.length || rec.textLines.length
    ? Math.max(...rec.fields.map(lastLine), ...rec.textLines) : null;

  const seen = new Set();
  for (const [name, change] of Object.entries(changes)) {
    if (change === undefined) continue;
    if (name === '_text') throw new TypeError('plain text lines cannot be changed field by field');
    // any spelling of a key works ("Thesis title", "bio"); two spellings of the same key in one change do not
    const nk = normalizeKey(name);
    const key = !known ? nk : has(known, nk) ? known[nk] : '';
    if (!key) throw new TypeError(`"${name}" is not a known key of this file`);
    if (seen.has(key)) throw new TypeError(`"${name}" is given twice in one change`);
    seen.add(key);
    const occ = rec.fields.filter((f) => f.key === key);
    const current = occ.map((f) => f.value);
    // an empty "Award:" line means the same as no line (the site shows neither), so it is left alone unless replaced;
    // values are compared in the writer's form, so "same text, other spacing" is no change either
    const shown = current.filter((v) => v !== '').map(tidy);
    const anchor = occ.length ? lastLine(occ[occ.length - 1]) : recordEnd;
    // a further paragraph of a line that is written stands on a line of its own, so it must not read as a comment, a
    // separator or a new key
    const safe = (paragraphs) => {
      for (const p of paragraphs.slice(1)) {
        const m = p.match(KEY_RE);
        if (/^#/.test(p) || SEP_RE.test(p) || (m && (!known || has(known, normalizeKey(m[2]))))) {
          throw new TypeError(`"${name}": a paragraph cannot start with "#", be a line of dashes or start like "${m ? m[2] : 'Key'}:"; nothing was written`);
        }
      }
      return paragraphs;
    };
    const insert = (paragraphs) => {
      if (anchor === null) throw new RangeError(`record ${record + 1} has no line to place "${name}" after`);
      after[anchor].push(...render(null, key, safe(paragraphs), eolOf(anchor)));
    };
    const replace = (f, paragraphs) => {
      for (const n of f.lines) slot[n] = [];
      slot[f.lines[0]] = render(f, key, safe(paragraphs), eolOf(lastLine(f)));
    };
    const remove = (f) => { for (const n of f.lines) slot[n] = []; };

    if (change === null || (typeof change === 'string' && !change.trim())) {
      // remove every line of the key
      if (!shown.length) continue;
      occ.forEach(remove);
      want.delete(key);
    } else if (typeof change === 'string') {
      // the first value (what the site shows for a single value); further values of a list stay as they are
      const paragraphs = cleanValue(key, change);
      const value = paragraphs.join('\n\n');
      if (occ.length && tidy(occ[0].value) === value) continue;
      if (occ.length) replace(occ[0], paragraphs);
      else insert(paragraphs);
      want.set(key, [value, ...current.slice(1)]);
    } else if (Array.isArray(change)) {
      // the whole list, in this order
      const next = change.map((v) => cleanValue(key, v)).filter((p) => p.length);
      const values = next.map((p) => p.join('\n\n'));
      if (values.length === shown.length && values.every((v, i) => v === shown[i])) continue;
      // only values taken out: the lines of the values that stay are kept as they are
      const kept = [];
      for (let i = 0, j = 0; i < occ.length && j < values.length; i++) if (tidy(occ[i].value) === values[j]) { kept.push(i); j++; }
      const result = []; // the list as the file will say it (lines kept as they are say what they said)
      if (kept.length === values.length) occ.forEach((f, i) => { if (kept.includes(i)) result.push(f.value); else remove(f); });
      else for (let i = 0; i < Math.max(occ.length, next.length); i++) {
        if (occ[i] && i < next.length) {
          if (tidy(occ[i].value) === values[i]) result.push(occ[i].value);
          else { replace(occ[i], next[i]); result.push(values[i]); }
        } else if (occ[i]) remove(occ[i]);
        else { insert(next[i]); result.push(values[i]); }
      }
      if (result.length) want.set(key, result);
      else want.delete(key);
    } else {
      throw new TypeError(`"${name}" must be text, a list of texts or null`);
    }
  }

  if (!want.size) throw new RangeError(`this change would leave record ${record + 1} empty; nothing was written`);

  // put the file together; a line that now has lines after it needs a line ending of its own
  const parts = [];
  doc.lines.forEach((_, i) => parts.push(...slot[i], ...after[i]));
  for (let i = 0; i < parts.length - 1; i++) if (!EOL_RE.test(parts[i])) parts[i] += doc.eol;
  // in a file that mixes old Mac line endings (\r) with \n, a line ending in \r that now meets a line starting with
  // \n would merge the two endings into one; \r\n keeps every line a line
  for (let i = 0; i < parts.length - 1; i++) if (parts[i].endsWith('\r') && parts[i + 1].startsWith('\n')) parts[i] += '\n';
  const endedWithEol = !doc.lines.length || EOL_RE.test(doc.lines[doc.lines.length - 1]);
  if (parts.length && !endedWithEol) parts[parts.length - 1] = parts[parts.length - 1].replace(EOL_RE, '');
  const result = parts.join('');

  // read it back: the changed record must say exactly what was asked, and every other record must be unchanged
  const check = parseRecords(result, { known });
  const same = (a, b) => a.size === b.size && [...a].every(([k, v]) => b.has(k) && JSON.stringify(b.get(k)) === JSON.stringify(v));
  if (check.length !== before.length) throw new Error('this change would split or join records; nothing was written');
  check.forEach((r, i) => {
    const expected = i === record ? want : before[i];
    if (!same(r, expected)) {
      const bad = [...new Set([...r.keys(), ...expected.keys()])]
        .filter((k) => JSON.stringify(r.get(k)) !== JSON.stringify(expected.get(k)));
      throw new Error(`this change would not read back as written (${bad.join(', ')}); nothing was written`);
    }
  });
  return result;
}

/** The text of a new file with one record, keys in the order of `labels`; checked by reading it back. */
export function newRecordText(values, opts = {}) {
  const { known = null, labels = {} } = opts;
  const order = [...Object.keys(labels), ...Object.keys(values).filter((k) => !has(labels, k))];
  const filled = (v) => (Array.isArray(v) ? v.some(filled) : typeof v === 'string' ? v.trim() !== '' : v !== undefined && v !== null);
  const keys = order.filter((k) => filled(values[k]));
  if (!keys.length) throw new TypeError('a new file needs at least one field');
  // the first line carries the first paragraph of the first value; updateRecord then writes everything else
  const first = keys[0];
  const v = values[first];
  const start = `${labels[first] || first}: ${cleanValue(first, Array.isArray(v) ? v.find(filled) : v)[0]}\n`;
  return updateRecord(start, Object.fromEntries(keys.map((k) => [k, values[k]])), { known, labels });
}

// ---- dates -----------------------------------------------------------------
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Parse "August 2026", "Aug 2026", "2026-08", "08/2026", "2026" -> sortable number (YYYY*100+MM) or null */
export function parseMonthYear(s) {
  if (!s) return null;
  const t = String(s).toLowerCase();
  const y = t.match(/\b((?:19|20)\d{2})\b/);
  if (!y) return null;
  const year = Number(y[1]);
  let month = 0;
  const mName = t.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?/);
  if (mName) month = MONTHS.indexOf(mName[1]) + 1;
  else {
    const a = t.match(/\b(?:19|20)\d{2}[-/.](\d{1,2})\b/);
    const b = t.match(/\b(\d{1,2})[-/.](?:19|20)\d{2}\b/);
    const n = a ? Number(a[1]) : b ? Number(b[1]) : 0;
    if (n >= 1 && n <= 12) month = n;
  }
  return year * 100 + month;
}

/** An empty end date, or a word like "present": the person is still here. (A future month: see hasLeft.) */
export function isPresent(s) {
  if (!s) return true;
  return /^(present|now|current|ongoing|till date|-|\u2013)$/i.test(String(s).trim());
}

/** This month in India (IST, UTC+5:30) as YYYYMM: tenure changes at midnight in India, whatever the computer's clock zone. */
export function indiaMonth(now = new Date()) {
  const d = new Date(now.getTime() + 330 * 60000);
  return d.getUTCFullYear() * 100 + d.getUTCMonth() + 1;
}

/**
 * Whether a "Left:" value means the member has left by the given month (YYYYMM, India time) (BLD-2, MEM-3).
 * A month that has not ended yet means a current member until the end of that month; a year alone means until the
 * end of that year; "present"-like words or nothing mean current. Anything else that is not a date counts as left,
 * as it always did.
 */
export function hasLeft(left, todayMonth) {
  if (isPresent(left)) return false;
  const k = parseMonthYear(left);
  if (k === null) return true;
  const lastMonth = k % 100 ? k : k + 12;
  return lastMonth < todayMonth;
}

/**
 * Whether a member's roll number (the "ID:" line) is shown on the site: each person decides on their own profile
 * (the owner's decision of 7 December 2026) with a "Show ID:" line. With no such line it is shown, as before.
 * "no" (or hide, hidden, off, false, 0) hides it everywhere: the card, the profile and what screen readers say.
 * A word that is neither yes nor no hides it too, and the build says so: a roll number is never shown by mistake.
 */
const ID_SHOWN = new Set(['yes', 'y', 'show', 'shown', 'visible', 'on', 'true', '1']);
const ID_HIDDEN = new Set(['no', 'n', 'hide', 'hidden', 'off', 'false', '0', 'private']);
export function idChoice(value) {
  const v = String(value ?? '').trim().toLowerCase().replace(/[.!]+$/, '');
  if (!v || ID_SHOWN.has(v)) return { show: true, understood: true };
  return { show: false, understood: ID_HIDDEN.has(v) };
}

/**
 * The day shown as "Last updated" at the bottom of every page: the latest change to what visitors read, not the day
 * of the build (the owner's decision of 7 December 2026; the site is rebuilt every night, so the build day changed
 * daily). It is the newer of:
 *   - commitDate: the last commit that changed a content folder (content/, members/, gallery/, assets/);
 *   - the day a member last moved to the alumni by themselves, which needs no commit: the 1st of the month after
 *     their "Left:" month, at midnight in India (the same rule as hasLeft).
 * It is never later than now, so a test build for an earlier day (SITE_TODAY) never shows a day in its future.
 * Without the commit date (a copy cloned without its history) it is the day of the build, as before: the moves
 * alone would give an old day while a newer change may exist.
 */
export function lastContentChange({ commitDate = null, lefts = [], now }) {
  const nowMs = now.getTime();
  if (!(commitDate instanceof Date) || !Number.isFinite(commitDate.getTime())) return new Date(nowMs);
  let best = commitDate.getTime();
  for (const left of lefts) {
    if (isPresent(left)) continue;
    const k = parseMonthYear(left);
    if (k === null) continue;
    const lastMonth = k % 100 ? k : k + 12; // a year alone counts until December
    // Date.UTC takes months from 0, so month number m (1 to 12) gives the 1st of the next month; minus 5:30 for India
    const moved = Date.UTC(Math.floor(lastMonth / 100), lastMonth % 100, 1) - 330 * 60000;
    if (moved <= nowMs && moved > best) best = moved;
  }
  return new Date(Math.min(best, nowMs));
}

// ---- tenure (content/tenure.txt, BLD-3) ---------------------------------------------------------------------
const MONTH_WORD = /^(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep(t(ember)?)?|oct(ober)?|nov(ember)?|dec(ember)?)$/;

/**
 * Reads content/tenure.txt: one line per role, "role words | ends in month | years after joining", or
 * "role words | none" (no automatic end date) or "role words | ask" (picked when adding). Several role words are
 * separated by "/". Returns the rules in file order and a list of lines it could not read.
 */
export function tenureRules(text) {
  const rules = [];
  const problems = [];
  splitLines(text).forEach((raw, i) => {
    let line = raw.replace(EOL_RE, '').replace(/\u00A0/g, ' ');
    if (i === 0) line = line.replace(/^\uFEFF/, '');
    line = line.trim();
    if (!line || line.startsWith('#')) return;
    const where = `line ${i + 1}`;
    const [who = '', end = '', years = ''] = line.split('|').map((c) => c.trim());
    const words = who.split('/').map(normalizeKey).filter(Boolean);
    const first = end.split(/[\s(]/)[0].toLowerCase();
    if (!words.length) problems.push(`${where}: no role words before the first "|"`);
    else if (first === 'none' || first === 'ask') rules.push({ words, end: first, line: i + 1 });
    else if (!MONTH_WORD.test(first)) problems.push(`${where}: "${end}" should be a month (like June), "none" or "ask"`);
    else if (!/^\d{1,2}$/.test(years.split(/[\s(]/)[0])) problems.push(`${where}: "${years}" should be a number of years after joining (like 1)`);
    else rules.push({ words, end: 'date', month: MONTHS.indexOf(first.slice(0, 3)) + 1, years: Number(years.split(/[\s(]/)[0]), line: i + 1 });
  });
  return { rules, problems };
}

/**
 * The end date to fill in when a member is added (MEM-2): the first rule whose role words appear in the role.
 * Returns { kind: 'date', left: 'June 2027' }, { kind: 'none' } (no end date, e.g. PhD) or { kind: 'ask' }
 * (no rule, a rule that says "ask", or a joining date that cannot be read).
 */
export function defaultLeft(role, joined, rules) {
  const r = normalizeKey(role);
  const rule = rules.find((x) => x.words.some((w) => r.includes(w)));
  if (!rule || rule.end === 'ask') return { kind: 'ask' };
  if (rule.end === 'none') return { kind: 'none' };
  const j = parseMonthYear(joined);
  if (!j) return { kind: 'ask' };
  const year = Math.floor(j / 100) + rule.years;
  return { kind: 'date', left: `${MONTH_NAMES[rule.month - 1]} ${year}` };
}
