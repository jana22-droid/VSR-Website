# Security: rules, checklist and what to do if something goes wrong

Plain-English guide for the site's owner and anyone who looks after it later. It grows with each stage
of the build (build context, Parts C and F). Last updated: Stage 1, 4 December 2026.

## 1. Golden rules for secrets

A *secret* is any password, key or token. The rules:

1. **Never paste a secret into a chat** (not to Claude Code, not to a colleague), into an email, an issue,
   a pull request or any file in this repository.
2. When a secret is needed, Claude Code says **where** to type it: a Cloudflare, Supabase or GitHub settings page,
   or a `wrangler secret put` / `supabase secrets set` prompt on the owner's own computer. The owner types it
   there himself.
3. Secrets on a computer live only in `.dev.vars` or `supabase/.env.local`. Both are listed in `.gitignore`,
   so git never uploads them.
4. Recovery codes for every account are kept **offline** (printed, or in a password manager), never in the
   repository.
5. If a secret was ever pasted somewhere it should not be, treat it as leaked (section 6).

## 2. What protects the site today (Stage 1)

The site is still a static site with no logins, no database and no forms. GitHub Pages is still the real address;
since Stage 1 the same build is also served by Cloudflare at the test site (`vsr-lab.vsrgroup.workers.dev`), and
the protections marked "Cloudflare" only exist there (GitHub Pages cannot send its own headers). The test site
becomes the real site at the launch. What is in place:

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
| Security headers on every page and file: HTTPS only for two years (HSTS, ready for the browsers' preload list), no type guessing, no framing by other sites, referrer kept to the site's name, camera/microphone/location/payment/USB switched off, windows and files isolated from other sites | `_headers`, written by `scripts/lib/headers.mjs` at every build | Cloudflare, since Stage 1 |
| Content Security Policy: only the site's own scripts, styles, pictures and fonts, plus exactly the inline scripts and styles the build found (by their SHA-256 hash); no plugins, no framing, forms only to the site itself (section 7) | same | Cloudflare, **report only** since Stage 1; switched on in Stage 2 |
| Pages are checked with the server on every visit; files whose names carry a fingerprint (`app.8db7c0bb.js`) are kept for a year; signed-in pages (`/profile/`, later stages) are never stored | same | Cloudflare, since Stage 1 |
| The test site and pull-request previews are kept out of search engines (`X-Robots-Tag: noindex`); the real address will not be | same | Cloudflare, since Stage 1 |
| The gatekeeper (Worker) runs only for `/api/` addresses; it answers "not found" (there are no functions yet), never lets an answer be stored, and sends the same security headers with a policy that allows nothing | `worker/src/index.ts` | Cloudflare, since Stage 1 |
| The offline helper never stores or answers `/api/` addresses from a copy | `src/sw.js` | on since Stage 1 |
| The Cloudflare deploy key can only publish Workers (no DNS, no billing, no other settings), lives only in the GitHub `production` environment, and is never shown in logs | GitHub → Settings → Environments | on since 4 December 2026 (expires 4 December 2027, section 5) |
| Pull requests from other people's copies of the repository (forks) never get the deploy key | `.github/workflows/cloudflare-preview.yml` | on since Stage 1 |
| The repository is public: anyone can read the code and its whole history (checked 4 December 2026: no keys or passwords in it, and no location or camera data in any photo, past or present) | GitHub → Settings | **public until the owner decides, at the launch** (docs/CLOUDFLARE.md, section 1) |

## 3. Automatic checks (what a red cross means)

| Check | Runs | Fails when |
|---|---|---|
| Unit tests (`npm test`) | every pull request and branch push | the text reader or the safe-HTML helpers misbehave |
| Browser tests (`npm run test:e2e`) | same | a page shows an error, breaks a layout rule, or a locked animation takes the wrong path |
| `npm audit --omit=dev --audit-level=high` | same, and every Monday | a library used to build the site has a known high or critical problem |
| gitleaks (whole history) | same, and every Monday | anything that looks like a password, key or token is found in any commit |
| Header check (`scripts/check-headers.mjs`, 121 checks) | every pull request and branch push (against `npx wrangler dev` on the test machine); after every publish to the test site; on every preview | a page, file or `/api/` answer lacks a security header, has the wrong caching, the policy misses an inline script's hash, the policy is enforced too early, or noindex is missing on workers.dev |
| Browser tests on the Cloudflare copy | every pull request and branch push | anything above, or anything the security policy would block (Chrome only notes such things quietly, so the tests listen for them) |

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
| Supabase (`vsr-test`, then production) | Two-step sign-in (MFA); network restrictions | Stage 3 | |
| Domain registrar | Two-step sign-in; DNSSEC | Stage 4 | |
| Resend (email) | Two-step sign-in | Stage 4 | |
| The owners' email accounts | Two-step sign-in (a sign-in code is only as safe as the inbox) | Stage 4 | |

How to set up Cloudflare, step by step, is in [docs/CLOUDFLARE.md](CLOUDFLARE.md). The Stage 0 items, in short:
GitHub → profile picture → **Settings → Password and authentication → Enable two-factor authentication**, and
repository → **Settings → Advanced Security** (on some accounts "Code security") → **Dependabot alerts: Enable**,
**Dependabot security updates: Enable**.

## 5. Where every secret lives

Each row is filled in (with its expiry date, if it has one) when its stage creates it. The owner writes the date
in the "Expires" column when he creates the key.

| Secret | Lives only in | Used for | Created in | Expires |
|---|---|---|---|---|
| Cloudflare deploy token (`CLOUDFLARE_API_TOKEN`; permission: Account → Workers Scripts → Edit, nothing else) | GitHub Actions secret, `production` environment | publishing the test site and previews; looking up the test site's address for the speed check | Stage 1 | 4 December 2027 (made 4 December 2026, valid one year) |
| Cloudflare account ID (`CLOUDFLARE_ACCOUNT_ID`; not secret, kept next to the token) | same | telling Cloudflare which account to publish to | Stage 1 | never |
| Supabase secret key (`sb_secret_…`) | Supabase Edge Function secrets | privileged database work in server functions | Stage 3 | |
| Supabase publishable key (`sb_publishable_…`) | gatekeeper (Worker) settings; never in the browser | the gatekeeper talking to Supabase | Stage 3 | |
| `SESSION_KEY` | Worker secret | sealing the sign-in cookie | Stage 3 | |
| `GATEWAY_SECRET` | Worker secret and Edge Function secret | proving a call came through the gatekeeper | Stage 3 | |
| `CODE_PEPPER`, `APP_ENC_KEY` | Edge Function secrets | hashing email codes; encrypting applications | Stage 4 | |
| Resend API key | Edge Function secret and Supabase Auth SMTP setting | sending email | Stage 4 | |
| Turnstile secret | Supabase Auth captcha setting and Edge Function secret | checking bot tokens | Stage 4 | |
| GitHub App private key | Edge Function secret | commits made from the website | Stage 6 | |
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

## 7. The security policy (CSP)

The policy is the one in the build context (C8), written by `scripts/lib/headers.mjs` at every build, with these
deliberate differences:

| Plan | Here | Why |
|---|---|---|
| `base-uri 'none'` | `base-uri 'self'` | every page uses `<base href>` so that it works in any folder (GitHub Pages' `/VSR-Website/`, the offline helper's copies); `'none'` would break every link once the policy is switched on. `'self'` still stops anyone pointing links at another site. |
| `style-src 'self' 'sha256-…'` only | the same, plus `style-src-elem` with the same hashes and `style-src-attr 'unsafe-inline'` | the pages use small `style="…"` attributes (animation delays, picture shapes, about 125 different ones). Style elements still need an exact hash. Browsers from before 2022 do not know `style-src-attr`; once the policy is switched on they would ignore those attributes (a cosmetic loss only). |
| `upgrade-insecure-requests` | left out while the policy is report-only | browsers ignore it in a report-only policy and say so in the console. It joins when the policy is switched on; every address is https already and HSTS forces https anyway. |
| (reports) | no report address yet | browsers would send reports to an address on the gatekeeper; until there is one, the browser tests catch anything the policy would block, on every pull request. |

The hashes change whenever an inline script or style changes; the build recomputes them, and the header check and
the browser tests fail if one is missing. Never add `'unsafe-inline'` or `'unsafe-eval'` to `script-src`.
