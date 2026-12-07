// The website's publish functions (build context D5, PUB-1 to PUB-6; D12 "publish" and "publish-status").
//
// A signed-in member's edits arrive here from the gatekeeper as a list of changes: which profile (a member card's id,
// "me", or the PI page), which field, the value the editor started from ("was") and the new value; never a file path.
// This function:
//   1. checks the login (active, email check passed) and what this role may change (C3, ROLE-3);
//   2. reads the newest files from GitHub and refuses a change whose field was changed on GitHub in the meantime, so
//      an edit made directly on GitHub is never overwritten (PUB-6);
//   3. changes the files field by field with the same reader and writer the build uses (parse.mjs);
//   4. writes one commit through the GitHub App, and starts again on the newest files, up to 3 times, if main moved;
//   5. records the publish job (Recent changes, 30 an hour per login) and an audit entry in the database.
// "publish-status" then follows the job until the website that answers carries the commit ("Live", PUB-3).
//
// Photos (PUB-4) are sent one at a time before the publish: each is checked and cleaned (jpeg.ts), stored at GitHub
// as a file that belongs to no commit yet, and comes back with a signature; the publish takes only signed photos.
import { BadInput, errorAnswer, fromB64url, fromHex, hmacSha256, is, jsonAnswer, pick, sameBytes, toHex } from './core.ts';
import { context, type Deps, serve, type ServerEnv, settingsFrom } from './handlers.ts';
import { GitHubError, gitHub, type GitHub, type GitHubSettings, missingGitHubSettings, type NewEntry, type TreeEntry } from './github.ts';
import { BadPhoto, cleanJpeg, MAX_PHOTO_BYTES } from './jpeg.ts';
import { publishFailedMail } from './mail.ts';
import {
  all, get, IMAGE_FILE, MEMBER_KEYS, MEMBER_LABELS, MEMBER_TEXT, pairMemberFiles, parseRecords, PI_KEYS, PI_LABELS, slugOf,
  tidyValue, updateRecord,
} from './parse.mjs';

export interface PublishEnv extends ServerEnv {
  GITHUB_APP_ID?: string;
  GITHUB_APP_INSTALLATION_ID?: string;
  GITHUB_APP_PRIVATE_KEY?: string;
  GITHUB_REPOSITORY?: string;
  GITHUB_BRANCH?: string;
  GITHUB_API?: string;
}

export function publishSettingsFrom(getEnv: (name: string) => string | undefined): PublishEnv {
  return {
    ...settingsFrom(getEnv),
    GITHUB_APP_ID: getEnv('GITHUB_APP_ID')?.trim(),
    GITHUB_APP_INSTALLATION_ID: getEnv('GITHUB_APP_INSTALLATION_ID')?.trim(),
    GITHUB_APP_PRIVATE_KEY: getEnv('GITHUB_APP_PRIVATE_KEY'),
    GITHUB_REPOSITORY: getEnv('GITHUB_REPOSITORY')?.trim(),
    GITHUB_BRANCH: getEnv('GITHUB_BRANCH')?.trim(),
    GITHUB_API: getEnv('GITHUB_API')?.trim(),
  };
}

function gitHubSettings(env: PublishEnv): GitHubSettings {
  return {
    appId: env.GITHUB_APP_ID || '', installationId: env.GITHUB_APP_INSTALLATION_ID || '',
    privateKey: env.GITHUB_APP_PRIVATE_KEY || '', repo: env.GITHUB_REPOSITORY || '',
    branch: env.GITHUB_BRANCH || 'main', api: env.GITHUB_API || 'https://api.github.com',
  };
}

// ---- what can be edited ------------------------------------------------------------------------------------------

type Kind = 'line' | 'text' | 'email' | 'url' | 'list' | 'choice' | 'focus';
export interface Field { kind: Kind; max: number; label: string; items?: number; options?: string[] }
const F = (kind: Kind, max: number, label: string, extra: Partial<Field> = {}): Field => ({ kind, max, label, ...extra });

/** A member file's fields that the website edits; name, role, ID, Joined and Left follow in Stage 7 (MEM-1). */
export const MEMBER_FIELDS: Record<string, Field> = {
  from: F('line', 100, 'From'),
  about: F('text', 2000, 'About'),
  email: F('email', 254, 'Email'),
  website: F('url', 300, 'Website'),
  award: F('list', 300, 'Awards', { items: 20 }),
  alias: F('list', 80, 'Names in papers', { items: 6 }),
  showid: F('choice', 3, 'Show ID', { options: ['yes', 'no'] }),
  focus: F('focus', 20, 'Photo focus'),
  now: F('line', 200, 'Now'),
  thesis: F('line', 300, 'Thesis'),
};
/** Everyone edits these on their own profile (C3: not role, ID, Joined or end date). */
const OWN_FIELDS = ['from', 'about', 'email', 'website', 'award', 'alias', 'showid', 'focus'];
/** The Master and the Submaster edit these on any member's profile (D6). "Show ID" stays the person's own choice,
 *  unless the member has no website login to make it. */
