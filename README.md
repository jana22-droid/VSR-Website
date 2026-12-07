# VSR Research Group — website

Website of the **Theoretical Chemistry Group of Dr. Vennapusa Sivaranjana Reddy**,
School of Chemistry, IISER Thiruvananthapuram.

**Live site:** https://jana22-droid.github.io/VSR-Website/ (after the one-time setup below)

**Cloudflare test site** (same files, hidden from search engines; becomes the real site at the launch):
https://vsr-lab.vsrgroup.workers.dev/ (once the first preview has created it), see [docs/CLOUDFLARE.md](docs/CLOUDFLARE.md)

* Instant page switching (all pages are pre-loaded; no waiting between pages)
* Animated 3D nanohoop molecule you can spin and fire photons at (on computers and tablets; phones get a lighter page without it), interactive Jablonski (excitation-level) diagram, timescale explorer
* Animated research diagrams (ESIPT & white light, intersystem crossing, ESIPT-induced triplets, nanohoops) drawn in code — a few kB each, sharp on every screen
* App-style layout on phones and tablets (bottom tab bar, swipeable sheets and photo viewer); works offline and can be added to the home screen
* Every publication verified against Crossref (new ones are imported automatically, and all counts on the site follow), instant search and filters, one-click citation copy
* **Publications update themselves** from the PI's IISER TVM publication page, cover art included (checked 4× a day)
* Built for slow connections: small first download, pictures load as you scroll, AVIF images, trimmed fonts
* Dark (deep navy) and light (lavender white) themes in violet, indigo and cyan with a soft violet glow, liquid-glass menus that the page scrolls under · works without JavaScript · no third-party trackers or fonts

---

## Updating the website — no coding needed

Everything is edited from the GitHub website (or the GitHub phone app). After you
commit, the site rebuilds itself and is live in about 2 minutes (progress: **Actions** tab).

