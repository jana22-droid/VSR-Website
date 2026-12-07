# Status dots: "in office" and "in the lab"

Stage 5 of the build (build context D4, PRES-1 to PRES-5, H2-8). Last updated: 7 December 2026.

## 1. What this is, in plain words

* **Signed-in lab members have a status switch.** One tap changes it between "in" and "out". It is in three places:
  the top bar on computers (a round button with a dot, left of the theme button), the **More** sheet on phones and
  tablets, and the **Profile** page (a big button). All three always show the same.
* **Visitors see small dots** on the website: Dr. Siva's on the home page, the PI page, the People page and the
  Contact page ("In office now" or "Not in office", with "since 10:42"), and each PhD's on their card and profile on
  the People page
  ("In the lab" or "Not in the lab"). A filled green dot means in; an empty red ring means out, so the two differ in
  shape, not only in colour. Every dot also has words next to it.
* **At 7 pm India time every status turns to "out" by itself** (H2-8), so nobody shows "in" overnight because they
  forgot to switch.
* **"Show my status on the website"** (Profile page). When it is off, no dot shows anywhere for that person; they still
  see their own status in the top bar and on the Profile page. The Master's status is shown from the start; a PhD's
  only after they switch this on (PRES-3).
* **Nothing about who anyone is leaves the database.** Visitors get a list of "in/out since" with a 5-letter key per
  member, the same key the member's card on the People page already ends with. No name, email or account number.
* **The booking card** (Stage 10) will show the Master's dot as well; it does not exist yet.

## 2. Where everything is

```text
supabase/migrations/*_status_dots.sql   the switch (set_presence), the 19:00 rule, the status in me() and dashboard()
worker/src/presence.ts                  GET /api/public/presence: the dots for visitors, kept 30 seconds
worker/src/auth.ts                      PATCH /api/presence: the switch, for signed-in members only
src/js/app.js                           the switch in the top bar and the More sheet; the dots on the pages
src/js/account-ui.js                    the "My status" tile on the Profile page
tests/sign-in/status.spec.js            the browser tests (section 4)
worker/test/presence.test.ts            the gatekeeper's tests of the dots
supabase/tests/database/09_presence.test.sql   the database's tests of the switch and the 19:00 rule
```

## 3. The rules and where each one is enforced

| Rule | Enforced by | Tested by |
|---|---|---|
| Only the signed-in member themselves can switch their own status, and only after the email check | database (`set_presence`, `session_ok`) and gatekeeper | pgTAP, unit tests, Data API check, `status.spec.js` |
| The time of a switch is recorded by the database, so nobody can fake "in since" | database (trigger) | pgTAP |
| A status not switched since the last 19:00 India time counts as "out", worked out when read; the page works it out too, so a page left open past 19:00 shows it | database (`presence_now`), `src/js/app.js` | pgTAP at fixed moments |
| Visitors see only those who chose "Show my status on the website" (the Master from the start) | database (`public_presence`) | pgTAP, `status.spec.js` |
| The visitors' answer holds no name, email or id; it stays under 2 kB however many members there are; two cards whose keys collide get no dot (never a dot on the wrong card) | gatekeeper (`presence.ts`) | unit tests |
| Thousands of visitors cause only a few database reads: the answer is kept 30 seconds in the gatekeeper's memory and in Cloudflare's cache (PRES-5) | gatekeeper | unit tests |
| A page opened after a switch shows it within 30 seconds (often at once: the copy of the gatekeeper that made the switch, and Cloudflare's cache in that data centre, forget the old answer straight away). A page left open catches up at its next check, so usually within a minute, at worst 90 seconds (once a minute, PRES-5, plus the 30 seconds an answer is kept) | gatekeeper, `src/js/app.js` | unit tests, `status.spec.js` |
| Only pages with a place for a dot ask, once after the page has loaded and at most once a minute while it is in view (not in a background tab) | `src/js/app.js` | `status.spec.js` (with a simulated clock) |
| Any problem (the database down, an odd answer): no dots and no message; a failed read is not repeated for 10 seconds | gatekeeper, `src/js/app.js` | unit tests, `status.spec.js` |
| A tap shows the new status at once and puts it back, with the reason, if the gatekeeper refuses | `src/js/app.js` | `status.spec.js` |
| The address accepts nothing added to it (`?x=1`), so it cannot be used to get round the cache; requests from other websites are refused | gatekeeper | unit tests, header check |

## 4. Tests

* `npm run test:db`: the switch and the 19:00 rule from the inside (pgTAP), and that a visitor cannot switch
  anyone's status through the Data API.
* `npm test`: the gatekeeper's two addresses (`worker/test/presence.test.ts`, `worker/test/auth.test.ts`).
* `npm run test:sign-in`: `tests/sign-in/status.spec.js` in a real browser on a computer and a phone, dark and light:
  the switch in each place, what a visitor sees straight after a tap, putting it back when refused, "Show my status",
  a session that ended meanwhile, how often pages ask, odd answers, layout shift and accessibility (axe).
* The header check (`scripts/check-headers.mjs`) asks the deployed site for the dots too: JSON, never stored by the
  browser, no cookie, and refused from other websites.

## 5. Speed

* Visitors' JavaScript: the switch and the dots add about 1.4 kB (gzipped); the copy with signing in gave visitors
  2,413 bytes more than the copy without it at Stage 5 (2,511 bytes after Stage 6), within the 3 kB budget (D15).
* One small request (about 60 bytes for a lab of this size, never more than 2 kB) on the home page, PI, People and
  Contact, made after the page has finished loading, so it never slows the page down. Other pages never ask.
* The dots sit on top of the photos (they take no room of their own), so nothing on the page moves when they appear.

## 6. Cloudflare's cache: what to know

Cloudflare's cache (the Cache API) only keeps answers on the site's own domain. On the test address
(`vsr-lab.vsrgroup.workers.dev`) it does nothing, so there only the gatekeeper's memory keeps the answer (Cloudflare
runs a few copies of the gatekeeper in each data centre, so the database is asked a few times more). Once the lab's
domain is connected (docs/CLOUDFLARE.md), both work. Nothing needs to be set up for this.

Cloudflare's documentation on this:
[Using the Cache API (example)](https://developers.cloudflare.com/workers/examples/cache-api/),
[Cache in Workers](https://developers.cloudflare.com/workers/cache/),
[Cache configuration](https://developers.cloudflare.com/workers/cache/configuration/),
[R2 with the Cache API](https://developers.cloudflare.com/r2/examples/cache-api/),
[Introducing the Workers Cache API (blog)](https://blog.cloudflare.com/workers-cache/).

## 7. Defaults used (build context H2)

* **H2-8:** every status turns to "out" at 19:00 India time (13:30 UTC; India has no summer time).
* The status switch stays a plain switch: no "back at 3 pm" or other text (none is asked for in D4).
* Narrow computer screens (1080 to 1439 px wide): for signed-in members the status switch takes the place of
  **Join us** in the top bar, so the menu keeps its room. Visitors still see **Join us** everywhere, and the home
  page and Contact page still invite people to join.
