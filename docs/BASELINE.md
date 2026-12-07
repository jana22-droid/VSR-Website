# Baseline: size and speed to beat

Measured in Stage 0 (3 December 2026) on the live GitHub Pages site,
https://jana22-droid.github.io/VSR-Website/ (main at `c87107d`). Later stages compare against these numbers
(build context D15 and E3). Stage 0 itself changes no JavaScript; its only visible change is the A4 short-intro fix.

**Where it was measured:** a cloud machine near Washington DC, USA (GitHub's cache server answering was
"IAD"). These numbers are a fair *before/after* yardstick when the next stage is measured from the same kind of
machine, but they are **not** "from India". India numbers are still to come (section 5).

kB here means 1024 bytes.

## 1. JavaScript

| File | Loaded by | Unpacked | gzip | brotli |
|---|---|---:|---:|---:|
| `js/app.js` | every page | 40,794 B | 13,707 B | 12,293 B |
| `js/hero.js` (3D molecule) | Home, computers only | 14,960 B | 6,671 B | 5,937 B |
| `js/jablonski.js` (diagram) | Home | 5,901 B | 2,635 B | 2,323 B |
| inline theme script | every page | 163 B | 136 B | 103 B |
| `sw.js` (offline helper) | registered after load, in the background | 5,393 B | 2,258 B | 1,830 B |

GitHub Pages sends gzip (not brotli): `app.js` arrives as 13,790 bytes.

**Stage 1:** the files now carry a fingerprint in their name (`js/app.8db7c0bb.js` instead of `js/app.js?v=…`)
so that Cloudflare can let browsers keep them for a year. Their content is unchanged: `app.js` 40,790 B
(4 bytes shorter, from the shorter import names), `hero.js` and `jablonski.js` byte for byte the same. `sw.js` grew
by 500 B (about 150 B gzipped; it loads in the background after the page) for the `/api/` rule and the new names.

What each page loads, as measured in the browser (medians of 5; "over the network" includes headers):

| Page | Device | Files | Over the network | Unpacked |
|---|---|---|---:|---:|
| Home | phone | app.js, jablonski.js | 16.6 kB | 45.6 kB |
| Home | computer | app.js, hero.js, jablonski.js | 23.3 kB | 60.2 kB |
| People | both | app.js | 13.8 kB | 39.8 kB |
| Gallery | both | app.js | 13.8 kB | 39.8 kB |

**Budget (D15):** signed-out visitors may get at most **3 kB gzipped** of extra JavaScript in total
(the login button and a lazy loader), and pages without red dots make no new request.

**Stage 4 (signing in, 5 December 2026):** measured on the copy built with `SIGN_IN=on`, gzip level 9, by
`npm run check-budget` (which runs on every pull request): visitors get **979 B** more JavaScript (`app.js`
+836 B, the first script inside the page +143 B) of the 3,072 B allowed, and make no new request (the sign-in
code, `account-ui.js`, and Cloudflare's bot check load only when someone presses **Log in**). The style sheet grew
by 309 B gzipped and the home page by 401 B gzipped. Layout shift for a visitor and for a signed-in person on the
next visit stays at or below 0.02 (tested in `tests/sign-in/`). The copy without signing in (GitHub Pages) carries
the same `app.js` but never shows **Log in**.

**Stage 5 (status dots, 6 December 2026):** same method. Visitors now get **2,413 B** more JavaScript of the
3,072 B allowed (Stage 5 added 1,434 B: the status switch and the dots). The home page, PI, People and Contact
make one small request after the page has loaded (`/api/public/presence`, 59 bytes for this lab today, never more
than 2 kB), at most once a minute while the page stays open; every other page makes no new request. The dots sit
on top of photos and cards, so layout shift stays at or below 0.02 (tested in `tests/sign-in/status.spec.js`).
The copy without signing in (GitHub Pages) shows no dots and makes no status request (docs/STATUS.md).

**Stage 6 (editing from the website, 7 December 2026):** same method. Visitors now get **2,511 B** more JavaScript
of the 3,072 B allowed (Stage 6 added 98 B over Stage 5's final copy: the small hook that loads the editor for
signed-in people only). The editor itself (`account-edit.js`) and its styles load only after someone has signed in;
visitors make no new request and nothing on the page moves (tested in `tests/sign-in/publish.spec.js`).

## 2. Lighthouse

Lighthouse 13.7.0, 5 runs per row, medians. Phone = Lighthouse's default mobile test (slow 4G, slow processor,
simulated); computer = `--preset=desktop`.

| Page | Device | Performance | Accessibility | Best practices | SEO | FCP | LCP | TBT | CLS | Speed Index | Page weight | Runs (scores) |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| Home | computer | **100** | 100 | 100 | 100 | 0.27 s | 0.48 s | 0 ms | 0.000 | 0.68 s | 134 kB | 100, 100, 100, 100, 100 |
| Home | phone | **100** | 100 | 100 | 100 | 0.93 s | 1.58 s | 46 ms | 0.000 | 1.62 s | 104 kB | 100, 100, 100, 100, 100 |
| People | computer | **100** | 100 | 100 | 100 | 0.27 s | 0.27 s | 0 ms | 0.000 | 0.48 s | 200 kB | 100, 100, 100, 100, 100 |
| People | phone | **100** | 96 | 100 | 100 | 0.93 s | 1.46 s | 1 ms | 0.000 | 1.21 s | 251 kB | 100, 100, 100, 100, 100 |