const ADMIN_FIELDS = ['from', 'about', 'email', 'website', 'award', 'alias', 'focus', 'now', 'thesis'];

/** The PI page (content/pi.txt); only the Master edits it (C3, H2-4). */
export const PI_FIELDS: Record<string, Field> = {
  name: F('line', 120, 'Name'),
  short: F('line', 60, 'Short name'),
  title: F('line', 120, 'Title'),
  department: F('line', 200, 'Department'),
  email: F('email', 254, 'Email'),
  phone: F('line', 60, 'Phone'),
  office: F('line', 200, 'Office'),
  orcid: F('line', 60, 'ORCID'),
  bio: F('text', 5000, 'Bio'),
  interest: F('list', 200, 'Research interests', { items: 20 }),
  position: F('list', 400, 'Positions', { items: 30 }),
  education: F('list', 400, 'Education', { items: 20 }),
  award: F('list', 400, 'Awards', { items: 40 }),
  teaching: F('list', 300, 'Teaching', { items: 40 }),
  focus: F('focus', 20, 'Photo focus'),
};

export const LIMITS = { changes: 60, places: 20, photos: 10 };
const PI_FILE = 'content/pi.txt';
const PI_PHOTOS = ['content/pi.jpg', 'content/pi.jpeg', 'content/pi.png', 'content/pi.webp'];
const CARD = /^([a-z0-9]+(?:-[a-z0-9]+)*)-([0-9a-f]{5})$/;
const SHA = /^[0-9a-f]{40}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u2028\u2029]/;
const EMAIL = /^[^\s@<>()",;:\\[\]]{1,64}@[^\s@<>()",;:\\[\]]+\.[^\s@<>()",;:\\[\]]+$/;
const FOCUS = /^(top|center|centre|bottom|left|right|[0-9]{1,3}% [0-9]{1,3}%)$/;

/** A refusal with a plain sentence for the person (and a code for the page). */
class Refused extends Error {
  readonly status: number;
  readonly code: string;
  readonly extra: Record<string, unknown>;
  constructor(status: number, code: string, message: string, extra: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

const oneLine = (v: string) => v.replace(/\s+/g, ' ').trim();
/** A text field in the editor's form: paragraphs, each on one line, runs of spaces as one (the page shows them so). */
const textForm = (v: unknown) => tidyValue(v).split('\n\n').map(oneLine).join('\n\n');

/** A new value, checked and put in the writer's form; refuses anything a field cannot hold. */
export function cleanFieldValue(f: Field, v: unknown): string | string[] {
  const bad = (why: string) => { throw new Refused(400, 'bad_value', `${f.label}: ${why}`); };
  if (f.kind === 'list') {
    if (!Array.isArray(v)) bad('must be a list');
    const items = (v as unknown[]).map((x) => {
      if (typeof x !== 'string' || CONTROL.test(x)) bad('each line must be plain text');
      return oneLine(x as string);
    }).filter(Boolean);
    if (items.length > (f.items ?? 20)) bad(`at most ${f.items} lines`);
    for (const x of items) if (x.length > f.max) bad(`each line can have at most ${f.max} characters`);
    return items;
  }
  if (typeof v !== 'string' || CONTROL.test(v)) bad('must be plain text');
  const s = f.kind === 'text' ? textForm(v) : oneLine(v as string);
  if (s.length > f.max) bad(`at most ${f.max} characters`);
  if (!s) return '';
  if (f.kind === 'email' && !EMAIL.test(s)) bad('this is not an email address');
  if (f.kind === 'url') {
    let ok = false;
    try { const u = new URL(s); ok = /^https?:$/.test(u.protocol) && /^https?:\/\/[^\s<>"]+$/i.test(s); } catch { ok = false; }
    if (!ok) bad('this must be a web address starting with https://');
  }
  if (f.kind === 'choice' && !(f.options || []).includes(s.toLowerCase())) bad(`choose ${(f.options || []).join(' or ')}`);
  if (f.kind === 'focus' && !FOCUS.test(s.toLowerCase())) bad('use top, center, bottom, or two percentages like "50% 30%"');
  return f.kind === 'choice' || f.kind === 'focus' ? s.toLowerCase() : s;
}

/** What a field says now, in the editor's form. */
function currentValue(f: Field, rec: Map<string, string[]>, key: string): string | string[] {
  if (f.kind === 'list') return all(rec, key).map((x: string) => oneLine(tidyValue(x))).filter(Boolean);
  const v = tidyValue(get(rec, key));
  return f.kind === 'text' ? textForm(v) : f.kind === 'choice' || f.kind === 'focus' ? oneLine(v).toLowerCase() : oneLine(v);
}

/** The value an editor started from, in the same form (so that it compares equal when nothing changed). */
function startedFrom(f: Field, v: unknown): string | string[] {
  if (f.kind === 'list') {
    if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) throw new BadInput('was');
    return (v as string[]).map((x) => oneLine(x)).filter(Boolean);
  }
  if (typeof v !== 'string') throw new BadInput('was');
  const s = f.kind === 'text' ? textForm(v) : oneLine(v);
  return f.kind === 'choice' || f.kind === 'focus' ? s.toLowerCase() : s;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

// ---- the request's changes -----------------------------------------------------------------------------------------

type Target = { kind: 'me' } | { kind: 'card'; card: string } | { kind: 'pi' };
interface FieldChange { target: Target; field: string; was: unknown; value: unknown }
interface PhotoChange { target: Target; was: string | null; photo: { sha: string; sig: string } | null }

function targetOf(v: unknown): Target {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new BadInput('target');
  const t = v as Record<string, unknown>;
  const keys = Object.keys(t);
  if (keys.length === 1 && t.pi === true) return { kind: 'pi' };
  if (keys.length === 1 && t.member === 'me') return { kind: 'me' };
  if (keys.length === 1 && typeof t.member === 'string' && t.member.length <= 60 && CARD.test(t.member)) return { kind: 'card', card: t.member };
  throw new BadInput('target');
}
const targetKey = (t: Target) => (t.kind === 'card' ? `card:${t.card}` : t.kind);

function changesOf(v: unknown): { fields: FieldChange[]; photos: PhotoChange[] } {
  if (!Array.isArray(v) || !v.length) throw new BadInput('changes');
  if (v.length > LIMITS.changes) throw new Refused(400, 'too_many', `At most ${LIMITS.changes} changes can be published at once.`);
  const fields: FieldChange[] = [];
  const photos: PhotoChange[] = [];
  for (const c of v) {
    if (!c || typeof c !== 'object' || Array.isArray(c)) throw new BadInput('change');
    const o = c as Record<string, unknown>;
    if ('photo' in o) {
      const ch = pick<Record<string, unknown>>(o, {
        target: () => true,
        was: (x: unknown) => x === null || (typeof x === 'string' && SHA.test(x)),
        photo: (x: unknown) => x === null || (!!x && typeof x === 'object' && !Array.isArray(x)
          && Object.keys(x).length === 2 && typeof (x as { sha?: unknown }).sha === 'string' && SHA.test((x as { sha: string }).sha)
          && typeof (x as { sig?: unknown }).sig === 'string' && /^[0-9a-f]{64}$/.test((x as { sig: string }).sig)),
      });
      photos.push({ target: targetOf(ch.target), was: ch.was as string | null, photo: ch.photo as PhotoChange['photo'] });
    } else {
      const ch = pick<Record<string, unknown>>(o, {
        target: () => true, field: is.line(20), was: (x: unknown) => x !== undefined, value: (x: unknown) => x !== undefined,
      });
      fields.push({ target: targetOf(ch.target), field: ch.field as string, was: ch.was, value: ch.value });
    }
  }
  if (photos.length > LIMITS.photos) throw new Refused(400, 'too_many', `At most ${LIMITS.photos} photos can be published at once.`);
  const places = new Set([...fields, ...photos].map((c) => targetKey(c.target)));
  if (places.size > LIMITS.places) throw new Refused(400, 'too_many', `At most ${LIMITS.places} profiles can be changed at once.`);
  const seen = new Set<string>();
  for (const c of fields) {
    const k = `${targetKey(c.target)} ${c.field}`;
    if (seen.has(k)) throw new BadInput('a field is changed twice');
    seen.add(k);
  }
  for (const c of photos) {
    const k = `${targetKey(c.target)} photo`;
    if (seen.has(k)) throw new BadInput('a photo is changed twice');
    seen.add(k);
  }
  return { fields, photos };
}

// ---- who is asking ---------------------------------------------------------------------------------------------------

export interface Caller { user: string; email: string; role: 'master' | 'submaster' | 'phd'; member: string | null; name: string; linked: string[] }

// ---- the repository as it is now ---------------------------------------------------------------------------------------

interface Snapshot { head: string; tree: string; files: Map<string, TreeEntry> }

interface Place {
  key: string; // the target as the request named it
  kind: 'member' | 'pi';
  path: string;
  entry: TreeEntry;
  text: string;
  rec: Map<string, string[]>;
  name: string;
  own: boolean;
  linked: boolean;
  photo: { path: string; sha: string } | null; // the photo the website shows for this profile
  photoLine: boolean; // the file names its photo in a "Photo:" line
  sameNamePhotos: string[]; // photos that would pair with this file by name (replaced with it)
}

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const enc = new TextEncoder();

/** A path the build reads as a member file: members/.../name.txt, with no part starting with "." or "_". */
function memberText(path: string): boolean {
  const parts = path.split('/');
  return parts[0] === 'members' && parts.length >= 2 && parts.every((p) => p && !p.startsWith('.') && !p.startsWith('_'))
    && MEMBER_TEXT.test(parts[parts.length - 1]) && !/^readme/i.test(parts[parts.length - 1]);
}

async function cardKey(path: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-1', enc.encode(path)));
  return toHex(d).slice(0, 5);
}

/** The name the build gives a member file: its "Name:" line, or else the file's name. */
function memberName(rec: Map<string, string[]>, path: string): string {
  const name = get(rec, 'name');
  if (name) return oneLine(name);
  const base = path.split('/').pop()!.replace(/\.[^.]*$/, '');
  return oneLine(base.replace(/_+/g, ' '));
}

function repo(gh: GitHub) {
  const texts = new Map<string, string>();
  async function text(sha: string): Promise<string> {
    if (texts.has(sha)) return texts.get(sha)!;
    let t: string;
    try {
      t = decoder.decode(await gh.blob(sha));
    } catch (e) {
      if (e instanceof GitHubError) throw e;
      throw new Refused(409, 'not_text', 'This file is not plain text, so it cannot be changed from the website.');
    }
    texts.set(sha, t);
    return t;
  }

  async function snapshot(): Promise<Snapshot> {
    const head = await gh.head();
    const tree = await gh.treeOf(head);
    const files = new Map<string, TreeEntry>();
    for (const e of await gh.files(tree)) if (e.type === 'blob') files.set(e.path, e);
    return { head, tree, files };
  }

  /** Finds the file a target names, and what it says now. */
  async function place(snap: Snapshot, t: Target, caller: Caller, withPhoto: boolean): Promise<Place> {
    let path = '';
    if (t.kind === 'pi') path = PI_FILE;
    else if (t.kind === 'me') {
      if (!caller.member) throw new Refused(400, 'no_profile', 'Your login has no member profile. The PI page is edited on the PI page.');
      path = caller.member;
    } else {
      const [, slug, key] = t.card.match(CARD)!;
      const found: string[] = [];
      for (const p of snap.files.keys()) if (memberText(p) && (await cardKey(p)) === key) found.push(p);
      const named: string[] = [];
      for (const p of found) {
        const rec = parseRecords(await text(snap.files.get(p)!.sha), { known: MEMBER_KEYS })[0] || new Map();
        if (slugOf(memberName(rec, p)) === slug) named.push(p);
      }
      if (named.length !== 1) throw new Refused(409, 'changed', 'This profile was changed or renamed on GitHub in the meantime. Please reload the page and try again.');
      path = named[0];
    }
    const entry = snap.files.get(path);
    if (!entry) throw new Refused(409, 'changed', 'This profile\'s file is not on GitHub any more. Please reload the page.');
    if (t.kind !== 'pi' && !/\.txt$/.test(path)) throw new Refused(409, 'not_editable', 'This profile\'s file cannot be changed from the website; please change it on GitHub.');
    const text0 = await text(entry.sha);
    const known = t.kind === 'pi' ? PI_KEYS : MEMBER_KEYS;
    const records = parseRecords(text0, { known });
    const rec = records[0];
    if (!rec || records.length !== 1 || (rec.has('_text') && !rec.has('name'))) {
      throw new Refused(409, 'not_editable', 'This file is not written as "Key: value" lines, so it cannot be changed from the website.');
    }
    const kind = t.kind === 'pi' ? 'pi' : 'member';
    const name = kind === 'pi' ? 'the PI page' : memberName(rec, path);
    const photoLine = !!get(rec, 'photo');
    let photo: Place['photo'] = null;
    let sameNamePhotos: string[] = [];
    if (kind === 'pi') {
      const p = PI_PHOTOS.find((x) => snap.files.has(x));
      if (p) photo = { path: p, sha: snap.files.get(p)!.sha };
      sameNamePhotos = PI_PHOTOS.filter((x) => snap.files.has(x));
    } else if (withPhoto) {
      const folder = path.slice(0, path.lastIndexOf('/') + 1);
      const names = [...snap.files.keys()].filter((p) => p.startsWith(folder) && !p.slice(folder.length).includes('/'))
        .map((p) => p.slice(folder.length));
      // only the rule's second step reads other files; read them first, all at once
      const contents = new Map<string, string>();
      await Promise.all(names.filter((n) => MEMBER_TEXT.test(n)).map(async (n) => {
        try { contents.set(n, await text(snap.files.get(folder + n)!.sha)); } catch { contents.set(n, ''); }
      }));
      const mine = path.slice(folder.length);
      const pair = pairMemberFiles(names, (n: string) => contents.get(n) || '').find(([tx]: [string | null]) => tx === mine);
      if (pair && pair[1]) photo = { path: folder + pair[1], sha: snap.files.get(folder + pair[1])!.sha };
      const keyOf = (f: string) => f.replace(/\.[^.]*$/, '').toLowerCase().replace(/[^a-z0-9]/g, '');
      sameNamePhotos = names.filter((n) => IMAGE_FILE.test(n) && keyOf(n) === keyOf(mine) && !n.startsWith('.') && !n.startsWith('_'))
        .map((n) => folder + n);
    }
    return {
      key: targetKey(t), kind, path, entry, text: text0, rec, name, own: kind === 'member' && path === caller.member,
      linked: kind === 'member' && caller.linked.includes(path), photo, photoLine, sameNamePhotos,
    };
  }

  return { snapshot, place };
}

/** The fields this caller may change on this profile (empty: none). */
export function editable(caller: Caller, p: { kind: 'member' | 'pi'; own: boolean; linked: boolean }): string[] {
  if (p.kind === 'pi') return caller.role === 'master' ? Object.keys(PI_FIELDS) : [];
  const admin = caller.role === 'master' || caller.role === 'submaster';
  const out = new Set<string>();
  if (p.own) OWN_FIELDS.forEach((f) => out.add(f));
  if (admin) {
    ADMIN_FIELDS.forEach((f) => out.add(f));
    if (!p.linked) out.add('showid');
  }
  return Object.keys(MEMBER_FIELDS).filter((f) => out.has(f));
}
const fieldsOf = (p: { kind: 'member' | 'pi' }) => (p.kind === 'pi' ? PI_FIELDS : MEMBER_FIELDS);

/** The member files' new texts and photos, from the newest files: the tree entries to commit, or a refusal. */
async function prepare(r: ReturnType<typeof repo>, snap: Snapshot, caller: Caller,
                       ch: { fields: FieldChange[]; photos: PhotoChange[] }) {
  const byPlace = new Map<string, { target: Target; fields: FieldChange[]; photo?: PhotoChange }>();
  for (const c of ch.fields) {
    const k = targetKey(c.target);
    if (!byPlace.has(k)) byPlace.set(k, { target: c.target, fields: [] });
    byPlace.get(k)!.fields.push(c);
  }
  for (const c of ch.photos) {
    const k = targetKey(c.target);
    if (!byPlace.has(k)) byPlace.set(k, { target: c.target, fields: [] });
    byPlace.get(k)!.photo = c;
  }
  const entries: NewEntry[] = [];
  const touched = new Set<string>();
  const parts: { name: string; labels: string[] }[] = [];
  const conflicts: { profile: string; field: string }[] = [];
  const places: Place[] = [];
  for (const [, group] of byPlace) {
    const p = await r.place(snap, group.target, caller, !!group.photo);
    if (places.some((q) => q.path === p.path)) throw new BadInput('one profile is named in two ways');
    places.push(p);
    const allowed = editable(caller, p);
    if (!allowed.length) throw new Refused(403, 'not_allowed', `You cannot change ${p.kind === 'pi' ? 'the PI page' : `${p.name}'s profile`}.`);
    const defs = fieldsOf(p);
    const update: Record<string, string | string[] | null> = {};
    const labels: string[] = [];
    for (const c of group.fields) {
      if (!Object.hasOwn(defs, c.field)) throw new BadInput('unknown field');
      if (!allowed.includes(c.field)) throw new Refused(403, 'not_allowed', `You cannot change "${defs[c.field].label}" on ${p.kind === 'pi' ? 'the PI page' : `${p.name}'s profile`}.`);
      const f = defs[c.field];
      const was = startedFrom(f, c.was);
      const value = cleanFieldValue(f, c.value);
      const now = currentValue(f, p.rec, c.field);
      // already so (also a publish sent again after its answer was lost): nothing to do, and no clash
      if (same(now, value)) continue;
      if (!same(now, was)) { conflicts.push({ profile: p.name, field: f.label }); continue; }
      update[c.field] = Array.isArray(value) ? value : value === '' ? null : value;
      labels.push(f.label);
    }
    if (group.photo) {
      const c = group.photo;
      const now = p.photo ? p.photo.sha : null;
      if (now === (c.photo ? c.photo.sha : null)) { /* already so: nothing to do, and no clash */ }
      else if (now !== c.was) conflicts.push({ profile: p.name, field: 'Photo' });
      else if (p.photoLine) throw new Refused(409, 'photo_line', `${p.name}'s file names its photo in a "Photo:" line, so the photo can only be changed on GitHub.`);
      else if (!c.photo && p.kind === 'pi') throw new Refused(400, 'bad_value', 'The PI page always needs a photo; choose a new one instead.');
      else if (c.photo?.sha !== now) {
        const base = p.kind === 'pi' ? 'content/pi' : p.path.replace(/\.[^.]*$/, '');
        const next = c.photo ? `${base}.jpg` : null;
        for (const old of new Set([...(p.photo ? [p.photo.path] : []), ...p.sameNamePhotos])) {
          if (old !== next) { entries.push({ path: old, mode: '100644', type: 'blob', sha: null }); touched.add(old); }
        }
        if (next && c.photo) { entries.push({ path: next, mode: '100644', type: 'blob', sha: c.photo.sha }); touched.add(next); }
        labels.push('Photo');
      }
    }
    if (Object.keys(update).length) {
      let text: string;
      try {
        text = updateRecord(p.text, update, p.kind === 'pi' ? { known: PI_KEYS, labels: PI_LABELS } : { known: MEMBER_KEYS, labels: MEMBER_LABELS });
      } catch (e) {
        throw new Refused(400, 'bad_value', `This text cannot be written as it is: ${(e as Error).message.replace(/; nothing was written$/, '')}.`);
      }
      if (text !== p.text) { entries.push({ path: p.path, mode: '100644', type: 'blob', content: text }); touched.add(p.path); }
    }
    if (labels.length) parts.push({ name: p.name, labels });
  }
  return { entries, paths: [...touched].sort(), parts, conflicts };
}

const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 3).trimEnd()}...`);
const plainName = (s: string) => clip(oneLine(s.replace(CONTROL, ' ')), 80) || 'Someone';

/** "Dr. Siva updated Sharan B (About, Photo) and 1 more": the job's summary and the commit's title (PUB-2). */
export function summaryOf(actor: string, parts: { name: string; labels: string[] }[]): string {
  const first = parts[0];
  const more = parts.length > 1 ? ` and ${parts.length - 1} more` : '';
  return clip(`${plainName(actor)} updated ${plainName(first.name)} (${first.labels.join(', ')})${more}`, 200);
}

/** The commit message: the title, one line per profile, and the person as co-author (PUB-5). */
export function commitMessage(actor: string, parts: { name: string; labels: string[] }[]): string {
  const lines = parts.map((p) => `- ${plainName(p.name)}: ${p.labels.join(', ')}`);
  return `Website: ${summaryOf(actor, parts)}\n\n${lines.join('\n')}\n\nCo-authored-by: ${plainName(actor)} <website-login@vsr-lab.invalid>\n`;
}

// ---- the server functions ---------------------------------------------------------------------------------------------

export function publish(env: PublishEnv, deps: Deps = {}) {
  const c = context(env, deps);
  const ghSettings = gitHubSettings(env);
  const ghMissing = missingGitHubSettings(ghSettings);
  const now = () => (deps.now ? deps.now() : Date.now());

  // the log names the settings that are missing or malformed (never a value), so the owner knows which to type again
  const notSetUp = (rid: string) => {
    c.log(`publish ${rid} not set up: ${ghMissing.join(', ')}`);
    return errorAnswer(503, 'not_set_up', 'Publishing is not set up yet.', rid);
  };
  const refused = (e: Refused, rid: string) => errorAnswer(e.status, e.code, e.message, rid, e.extra);
  const photoSig = async (user: string, sha: string) => toHex(await hmacSha256(env.CODE_PEPPER as string, `photo:${user}:${sha}`));

  /** The signed-in person, if their login is active and passed the email check. */
  async function caller(request: Request, rid: string): Promise<Caller | Response> {
    const { claims } = await c.user(request);
    const r = await c.rpc('srv_publisher', { p_user: claims.sub, p_session: claims.session_id });
    if (r.ok !== true) return errorAnswer(403, 'code_needed', 'Please confirm the email code first.', rid);
    return {
      user: claims.sub, email: claims.email, role: r.role as Caller['role'], member: (r.member as string) ?? null,
      name: String(r.name ?? ''), linked: Array.isArray(r.linked) ? (r.linked as string[]) : [],
    };
  }

  /** Runs one action, turning refusals and GitHub trouble into plain answers. */
  const guarded = (run: (body: Record<string, unknown>, request: Request, rid: string) => Promise<Response>) =>
    async (body: Record<string, unknown>, request: Request, rid: string) => {
      try {
        return await run(body, request, rid);
      } catch (e) {
        if (e instanceof Refused) return refused(e, rid);
        if (e instanceof BadPhoto) return errorAnswer(400, 'bad_photo', `This photo cannot be used: ${e.message}.`, rid);
        if (e instanceof GitHubError) {
          c.log(`publish ${rid} github: ${e.message}`);
          return errorAnswer(502, 'github', 'GitHub could not be reached just now. Nothing was changed. Please try again in a few minutes.', rid);
        }
        throw e;
      }
    };

  return serve(env, deps, 'publish', {
    // what a profile says now, for the editor (only the fields this person may change)
    read: guarded(async (body, request, rid) => {
      const b = pick<Record<string, unknown>>(body, { action: is.line(20), target: () => true });
      const who = await caller(request, rid);
      if (who instanceof Response) return who;
      if (ghMissing.length) return notSetUp(rid);
      const r = repo(gitHub(ghSettings, c.fetchFn, now));
      const p = await r.place(await r.snapshot(), targetOf(b.target), who, true);
      const fields = editable(who, p);
      if (!fields.length) throw new Refused(403, 'not_allowed', `You cannot change ${p.kind === 'pi' ? 'the PI page' : `${p.name}'s profile`}.`);
      const defs = fieldsOf(p);
      return jsonAnswer({
        name: p.name,
        values: Object.fromEntries(fields.map((f) => [f, currentValue(defs[f], p.rec, f)])),
        fields: fields.map((f) => ({ key: f, ...defs[f] })),
        photo: p.photo ? p.photo.sha : null,
        photoEditable: !p.photoLine,
      });
    }),

    // one photo: checked, cleaned and stored at GitHub; the publish takes it by its id and signature
    photo: guarded(async (body, request, rid) => {
      const b = pick<Record<string, unknown>>(body, {
        action: is.line(20),
        data: (v: unknown) => typeof v === 'string' && v.length <= Math.ceil(MAX_PHOTO_BYTES / 3) * 4 + 4 && /^[A-Za-z0-9+/]+={0,2}$/.test(v),
      });
      const who = await caller(request, rid);
      if (who instanceof Response) return who;
      if (ghMissing.length) return notSetUp(rid);
      const limit = await c.rpc('srv_photo_upload', { p_user: who.user });
      if (limit.ok !== true) {
        if (limit.reason !== 'limit') return errorAnswer(403, 'not_allowed', 'This login can no longer change the website.', rid);
        return errorAnswer(429, 'wait', 'Too many photos in one hour. Please wait a little, then try again.', rid, { wait: limit.wait });
      }
      const raw = fromB64url((b.data as string).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
      const photo = cleanJpeg(raw);
      const sha = await gitHub(ghSettings, c.fetchFn, now).newBlob(photo.bytes);
      return jsonAnswer({ photo: { sha, sig: await photoSig(who.user, sha) }, width: photo.width, height: photo.height, bytes: photo.bytes.length });
    }),

    // the tray's "Publish changes": one commit with every change (PUB-2)
    publish: guarded(async (body, request, rid) => {
      const b = pick<Record<string, unknown>>(body, { action: is.line(20), changes: () => true });
      const ch = changesOf(b.changes);
      const who = await caller(request, rid);
      if (who instanceof Response) return who;
      if (ghMissing.length) return notSetUp(rid);
      for (const p of ch.photos) {
        if (p.photo && !sameBytes(fromHex(await photoSig(who.user, p.photo.sha)), fromHex(p.photo.sig))) throw new BadInput('photo signature');
      }
      const gh = gitHub(ghSettings, c.fetchFn, now);
      const r = repo(gh);
      let snap = await r.snapshot();
      let plan = await prepare(r, snap, who, ch);
      if (plan.conflicts.length) {
        return errorAnswer(409, 'changed', 'Someone changed this on GitHub in the meantime, so your change was not published. Please reload the page and make it again.', rid, { conflicts: plan.conflicts });
      }
      if (!plan.entries.length) return jsonAnswer({ status: 'unchanged' });
      const summary = summaryOf(who.name, plan.parts);
      const start = await c.rpc('srv_publish_start', { p_user: who.user, p_summary: summary, p_paths: plan.paths.slice(0, 60) });
      if (start.ok !== true) {
        if (start.reason !== 'limit') return errorAnswer(403, 'not_allowed', 'This login can no longer change the website.', rid);
        return errorAnswer(429, 'wait', 'You have published 30 times in the last hour. Please wait a little, then try again.', rid, { wait: start.wait });
      }
      const job = String(start.id);
      const fail = async (why: string, message: string, status: number, extra: Record<string, unknown> = {}) => {
        await c.rpc('srv_publish_done', { p_job: job, p_ok: false, p_commit: null, p_error: why });
        try {
          await c.send(publishFailedMail(env, who.email, summary));
        } catch (e) {
          c.log(`publish ${rid} failure email failed: ${(e as Error).message}`);
        }
        return errorAnswer(status, why, message, rid, { job, ...extra });
      };
      try {
        for (let attempt = 0; attempt < 4; attempt++) {
          if (attempt > 0) {
            snap = await r.snapshot();
            plan = await prepare(r, snap, who, ch);
            if (plan.conflicts.length) {
              return await fail('changed', 'Someone changed this on GitHub in the meantime, so your change was not published. Please reload the page and make it again.', 409, { conflicts: plan.conflicts });
            }
            if (!plan.entries.length) {
              // the newest files already say what was asked: nothing to commit, the newest commit carries it
              await c.rpc('srv_publish_done', { p_job: job, p_ok: true, p_commit: snap.head, p_error: null });
              return jsonAnswer({ job, status: 'building', commit: snap.head });
            }
          }
          const tree = await gh.newTree(snap.tree, plan.entries);
          const commit = await gh.newCommit(commitMessage(who.name, plan.parts), tree, snap.head);
          const moved = await gh.moveBranch(commit);
          if (moved === 'ok') {
            await c.rpc('srv_publish_done', { p_job: job, p_ok: true, p_commit: commit, p_error: null });
            c.log(`publish ${rid} committed ${commit.slice(0, 7)} (${plan.entries.length} files)`);
            return jsonAnswer({ job, status: 'building', commit });
          }
          if (moved === 'refused') {
            return await fail('refused', 'GitHub did not accept the change (a rule on the main branch). Nothing was changed; the website\'s owner has to allow the website\'s GitHub App.', 502);
          }
          c.log(`publish ${rid} main moved, starting again (${attempt + 1})`);
        }
        return await fail('busy', 'The website is being changed by others right now, so your change was not published. Please try again in a minute.', 503);
      } catch (e) {
        if (e instanceof Refused) return await fail(e.code, e.message, e.status, e.extra);
        if (e instanceof GitHubError) {
          c.log(`publish ${rid} github: ${e.message}`);
          return await fail('github', 'GitHub could not be reached just now. Nothing was changed. Please try again in a few minutes.', 502);
        }
        c.log(`publish ${rid} failed: ${(e as Error).message}`);
        return await fail('failed', 'Something went wrong. Nothing was changed. Please try again.', 500);
      }
    }),
  }, 2_200_000);
}

/** publish-status: where a publish job stands; "live" once the website that answered carries its commit (PUB-3). */
export function publishStatus(env: PublishEnv, deps: Deps = {}) {
  const c = context(env, deps);
  const ghSettings = gitHubSettings(env);
  const ghMissing = missingGitHubSettings(ghSettings);
  const now = () => (deps.now ? deps.now() : Date.now());
  return serve(env, deps, 'publish-status', {
    async status(body, request, rid) {
      const b = pick<Record<string, unknown>>(body, {
        action: is.line(20),
        id: (v: unknown) => typeof v === 'string' && UUID.test(v),
        build: is.optional((v: unknown) => typeof v === 'string' && SHA.test(v)),
      });
      const { claims } = await c.user(request);
      const r = await c.rpc('srv_publish_job', { p_user: claims.sub, p_session: claims.session_id, p_job: b.id });
      if (r.ok !== true) {
        return r.reason === 'not_verified'
          ? errorAnswer(403, 'code_needed', 'Please confirm the email code first.', rid)
          : errorAnswer(404, 'not_found', 'There is no such publish.', rid);
      }
      const job = r.job as Record<string, unknown>;
      if (job.status === 'building' && typeof job.commit === 'string' && b.build && !ghMissing.length) {
        try {
          const live = b.build === job.commit || (await gitHub(ghSettings, c.fetchFn, now).contains(job.commit, b.build as string));
          if (live) {
            await c.rpc('srv_publish_live', { p_job: b.id });
            job.status = 'live';
          }
        } catch (e) {
          c.log(`publish-status ${rid} github: ${(e as Error).message}`);
        }
      }
      return jsonAnswer({ job });
    },
  });
}
