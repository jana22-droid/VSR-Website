// Unit tests for the content writer in scripts/lib/parse.mjs (BLD-1): reading a file and writing it back gives the
// same bytes, a change touches only the lines of the fields it changes, and a change that would not read back
// exactly as intended is refused before anything is written. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseDocument, serializeDocument, parseRecords, updateRecord, newRecordText, get, all,
  MEMBER_KEYS, MEMBER_LABELS, GALLERY_KEYS, GALLERY_LABELS,
} from '../../scripts/lib/parse.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const files = (dir) => fs.readdirSync(path.join(ROOT, dir), { recursive: true })
  .filter((f) => /\.txt$/i.test(f)).map((f) => path.join(dir, f).split(path.sep).join('/'));
const memberFiles = files('members');
const galleryFiles = files('gallery');
const contentFiles = files('content');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const M = { known: MEMBER_KEYS, labels: MEMBER_LABELS };
const G = { known: GALLERY_KEYS, labels: GALLERY_LABELS };
const asObject = (rec) => Object.fromEntries([...rec].sort());

test('there are member and gallery files to test', () => {
  assert.ok(memberFiles.length >= 18, `${memberFiles.length} member files`);
  assert.ok(galleryFiles.length >= 12, `${galleryFiles.length} gallery files`);
});

test('every member, gallery and content file reads and writes back byte for byte', () => {
  for (const f of [...memberFiles, ...galleryFiles, ...contentFiles]) {
    const text = read(f);
    assert.equal(serializeDocument(parseDocument(text)), text, f);
  }
});

test('unusual files also write back byte for byte: Windows and old Mac line endings, a byte-order mark, no final line break', () => {
  const BOM = String.fromCharCode(0xfeff), NBSP = String.fromCharCode(0xa0);
  for (const text of [
    'Name: A\r\nRole: B\r\n', 'Name: A\rRole: B\r', `${BOM}Name: A\nAbout: x${NBSP}y\n`, 'Name: A\nRole: B',
    'Name: A\r\n\nRole: B\r# note\n---\r\nName: C', '', '\n\n', '# only a note',
  ]) {
    assert.equal(serializeDocument(parseDocument(text)), text, JSON.stringify(text));
    if (parseRecords(text, M).length) assert.equal(updateRecord(text, {}, M), text, JSON.stringify(text));
  }
});

test('the same text with other spacing or line wrapping is no change: no byte is rewritten', () => {
  const text = 'Name:   Anu Raj  \nAbout: First line\n   wrapped here.\n\n  Second   paragraph.\nAward:  One \nAward: Two\n';
  const same = { name: 'Anu Raj', about: 'First line wrapped here.\n\nSecond   paragraph.', award: [' One', 'Two '] };
  assert.equal(updateRecord(text, same, M), text);
  assert.equal(updateRecord(text, { about: 'First line\nwrapped here.\n\nSecond   paragraph.' }, M), text);
});

test('asking for every field exactly as it is changes no byte of any member or gallery file', () => {
  for (const [list, opts] of [[memberFiles, M], [galleryFiles, G]]) {
    for (const f of list) {
      const text = read(f);
      assert.equal(updateRecord(text, {}, opts), text, `${f}: no change`);
      const recs = parseRecords(text, opts);
      if (!recs.length) continue;
      const same = {};
      for (const [k, v] of recs[0]) if (k !== '_text') same[k] = v.length > 1 ? v : v[0];
      assert.equal(updateRecord(text, same, opts), text, `${f}: every field as it is`);
    }
  }
});

test('changing one field of each member file changes only that field\'s lines', () => {
  for (const f of memberFiles.filter((x) => !/_TEMPLATE|README/i.test(x))) {
    const text = read(f);
    const before = parseRecords(text, M)[0];
    const out = updateRecord(text, { about: 'A new text about this person.' }, M);
    const after = parseRecords(out, M)[0];
    assert.equal(get(after, 'about'), 'A new text about this person.', f);
    for (const [k, v] of before) if (k !== 'about') assert.deepEqual(after.get(k), v, `${f}: ${k} unchanged`);
    // every line that is not part of About is still there, in the same order, with the same bytes
    const doc = parseDocument(text, M);
    const aboutLines = new Set(doc.records[0].fields.filter((x) => x.key === 'about').flatMap((x) => x.lines));
    const kept = doc.lines.filter((_, i) => !aboutLines.has(i));
    let at = 0;
    for (const line of kept) {
      const found = out.indexOf(line, at);
      assert.ok(found >= 0, `${f}: kept line ${JSON.stringify(line)}`);
      at = found + line.length;
    }
  }
});

