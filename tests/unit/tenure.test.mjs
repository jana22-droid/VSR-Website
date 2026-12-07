// Unit tests for end dates and tenure (scripts/lib/parse.mjs; BLD-2, BLD-3, MEM-2, MEM-3): a member stays current
// until their "Left:" month has ended in India, and content/tenure.txt fills in the end date of a new member.
// Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hasLeft, indiaMonth, tenureRules, defaultLeft, lastContentChange } from '../../scripts/lib/parse.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const at = (iso) => indiaMonth(new Date(iso));

test('hasLeft: a past month means left; this month and later months mean still here (A4)', () => {
  const june2027 = 202706;
  assert.equal(hasLeft('May 2027', june2027), true);
  assert.equal(hasLeft('June 2027', june2027), false, 'until the end of the month');
  assert.equal(hasLeft('July 2027', june2027), false, 'a future month');
  assert.equal(hasLeft('2028-01', june2027), false);
  assert.equal(hasLeft('December 2026', june2027), true, 'across a year end');
});

test('hasLeft: a year alone counts until the end of that year', () => {
  assert.equal(hasLeft('2027', 202712), false);
  assert.equal(hasLeft('2027', 202801), true);
});

test('hasLeft: nothing or a "present"-like word means still here; anything else that is not a date means left, as before', () => {
  for (const s of ['', null, undefined, 'present', 'Now', 'ongoing', '-']) assert.equal(hasLeft(s, 202706), false, String(s));
  for (const s of ['graduated', 'yes', 'last summer']) assert.equal(hasLeft(s, 202706), true, s);
});

test('indiaMonth: the month changes at midnight in India (18:30 UTC), also at the end of a year', () => {
  assert.equal(at('2027-06-30T18:29:59Z'), 202706, '23:59 on 30 June in India');
  assert.equal(at('2027-06-30T18:30:00Z'), 202707, '00:00 on 1 July in India');
  assert.equal(at('2026-12-31T18:29:59Z'), 202612);
  assert.equal(at('2026-12-31T18:30:00Z'), 202701);
  assert.equal(at('2027-02-28T18:30:00Z'), 202703, 'end of February');
});

test('a member with Left: June 2027 is current at 23:59 on 30 June and an alumnus at the nightly build, 00:20 on 1 July', () => {
  assert.equal(hasLeft('June 2027', at('2027-06-30T18:29:00Z')), false);
  // the nightly build runs at 18:50 UTC (cron "50 18 * * *" in .github/workflows/deploy.yml) = 00:20 IST
  assert.equal(hasLeft('June 2027', at('2027-06-30T18:50:00Z')), true);
});

test('the nightly build is scheduled at 00:20 India time and always builds', () => {
  const wf = fs.readFileSync(path.join(ROOT, '.github/workflows/deploy.yml'), 'utf8');
  assert.match(wf, /- cron: '50 18 \* \* \*'/);
  assert.match(wf, /github\.event\.schedule == '50 18 \* \* \*'/, 'the build job runs at the nightly rebuild');
  assert.match(wf, /github\.event\.schedule != '50 18 \* \* \*'/, 'the publication check is not repeated then');
  assert.match(wf, /- cron: '17 \*\/6 \* \* \*'/, 'the four-times-a-day publication check stays');
});

test('content/tenure.txt reads without problems and says what H2-3 says', () => {
  const { rules, problems } = tenureRules(fs.readFileSync(path.join(ROOT, 'content/tenure.txt'), 'utf8'));
  assert.deepEqual(problems, []);
  assert.deepEqual(rules.map(({ words, end, month, years }) => ({ words, end, month, years })), [
    { words: ['bsmsmajorproject'], end: 'date', month: 6, years: 1 },
    { words: ['mscproject'], end: 'date', month: 6, years: 1 },
    // the owner's decision of 7 December 2026: IPhD project students end in June too (before "PhD", which would match)
    { words: ['iphdproject'], end: 'date', month: 6, years: 1 },
    { words: ['phd'], end: 'none', month: undefined, years: undefined },
    { words: ['visiting', 'intern'], end: 'ask', month: undefined, years: undefined },
  ]);
});

