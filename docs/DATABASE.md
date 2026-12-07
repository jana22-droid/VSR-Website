# Database: what it stores, who may see what, and how it is tested

Stage 3 of the build (build context C3, C5, C6, D11), with the sign-in part added in Stage 4 (section 3, "Signing
in"; docs/SIGN-IN.md). Last updated: 5 December 2026.

## 1. What this is, in plain words

* **The database is for the back office**, which arrives in later stages: logins, the status dots, application
  forms, meeting requests and the record of website edits. The public pages do not use it, and the member pages
  stay in Git as text files.
* **Nothing runs online yet.** In Stage 3 the database exists only on a test computer: on the test machine of
  every pull request, and on a developer's own computer if they want it (section 5). The real one (Supabase,
  Mumbai) is set up later, on the owner's account.
* **Deny by default.** A visitor reaches no table at all, only two functions that give out what the website
  shows anyway (the status dots and the open application forms). A signed-in member who has not yet passed the
  email check sees nothing. Every other permission is written down in the migrations and checked by a test.
* **Nobody can rewrite history.** The record of who changed what (the audit log) accepts new entries only. No
  role can change or remove one, not even the Master or the server's own functions.

## 2. Where everything is

```text
supabase/config.toml                 local settings (sign-ups off, 15-minute tokens, no GraphQL, Realtime or Storage)
supabase/migrations/*_foundation.sql            profiles, roles, sign-in tables, helpers, settings, audit log
supabase/migrations/*_tables_and_policies.sql   the back-office tables, their access rules, the public functions
supabase/migrations/*_sign_in.sql               signing in: attempt limits, email codes, trusted browsers (Stage 4)
supabase/functions/                  the server functions second-factor and account (Stage 4, docs/SIGN-IN.md)
supabase/seed.sql                    four test logins, for the local database only (section 6)
supabase/tests/database/*.test.sql   310 checks: every table and function, for every role (section 7)
scripts/check-db-api.mjs             22 checks from the outside, through the Data API, as a visitor would
tools/supabase/                      the Supabase command-line tool, pinned to one version (3.2.0)
```

## 3. The tables

Two schemas (DB-1). `public` holds what the Data API may reach, and every table there has row level security
switched on and forced. `private` is never reachable through the API at all.