test('comments, blank lines, order, key spelling, separators and Windows line endings are kept', () => {
  const text = '# Filled in by hand\r\nNAME = Anu Raj\r\n\r\nUntil: April 2027\r\n# note about awards\r\nAwards: Best poster\r\n';
  const out = updateRecord(text, { left: 'June 2027', name: 'Anu R. Raj' }, M);
  assert.equal(out, '# Filled in by hand\r\nNAME = Anu R. Raj\r\n\r\nUntil: June 2027\r\n# note about awards\r\nAwards: Best poster\r\n');
});

test('a file without a final line break keeps it that way', () => {
  assert.equal(updateRecord('Name: A\nRole: PhD', { role: 'PhD Scholar' }, M), 'Name: A\nRole: PhD Scholar');
  assert.equal(updateRecord('Name: A\nRole: PhD', { left: 'June 2027' }, M), 'Name: A\nRole: PhD\nLeft: June 2027');
});

test('a new key goes after the last field, before notes at the end, written the usual way', () => {
  const text = 'Name: A\nRole: PhD\n\n# Left: April 2027\n';
  assert.equal(updateRecord(text, { left: 'June 2030' }, M), 'Name: A\nRole: PhD\nLeft: June 2030\n\n# Left: April 2027\n');
});

test('a field over several lines is replaced as a whole; paragraphs are written with an empty line between', () => {
  const text = 'Name: A\nAbout: First line\n  wrapped here.\n\nSecond paragraph.\nRole: PhD\n';
  const out = updateRecord(text, { about: 'One.\n\nTwo,\nwrapped.' }, M);
  assert.equal(out, 'Name: A\nAbout: One.\n\nTwo, wrapped.\nRole: PhD\n');
  assert.equal(get(parseRecords(out, M)[0], 'about'), 'One.\n\nTwo, wrapped.');
});

test('lists (Award): set, take one out, reorder, remove all', () => {
  const text = 'Name: A\nAward: One\nAward: Two\nAward: Three\n';
  assert.equal(updateRecord(text, { award: ['One', 'Three'] }, M), 'Name: A\nAward: One\nAward: Three\n');
  assert.equal(updateRecord(text, { award: ['Three', 'Two', 'One'] }, M), 'Name: A\nAward: Three\nAward: Two\nAward: One\n');
  assert.equal(updateRecord(text, { award: ['One', 'Two', 'Three', 'Four'] }, M), `${text}Award: Four\n`);
  assert.equal(updateRecord(text, { award: null }, M), 'Name: A\n');
  assert.equal(updateRecord(text, { award: [] }, M), 'Name: A\n');
  // a single text changes the first value only
  assert.deepEqual(all(parseRecords(updateRecord(text, { award: 'First' }, M), M)[0], 'award'), ['First', 'Two', 'Three']);
});

test('removing a key removes all its lines; an empty "Key:" line already counts as no line', () => {
  assert.equal(updateRecord('Name: A\nLeft: June 2027\nRole: PhD\n', { left: null }, M), 'Name: A\nRole: PhD\n');
  assert.equal(updateRecord('Name: A\nLeft: June 2027\nRole: PhD\n', { left: '' }, M), 'Name: A\nRole: PhD\n');
  assert.equal(updateRecord('Name: A\nAward:\n', { award: null }, M), 'Name: A\nAward:\n');
  assert.equal(updateRecord('Name: A\nAward:\n', { award: [] }, M), 'Name: A\nAward:\n');
});

test('any spelling of a key works; the other records of a file are left alone', () => {
  const text = 'Title: One\nText: a\n---\nTitle: Two\nText: b\n';
  const known = { title: 'title', text: 'text', description: 'text' };
  assert.equal(updateRecord(text, { Description: 'c' }, { known, record: 1 }), 'Title: One\nText: a\n---\nTitle: Two\nText: c\n');
  assert.equal(updateRecord('Name: A\n', { 'Thesis title': 'X' }, M), 'Name: A\nThesis: X\n');
});

test('values are tidied the way the site shows them: spaces at the ends, no-break spaces, wrapped lines', () => {
  const out = updateRecord('Name: A\n', { from: `  Thiruvananthapuram,${String.fromCharCode(0xa0)}Kerala\n  India ` }, M);
  assert.equal(out, 'Name: A\nFrom: Thiruvananthapuram, Kerala India\n');
});

