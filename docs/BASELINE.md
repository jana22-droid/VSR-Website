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
straight after the other, and the domain moves only if Cloudflare is equal or faster (E3). The cloud machine
used for Stage 0 cannot open workers.dev addresses, so the comparison runs on GitHub's machines instead: the
**Speed comparison** workflow (`.github/workflows/speed-compare.yml`), started by the label `speed-check` on a pull
request or by hand. It prints both tables and a side-by-side verdict (`scripts/compare-speed.mjs`: Cloudflare must
be no more than 5 % or 20 ms slower anywhere, which covers run-to-run noise).

```bash
node scripts/measure.mjs https://jana22-droid.github.io/VSR-Website/ --out github-pages.json
node scripts/measure.mjs https://vsr-lab.<account>.workers.dev/ --out cloudflare.json
node scripts/compare-speed.mjs github-pages.json cloudflare.json
```

## 5. From India

The plan asks for time to first byte from India. There are no India numbers: the machines available (this cloud
machine and GitHub's) are in the USA and Europe, and the owner chose not to use an outside measurement network
(3 December 2026). The comparison above is still fair, because both sites are measured from the same machine.
Cloudflare serves from data centres in Chennai, Mumbai, New Delhi and other Indian cities, while GitHub Pages
(Fastly) has fewer there, so a visitor in India should see at least the same gain as the machines abroad.

## 6. Stage 1: GitHub Pages against Cloudflare

To be filled in from the first **Speed comparison** run, once the owner has set up Cloudflare (docs/CLOUDFLARE.md)
and the test site exists.
