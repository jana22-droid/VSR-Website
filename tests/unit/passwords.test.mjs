// The rules for a new password (src/js/account-passwords.js), used by the set-password pages and by the gatekeeper.
// Every password here is made up for the tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_BYTES, MIN_LENGTH, passwordProblem, passwordStrength } from '../../src/js/account-passwords.js';
import { COMMON } from '../../src/js/account-common-passwords.js';

const WELL_KNOWN = /well-known password/;

test('the common-password list is clean: lower case, one per line, no blanks or control characters', () => {
  const list = COMMON.split('\n');
  assert.ok(list.length >= 10_000, `${list.length} entries`);
  assert.equal(new Set(list).size, list.length, 'no repeats');
  for (const w of list) assert.ok(w && w === w.toLowerCase() && !/[\u0000-\u001f\u007f]/.test(w), JSON.stringify(w));
});

test('empty, too short, too long and hidden characters are refused', () => {
  assert.equal(MIN_LENGTH, 12);
  assert.equal(MAX_BYTES, 72);
  for (const v of ['', undefined, null, 12, {}]) assert.equal(passwordProblem(v), 'Type a new password.');
  assert.equal(passwordProblem('Tulip-ga42x'), 'Use at least 12 characters.'); // 11
  assert.equal(passwordProblem('Tulip-gar42x'), ''); // 12
  assert.match(passwordProblem(`Tulip-garden-42-${'x'.repeat(57)}`), /too long/); // 73 bytes
  assert.equal(passwordProblem(`Tulip-garden-42-${'xy'.repeat(28)}`), ''); // 72 bytes
  // the limit counts bytes, as Supabase Auth does: 36 accented letters are 72 bytes on their own
  assert.match(passwordProblem(`${'é'.repeat(36)}a1`), /too long.*count as two/);
  for (const c of ['\n', '\t', '\u0000', '\u007f']) assert.equal(passwordProblem(`Tulip-garden-42${c}`), 'Use letters, digits, spaces and symbols only.');
  assert.equal(passwordProblem('correct horse 9 battery'), '', 'spaces are fine');
});

test('letters and digits are both needed', () => {
  assert.equal(passwordProblem('tulip-garden-lake'), 'Use both letters (a to z) and digits (0 to 9).');
  assert.equal(passwordProblem('1234-5678-9012'), 'Use both letters (a to z) and digits (0 to 9).');
  assert.equal(passwordProblem('éééééééééééé12'), 'Use both letters (a to z) and digits (0 to 9).', 'a to z, as Supabase Auth counts them');
});

test('well-known passwords are refused, also with numbers, symbols, look-alike digits or a few letters added', () => {
  for (const pw of ['password1234', 'Password1234', 'Passw0rd2024!', 'P@ssw0rd-2024', 'sunshine2024!!', '2024sunshine!', 'qwertyuiop12', 'iloveyou2024', 'M0nk3y-123456',
    '123456789abc', 'abc123456789', 'x1password1x', 'basketball12']) {
    assert.match(passwordProblem(pw), WELL_KNOWN, pw);
  }
});

test('too few different characters, or one part repeated, are refused', () => {
  assert.equal(passwordProblem('aaaaaaaaaaa1'), 'Use more different characters.');
  assert.equal(passwordProblem('abab1abab1ab'), 'Use more different characters.');
  assert.equal(passwordProblem('abcde1abcde1'), 'Do not repeat the same part twice.');
  assert.equal(passwordProblem('Tulip7Tulip7Tulip7'), 'Do not repeat the same part twice.', 'case does not hide a repeat');
});

test('good passwords pass, and the meter grows with length and kinds of characters', () => {
  for (const pw of ['Mango-river-42-lake', 'tulipgarden42', 'Dragon#2024xyz', 'correct horse 9 battery', 'Blue-heron-7-dawn', 'Kerala-monsoon-24']) assert.equal(passwordProblem(pw), '', pw);
  assert.equal(passwordStrength('short1'), 0, 'refused: 0');
  assert.equal(passwordStrength('password1234'), 0);
  assert.equal(passwordStrength('tulipgarden42'), 2, '13 characters, 2 kinds');
  assert.equal(passwordStrength('Tulipgarden42'), 3, '13 characters, 3 kinds');
  assert.equal(passwordStrength('tulipgarden42x'), 3, '14 characters');
  assert.equal(passwordStrength('Tulip-garden42'), 4, '14 characters, 4 kinds');
  assert.equal(passwordStrength('tulipgardenlake42'), 4, '16 characters or more');
});