| I want to… | Do this |
|---|---|
| **Add a lab member** | Upload `Name.jpg` + `Name.txt` into `members/<year>/` — see [members/README.md](members/README.md) |
| Mark someone as alumni | Add `Left: April 2027` (and `Now: …`) to their `.txt`. A month still ahead is fine: they stay a current member until that month ends and move to Alumni on the 1st by themselves |
| Add a publication | **Nothing to do** — when it appears on the [IISER TVM publication page](https://www.iisertvm.ac.in/faculty/siva/publications) it is added here automatically (see below). By hand: copy a block to the top of [content/publications.txt](content/publications.txt) |
| Post news / an award | Add a block to the top of [content/news.txt](content/news.txt) |
| Add gallery photos | Upload into [gallery/](gallery) (name them `2027-01 Something.jpg`) |
| Change any other text | Edit the files in [content/](content) — see [content/README.md](content/README.md) |

## Publications update themselves

Four times a day (and whenever **Actions → Build & deploy website → Run workflow** is clicked) GitHub
reads the [PI's publication page on iisertvm.ac.in](https://www.iisertvm.ac.in/faculty/siva/publications):

* a paper that is not on the website yet is checked against **Crossref** (the official DOI registry) for the
  correct journal, volume, issue, pages and DOI, and added to `content/publications.txt` in the right place;
* a **cover image** shown on that page is downloaded into `assets/covers/` and linked to its paper
  (it then appears in the cover carousel, the cover strip and the "journal covers" count);
* papers added before their volume/pages existed ("early view") get those filled in later;
* counts, year chart, collaborator paper counts etc. update by themselves; the site is rebuilt only when something changed.

## Rebuilt every night

Every night at **00:20 India time** the site is rebuilt and published once more, even if no file changed. That is how
a member whose `Left:` month has just ended moves to **Alumni** on the 1st of the next month without anyone editing a
file. How long each kind of member usually stays is written in [content/tenure.txt](content/tenure.txt). The "Last
updated" date at the bottom of every page is the day, in India time, that what visitors read last changed: the last
merged change to `content/`, `members/`, `gallery/` or `assets/`, or the day a member last moved to Alumni by
themselves, whichever is newer. A change to code, design or the docs does not move it, and neither does the nightly
rebuild.

It never deletes or rewrites anything, and stops without changing files if the IISER page looks unusual
(for example after a redesign) — the Actions tab then shows a red ✗ with the reason. A cover whose file name
does not say which journal it belongs to is placed by its position on the IISER page; if it ever lands on the
wrong paper, move its `Cover:` line in `content/publications.txt`. Check by hand on your computer with
`npm run update-publications -- --dry-run`.

## One-time setup (5 minutes)

1. Merge this work into the `main` branch.
2. In the repository go to **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.
3. Open the **Actions** tab → **Build & deploy website** → **Run workflow** (or just push any change to `main`).
4. When it finishes, the site is at **https://jana22-droid.github.io/VSR-Website/**.

Optional: a custom domain (e.g. `vsrlab.in`) can be added under Settings → Pages; then put the new address in `SiteURL:` in `content/lab.txt`.

## Preview on your own computer (optional)

Needs [Node.js](https://nodejs.org) 22 (20.9 or newer works).

```bash
npm install      # once
npm start        # builds, then serves a preview at http://localhost:8080/VSR-Website/
npm run cloudflare   # or: builds, then serves it as Cloudflare would at http://localhost:8787/
```

## Tests and checks

Every pull request and every push to a branch other than `main` runs the **Checks** workflow
(`.github/workflows/ci.yml`, read-only). A green tick means all of this passed; a red cross means
something failed — open **Details** to see what.

| Check | What it proves | Run it yourself |
|---|---|---|
| Unit tests | the text-file reader and writer (every member and gallery file reads and writes back byte for byte; a change touches only its own lines; a change that would not read back as intended is refused), end dates and tenure (in India time), and the safe-HTML helpers (`esc`, `rich`, `safeUrl`) behave, including attack strings | `npm test` |
| Browser tests | every page opens with zero errors on a computer and a phone, dark and light; menus, theme switch, profile dialog, works without JavaScript, works offline; short intros are not justified; the locked animations take the right path | `npm run build`, then `npm run test:e2e` |
| npm audit | no known security problems in the libraries the site is built with | `npm audit --omit=dev` |
| gitleaks | no password, key or token anywhere in the history | see `docs/SECURITY.md` |
| Header check | on the Cloudflare copy, every page, file and `/api/` answer carries the security headers and the right caching, and the security policy allows exactly the inline code of each page (137 checks on a local copy; on Cloudflare itself also compression, HTTP/3 and the TLS versions of the connection) | `npm run cloudflare`, then `npm run check-headers -- http://127.0.0.1:8787/` |
| Browser tests on the Cloudflare copy | all of the browser tests again, as Cloudflare serves the site, failing on anything the security policy would block | `npm run cloudflare`, then `E2E_BASE=http://127.0.0.1:8787/ npm run test:e2e` |
| Database tests | for every role (visitor, PhD, Submaster, Master, ended login), every table and function of the back-office database allows exactly what it should; Supabase's Security and Performance Advisors give no warning; the Data API exposes nothing else | needs Docker: `npm run db:tools`, `npm run db:start`, then `npm run test:db` |
| Sign-in tests | signing in works as the rules say, in a real browser on a computer and a phone, dark and light: the email code on a new browser, no code on days 2 and 3, a code again on day 4 and on the 6th sign-in of a day (with a simulated clock), wrong passwords and codes, the limits, forged requests, changing and resetting a password, keyboard-only use and accessibility (axe); the status switch and the dots visitors see (docs/STATUS.md) | needs Docker: `npm run db:tools`, `npm run auth:start`, a build with `SIGN_IN=on` (docs/SIGN-IN.md, section 4), then `npm run test:sign-in` |
| Visitors' budget | people who never sign in get at most 3 kB more JavaScript than before signing in existed, and no public page loads a sign-in file | after a build: `npm run check-budget` |

The browser tests need Playwright's Chromium once: `npx playwright install chromium`.
Speed is measured with `node scripts/measure.mjs <site address>` (and compared with
`node scripts/compare-speed.mjs`); the numbers to beat are in [`docs/BASELINE.md`](docs/BASELINE.md).
Security rules and the owner's checklist are in [`docs/SECURITY.md`](docs/SECURITY.md); Cloudflare's set-up in
[`docs/CLOUDFLARE.md`](docs/CLOUDFLARE.md); the database in [`docs/DATABASE.md`](docs/DATABASE.md); signing in (and how to switch it on online) in
[`docs/SIGN-IN.md`](docs/SIGN-IN.md); the status dots in [`docs/STATUS.md`](docs/STATUS.md); editing and publishing
from the website in [`docs/PUBLISHING.md`](docs/PUBLISHING.md).

## How it works

```
content/     text files: lab details, PI, publications, news, research, funding, collaborators, past members
members/     one photo + one .txt per person, in a folder per batch year
gallery/     photos (+ optional .txt captions)
assets/      journal covers, research figures, logos
src/         design: css/style.css, js/app.js (navigation & interactions),
             js/hero.js (3D molecule), js/jablonski.js (diagram), sw.js (offline), fonts
scripts/     build.mjs turns all of the above into the finished site in _site/
             lib/parse.mjs reads and writes the "Key: value" text files (also used by the website's editor later)
             lib/diagrams.mjs draws the animated research diagrams
             update-publications.mjs brings in new papers from the IISER TVM page
             lib/headers.mjs makes the security and caching headers for Cloudflare (_site/_headers)
             measure.mjs measures page speed (first byte, LCP, load, JavaScript size);
             compare-speed.mjs puts two measurements side by side
             check-headers.mjs checks the headers of a running Cloudflare copy
             check-db-api.mjs checks from the outside what the local database's Data API exposes
worker/      the gatekeeper on Cloudflare (src/index.ts) and its tests; only runs for /api/ addresses
wrangler.jsonc   Cloudflare settings (no secrets)
tests/       unit/ (node --test) and e2e/ (Playwright browser tests)
tools/       speed-test.html: GitHub Pages against Cloudflare, from your own computer (double-click it);
             supabase/: the pinned Supabase tool for the database tests
supabase/    the back-office database: migrations/ (tables and access rules), tests/ (every role), seed.sql
             (test logins, local only), config.toml (local settings, no secrets)
docs/        SECURITY.md (rules and checklist), BASELINE.md (speed and size to beat), CLOUDFLARE.md (set-up),
             DATABASE.md (tables, who may see what, how it is tested), SIGN-IN.md (signing in),
             STATUS.md (status dots), PUBLISHING.md (editing from the website)
.github/workflows/deploy.yml   builds and publishes on every push to main (GitHub Pages and the Cloudflare test
                               site), checks IISER 4× a day, rebuilds every night at 00:20 India time
.github/workflows/ci.yml       tests every change before it reaches main (read-only)
.github/workflows/cloudflare-preview.yml   a Cloudflare preview address for every pull request
.github/workflows/speed-compare.yml        GitHub Pages against Cloudflare, from the same machine
.github/dependabot.yml         proposes tool updates once a month
```

The build optimises every photo automatically (any size from a phone is fine), counts
publications and joint papers, pairs photos with their text files, and prints friendly notes
if something in a text file looks wrong — the site is still built. Every page names the commit it was built from
(`<meta name="build-commit">` in the page source), so it is always clear which version of the content a page shows.

### Fast on slow connections (same look, same image sizes)

* Each page file carries only its own content (the home page went from 58 kB to 11 kB); the other pages
  are fetched quietly in the background after it has loaded, so switching pages is still instant.
  On slow or data-saver connections only the page you point at or open is fetched.
* Every photo also comes as **AVIF** (equal or better quality than WebP at 8–35 % smaller), with
  in-between sizes for covers so phones get exactly what their screen needs.
* Pictures load as you scroll; side-scrolling cover strips load the covers near view first.
* Fonts keep only the letters the site uses (162 kB → 50 kB on the home page) and have size-matched
  stand-ins, so text does not jump when they arrive. CSS and JavaScript are minified.
* On an emulated 64 kbit/s phone connection the home page is complete in ~13 s instead of ~110 s
  (95 kB instead of 844 kB) and responds to taps after ~8 s instead of ~38 s.
* The offline copy reuses files the browser already has instead of downloading them again.

### Stays within GitHub's free limits

* Public repository → GitHub Actions minutes are free; one build takes ~1–2 minutes (the very first
  build after new photos ~3–5 minutes, because AVIF images are made; they are re-used afterwards).
  The IISER check takes ~30 seconds and only rebuilds when something is new.
* The published site is ~17 MB (GitHub Pages allows 1 GB) and pages are small and cached, far below the 100 GB/month soft bandwidth limit.
* Keep individual uploads under 25 MB (GitHub web-upload limit); normal phone photos are 2–6 MB.
* Cloudflare's free plan serves the files without limit; the gatekeeper (only `/api/`) has 100,000 free requests a day.

## Data sources and accuracy

Content was taken from the group's previous Wix site and the PI's pages on
iisertvm.ac.in (November 2026). Every publication's DOI, volume, issue and pages were
checked against Crossref; where the IISER page had copy errors, the publisher record was used —
for example #56 (*ACS Appl. Mater. Interfaces* 15(23), 28453–28464, it had #49's numbers),
#51 (*Mater. Chem. Front.* 7(9), 1831–1840), #63 (*New J. Phys.*, not *New J. Chem.*),
#22 (*J. Org. Chem.* vol 86), #26 (article 113583), #86 (vol 1252), #85 (co-author Dhanya Sunil added),
and about a dozen DOI links that pointed to other papers.

Fonts: Source Serif 4 (headings) and Source Sans 3 (text) by Adobe, SIL Open Font License, see `src/fonts/`.