Lighthouse 13.7.0; machine speed index (Lighthouse "benchmarkIndex") median 2028.5; runs with warnings: 0/20.

**Rule (D15):** Lighthouse mobile performance on Home and People must stay **within 2 points** of these
(both 100 now, so at least 98).

Finding fixed in Stage 0: the People and Research section tabs had no name for screen readers on phones
(accessibility 96 on People). After the fix, People and Research score 100 on phones.

## 3. Speed protocol (E3)

`node scripts/measure.mjs https://jana22-droid.github.io/VSR-Website/ --runs 5`: Home, People and Gallery,
phone (Pixel 7 size, mobile data as Lighthouse models it: 562.5 ms per request, 1.47 Mbit/s, processor 4× slower)
and computer (1440 × 900, the machine's own connection), cold (fresh browser) and warm (opened again straight
after, with the browser cache and the offline helper in place). 5 runs each, medians.

| Page | Device | Visit | First byte | LCP | Total load | JS files | JS over the network | JS unpacked |
|---|---|---|---:|---:|---:|---:|---:|---:|
| Home | phone | cold | 652 ms | 2508 ms | 2504 ms | 2 | 16.6 kB | 45.6 kB |
| Home | phone | warm | 104 ms | 2068 ms | 451 ms | 2 | 0.0 kB | 45.6 kB |
| Home | computer | cold | 108 ms | 2132 ms | 453 ms | 3 | 23.3 kB | 60.2 kB |
| Home | computer | warm | 131 ms | 1712 ms | 181 ms | 3 | 0.0 kB | 60.2 kB |
| People | phone | cold | 644 ms | 1776 ms | 1847 ms | 1 | 13.8 kB | 39.8 kB |
| People | phone | warm | 151 ms | 316 ms | 267 ms | 1 | 0.0 kB | 39.8 kB |
| People | computer | cold | 113 ms | 376 ms | 321 ms | 1 | 13.8 kB | 39.8 kB |
| People | computer | warm | 109 ms | 188 ms | 156 ms | 1 | 0.0 kB | 39.8 kB |
| Gallery | phone | cold | 638 ms | 1708 ms | 1776 ms | 1 | 13.8 kB | 39.8 kB |
| Gallery | phone | warm | 115 ms | 300 ms | 226 ms | 1 | 0.0 kB | 39.8 kB |
| Gallery | computer | cold | 89 ms | 388 ms | 252 ms | 1 | 13.8 kB | 39.8 kB |
| Gallery | computer | warm | 97 ms | 204 ms | 138 ms | 1 | 0.0 kB | 39.8 kB |

What the numbers say:

* **First byte** (the hosting number; the one Stage 1 must match or beat from India): about 0.1 s on a computer
  and 0.64 s on the phone profile. The phone figure is mostly the emulated mobile-data delay (0.56 s per request).
* **Total load**: 0.25–0.45 s on a computer, 1.8–2.5 s on the phone profile for a first visit; 0.14–0.45 s for a
  return visit, because pictures, styles and scripts then come from the visitor's own device.
* **Return visits on the phone profile are a best case.** The offline helper still asks the server for the page
  itself (so visitors always get fresh content), and the browser's phone emulation does not slow the helper's own
  requests. On real mobile data, a return visit adds about one network round trip to the "warm" phone numbers.