test('refused, with nothing written: anything that would not read back exactly as intended', () => {
  const text = 'Name: A\nRole: PhD\n';
  const refused = [
    [{ nickname: 'x' }, /not a known key/],
    [{ about: 'One.\n\n# not a note' }, /paragraph cannot start/],
    [{ about: 'One.\n\nRole: hidden' }, /paragraph cannot start/],
    [{ about: 'One.\n\n---\n\nTwo' }, /paragraph cannot start/],
    [{ about: `bell${String.fromCharCode(7)}` }, /control character/],
    [{ about: 'a\rb' }, /control character/],
    [{ about: 42 }, /must be text/],
    [{ name: null, role: null }, /empty/],
    [{ name: 'B', 'full name': 'C' }, /twice/],
    [{ _text: 'x' }, /plain text/],
  ];
  for (const [changes, why] of refused) assert.throws(() => updateRecord(text, changes, M), why, JSON.stringify(changes));
  assert.throws(() => updateRecord(text, { name: 'B' }, { ...M, record: 1 }), /no record 2/);
});

test('an unknown "Something:" line inside a text stays text, and a change elsewhere keeps it', () => {
  const text = 'Name: A\nAbout: Ratio\nNote: 1:2 is the ratio\nRole: PhD\n';
  const out = updateRecord(text, { role: 'PhD Scholar' }, M);
  assert.equal(out, 'Name: A\nAbout: Ratio\nNote: 1:2 is the ratio\nRole: PhD Scholar\n');
  assert.equal(get(parseRecords(out, M)[0], 'about'), 'Ratio Note: 1:2 is the ratio');
});

test('gallery files: the optional Added-by key is its own key and never joins the caption (BLD-6)', () => {
  const text = 'Title: Group lunch\nDate: March 2026\nCaption: The lab at lunch.\n';
  const out = updateRecord(text, { addedby: 'Anshuman Bera' }, G);
  assert.equal(out, `${text}Added-by: Anshuman Bera\n`);
  const [r] = parseRecords(out, G);
  assert.equal(get(r, 'caption'), 'The lab at lunch.');
  assert.equal(get(r, 'addedby'), 'Anshuman Bera');
});

test('a new member file: keys in the usual order, and it reads back as given', () => {
  const text = newRecordText({ about: 'Works on\n\nphotochemistry.', name: 'Anu Raj', role: 'BS-MS Major Project Student', joined: 'August 2026', left: 'June 2027', award: ['One', 'Two'] }, M);
  assert.equal(text, 'Name: Anu Raj\nRole: BS-MS Major Project Student\nJoined: August 2026\nLeft: June 2027\nAbout: Works on\n\nphotochemistry.\nAward: One\nAward: Two\n');
  assert.deepEqual(asObject(parseRecords(text, M)[0]), {
    about: ['Works on\n\nphotochemistry.'], award: ['One', 'Two'], joined: ['August 2026'], left: ['June 2027'],
    name: ['Anu Raj'], role: ['BS-MS Major Project Student'],
  });
  assert.throws(() => newRecordText({ name: '  ' }, M), /at least one field/);
});

test('the module is plain JavaScript without imports, so Edge Functions and the Worker can use it as it is', () => {
  const src = read('supabase/functions/_shared/parse.mjs');
  assert.doesNotMatch(src, /^\s*import\s/m);
  assert.doesNotMatch(src, /\brequire\(|\bprocess\.\w|\bBuffer\.\w|\bDeno\.\w|['"]node:/);
  // and only plain characters: invisible ones are written as \u escapes
  assert.doesNotMatch(src, /[^\x00-\x7F]/);
});

test('the editor can add, change and remove the "Show ID:" line without touching the other lines', () => {
  const text = 'Name: Anu Raj\nRole: MSc Project Student\nID: MSC26001\nJoined: August 2026\n';
  const hidden = updateRecord(text, { showid: 'no' }, M);
  assert.equal(hidden, 'Name: Anu Raj\nRole: MSc Project Student\nID: MSC26001\nJoined: August 2026\nShow ID: no\n');
  assert.equal(get(parseRecords(hidden, M)[0], 'showid'), 'no');
  const shown = updateRecord(hidden, { showid: 'yes' }, M);
  assert.equal(get(parseRecords(shown, M)[0], 'showid'), 'yes');
  assert.equal(updateRecord(hidden, { showid: '' }, M), text);
});