| Table | Holds | Visitor | PhD | Submaster | Master |
|---|---|---|---|---|---|
| `public.profiles` | one row per login: role, member file, name, initials, active | none | own row | all rows | all rows |
| `public.presence` | the status switch ("in"/"out", shown on the website or not) | none (dots through `public_presence()`) | own row, switch own | own row, switch own | own row, switch own |
| `public.application_forms` | the three application forms | none (open forms through `open_form()`) | none | none | read and write |
| `public.applications` | applications; the answers encrypted (DB-5) | none | none | none | list (name, kind, dates); the answers only through a server function |
| `public.availability_blocks` | the Master's open and blocked times | none | none | none | read and write |
| `public.appointments` | meeting requests | none | none | none | read (never the private link's fingerprint) |
| `public.publish_jobs` | website edits on their way to the live site | none | own | all | all |
| `private.verified_sessions` | sessions that passed the email check | none | none | none | none |
| `private.trusted_devices`, `private.second_factor_codes`, `private.sign_in_events` | the second step of signing in | none | none | none | none |
| `private.settings` | maintenance switch, booking rules (H2-9), retention (C12) | none | none | none | none |
| `private.audit_log` | who changed what | none | none | none | none (the weekly summary reads it on the server) |

"None" means the database refuses, whatever the request. The `private` tables are used only by the server
functions of the later stages. All other changes (profiles, roles, applications, appointments, publishing) also
go through those functions, which check the role, the email check and the input (DB-3). The only direct writes
are a member's own status switch and the Master's forms and availability.

Rules the database itself enforces, whatever the server code does:

* exactly one Master, at most one Submaster; the Master's login cannot be ended; ending the Submaster's login
  takes the Submaster role away with it (ROLE-1, ROLE-3);
* a member file is always a plain file in `members/<year>/` (never a path elsewhere), names have no hidden control
  characters, and lengths are limited;
* a waiting application is always stored encrypted, with a fresh 12-byte IV and its key version; once mailed,
  the answers are gone (APP-5);
* two meetings can never be booked into the same slot;
* the time of a status switch is recorded by the database, so nobody can fake "in since";
* a status not switched since the last 19:00 India time counts as "out" (PRES-4, H2-8), worked out when read.

### The helpers behind every rule (DB-2)

| Helper | Answers |
|---|---|
| `private.session_ok()` | is this a session that passed the email check, not yet expired, whose sign-in still exists (signing out, "sign out everywhere" or removing the login ends it at once, even though its 15-minute token still looks valid), of an active login? Every public table has a **restrictive** rule that calls it, so a failed check overrides everything else |
| `private.my_role()` | the role of the signed-in login, if it is active |
| `private.is_master()`, `private.is_admin()` | Master; Master or Submaster |

They run with the rights of the database owner (`security definer`) and an empty search path, so nobody can trick
them with look-alike tables. The rules call them as `(select private.fn())`, so each runs once per request.

### Signing in (Stage 4)

| What | Who may use it | Does |
|---|---|---|
| `srv_attempt_begin`, `srv_attempt_failed`, `srv_attempt_done`, `srv_attempt_refused` | the server functions only (secret key) | count sign-in attempts per address and per network address (both stored only as keyed hashes); 5 failures in 15 minutes pause a login for 15 minutes |
| `srv_after_password` | same | decides whether this sign-in needs the email code: a new browser, a browser whose trust ended (00:00 India time at the start of the 4th day), or the 6th sign-in of the day |
| `srv_code_store`, `srv_code_take`, `srv_code_accept` | same | keeps only a keyed hash of the code; 10 minutes, 5 tries, at most 3 codes in 15 minutes; a right code marks the session as checked and trusts the browser |
| `srv_sign_out_everywhere` | same | ends the email check of every session and the trust of every browser of a login (only from a checked session) |
| `me()`, `dashboard()`, `forget_browser()` | the signed-in person, with their own token, through the gatekeeper | where this session stands (before the email check it tells nothing about the account); my trusted browsers; forget one of them. `dashboard()` and `forget_browser()` first require a checked session (`session_ok()`) |
| a trigger on password changes | the database itself | changing or resetting a password ends the trust of every browser of that login, whichever way it was changed |

The tables behind them (`private.trusted_devices`, `private.second_factor_codes`, `private.sign_in_events`,
`private.verified_sessions`, `private.sign_in_guard`) are in the `private` schema: no role can reach them through
the Data API.

### Status dots (Stage 5, docs/STATUS.md)

| What | Who may use it | Does |
|---|---|---|
| `set_presence(p_status, p_show)` | the signed-in person, with their own token, through the gatekeeper (`PATCH /api/presence`), only after the email check | switches their own status ("in"/"out") and/or "Show my status on the website"; the database records the time of a switch itself; changing only "show" keeps the time |
| `public_presence()` | anyone (the gatekeeper asks it as a visitor for `GET /api/public/presence`) | the statuses shown on the website: member file, Master or not, "in"/"out" and since when; nothing else |
| `me()`, `dashboard()` | as above | also give the person's own status (`presence`: status, since, show) |
| `private.presence_cut`, `private.presence_now` | the database itself | the last 19:00 India time, and a status as it reads now: "in" switched on before that time counts as "out" since 19:00 (PRES-4, H2-8) |

### Publishing from the website (Stage 6, docs/PUBLISHING.md)

| What | Who may use it | Does |
|---|---|---|
| `public.publish_jobs` (from Stage 3) | read only, after the email check: a PhD their own rows, the Master and the Submaster all; only the server functions write it | one row per "Publish changes": who, a one-line summary, the files, the state (`committing`, `building`, `live`, `failed`), the commit and, for a failure, a short reason word (`changed`, `refused`, `busy`, `github`, `failed`, `stopped`) |
| `srv_publisher(p_user, p_session)` | the server functions only (secret key) | who is publishing: role, member file, name; refused before the email check or for an ended login |
| `srv_publish_start`, `srv_publish_done`, `srv_publish_job`, `srv_publish_live` | same | start a job (at most 30 an hour per person; a job still "committing" after 10 minutes counts as failed), record its commit or failure (with an audit entry), read one job, mark it live |
| `srv_photo_upload(p_user)` | same | counts photos sent (at most 40 an hour per person; `private.photo_uploads`, older rows removed) |
| `recent_changes(p_before)` | the signed-in person, after the email check, through the gatekeeper (`GET /api/changes`) | Recent changes, 25 at a time, newest first: the Master and the Submaster see everyone's, a PhD only their own |
| `me()`, `dashboard()` | as above | also say whether a publish failed and has not been seen yet (`alerts.publish_failed`, the red dot); `dashboard()` gives the first 25 Recent changes and marks the failure as seen |

## 4. The audit log (DB-4)

* New entries go in only through `private.audit()`, which only the server functions may call. Someone signed in
  is always recorded as themselves; nobody can write an entry in someone else's name.
* Changing, removing or emptying entries is refused by a database trigger for every role, including the database
  owner and the server functions' role, and the rights to do it are taken away as well.
* **Entries older than two years are removed only by a reviewed migration** (C12). It must do exactly this, in
  one migration file, and nothing else (checked locally on 5 December 2026: the lock is back afterwards):

```sql
grant update, delete on private.audit_log to postgres;
alter table private.audit_log disable trigger audit_log_no_update_or_delete;
delete from private.audit_log where at < now() - interval '2 years';
alter table private.audit_log enable trigger audit_log_no_update_or_delete;
revoke update, delete on private.audit_log from postgres;
```

  This also shows the limit: the database owner can lift the lock. That is why migrations are only run by the
  owner, from the owner's computer, after review (DB-6: direct database connections only from the owner's IP
  while running migrations).

