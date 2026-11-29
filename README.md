# VSR Research Group — website

Website of the **Theoretical Chemistry Group of Dr. Vennapusa Sivaranjana Reddy**,
School of Chemistry, IISER Thiruvananthapuram.

**Live site:** https://jana22-droid.github.io/VSR-Website/ (after the one-time setup below)

* Instant page switching (all pages are pre-loaded; no waiting between pages)
* Animated 3D nanohoop molecule with photon excitation, interactive Jablonski (excitation-level) diagram, timescale explorer
* App-style layout on phones and tablets (bottom tab bar, swipeable sheets and photo viewer); works offline and can be added to the home screen
* 109 publications verified against Crossref, instant search and filters, one-click citation copy
* Light and dark themes · works without JavaScript · responsive images (WebP) · no third-party trackers or fonts

---

## Updating the website — no coding needed

Everything is edited from the GitHub website (or the GitHub phone app). After you
commit, the site rebuilds itself and is live in about 2 minutes (progress: **Actions** tab).

| I want to… | Do this |
|---|---|
| **Add a lab member** | Upload `Name.jpg` + `Name.txt` into `members/<year>/` — see [members/README.md](members/README.md) |
| Mark someone as alumni | Add `Left: April 2027` (and `Now: …`) to their `.txt` |
| Add a publication | Copy a block to the top of [content/publications.txt](content/publications.txt) |
| Post news / an award | Add a block to the top of [content/news.txt](content/news.txt) |
| Add gallery photos | Upload into [gallery/](gallery) (name them `2027-01 Something.jpg`) |
| Change any other text | Edit the files in [content/](content) — see [content/README.md](content/README.md) |

## One-time setup (5 minutes)

1. Merge this work into the `main` branch.
2. In the repository go to **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.
3. Open the **Actions** tab → **Build & deploy website** → **Run workflow** (or just push any change to `main`).
4. When it finishes, the site is at **https://jana22-droid.github.io/VSR-Website/**.

Optional: a custom domain (e.g. `vsrlab.in`) can be added under Settings → Pages; then put the new address in `SiteURL:` in `content/lab.txt`.

## Preview on your own computer (optional)

Needs [Node.js](https://nodejs.org) 18 or newer.

```bash
npm install      # once
npm start        # builds, then serves a preview at http://localhost:8080/VSR-Website/
```

## How it works

```
content/     text files: lab details, PI, publications, news, research, funding, collaborators, past members
members/     one photo + one .txt per person, in a folder per batch year
gallery/     photos (+ optional .txt captions)
assets/      journal covers, research figures, logos
src/         design: css/style.css, js/app.js (navigation & interactions),
             js/hero.js (3D molecule), js/jablonski.js (diagram), sw.js (offline), fonts
scripts/     build.mjs turns all of the above into the finished site in _site/
.github/workflows/deploy.yml   builds and publishes on every push to main
```

The build optimises every photo automatically (any size from a phone is fine), counts
publications and joint papers, pairs photos with their text files, and prints friendly notes
if something in a text file looks wrong — the site is still built.

### Stays within GitHub's free limits

* Public repository → GitHub Actions minutes are free; one build takes ~1–2 minutes.
* The published site is ~15 MB (GitHub Pages allows 1 GB) and pages are small and cached, far below the 100 GB/month soft bandwidth limit.
* Keep individual uploads under 25 MB (GitHub web-upload limit); normal phone photos are 2–6 MB.

## Data sources and accuracy

Content was taken from the group's previous Wix site and the PI's pages on
iisertvm.ac.in (November 2026). Every publication's DOI, volume, issue and pages were
checked against Crossref; where the IISER page had copy errors, the publisher record was used —
for example #56 (*ACS Appl. Mater. Interfaces* 15(23), 28453–28464, it had #49's numbers),
#51 (*Mater. Chem. Front.* 7(9), 1831–1840), #63 (*New J. Phys.*, not *New J. Chem.*),
#22 (*J. Org. Chem.* vol 86), #26 (article 113583), #86 (vol 1252), #85 (co-author Dhanya Sunil added),
and about a dozen DOI links that pointed to other papers.

Fonts: Inter and Space Grotesk (SIL Open Font License, see `src/fonts/`).
