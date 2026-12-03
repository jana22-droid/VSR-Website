// Unit tests for the "Key: value" content parser (scripts/lib/parse.mjs). Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRecords, normalizeKey, cleanText, get, all, aliases, parseMonthYear, isPresent } from '../../scripts/lib/parse.mjs';

test('normalizeKey ignores case, spaces, dashes and underscores', () => {
  for (const k of ['Thesis title', 'thesis_title', 'THESISTITLE', 'thesis-title']) assert.equal(normalizeKey(k), 'thesistitle');
});

test('cleanText removes a byte-order mark, Windows line ends and non-breaking spaces', () => {
  assert.equal(cleanText('﻿Name: A\r\nRole: B\rX Y'), 'Name: A\nRole: B\nX Y');
});

test('a member file: keys, repeated keys, continuation lines, comments', () => {
  const text = [
    'Name: Anshuman Bera',
    'Role: PhD Scholar (Integrated PhD)',
    '# a comment line is ignored',
    'About: Investigating hetero-atom effects',
    '  on excited-state proton transfer.',
    'Award: Prime Minister\'s Research Fellowship (PMRF 2022)',
    'Award: Best poster',
  ].join('\n');
  const [r] = parseRecords(text);
  assert.equal(get(r, 'name'), 'Anshuman Bera');
  assert.equal(get(r, 'role'), 'PhD Scholar (Integrated PhD)');
  assert.equal(get(r, 'about'), 'Investigating hetero-atom effects on excited-state proton transfer.');
  assert.deepEqual(all(r, 'award'), ['Prime Minister\'s Research Fellowship (PMRF 2022)', 'Best poster']);
  assert.equal(get(r, 'missing'), '');
  assert.deepEqual(all(r, 'missing'), []);
});

test('records are separated by a line of three or more dashes; a blank line starts a new paragraph', () => {
  const recs = parseRecords('Title: One\nText: First line\n\nSecond paragraph\n---\nTitle: Two\n-----\n\n---\n');
  assert.equal(recs.length, 2);
  assert.equal(get(recs[0], 'text'), 'First line\n\nSecond paragraph');
  assert.equal(get(recs[1], 'title'), 'Two');
});

test('with a list of known keys, unknown "Something:" lines stay part of the text', () => {
  const known = aliases({ title: [], text: ['description'] });
  const [r] = parseRecords('Title: Note\nDescription: Ratio is 1:2\nNote: this is text, not a key', { known });
  assert.equal(get(r, 'text'), 'Ratio is 1:2 Note: this is text, not a key');
  assert.equal(r.has('note'), false);
});

test('aliases map every alias to its canonical key', () => {
  const a = aliases({ left: ['until', 'end date'], name: [] });
  assert.equal(a.until, 'left');
  assert.equal(a.enddate, 'left');
  assert.equal(a.left, 'left');
  assert.equal(a.name, 'name');
  const [r] = parseRecords('Name: X\nUntil: April 2027', { known: a });
  assert.equal(get(r, 'left'), 'April 2027');
});

test('lines before any key are kept as plain text (line 1 name, line 2 role)', () => {
  const [r] = parseRecords('Anu Raj\nBS-MS Major Project Student', { known: aliases({ name: [] }) });
  assert.deepEqual(r.get('_text'), ['Anu Raj', 'BS-MS Major Project Student']);
});

test('parseMonthYear understands the date styles used in the content files', () => {
  assert.equal(parseMonthYear('August 2026'), 202608);
  assert.equal(parseMonthYear('Aug 2026'), 202608);
  assert.equal(parseMonthYear('Sept. 2025'), 202509);
  assert.equal(parseMonthYear('2026-08'), 202608);
  assert.equal(parseMonthYear('08/2026'), 202608);
  assert.equal(parseMonthYear('2026'), 202600);
  assert.equal(parseMonthYear(''), null);
  assert.equal(parseMonthYear('present'), null);
});

test('isPresent: empty and "present"-like words mean the person is still here', () => {
  for (const s of ['', null, 'present', 'Now', 'current', 'ongoing', 'till date', '-', '–']) assert.equal(isPresent(s), true, String(s));
  assert.equal(isPresent('April 2020'), false);
});

// Stage 2 (A4 "Future end dates"): a Left: date in the future must mean "current member until that month ends".
test.todo('isPresent treats a future Left: month as still present (Stage 2)');
