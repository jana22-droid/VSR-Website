// Unit tests for the HTML helpers in scripts/lib/render.mjs: escaping, safe links and the "ragged" rule for short
// justified paragraphs. These helpers are the site's protection against broken or harmful text. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { esc, rich, plain, safeUrl, highlightAuthors, textLength, ragged, LINE, memberPeriod } from '../../scripts/lib/render.mjs';

test('esc escapes the five HTML special characters', () => {
  assert.equal(esc(`<a href="x" onclick='y'>&</a>`), '&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
  assert.equal(esc(null), '');
  assert.equal(esc(undefined), '');
  assert.equal(esc(42), '42');
});

test('rich keeps only bare <i>, <b>, <em>, <strong>, <sub>, <sup> tags', () => {
  assert.equal(rich('H<sub>2</sub>O and <i>trans</i>-<b>X</b>'), 'H<sub>2</sub>O and <i>trans</i>-<b>X</b>');
  // anything else, including allowed tags with attributes, stays visible as text
  assert.equal(rich('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
  assert.equal(rich('<i onclick="x">t</i>'), '&lt;i onclick=&quot;x&quot;&gt;t</i>');
  assert.equal(rich('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');
  assert.equal(rich('<i >t</i>'), '&lt;i &gt;t</i>');
  assert.equal(rich('<svg/onload=alert(1)>'), '&lt;svg/onload=alert(1)&gt;');
});

test('plain removes tags', () => {
  assert.equal(plain('a <i>b</i> c'), 'a b c');
});

test('safeUrl keeps web, mail and phone links and relative paths', () => {
  assert.equal(safeUrl('https://www.iisertvm.ac.in'), 'https://www.iisertvm.ac.in');
  assert.equal(safeUrl('  http://example.org/a?b=c  '), 'http://example.org/a?b=c');
  assert.equal(safeUrl('mailto:siva@example.org'), 'mailto:siva@example.org');
  assert.equal(safeUrl('tel:+914712778000'), 'tel:+914712778000');
  assert.equal(safeUrl('./people/'), 'people/');
  assert.equal(safeUrl('/gallery/'), 'gallery/');
  assert.equal(safeUrl('contact/#map'), 'contact/#map');
  assert.equal(safeUrl(''), '');
  assert.equal(safeUrl(null), '');
});

test('safeUrl blocks script and data links, also when disguised', () => {
  const bad = [
    'javascript:alert(1)', 'JavaScript:alert(1)', ' javascript:alert(1)', 'vbscript:msgbox(1)',
    'data:text/html,<script>alert(1)</script>', 'file:///etc/passwd',
    'java\tscript:alert(1)', 'java\nscript:alert(1)', 'java\rscript:alert(1)', '\u0001javascript:alert(1)',
    'javascript\u0000:alert(1)', '\u007fjavascript:alert(1)',
  ];
  for (const u of bad) assert.equal(safeUrl(u), '#', JSON.stringify(u));
});

test('safeUrl blocks links that would leave for another website without saying so', () => {
  for (const u of ['//evil.example', '\\\\evil.example', '/\\evil.example', '\\/evil.example', '\t//evil.example']) assert.equal(safeUrl(u), '#', JSON.stringify(u));
});

test('highlightAuthors marks the PI and group members and escapes the rest', () => {
  const s = highlightAuthors('A. Smith, Vennapusa Sivaranjana Reddy*, Anshuman Bera and <b>X</b>', ['Anshuman Bera']);
  assert.match(s, /<strong class="au-pi">Vennapusa Sivaranjana Reddy\*<\/strong>/);
  assert.match(s, /<span class="au-group">Anshuman Bera<\/span>/);
  assert.match(s, /&lt;b&gt;X&lt;\/b&gt;/);
});

test('textLength counts visible characters (tags, entities and soft hyphens as they appear)', () => {
  assert.equal(textLength('<b>10</b> researchers &amp; students'), '10 researchers & students'.length);
  assert.equal(textLength('Thiru­vanan­tha­puram'), 'Thiruvananthapuram'.length);
  assert.equal(textLength('  a \n  b  '), 3);
});

test('ragged: texts that fit in two lines are not justified; longer ones are', () => {
  const people = '10 researchers and students working with Dr. Siva at IISER Thiruvananthapuram.';
  assert.equal(ragged(people, 'lead'), 'ragged');
  assert.equal(ragged('x'.repeat(2 * LINE.lead), 'lead'), 'ragged');
  assert.equal(ragged('x'.repeat(2 * LINE.lead + 1), 'lead'), '');
  for (const kind of Object.keys(LINE)) assert.ok(LINE[kind] > 40 && LINE[kind] < 140, kind);
});

test('a member card shows "since ..." while the member is here, and the whole period once they have left', () => {
  assert.equal(memberPeriod({ joined: 'August 2026', left: '', alumni: false }), 'since August 2026');
  assert.equal(memberPeriod({ joined: 'August 2026', left: 'June 2027', alumni: true }), 'August 2026 – June 2027');
  assert.equal(memberPeriod({ joined: '', left: 'June 2027', alumni: true }), 'until June 2027');
  assert.equal(memberPeriod({ joined: '', left: '', alumni: false }), '');
});
