# Security: rules, checklist and what to do if something goes wrong

Plain-English guide for the site's owner and anyone who looks after it later. It grows with each stage
of the build (build context, Parts C and F). Last updated: Stage 0, 3 December 2026.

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

## 2. What protects the site today (Stage 0)

The site is still a static site on GitHub Pages: no logins, no database, no forms. What is in place:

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

## 3. Automatic checks (what a red cross means)

| Check | Runs | Fails when |
|---|---|---|
| Unit tests (`npm test`) | every pull request and branch push | the text reader or the safe-HTML helpers misbehave |
| Browser tests (`npm run test:e2e`) | same | a page shows an error, breaks a layout rule, or a locked animation takes the wrong path |
| `npm audit --omit=dev --audit-level=high` | same, and every Monday | a library used to build the site has a known high or critical problem |
| gitleaks (whole history) | same, and every Monday | anything that looks like a password, key or token is found in any commit |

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

How to switch on the Stage 0 items, step by step, is in the Stage 0 report; in short:
GitHub → profile picture → **Settings → Password and authentication → Enable two-factor authentication**, and
repository → **Settings → Advanced Security** (on some accounts "Code security") → **Dependabot alerts: Enable**,
**Dependabot security updates: Enable**.

## 5. Where every secret lives

None of these exist yet; each row is filled in (with its expiry date, if it has one) when its stage creates it.

| Secret | Lives only in | Used for | Created in | Expires |
|---|---|---|---|---|
| Cloudflare deploy token | GitHub Actions secret, `production` environment | deploying the site and the gatekeeper | Stage 1 | |
| Supabase secret key (`sb_secret_…`) | Supabase Edge Function secrets | privileged database work in server functions | Stage 3 | |
| Supabase publishable key (`sb_publishable_…`) | gatekeeper (Worker) settings; never in the browser | the gatekeeper talking to Supabase | Stage 3 | |
| `SESSION_KEY` | Worker secret | sealing the sign-in cookie | Stage 3 | |
| `GATEWAY_SECRET` | Worker secret and Edge Function secret | proving a call came through the gatekeeper | Stage 3 | |
| `CODE_PEPPER`, `APP_ENC_KEY` | Edge Function secrets | hashing email codes; encrypting applications | Stage 4 | |
| Resend API key | Edge Function secret and Supabase Auth SMTP setting | sending email | Stage 4 | |
| Turnstile secret | Supabase Auth captcha setting and Edge Function secret | checking bot tokens | Stage 4 | |
| GitHub App private key | Edge Function secret | commits made from the website | Stage 6 | |
| `DAILY_SECRET` | GitHub Actions secret and Edge Function secret | starting the daily job | later stage | |

The GitHub Actions workflows today use only GitHub's own short-lived token (`github.token`), which GitHub
creates for each run and throws away afterwards.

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

Checklists for a spam wave and for a website login that was taken over arrive with the stages that add forms
and logins.
