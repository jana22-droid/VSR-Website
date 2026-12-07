# Signing in: how it works, how it is tested, and how to switch it on

Stage 4 of the build (build context C2, C4, C5, D1, D2, D15, D16). Last updated: 5 December 2026.

## 1. What this is, in plain words

* **Lab members sign in with their email address and password**, in a window that opens from **Log in** in the top
  bar (on smaller screens, a round button with a person icon). There is no "sign up": every login is made by the Master
  (later stages), and its holder chooses the password through a set-password link that lasts **1 hour**
  (the owner's decision). No password ever travels by email.
* **An email code every 3 days** (C5). The first time someone signs in on a browser, a 6-digit code is emailed to
  them. After that, that browser is *trusted*: until 00:00 India time at the start of the 4th day, the password
  alone is enough. Signed in on Monday → no code on Tuesday or Wednesday → Thursday asks again. A code is also asked
  on the 6th sign-in of a day (on any browser), after a new password, and after **Sign out everywhere**. A session
  left open asks on day 4 for the code, never for the password again.
* **The browser never holds a login token.** Only the gatekeeper (a small Cloudflare Worker that answers the site's
  `/api/` addresses) talks to Supabase. The browser keeps one cookie that page code cannot read, sealed with a key
  only the gatekeeper has. Even a bad script in the page could not steal a login.
* **Visitors who never sign in are not slowed down.** The sign-in window and its files load only when someone
  presses **Log in** (or points at it). A public page loads 2,511 bytes more JavaScript than before (gzipped; the
  budget is 3 kB; this includes the status dots of Stage 5 and the small hook for editing from Stage 6). Only the four pages that show status dots make one small
  request, after the page has loaded (docs/STATUS.md); other pages make no new request. When the avatar replaces
  **Log in**, the right end of the top bar stays where it was; the only change is the status switch (Stage 5) that
  appears next to the theme button on computers.
* **GitHub Pages never gets signing in.** It has no gatekeeper. Only the Cloudflare copy does, and only once the
  owner switches it on (section 6).

## 2. Where everything is

```text
worker/src/auth.ts, session.ts, …        the gatekeeper's sign-in addresses, the sealed cookie, the limits
supabase/migrations/*_sign_in.sql        the database's side: attempts and limits, codes, trusted browsers
supabase/functions/second-factor/        server function: the email code, failed attempts, notices
supabase/functions/account/              server function: sign out everywhere, the password-changed notice
supabase/templates/invite.html …         the two emails Supabase sends (set-password link, forgot password)
src/js/account-ui.js                     the sign-in window, the Profile page, the two password pages
src/js/account-passwords.js              password rules and strength meter (with the list of well-known passwords)
src/css/account.css                      their look (loaded only when needed)
tests/sign-in/                           the browser tests of signing in (section 5)
playwright.sign-in.config.js             their settings
scripts/check-visitor-budget.mjs         the visitors' budget check (D15)
scripts/auth-start.mjs, local-secrets.mjs  start everything on your own computer (section 4)
```

## 3. The rules and where each one is enforced

| Rule | Enforced by | Tested by |
|---|---|---|
| A code on a new browser; trusted until 00:00 India time at the start of the 4th day; a code again on day 4, also for a session left open (TFA-1, TFA-2) | database (`srv_after_password`, `session_ok`) | pgTAP, and a real browser on computer and phone, dark and light (`trust.spec.js`) |
| A code on the 6th sign-in of a day (India time), on any browser | database | pgTAP, `trust.spec.js` |
| The code: 6 digits, valid 10 minutes, 5 tries, at most 3 codes in 15 minutes, stored only as a keyed hash | database and `second-factor` | pgTAP, function tests, `gatekeeper.spec.js` |
| 5 failed attempts for one address in 15 minutes pause signing in for 15 minutes, and the login holder is told by email | database and `second-factor` | pgTAP, `gatekeeper.spec.js` |
| A wrong password, an unknown address and an ended login get the same answer (nobody can find out who has a login) | gatekeeper | unit tests, `gatekeeper.spec.js` |
| At most 10 sign-in requests a minute from one network address (Cloudflare's limit), checked before Supabase is asked | gatekeeper (`AUTH_LIMIT` in `wrangler.jsonc`) | unit tests, `gatekeeper.spec.js` |
| The bot check (Cloudflare Turnstile) on every password and "forgot password" request; Supabase checks it too | Supabase Auth (captcha) | CI job "Sign-in tests" with Cloudflare's test keys |
| One sealed cookie (`__Host-vsr_s`: HttpOnly, Secure, SameSite=Strict, AES-GCM); another for the browser's id (`__Host-vsr_d`) | gatekeeper | unit tests, `gatekeeper.spec.js` |
| Requests from other sites are refused, even with the cookies (origin, Fetch Metadata and an `X-VSR` header) | gatekeeper | unit tests, `gatekeeper.spec.js` |
| A session ends after 14 days unused or 30 days in all (H2-5) | gatekeeper | unit tests |
| Changing the password needs the current one, and only after the email code (the password alone is not enough, nor for the step-up); every other browser is signed out; this one confirms with a code; a "password was changed" email | gatekeeper, `account` | unit tests, `gatekeeper.spec.js`, `pages.spec.js` |
| Passwords: 12 characters or more, letters and digits, not a well-known one | Supabase Auth and the window | unit tests, `pages.spec.js` |
| Set-password and forgot-password links last 1 hour, work once, and their key never reaches a server log (it is after `#`) | Supabase Auth, the password pages | `pages.spec.js` |
| Signed-in pages (`/profile/`, `/account/`) are never stored and never indexed | `_headers`, the offline helper | header check, unit tests |

## 4. Running it on your own computer (optional)

This needs Docker (the local database) and Node.js. Nothing here touches anything online.

```bash
npm ci
npm run db:tools
npm run auth:start
SIGN_IN=on TURNSTILE_SITE_KEY=1x00000000000000000000AA npm run build
npx wrangler dev --port 8787 --ip 127.0.0.1
```

Then open `http://127.0.0.1:8787/`. The test logins are in docs/DATABASE.md, section 6; they have no password
until you give them one (the tests do this themselves). Emails (codes, links) are caught by the local mail
catcher, Mailpit: `tools/supabase/node_modules/.bin/supabase status` shows its address. `npm run auth:start` makes
`supabase/functions/.env` and `.dev.vars` with fresh random values for this computer only; both are in
`.gitignore` and are never printed.

`1x00000000000000000000AA` is Cloudflare's published test site key: its bot check always passes and protects
nothing, so it is safe to write here. The real site key is set as a GitHub variable (section 6).

## 5. Tests

* **On every pull request** (GitHub → Actions → Checks), the job **Sign-in tests** starts the local database with its
  server functions, switches on Supabase's bot check with Cloudflare's always-passing test secret, builds the
  copy with signing in, starts the gatekeeper and runs:
  1. the visitors' budget (`npm run check-budget`);
  2. the header check with the bot check allowed;
  3. the sign-in tests in a real browser on a computer and a phone, dark and light (`npm run test:sign-in`), with
     Cloudflare's real bot check (`TURNSTILE=real`): any console error or anything the page policy blocks fails
     the test, which shows that the bot check works with the site's strict policy and Trusted Types. One note is
     accepted: the bot check tests the browser inside its own frame with sandboxed blank frames, and Chrome logs
     each as "Blocked script execution in 'about:blank'…". It is accepted only when every frame on the page was
     Cloudflare's frame or inside it (the site itself makes no frames); a frame of the site's own still fails;
  4. every visitor test again on this copy.
* **On your own computer** (after section 4): `npm run test:sign-in`. Here the bot check is replaced by a stand-in
  when Cloudflare cannot be reached; the tests say so in their code (`tests/sign-in/local.js`).
* **The simulated clock.** "Day 2", "day 3" and "day 4" are made by moving the browser's trust and the sign-in
  records back by whole days in the local database, which is the same for the gatekeeper and the database as the
  calendar moving forward (India time has no summer time). The pgTAP tests check the 00:00 boundary itself,
  across a month end.
* What the browser tests cover: the code on a new browser, day 2, 3 and 4, a session left open on day 4, the 6th
  sign-in; the window opening from **Log in** and closing with Escape or Back; a wrong password and a wrong code;
  the avatar taking the place of **Log in** without moving anything, and the next visit (layout shift ≤ 0.02);
  keyboard-only sign-in; the Profile page, changing the password, signing out; "Forgot password?", the reset page,
  a used link and a cut-short link; and axe accessibility checks (WCAG 2.1 AA) of the window and every page.

They change the local test logins' passwords and clear their sign-in records, so they refuse to run against any
address that is not on the same computer.

## 6. Switching it on online (the owner, step by step)

Nothing online has signing in yet. It needs five accounts or settings, made by the owner (build context F2), in
this order. Each account gets two-step sign-in the moment it is made. **Never paste a key, password or token into
a chat**; type each one only where these steps say.

| Step | What | Needs | When |
|---|---|---|---|
| A | A Supabase test project `vsr-test` in Mumbai (India), with two-step sign-in on the account | a free Supabase account | any time |
| B | A Turnstile widget in Cloudflare (the bot check) for the test site's address | the Cloudflare account (exists) | any time |
| C | The lab's domain, added to Cloudflare | a decision with Dr. Siva (G2-2), and payment | **done** (December 2026); connecting it to the website: docs/CLOUDFLARE.md, section 8 |
| D | A Resend account (email), with `mail.<domain>` verified | the domain (C) | **done** (December 2026): verified, TLS Enforced (docs/SECURITY.md, section 8) |
| E | Publish the database and the server functions to `vsr-test`, then type the secrets and settings | A to D | together with Claude Code |

Step E is done together, because it needs the values from A to D in the right places (the menu names below are
Cloudflare's and Supabase's today; if one differs a little, take the nearest match, or ask):

* **Cloudflare → Workers & Pages → `vsr-lab` → Settings → Variables and Secrets**, each as type *Secret*:
  `SESSION_KEY` (32 random bytes in base64), `GATEWAY_SECRET` (at least 32 random characters), `SUPABASE_URL`
  (the project's address) and `SUPABASE_PUBLISHABLE_KEY` (`sb_publishable_…`).
* **Supabase → Edge Functions → Secrets**: `GATEWAY_SECRET` (the same value as in Cloudflare), `CODE_PEPPER` (at
  least 32 random characters), `RESEND_API_KEY`, `MAIL_FROM` (for example `VSR Lab <no-reply@mail.<domain>>`).
  Supabase gives the functions their own address and keys by itself.
* **Supabase → Authentication**, the same as `supabase/config.toml`: sign-ups off; passwords of 12 characters or
  more with letters and digits; email links valid 1 hour (3600 seconds); **Site URL** = `https://` and the lab's domain, without www and without a `/` at the
  end (every link in the emails is built from it, so they point only to the lab's domain: build context C10), and
  **Redirect URLs** left empty; the two email
  templates (subjects in `config.toml`, text in `supabase/templates/`); the bot check (Turnstile, with the widget's
  secret key); email through Resend (SMTP).
* **Supabase → Authentication → Rate Limits**: Supabase counts sign-in attempts per network address, and every
  sign-in reaches it from the gatekeeper, so the whole lab shares one allowance. The gatekeeper's own limits
  (10 a minute per address, 5 failures per login) and the bot check come first, so this allowance can be raised
  (for example to 300 per 5 minutes) without weakening anything. (Supabase can also be told each person's address,
  but only with the secret key, which by design never leaves Supabase's server functions: build context C2.)
* **GitHub → Settings → Secrets and variables → Actions → Variables**: `TURNSTILE_SITE_KEY` (the widget's site key,
  not secret) and, last of all, `SIGN_IN` = `on`. From the next build, the Cloudflare copy shows **Log in**.

How to make a random value without anyone seeing it: on your own computer, open a new browser tab, press F12,
choose **Console**, and type (Chrome may first ask you to type `allow pasting`):

```js
btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
```

Press Enter. The line it prints is a new random value (32 bytes in base64, suitable for every secret above).
Copy it straight into the settings field, then close the tab. Make a new one for each secret, except
`GATEWAY_SECRET`, which is the same in Cloudflare and Supabase.

## 7. If something goes wrong

| What you see | What it means | What to do |
|---|---|---|
| `npm run auth:start` says the server functions did not start | Docker did not start the "edge runtime" container (often: not enough memory, or the image is still downloading) | Give Docker more memory, run `npm run db:stop`, then `npm run auth:start` again |
| The window says "Signing in is not set up yet." | the gatekeeper is missing one of its four secrets (it fails closed: nothing is let through) | check the four Worker secrets (section 6); on your own computer, run `npm run auth:start` |
| The window says "Signing in is not available right now." | Supabase or its server functions could not be reached | wait a few minutes; Supabase's status page shows outages; on your own computer, check that `npm run auth:start` finished |
| "The robot check did not work" | Supabase could not check the bot-check token | check the Turnstile widget's hostnames and the secret in Supabase; try again |
| "Too many sign-ins right now" | a limit was reached (Cloudflare's per address, or Supabase's shared one) | wait a minute; if it happens often online, raise Supabase's limit (section 6) |
| A member gets no code | the email did not go out (Resend) | Resend's dashboard shows every email and why it failed; the member can press "Send a new code" |
| Someone lost their phone or laptop | that browser may still be trusted | they (or the Master) press **Sign out everywhere** on the Profile page: every browser needs the password and a new code |

## 8. Defaults used (build context H2)

* **H2-1:** new or restored logins get a set-password link, never a password by email.
* **H2-5:** a session ends after 14 days unused or 30 days in all, with the email check every 3 days on top.
* **H2-7:** no authenticator app for now (offer it to the Master after the launch).
