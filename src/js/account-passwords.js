// The rules for a new password (build context SES-7), shared by the set-password pages and the gatekeeper, which
// checks every new password again before Supabase Auth sees it:
//   * at least 12 characters, with letters (a to z) and digits (0 to 9), as Supabase Auth also requires;
//   * at most 72 bytes (Supabase Auth refuses longer ones);
//   * not one of the 10,000 most common passwords. None of those has 12 characters with letters and digits, so the
//     common words are also refused with numbers or symbols added, with look-alike digits ("Passw0rd2024!"), or with
//     up to three other letters or digits at the start or end ("123456789abc").
// No password is ever stored, logged or sent anywhere by this code.
import { COMMON } from './account-common-passwords.js';

export const MIN_LENGTH = 12;
export const MAX_BYTES = 72;

let common = null;
const commonSet = () => (common ??= new Set(COMMON.split('\n')));

const LOOK_ALIKE = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', 8: 'b', '@': 'a', $: 's', '!': 'i' };

/** The forms of a password that are compared with the common list. */
function forms(pw) {
  const lower = pw.toLowerCase();
  const alnum = lower.replace(/[^a-z0-9]/g, '');
  const letters = lower.replace(/[^a-z]/g, '');
  const core = lower.replace(/^[^a-z]+|[^a-z]+$/g, '');
  const unmasked = core.replace(/[0134578@$!]/g, (c) => LOOK_ALIKE[c]).replace(/[^a-z]/g, '');
  const trimmed = []; // without up to three letters or digits at the start and end together
  for (let k = 1; k <= 3; k++) for (let i = 0; i <= k; i++) trimmed.push(alnum.slice(i, alnum.length - (k - i)));
  return [lower, alnum, ...[letters, unmasked].filter((f) => f.length >= 4), ...trimmed.filter((f) => f.length >= 6)];
}

/** What is wrong with a new password, in one short sentence, or '' when it may be used. */
export function passwordProblem(pw) {
  if (typeof pw !== 'string' || pw === '') return 'Type a new password.';
  if (/[\u0000-\u001f\u007f]/.test(pw)) return 'Use letters, digits, spaces and symbols only.';
  if ([...pw].length < MIN_LENGTH) return `Use at least ${MIN_LENGTH} characters.`;
  if (new TextEncoder().encode(pw).length > MAX_BYTES) return 'This password is too long. Use at most 72 characters (letters such as é, and emoji, count as two or more).';
  if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) return 'Use both letters (a to z) and digits (0 to 9).';
  const set = commonSet();
  if (forms(pw).some((f) => set.has(f))) return 'This is a well-known password (perhaps with a few characters added), so it is easy to guess. Please choose another.';
  if (new Set(pw.toLowerCase()).size < 5) return 'Use more different characters.';
  if (/^(.+?)\1+$/.test(pw.toLowerCase())) return 'Do not repeat the same part twice.';
  return '';
}

/** A rough strength for the meter: 0 (not allowed) to 4 (strong). The rules above decide; this only guides. */
export function passwordStrength(pw) {
  if (passwordProblem(pw)) return 0;
  const n = [...pw].length;
  const kinds = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  if (n >= 16 || (n >= 14 && kinds >= 3)) return 4;
  if (n >= 14 || kinds >= 3) return 3;
  return 2;
}