test('defaultLeft: the end date filled in for a new member (MEM-2)', () => {
  const { rules } = tenureRules(fs.readFileSync(path.join(ROOT, 'content/tenure.txt'), 'utf8'));
  const cases = [
    ['BS-MS Major Project Student', 'August 2026', { kind: 'date', left: 'June 2027' }], // the example in D6
    ['MSc Project Student', 'January 2025', { kind: 'date', left: 'June 2026' }],
    ['MSc Project Student', 'December 2026', { kind: 'date', left: 'June 2027' }],
    ['BS-MS Major Project Student', '2026', { kind: 'date', left: 'June 2027' }],
    ['IPhD Project Student', 'August 2026', { kind: 'date', left: 'June 2027' }],
    ['IPhD Project Student', 'January 2025', { kind: 'date', left: 'June 2026' }],
    ['IPhD project student', 'August 2026', { kind: 'date', left: 'June 2027' }],
    ['PhD Scholar (Integrated PhD)', 'August 2026', { kind: 'none' }],
    ['PhD (Integrated PhD)', 'August 2021', { kind: 'none' }],
    ['PhD', 'August 2026', { kind: 'none' }],
    ['Visiting Student', 'May 2026', { kind: 'ask' }],
    ['Summer Intern', 'May 2026', { kind: 'ask' }],
    ['Postdoctoral Fellow', 'May 2026', { kind: 'ask' }],
    ['BS-MS Major Project Student', '', { kind: 'ask' }],
    ['BS-MS Major Project Student', 'soon', { kind: 'ask' }],
  ];
  for (const [role, joined, want] of cases) assert.deepEqual(defaultLeft(role, joined, rules), want, `${role}, ${joined}`);
});

test('tenureRules: notes, blank lines, Windows line endings, "/" between role words; mistakes are reported', () => {
  const text = '# note\r\n\r\nSummer / Winter | sept | 0\r\nBad month | Jnue | 1\r\nNo years | June |\r\n | June | 1\r\nPostdoc | Ask\r\n';
  const { rules, problems } = tenureRules(text);
  assert.deepEqual(rules.map((r) => [r.words, r.end, r.month, r.years]), [
    [['summer', 'winter'], 'date', 9, 0],
    [['postdoc'], 'ask', undefined, undefined],
  ]);
  assert.equal(problems.length, 3);
  assert.match(problems[0], /^line 4: "Jnue" should be a month/);
  assert.match(problems[1], /^line 5: "" should be a number of years/);
  assert.match(problems[2], /^line 6: no role words/);
});

// The footer's "Last updated" (the owner's decision of 7 December 2026): the latest content change, not the build day.
test('lastContentChange: the newer of the last content commit and the last move to the alumni, never in the future', () => {
  const now = new Date('2027-07-10T06:00:00Z');
  const commit = new Date('2027-05-02T10:00:00Z');
  // only a commit
  assert.equal(lastContentChange({ commitDate: commit, lefts: [], now }).toISOString(), commit.toISOString());
  // Left: June 2027 moves the member on 1 July 2027 at midnight in India (30 June, 18:30 UTC), after the commit
  assert.equal(lastContentChange({ commitDate: commit, lefts: ['June 2027'], now }).toISOString(), '2027-06-30T18:30:00.000Z');
  // a move that has not happened yet, "present" and words that are not dates change nothing
  assert.equal(lastContentChange({ commitDate: commit, lefts: ['July 2027', 'December 2030', 'present', '', 'graduated'], now }).toISOString(), commit.toISOString());
  // an older move does not win over a newer commit
  assert.equal(lastContentChange({ commitDate: commit, lefts: ['March 2027'], now }).toISOString(), commit.toISOString());
  // a year alone counts until December: the move is on 1 January, India time
  assert.equal(lastContentChange({ commitDate: new Date('2026-03-01T00:00:00Z'), lefts: ['2026'], now }).toISOString(), '2026-12-31T18:30:00.000Z');
  // never later than now (a test build for an earlier day)
  assert.equal(lastContentChange({ commitDate: new Date('2027-08-01T00:00:00Z'), lefts: [], now }).toISOString(), now.toISOString());
  // without the commit date (a copy cloned without its history) the build day, as the build's warning says: the moves
  // alone would give an old day while a newer change may exist
  assert.equal(lastContentChange({ commitDate: null, lefts: [], now }).toISOString(), now.toISOString());
  assert.equal(lastContentChange({ commitDate: null, lefts: ['June 2027', '2026'], now }).toISOString(), now.toISOString());
  assert.equal(lastContentChange({ commitDate: new Date('not a date'), lefts: ['June 2027'], now }).toISOString(), now.toISOString());
});

test('the publishing builds clone the whole history (without old file contents), so "Last updated" can see it', () => {
  // the checkouts that build a copy to publish are the ones that keep no GitHub key (persist-credentials: false)
  const want = { '.github/workflows/deploy.yml': 2, '.github/workflows/cloudflare-preview.yml': 1 };
  for (const [file, count] of Object.entries(want)) {
    const wf = fs.readFileSync(path.join(ROOT, file), 'utf8');
    const builds = wf.split(/- uses: /).filter((step) => step.startsWith('actions/checkout@') && /persist-credentials: false/.test(step));
    assert.equal(builds.length, count, `${file}: the number of build checkouts`);
    for (const step of builds) {
      assert.match(step, /\n\s+fetch-depth: 0\b/, `${file}: a build checkout without the whole history`);
      assert.match(step, /\n\s+filter: blob:none\b/, `${file}: a build checkout that downloads every old file`);
    }
  }
});
