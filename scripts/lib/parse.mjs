// ---------------------------------------------------------------------------
//  Forgiving "Key: value" text parser used for every content file.
//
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
// ---------------------------------------------------------------------------

export function normalizeKey(k) {
  return String(k).toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function cleanText(raw) {
  return String(raw)
    .replace(/^﻿/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/ /g, ' ');
}

const KEY_RE = /^\s*([A-Za-z][A-Za-z0-9 _\-/()'.]{0,40}?)\s*[:=]\s*(.*)$/;
const SEP_RE = /^\s*-{3,}\s*$/;

/**
 * @param {string} text  file contents
 * @param {object} opts  { known: {alias: canonical} | null }
 * @returns {Array<Record>} records; each record maps canonical key -> array of strings
 */
export function parseRecords(text, opts = {}) {
  const known = opts.known || null;
  const lines = cleanText(text).split('\n');
  const records = [];
  let rec = new Map();
  let lastKey = null;
  let pendingBlank = false;

  const push = () => {
    // trim trailing whitespace on values
    for (const [k, arr] of rec) rec.set(k, arr.map((v) => v.trim()));
    if (rec.size) records.push(rec);
    rec = new Map();
    lastKey = null;
    pendingBlank = false;
  };

  for (const line of lines) {
    if (SEP_RE.test(line)) { push(); continue; }
    if (/^\s*#/.test(line)) continue;
    if (!line.trim()) { if (lastKey) pendingBlank = true; continue; }

    const m = line.match(KEY_RE);
    let key = null, value = null;
    if (m) {
      const nk = normalizeKey(m[1]);
      if (!known) key = nk;
      else if (Object.prototype.hasOwnProperty.call(known, nk)) key = known[nk];
      if (key) value = m[2];
    }
    if (key) {
      if (!rec.has(key)) rec.set(key, []);
      rec.get(key).push(value);
      lastKey = key;
      pendingBlank = false;
    } else if (lastKey) {
      const arr = rec.get(lastKey);
      const sep = pendingBlank ? '\n\n' : ' ';
      arr[arr.length - 1] = (arr[arr.length - 1] + sep + line.trim()).trim();
      pendingBlank = false;
    } else {
      if (!rec.has('_text')) rec.set('_text', []);
      rec.get('_text').push(line.trim());
    }
  }
  push();
  return records;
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

// ---- dates -----------------------------------------------------------------
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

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

export function isPresent(s) {
  if (!s) return true;
  return /^(present|now|current|ongoing|till date|-|–)$/i.test(String(s).trim());
}