## 5. Running it on your own computer (optional)

Not needed for anything the owner does: the test machine of every pull request runs all of this by itself
(section 7). For a developer:

1. Install Docker Desktop (or Docker on Linux) and start it.
2. In the repository folder:

```bash
npm run db:tools
```

```bash
npm run db:start
```

```bash
npm run test:db
```

```bash
npm run db:stop
```

`db:start` starts PostgreSQL, the Data API, sign-in and the mail catcher, applies every migration and the test
logins. `db:reset` starts the database again from nothing. The keys `supabase start` prints are the same
public test keys for every local Supabase in the world, not secrets, but they are still kept out of the test
logs. Local settings that are secret (none yet) go in `supabase/.env.local`, which Git ignores.

While it runs, the local database can be reached from other computers on the same network, with the well-known
local passwords (that is how the Supabase tool sets it up). It holds only the made-up test logins, but stop it with
`npm run db:stop` when done, and do not run it on a public network (a café or a hotel).

If Docker cannot download from `public.ecr.aws` (some networks block it), the same images come from Docker Hub:

```bash
SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io npm run db:start
```

## 6. The test logins (local only)

`supabase/seed.sql` adds four logins with made-up addresses at `example.com`: a Master, a Submaster
(members/2022/Anshuman Bera.txt), and two PhDs (members/2025/Sharan B.txt, members/2026/Hibathu Rahma.txt).
They have no password, so nobody can sign in with them; they exist so the tests can act as each role.

**The seed is never sent to the real database.** `supabase db push` sends only the migrations unless it is told
`--include-seed`, which is never used for this project.

## 7. The checks

| Check | What it proves | Command |
|---|---|---|
| pgTAP tests (11 files, 332 checks) | for a visitor, a member without the email check, a PhD, the Submaster, the Master and an ended login: every table and function allows exactly what section 3 says and refuses everything else; the role rules; the audit log; the 19:00 switch-off and the status switch (Stage 5); signing in (limits, codes, the 3-day trust, the 6th sign-in, a password change ending the trust) | `npm run test:db` |
| Security and Performance Advisors (DB-7) | Supabase's own review finds no warning (a few notes remain, 3 on 5 December 2026: indexes that an empty database has not used yet) | same |
| Data API check (`scripts/check-db-api.mjs`, 23 checks) | from the outside, with the public key: no table answers, nobody can use the status switch without signing in, the `private` schema is not exposed, GraphQL is off, the public functions give out only the four allowed fields, and a request without the key gets no more than a visitor | same |

All three run on every pull request and branch push, in the **Database tests** job of `.github/workflows/ci.yml`.

**Are the tests strict enough?** On 5 December 2026 the rules were broken on purpose, one at a time, 24 times
(for example: a PhD reads every profile, the Submaster counts as the Master, an expired or ended login still
counts as verified, a signed-out session still counts, the audit log can be emptied, a second Master is allowed, a
status time can be faked, a member file can point outside `members/`). The tests failed every time, as they should.
Opening two things to visitors on purpose also made the Data API check fail.

**Checked from the outside as well (5 December 2026):**

* An outsider test signed in for real through Supabase Auth, with a real password and real tokens, and made 55
  attempts to break the rules over the Data API: reading before the email check, reading other people's rows,
  making itself Master, faking a status time, reaching the `private`, `auth` or `vault` schemas, a token changed by
  hand, an unsigned token, writing "role: master" into its own account details, after the email check expired and
  after the login was ended. All 55 were refused.
* An independent security review of the whole change found no serious or medium problem. Its one useful finding
  was fixed: before, a signed-out session kept working until its 15-minute token ran out; now `session_ok()` also
  requires the sign-in to exist, so signing out ends access at once (tested both ways).

## 8. Changing the database later

* Every change is a new file in `supabase/migrations/`
  (`tools/supabase/node_modules/.bin/supabase migration new <name>`). A migration that has run online is never
  edited.
* A new table in `public` needs, in the same migration: row level security enabled and forced, the restrictive
  `session_ok` rule, narrow rules for each role, explicit grants (nothing is granted by default), and tests for
  every role in `supabase/tests/database/`.
* A new function that decides by role and runs with the owner's rights (`security definer`) skips the tables'
  rules, so it must itself call `private.session_ok()` before `private.is_master()` or `private.is_admin()`
  (as `public.badges()` does). Those two helpers check the role only, not the email check.
* `npm run test:db` must pass with no Advisor warning before a pull request is merged.

## 9. The owner's decisions

* **A set-password link works for 1 hour** (owner's decision, 5 December 2026; `otp_expiry = 3600`). The build
  context said 24 hours (C10), but Supabase's Security Advisor warns about anything over 1 hour, and DB-7 says every
  warning is fixed. A member who misses the hour asks for a new link (ACC-4). This replaces "24 hours" in C10.
