# Security: rules, checklist and what to do if something goes wrong

Plain-English guide for the site's owner and anyone who looks after it later. It grows with each stage
of the build (build context, Parts C and F). Last updated: Stage 4, 5 December 2026.

## 1. Golden rules for secrets

A *secret* is any password, key or token. The rules:

1. **Never paste a secret into a chat** (not to Claude Code, not to a colleague), into an email, an issue,
   a pull request or any file in this repository.
2. When a secret is needed, Claude Code says **where** to type it: a Cloudflare, Supabase or GitHub settings page,
   or a `wrangler secret put` / `supabase secrets set` prompt on the owner's own computer. The owner types it
   there in person.
3. Secrets on a computer live only in `.dev.vars` or `supabase/.env.local`. Both are listed in `.gitignore`,
   so git never uploads them.
4. Recovery codes for every account are kept **offline** (printed, or in a password manager), never in the
   repository.
5. If a secret was ever pasted somewhere it should not be, treat it as leaked (section 6).

## 2. What protects the site today (Stage 6)

The site is still a static site with no forms, and nobody can sign in online yet. Signing in is built and tested
since Stage 4 (docs/SIGN-IN.md), the status dots since Stage 5 (docs/STATUS.md), and the database for the back
office since Stage 3 (docs/DATABASE.md), but all of them
run only on test machines until the owner makes the online accounts (docs/SIGN-IN.md, section 6). GitHub Pages
never gets signing in. GitHub Pages is still the real
address; since Stage 1 the same build is also served by Cloudflare at the test site
(`vsr-lab.vsrgroup.workers.dev`), and the protections marked "Cloudflare" only exist there (GitHub Pages cannot
send its own headers). The test site becomes the real site at the launch. What is in place:

| Protection | Where | Status |
|---|---|---|
| Every action in the workflows pinned to an exact version fingerprint | `.github/workflows/*.yml` | on |
| Each workflow job has only the rights it needs (the build can only read; only the publish job can publish) | `.github/workflows/deploy.yml` | on |
| **Checks** on every pull request and branch push, and weekly: unit tests, browser tests, `npm audit`, gitleaks | `.github/workflows/ci.yml` | on |
| Dependabot proposes tool updates monthly | `.github/dependabot.yml` | on |
| Secret scanning (GitHub looks for leaked keys) | repository settings | on (checked 3 Dec 2026) |
| Push protection (GitHub refuses a push that contains a key) | repository settings | on (checked 3 Dec 2026) |
| Dependabot security updates (automatic fix pull requests) | repository settings | **off: owner to switch on** (section 4) |
| Dependabot alerts | repository settings | **owner to check** (section 4) |
| Two-step sign-in on the owner's GitHub account | GitHub account settings | **owner to check** (section 4) |
| Safe HTML: text goes through `esc`, captions through `rich`, links through `safeUrl` | `scripts/lib/render.mjs` | on, covered by unit tests |
| `safeUrl` ignores hidden tabs, line breaks and control characters and backslashes (they cannot disguise a `javascript:` link) | `scripts/lib/render.mjs` | on since Stage 0 |
| The preview server never serves files outside `_site/` | `scripts/serve.mjs` | on since Stage 0 |
| One writer for the text files: it changes only the fields asked for and leaves every other character as it was; it refuses names it does not know, text that would start a new field or member, and hidden control characters; and it reads its result back, so a change that would not read back exactly as asked is refused and nothing is written | `supabase/functions/_shared/parse.mjs` (the build reads it through `scripts/lib/parse.mjs`; the website's server functions use this same file) | ready since Stage 2, covered by unit tests (and checked once against 300,000 made-up files); used by edits from the website since Stage 6 |
| Every page names the version of the code it was built from (`<meta name="build-commit">`: the public fingerprint of a commit in this public repository, nothing secret) | `scripts/build.mjs`, `scripts/lib/render.mjs` | on since Stage 2 |
| The test-only date setting (`SITE_TODAY`, to try a future day) is never set by the workflows; a wrongly written value stops the build instead of publishing a wrong site | `scripts/build.mjs` | on since Stage 2 |
| Security headers on every page and file (OWASP's list, section 7): HTTPS only for two years (HSTS), no type guessing, no framing by other sites, referrer kept to the site's name, 30 browser features switched off (camera, microphone, location, payment, USB, Bluetooth and more), windows, pages and files isolated from other sites, no address look-ups before a click | `_headers`, written by `scripts/lib/headers.mjs` at every build | Cloudflare, since Stage 1; OWASP's full list since 4 December 2026 |
| Content Security Policy: everything is blocked except the site's own scripts, styles, pictures and fonts, plus exactly the inline scripts and styles the build found (by their SHA-256 hash); no outside addresses, no `eval`, no plugins, no framing, forms only to the site itself (section 7); anything it blocks is reported to `/api/csp-report` (logged as the rule, the blocked site and the page, never a person's details) | same | Cloudflare, **switched on** since 4 December 2026 (report only before); report address from Stage 4 |
| Trusted Types: only the site's own code may turn text into page content, which stops DOM-based cross-site scripting (Chrome, Edge and browsers built on them; others ignore it) | the policy, and `src/js/app.js` | Cloudflare, since 4 December 2026 |
| Pages are checked with the server on every visit; files whose names carry a fingerprint (`app.8db7c0bb.js`) are kept for a year; signed-in pages (`/profile/`, later stages) are never stored | same | Cloudflare, since Stage 1 |
| Kept out of search engines (`X-Robots-Tag: noindex`): until the launch, every Cloudflare address, the lab's domain included; after it (`SITE_LIVE` = `on`), only the test site and the previews on workers.dev. A wrongly written `SITE_LIVE` stops the build | same | Cloudflare: workers.dev since Stage 1, every address since 7 December 2026 |
| The gatekeeper (Worker) runs only for `/api/` addresses; it answers only its fixed list of sign-in addresses, the two status addresses, the five publishing addresses and the policy-report address (everything else "not found"; nothing is passed through to the database), never lets a browser store an answer, and sends the same security headers with a policy that allows nothing | `worker/src/index.ts`, `worker/src/auth.ts`, `worker/src/presence.ts`, `worker/src/publish.ts` | Cloudflare, since Stage 1; sign-in addresses from Stage 4 (docs/SIGN-IN.md); status addresses from Stage 5 (docs/STATUS.md); publishing addresses from Stage 6 (docs/PUBLISHING.md) |
| Status dots: only the signed-in member can switch their own status, and only after the email check; the database records the time of a switch; visitors get only "in/out since" with a 5-letter key per member (no name, email or id), under 2 kB, kept 30 seconds by the gatekeeper and Cloudflare's cache (so a flood of visitors cannot flood the database; the per-address limit counts only database reads); the address takes nothing added to it, so the cache cannot be bypassed; any problem shows no dots | database, `worker/src/presence.ts`, `worker/src/auth.ts` | ready since Stage 5; tested on every pull request (pgTAP, unit tests, Data API check, `tests/sign-in/status.spec.js`, header check) |
| Editing from the website (docs/PUBLISHING.md): each role changes only its own fields (a PhD their own profile, the Master and the Submaster every member, only the Master the PI page), only after the email check; the browser names a profile ("me", a card id, "the PI page"), never a file; a change made on GitHub in the meantime is never overwritten; at most 30 publishes and 40 photos an hour per person | `supabase/functions/_shared/publish.ts`, the database, `worker/src/publish.ts` | ready since Stage 6; tested on every pull request (function tests, pgTAP, unit tests, `tests/sign-in/publish.spec.js` against a pretend GitHub) |
| The website's GitHub App: may change the files of this one repository and nothing else (no workflows, no settings, no other repositories); its key lives only in Supabase's secrets; each token it asks GitHub for is limited again to this repository's files; the browser never sees a token; commits name the person with an address that cannot receive email, so no one's real address enters the public history | GitHub App settings (owner, docs/PUBLISHING.md, section 5), `supabase/functions/_shared/github.ts` | code ready since Stage 6; **the App is made by the owner** before publishing is switched on |
| Photos sent from the website: only a JPEG, at most 1.5 MB and 2000 pixels, rebuilt without camera data (place, camera, date) and signed for the person who sent it | browser (`src/js/account-edit.js`), `supabase/functions/_shared/jpeg.ts` | ready since Stage 6 |
| The offline helper never stores or answers `/api/` addresses from a copy | `src/sw.js` | on since Stage 1 |
| Pages the offline helper builds while offline keep the security headers of the stored copy | `src/sw.js` | on since 4 December 2026 |
| The connection: TLS 1.3 with post-quantum key exchange, a trusted certificate, forward secrecy, no known weakness, HSTS (SSL Labs, 4 December 2026) | Cloudflare | on. On workers.dev Cloudflare also still accepts TLS 1.0 and 1.1, which no account can change (SSL Labs grade B); on the lab's domain the owner switched them off in December 2026 (A+; docs/CLOUDFLARE.md, section 7), and the domain check fails if they come back |
| The lab's domain (section 8): DNSSEC, HTTPS only, TLS 1.2 or newer; the website on the address without www, www and http:// moving there for good; checked after every publish once `SITE_ADDRESS` is set (`scripts/check-domain.mjs`) | Cloudflare dashboard (never `wrangler.jsonc`, so publishing cannot change it) | DNS, DNSSEC and TLS done by the owner, December 2026; the address without www and the www rule: docs/CLOUDFLARE.md, section 8 |
| Email from `mail.<domain>` only, signed (DKIM) and with DMARC `p=quarantine`; the domain itself may send no email at all (SPF `-all`, DMARC `p=reject`) | Cloudflare DNS, Resend | DNS records in place and verified (December 2026); no email is sent until docs/SIGN-IN.md, step E |
| The Cloudflare deploy key can only publish Workers (no DNS, no billing, no other settings), lives only in the GitHub `production` environment, and is never shown in logs | GitHub → Settings → Environments | on since 4 December 2026 (expires 4 December 2027, section 5) |
| Pull requests from other people's copies of the repository (forks) never get the deploy key | `.github/workflows/cloudflare-preview.yml` | on since Stage 1 |
| The repository is public: anyone can read the code and its whole history (checked 4 December 2026: no keys or passwords in it, and no location or camera data in any photo, past or present) | GitHub → Settings | **public until the owner decides, at the launch** (docs/CLOUDFLARE.md, section 1) |
| Database, deny by default: a visitor reaches no table, only the two functions that give out what the website shows anyway (status dots, open forms); every grant is written in a migration; GraphQL off; the `private` schema (sign-in tables, settings, audit log) never reachable through the API | `supabase/migrations/` | ready since Stage 3, tested on every pull request; online when the Supabase project is made |
| Database: a signed-in member who has not passed the email check, or whose session expired, who signed out, or whose login ended, sees nothing, at once (restrictive `session_ok` rule on every table) | same | same |
| Database: each role sees only what it needs (PhD: own rows; Submaster: profiles and publish jobs; Master: also forms, applications list, availability, appointments); encrypted application answers and the appointment links' fingerprints cannot be read by any signed-in role | same | same |
| Database: exactly one Master, at most one Submaster; the Master's login cannot be ended; a member file can only be a plain file in `members/<year>/`; times of status switches are recorded by the database | same | same |
| Audit log: new entries only, through one function; no role can change, remove or empty it, not even the Master or the server; entries older than two years go only by a reviewed migration | same, and docs/DATABASE.md section 4 | same |
| The database test logins (four, at `example.com`, no password) exist only on test machines and are never sent online | `supabase/seed.sql` | since Stage 3 |
| Signing in exists only in the Cloudflare copy built with `SIGN_IN=on`; GitHub Pages and the Cloudflare copy without it have no "Log in", no sign-in code and no bot check in their policy | `scripts/build.mjs`, `scripts/lib/headers.mjs` | ready since Stage 4; online after the owner's setup (docs/SIGN-IN.md, section 6) |
| The browser never holds a Supabase token: the gatekeeper keeps them in one sealed cookie (`__Host-vsr_s`: AES-GCM with `SESSION_KEY`, HttpOnly, Secure, SameSite=Strict), plus a random browser id (`__Host-vsr_d`) whose hash alone is stored | `worker/src/session.ts`, `worker/src/auth.ts` | same; tested on every pull request (unit tests, `tests/sign-in/gatekeeper.spec.js`) |
| Forged requests from other sites are refused, even with the cookies (the page's origin, Fetch Metadata and an `X-VSR` header must all agree) | `worker/src/auth.ts` | same |
| The email check (second factor): a 6-digit code on a new browser, again on the 4th day (00:00 India time), and on the 6th sign-in of a day; 10 minutes, 5 tries, at most 3 codes in 15 minutes, stored only as a keyed hash (`CODE_PEPPER`) | database, `supabase/functions/second-factor` | same, and pgTAP; the day-4 and 6th-sign-in cases in a real browser with a simulated clock |
| Limits: 10 sign-in requests a minute per network address (Cloudflare); 5 failed attempts pause a login for 15 minutes and tell its holder by email; the same answer for a wrong password, an unknown address and an ended login | gatekeeper (`wrangler.jsonc`), database | same |
| Bot check (Cloudflare Turnstile) on every password and "Forgot password?" request, checked by Supabase; if Cloudflare cannot be reached, signing in is refused until it can (never let through unchecked), and this does not count as a wrong password | Supabase Auth (captcha), `src/js/account-ui.js` | same (the CI job uses Cloudflare's test keys) |
| Changing the password needs the current one and a session that has passed the email code (the password alone is not enough), signs out every other browser, asks this one for a code and sends a "password was changed" email; step-up (the password again, also only after the email code) for 10 minutes before sensitive actions; "Sign out everywhere" | gatekeeper, `supabase/functions/account` | same |
| Passwords: 12 characters or more, letters and digits, not a well-known one; set-password and reset links last 1 hour, work once, and carry their key after `#` (never in a server log) | Supabase Auth, the password pages | same |
| The policy on the copy with signing in allows exactly one outside address, Cloudflare's bot check (`challenges.cloudflare.com`), and nothing else; the sign-in code loads only when someone presses "Log in" | `scripts/lib/headers.mjs`, `src/js/app.js` | same; the header check fails if the policy allows anything more |
| Visitors who never sign in get at most 3 kB more JavaScript (today 2,511 B), no layout shift, and no extra request except one small status request on the four pages that show status dots (docs/STATUS.md) | `scripts/check-visitor-budget.mjs`, `tests/sign-in/pages.spec.js` | checked on every pull request |

## 3. Automatic checks (what a red cross means)

| Check | Runs | Fails when |
|---|---|---|
| Unit tests (`npm test`) | every pull request and branch push | the text reader or writer, the end dates (`Left:` and `content/tenure.txt`), the nightly rebuild time or the safe-HTML helpers misbehave |
| Browser tests (`npm run test:e2e`) | same | a page shows an error, breaks a layout rule, or a locked animation takes the wrong path |
| `npm audit --omit=dev --audit-level=high` | same, and every Monday | a library used to build the site has a known high or critical problem |
| gitleaks (whole history) | same, and every Monday | anything that looks like a password, key or token is found in any commit |
| Header check (`scripts/check-headers.mjs`: 137 checks on a local copy; on Cloudflare itself also compression, HTTP/3 and the TLS versions of the connection) | every pull request and branch push (against `npx wrangler dev` on the test machine); after every publish to the test site; on every preview | a page, file or `/api/` answer lacks a security header, has the wrong caching, the policy misses an inline script's hash, the policy is enforced too early, or the search-engine setting is wrong ("noindex" missing before the launch or on workers.dev, or present on the domain after the launch) |
| Domain check (`scripts/check-domain.mjs`: the moves from `http://` and `www`, then the header check on the domain; docs/CLOUDFLARE.md, section 8) | after every publish to the test site, once the repository variable `SITE_ADDRESS` is set | the address without www is not the site, www or `http://` does not move there for good keeping the rest of the address, a move goes elsewhere, or anything the header check finds there (including TLS 1.0 or 1.1 accepted) |
| Browser tests on the Cloudflare copy | every pull request and branch push | anything above, or anything the security policy would block (Chrome only notes such things quietly, so the tests listen for them) |
| Database tests (`npm run test:db`: 332 pgTAP checks for every role, the Security and Performance Advisors, 23 Data API checks; docs/DATABASE.md, section 7) | every pull request and branch push, on a database started on the test machine | any role can read or change more (or less) than docs/DATABASE.md says, a role rule or the audit log's lock is broken, the Advisors give a warning, or the Data API exposes a table, the `private` schema or GraphQL |
| Sign-in tests (`npm run test:sign-in`: a real browser on computer and phone, dark and light, against the local gatekeeper and database, with the real bot check in its test mode; docs/SIGN-IN.md, section 5) | every pull request and branch push | a code is not asked when it should be (new browser, day 4, the 6th sign-in) or is asked when it should not, a cookie, limit or forged-request rule is broken, a page has an accessibility error (axe), the keyboard gets lost, or anything moves when the avatar appears |
| Visitors' budget (`npm run check-budget`) | same | the copy with signing in gives visitors more than 3 kB of extra JavaScript, or a public page loads a sign-in file |

To run gitleaks on your own computer: download it from https://github.com/gitleaks/gitleaks/releases,
then, inside the repository folder, run `gitleaks git --redact .` (it prints "no leaks found" when all is well).
Stage 0 scan of all commits: **no leaks found**.

## 4. Owner's account checklist

Do each item once. Every new account gets two-step sign-in the moment it is created.

| Account | What to switch on | When | Done? |
|---|---|---|---|
| GitHub (owner) | Two-step sign-in (authenticator app or passkey); recovery codes stored offline | Stage 0 | |
| GitHub repository | Dependabot alerts; Dependabot security updates; secret scanning and push protection (already on) | Stage 0 | |
| Cloudflare | Two-step sign-in; deploy token limited to Workers scripts, saved as a GitHub Actions secret in the `production` environment | Stage 1 | |
| Supabase (`vsr-test`, then production) | Two-step sign-in (MFA); network restrictions | when the online project is made (Stage 3 needed no account) | |
| Domain registrar | Two-step sign-in; DNSSEC | Stage 4 | done (December 2026): the domain is at Cloudflare Registrar, so Cloudflare's two-step sign-in covers it; DNSSEC Active |
| Resend (email) | Two-step sign-in | Stage 4 | |
| The owners' email accounts | Two-step sign-in (a sign-in code is only as safe as the inbox) | Stage 4 | |

How to set up Cloudflare, step by step, is in [docs/CLOUDFLARE.md](CLOUDFLARE.md). The Stage 0 items, in short:
GitHub → profile picture → **Settings → Password and authentication → Enable two-factor authentication**, and
repository → **Settings → Advanced Security** (on some accounts "Code security") → **Dependabot alerts: Enable**,
**Dependabot security updates: Enable**.

## 5. Where every secret lives

Each row is filled in (with its expiry date, if it has one) when its stage creates it. Whoever creates a key writes
its expiry date in the "Expires" column at the same time. The sign-in secrets below are not made yet: they are made
at the online setup (docs/SIGN-IN.md, section 6), each typed only into the place named here.

| Secret | Lives only in | Used for | Created in | Expires |
|---|---|---|---|---|
| Cloudflare deploy token (`CLOUDFLARE_API_TOKEN`; permission: Account → Workers Scripts → Edit, nothing else) | GitHub Actions secret, `production` environment | publishing the test site and previews; looking up the test site's address for the speed check | Stage 1 | 4 December 2027 (made 4 December 2026, valid one year) |
| Cloudflare account ID (`CLOUDFLARE_ACCOUNT_ID`; not secret, kept next to the token) | same | telling Cloudflare which account to publish to | Stage 1 | never |
| Supabase secret key (`sb_secret_…`) | Supabase itself: it hands the key to its own server functions; nobody types it anywhere, and it is never in the gatekeeper or the browser | privileged database work in server functions | made by Supabase with the project | |
| Supabase publishable key (`sb_publishable_…`) | gatekeeper (Worker) secret `SUPABASE_PUBLISHABLE_KEY`; never in the browser | the gatekeeper talking to Supabase | online setup (Stage 4 code) | |
| `SESSION_KEY` (32 random bytes, base64) | Worker secret | sealing the sign-in cookie (a new key signs everyone out) | online setup (Stage 4 code) | |
| `GATEWAY_SECRET` (at least 32 random characters) | Worker secret and Edge Function secret (the same value) | proving a call came through the gatekeeper | online setup (Stage 4 code) | |
| `CODE_PEPPER` (at least 32 random characters) | Edge Function secret | hashing email codes and signing photos sent from the website (a new one makes codes already sent, and photos waiting in someone's tray, stop working) | online setup (Stage 4 code) | |
| `APP_ENC_KEY` | Edge Function secret | encrypting applications | the stage that adds the application form | |
| Resend API key | Edge Function secret `RESEND_API_KEY` and Supabase Auth SMTP setting (as the password) | sending email | online setup, after the domain (step D) | |
| Turnstile secret key (the site key, `TURNSTILE_SITE_KEY`, is public and is a GitHub Actions variable) | Supabase Auth captcha setting only | checking bot tokens | online setup (step B) | |
| GitHub App private key (the `.pem` file; with the not-secret `GITHUB_APP_ID`, `GITHUB_APP_INSTALLATION_ID`, `GITHUB_REPOSITORY` next to it) | Edge Function secret `GITHUB_APP_PRIVATE_KEY`; the downloaded file is deleted after it is typed in | commits made from the website (docs/PUBLISHING.md) | made by the owner at the online setup (Stage 6 code) | never by itself; a new one can be made on the App's page at any time, and the old one deleted there |
| `DAILY_SECRET` | GitHub Actions secret and Edge Function secret | starting the daily job | later stage | |

Apart from the Cloudflare key, the GitHub Actions workflows use only GitHub's own short-lived token
(`github.token`), which GitHub creates for each run and throws away afterwards.

## 6. If something goes wrong

**A password leaked** (GitHub or any account above)
1. Sign in and change the password at once.
2. Account settings → sign out all other sessions.
3. Check that two-step sign-in is still on and the recovery email/phone are yours.
4. GitHub: Settings → Security log; look for anything you did not do.

**A laptop or phone was lost**
1. From another device, change the GitHub password and sign out all sessions.
2. GitHub → Settings → SSH and GPG keys / Personal access tokens / Applications: remove anything that was on that device.
3. If the device held your authenticator app, sign in with a recovery code and set up two-step sign-in again.

**A key or token leaked** (for example, it was pasted into a chat or committed)
1. Make a new one where it was created and put the new one where section 5 says; then delete the old one.
   Deleting the commit is not enough: the old key must stop working.
2. If GitHub's push protection blocked a push, do not bypass it; remove the key from the commit instead.
3. Run gitleaks (section 3) to make sure no other copy remains.

**The site was defaced** (it shows something nobody approved)
1. GitHub → the repository → **Commits**: find the bad commit.
2. Open it → **Revert** (or ask Claude Code to revert it in a pull request), and merge.
3. The site rebuilds and publishes itself within a few minutes. Then change the password of whoever's account made
   the commit, and follow "A password leaked".
4. On Cloudflare the previous version can also be put back at once, before the rebuild: Cloudflare dashboard →
   **Workers & Pages** → **vsr-lab** → **Deployments** → the version before the bad one → **Rollback**.

**The Cloudflare key leaked** (for example, it was pasted into a chat, a file or a screenshot)
1. Cloudflare dashboard → profile icon (top right) → **My Profile** → **API Tokens** → the token
   "GitHub deploy (vsr-lab)" → **⋯** → **Roll** (makes a new key and stops the old one at once; **Delete** also works).
2. GitHub → the repository → **Settings** → **Environments** → **production** → `CLOUDFLARE_API_TOKEN` → **✏️ (edit)**
   → paste the new key → **Update secret**. Never paste it anywhere else.
3. Cloudflare → **Manage Account** → **Audit Log**: look for publishes you did not make. If there are any, publish
   `main` again: GitHub → **Actions** → **Build & deploy website** → **Run workflow**.

Checklists for a spam wave and for a website login that was taken over arrive with the stages that add forms
and logins.

## 7. The security headers and the policy (CSP)

Written by `scripts/lib/headers.mjs` at every build; the gatekeeper sends the same for `/api/` (its policy allows
nothing at all). Checked on 4 December 2026 against OWASP's Secure Headers Project (its list of headers to add,
updated 23 November 2026, and its HTTP Headers Cheat Sheet) and Mozilla's HTTP Observatory scoring. The header check
(`scripts/check-headers.mjs`) confirms every value on each Cloudflare copy, on every pull request and after every
publish.

| Header | Value | What it does |
|---|---|---|
| `Content-Security-Policy` | below | the browser runs and loads only the site's own code, styles, pictures and fonts |
| `Strict-Transport-Security` | `max-age=63072000; includeSubDomains` | HTTPS only, for two years, on this address and every address under it |
| `X-Content-Type-Options` | `nosniff` | every file is used only as the type it says it is |
| `X-Frame-Options` | `DENY` | no other site may show the pages inside a frame (for old browsers; newer ones follow `frame-ancestors`) |
| `Referrer-Policy` | `strict-origin-when-cross-origin` (`no-referrer` on `/profile/`) | a site a visitor goes on to learns only this site's name, never the page |
| `Permissions-Policy` | 30 features `()`, and `clipboard-write=(self)` | camera, microphone, location, payment, USB, Bluetooth, sensors, screen capture and the rest are off; only "Copy citation" may use the clipboard |
| `Cross-Origin-Opener-Policy` | `same-origin` | a window another site opens cannot reach into the site |
| `Cross-Origin-Resource-Policy` | `same-origin` | other sites cannot use the site's files inside their pages |
| `X-DNS-Prefetch-Control` | `off` | the browser does not look up the addresses of links before they are clicked |
| `X-Permitted-Cross-Domain-Policies` | `none` | old Flash and PDF readers may not load data from the site |

**The policy**, one rule at a time: `default-src 'none'` (everything not listed below is blocked);
`script-src 'self'` plus the hash of each inline script; `style-src-elem 'self'` plus the hash of each inline style;
`style-src-attr 'unsafe-inline'` (the small `style="…"` attributes); `style-src 'self' 'unsafe-inline'` (read only by
browsers that know neither of the two before it: Safari before 15.4, Firefox before 108); `img-src`, `font-src`,
`connect-src`, `manifest-src` and `worker-src` `'self'`; `frame-ancestors 'none'`; `base-uri 'self'`;
`form-action 'self'`; `object-src 'none'`; `require-trusted-types-for 'script'` with `trusted-types vsr` (the one policy
in `src/js/app.js`, which accepts the site's own page parts and messages, and only its own `sw.js`);
`upgrade-insecure-requests`.

On 4 December 2026 a browser on the local Cloudflare copy confirmed that each of these is blocked: text turned into
page content without the site's policy, a second Trusted Types policy, a script or picture from another site,
inline code added later, `eval`, sending data to another site, and showing the site in another site's frame.
Before and after pictures of every page (phone and computer, dark and light, opened directly and from inside the
site) were identical to the pixel.

**Differences from the plan's policy (C8), on purpose:**

| Plan | Here | Why |
|---|---|---|
| `default-src 'self'` | `default-src 'none'` plus each kind the site needs | stricter: a kind of file nobody thought of is blocked, not allowed |
| `base-uri 'none'` | `base-uri 'self'` | every page uses `<base href>` so that it works in any folder (GitHub Pages' `/VSR-Website/`, the offline helper's copies); `'none'` would break every link. `'self'` still stops anyone pointing links at another site. |
| `style-src 'self' 'sha256-…'` only; "remove inline style attributes or move them to classes" | style elements need their exact hash (`style-src-elem`); `style="…"` attributes are allowed (`style-src-attr 'unsafe-inline'`) | the pages use about 125 different small `style="…"` attributes (animation delays, picture shapes). Moving them into classes changes how every page is built and could change the locked animations, so it is a separate, later step with its own before/after pictures. Style attributes cannot run code; scripts stay strict. |
| Turnstile (`challenges.cloudflare.com`) in `script-src` and `frame-src` | listed only when the build has signing in switched on (Stage 4) | the sign-in window is the only part of the site that uses it so far; with signing in off, no outside address is listed at all |
| `img-src 'self' data: blob:` | `img-src 'self'` | the site uses neither; the gallery upload (Stage 8) adds what it needs on its own pages |
| Trusted Types: "try; keep only if Turnstile and the site both still work" | on | every browser test passes with it; the continuous-integration test with the real Turnstile checks that the bot check still works with it (Stage 4) |
| (reports) | `report-uri /api/csp-report` (the older form) | every browser understands it; the newer `report-to` needs one more header and is not yet understood by every browser. The gatekeeper keeps only the rule, the blocked site (never a full address) and the page; at most 120 reports a minute from one address, and it stops reading a report after 16 kB. The browser tests still catch anything the policy blocks, on every pull request. |

**Differences from OWASP's list, on purpose:**

| OWASP | Here | Why |
|---|---|---|
| `Cache-Control: no-store, max-age=0` | only `/profile/` and `/api/`; pages are checked with the server each time, fingerprinted files kept a year | the public pages hold nothing private, and storing them keeps the site fast. Anything private is never stored. |
| `Clear-Site-Data: "cache","cookies","storage"` | not sent, not even on signing out (decided in Stage 4) | nothing private is ever stored by the browser (`/api/` and `/profile/` answers are `no-store`); signing out ends the session cookie and the page removes the avatar's initials itself. `"cookies"` would also delete the trusted-browser cookie, so every sign-in after a sign-out would need an email code; on every page it would wipe each visitor's settings and offline copy |
| `Cross-Origin-Embedder-Policy: require-corp` | not sent (since Stage 4) | it would block the frame of Cloudflare's bot check (Turnstile) in the sign-in window; the site uses nothing that needs it (it exists to allow special browser features such as shared memory), and the plan's list (C8) leaves it out |
| `Referrer-Policy: no-referrer` | `strict-origin-when-cross-origin` (the cheat sheet's value), `no-referrer` on `/profile/` | with `no-referrer` browsers can send "Origin: null" with forms, and the sign-in protection (SES-2) requires the site's own Origin. Other sites still learn only the site's name. |
| `interest-cohort=()` | left out | Chrome removed that feature (FLoC) and reports the name as an error |
| `sync-xhr=(self)`, `local-fonts=(self)` | `()` | the site uses neither |
| `clipboard-write=()` | `(self)` | the "Copy citation" button |
| Cheat sheet: HSTS with `preload` | `preload` is added a week after the launch | `preload` means agreeing to be built into every browser, which anyone may request for an address that sends it; the plan (C8) waits until HTTPS on the lab's domain has proved stable. (workers.dev is built in already.) |
| Remove the `Server` header | Cloudflare always sends `Server: cloudflare` | it cannot be removed on Cloudflare, and it tells nothing the address does not |

Chrome on Linux does not have the Bluetooth and Web Share features, so it notes "Unrecognized feature" for those two
names in its developer console (a warning, not an error). They stay in the list for the phones and computers that
do have them.

**Mozilla HTTP Observatory, by its published scoring:** about 75 (B) with the policy report-only; at least 110 (A+;
100 is enough) with it switched on: no deductions, plus the bonuses for the referrer policy and for blocking frames
through the policy.

The hashes change whenever an inline script or style changes; the build recomputes them, and the header check and
the browser tests fail if one is missing. Never add `'unsafe-inline'` or `'unsafe-eval'` to `script-src`, and never
create a second Trusted Types policy.

## 8. The lab's domain and its email: the settings on record

Set by the owner in Cloudflare and Resend in December 2026 (docs/CLOUDFLARE.md, sections 7 and 8). The rows marked
★ are checked after every publish once the repository variable `SITE_ADDRESS` is set; the others are looked at by
hand when something changes, and again at the launch. The domain name itself is not written in the repository: it
lives in Cloudflare and in `SITE_ADDRESS`.

| What | Setting | Why |
|---|---|---|
| Registration | Cloudflare Registrar, in the owner's Cloudflare account (two-step sign-in), auto-renew on | build context C9. At the launch it moves to Dr. Siva's account (G2, step 2): DNSSEC is switched off first, and the domain is then locked for 30 days |
| DNSSEC | **Active** (the domain → DNS → Settings) | nobody can fake the domain's DNS answers |
| Always Use HTTPS ★ | On | `http://` moves to `https://` |
| Minimum TLS version ★ | TLS 1.2; TLS 1.3 on ★ | SSL Labs A+; old, weak lock types refused (docs/CLOUDFLARE.md, section 7) |
| Automatic HTTPS Rewrites | On | a stray `http://` link to the site's own files is loaded over HTTPS |
| Certificate Transparency Monitoring | On | Cloudflare emails the owner if anyone gets a certificate for the domain |
| Cloudflare's own HSTS setting | Off | the site sends its own (section 7); two settings could disagree |
| Advanced Certificate Manager | not bought | the free certificates cover the address without www and www |
| The address without www ★ | a custom domain of the Worker `vsr-lab` | the website (build context E1) |
| www ★ | a custom domain of `vsr-lab`, and the redirect rule "Redirect from WWW to Root" (301, keeps the rest of the address) | one address for search engines and for HSTS preload |
| Search engines ★ | `X-Robots-Tag: noindex` on every address until `SITE_LIVE` = `on` | GitHub Pages stays the site people find until the launch |
| Free firewall rules | Cloudflare Free Managed Ruleset, on (Cloudflare's default) | build context C9 |
| Email: `mail.<domain>` | Resend, region Tokyo; the three records Resend's "auto configure" added (a TXT key for DKIM signatures, two CNAMEs); TLS **Enforced**; no open or click tracking | build context C10. Tracking would rewrite the links in emails, and sign-in links must point only to the lab's domain |
| DMARC for `mail.<domain>` | `_dmarc.mail`: `v=DMARC1; p=quarantine` | C10: **move it to `p=reject` two weeks after emails start going out without problems** (after docs/SIGN-IN.md, step E) |
| The domain itself sends no email | the domain: `v=spf1 -all`; `_dmarc`: `v=DMARC1; p=reject` | nobody can send email that claims to come from the lab's main address |
| Receiving email | none (no MX record) | the site only sends; the PI's own address receives replies |