* **LCP** (when the largest text or picture appears): People 0.38 s and Gallery 0.39 s on a computer (first visit).
  On **Home** the largest element is the intro paragraph, which rises in over 1 second by design, so Home's LCP
  (1.7–2.5 s) is set by that animation, not by the download. Lighthouse, which looks at the page differently,
  reports 0.48 s (computer) and 1.58 s (phone) for Home. Compare Home's LCP only with the same tool and the same
  element (`lcpElement` in the script's `--out` file: `p.hero-lead`).
* Every run's numbers, and which element was the LCP, are kept in the `--out` file of the script.

## 4. How to measure again

```bash
# speed protocol (needs the Playwright browser: npx playwright install chromium)
node scripts/measure.mjs https://jana22-droid.github.io/VSR-Website/ --runs 5 --out speed.json

# Lighthouse (any machine with Chrome; 5 runs each, take the median)
npx lighthouse@13.7.0 https://jana22-droid.github.io/VSR-Website/ --only-categories=performance,accessibility,best-practices,seo
npx lighthouse@13.7.0 https://jana22-droid.github.io/VSR-Website/ --preset=desktop
```

Stage 1 runs the same measurement against GitHub Pages and the Cloudflare test site from the same machine, one
straight after the other; the plan moves the domain only if Cloudflare is equal or faster (E3; the outcome and the
owner's decision are in section 6). The cloud machine
used for Stage 0 cannot open workers.dev addresses, so the comparison runs on GitHub's machines instead: the
**Speed comparison** workflow (`.github/workflows/speed-compare.yml`), started by the label `speed-check` on a pull
request or by hand. It prints both tables and a side-by-side verdict (`scripts/compare-speed.mjs`: Cloudflare must
be no more than 5 % or 20 ms slower anywhere, which covers run-to-run noise).

```bash
node scripts/measure.mjs https://jana22-droid.github.io/VSR-Website/ --out github-pages.json
node scripts/measure.mjs https://vsr-lab.vsrgroup.workers.dev/ --out cloudflare.json
node scripts/compare-speed.mjs github-pages.json cloudflare.json
```

## 5. From India

The plan asks for time to first byte from India. The machines Claude Code can use (its cloud machine and GitHub's)
are in the USA, and the owner chose not to use an outside measurement network (3 December 2026). So the owner
measures from the lab's own computer with `tools/speed-test.html`: double-click the file (Chrome or Edge), press
**Start**, wait about a minute. It asks both sites for the home page 21 times, taking turns, and shows for each the
first request (a new connection, like a first visit) and a typical request (the middle value of the other 20). It
shows no numbers if either site cannot be reached from that network. Results: section 6.

## 6. Stage 1: GitHub Pages against Cloudflare

### From GitHub's machine in the USA (4 December 2026)

The **Speed comparison** workflow on pull request 20 measured GitHub Pages (14:03 UTC) and then the test site
https://vsr-lab.vsrgroup.workers.dev/ (14:07 UTC) from the same GitHub machine: 5 runs each, medians, in ms,
GitHub Pages → Cloudflare.

| Page | Device | Visit | First byte | LCP | Total load |
|---|---|---|---:|---:|---:|
| Home | phone | first visit | 51 → 148 | 2388 → 2428 | 2352 → 2376 |
| Home | phone | return visit | 17 → 38 | 1688 → 1244 | 223 → 230 |
| Home | computer | first visit | 45 → 104 | 1684 → 1456 | 171 → 314 |
| Home | computer | return visit | 18 → 30 | 1564 → 1388 | 55 → 89 |
| People | phone | first visit | 58 → 129 | 1660 → 1748 | 1694 → 1770 |
| People | phone | return visit | 19 → 50 | 128 → 156 | 131 → 125 |
| People | computer | first visit | 48 → 111 | 160 → 268 | 124 → 224 |
| People | computer | return visit | 15 → 36 | 68 → 88 | 40 → 60 |
| Gallery | phone | first visit | 92 → 112 | 1624 → 1712 | 1668 → 1753 |
| Gallery | phone | return visit | 18 → 37 | 164 → 160 | 104 → 108 |
| Gallery | computer | first visit | 52 → 126 | 232 → 376 | 114 → 231 |
| Gallery | computer | return visit | 16 → 42 | 92 → 124 | 44 → 65 |

**From this machine, Cloudflare is slower.** Its first byte comes 12 to 97 ms later on every page and visit
(about twice GitHub Pages' time), which also makes the total load slower on the computer. LCP is better on Home
(11 to 26 % sooner on three of its four visits) and later on People and Gallery. The JavaScript is the same; it
weighs about 1 kB more over the network because Cloudflare sends the security headers with every file.

GitHub's machines run in Microsoft's data centres in the USA, right next to GitHub Pages' network (Fastly), so this
shows little about visitors in India. The plan's rule (E3: the real address moves to Cloudflare only if Cloudflare is
at least as fast) is **not met from here**; the decision waits for the measurement from India below.

### From India (4 December 2026)

The owner ran `tools/speed-test.html` on the lab's computer in India (Firefox 147) on two networks: 21 requests to
each site's home page, taking turns. The Cloudflare data centre that answered was read from
https://vsr-lab.vsrgroup.workers.dev/cdn-cgi/trace (the line `colo=`).

| Network (time) | Site | First request (new connection) | Typical request (middle of 20) | Fastest |
|---|---|---:|---:|---:|
| IISER TVM network (19:49) | GitHub Pages | 401 ms | 37 ms | 33 ms |
| | Cloudflare test site, answered from **MRS** (Marseille, France) | 748 ms | 206 ms | 180 ms |
| Jio 5G+, phone hotspot (21:12) | GitHub Pages | 1267 ms | 102 ms | 83 ms |
| | Cloudflare test site, answered from **EWR** (Newark, USA) | 1193 ms | 321 ms | 285 ms |

**From India, Cloudflare is much slower on both networks:** a typical request takes 169 ms (IISER) and 220 ms (Jio)
longer than on GitHub Pages. The cause is confirmed: neither network reaches Cloudflare's data centres in India
(Mumbai, Chennai, New Delhi) for this site on Cloudflare's free plan; IISER's traffic goes to France and Jio's to the
USA, while GitHub Pages answers from close by. The plan's rule (E3) is **not met**.

**The owner's decision (4 December 2026):** everything moves to Cloudflare anyway, and the speed is measured again
from India on the lab's domain before the real address moves (docs/CLOUDFLARE.md, section 1).
