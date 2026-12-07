# Cloudflare: the test site, previews, and the one-time set-up

Stage 1 of the build (build context, Part E); the lab's domain in section 8. Last updated: 7 December 2026.

## 1. What this is, in plain words

* **The same website, served by Cloudflare as well.** Every time `main` changes, GitHub builds the site once and
  publishes exactly the same files to two places:
  * **GitHub Pages**: https://jana22-droid.github.io/VSR-Website/, still the real address;
  * **the Cloudflare test site**: https://vsr-lab.vsrgroup.workers.dev/, hidden from search engines.
* **The real address moves to Cloudflare at the launch**, on the lab's own domain (build context E4). Until then
  nothing changes for visitors. Cloudflare is slower from India today; the owner chose it anyway (below).
* **Every pull request gets its own preview address** (`https://pr-<number>-vsr-lab.vsrgroup.workers.dev/`),
  written on the pull request, so a change can be seen exactly as Cloudflare will serve it before saying yes.
* **Security and caching headers** come with every page and file on Cloudflare (docs/SECURITY.md, sections 2 and 7).
  GitHub Pages cannot send them, which is one reason for the move.
* **The gatekeeper** (a small program called a Worker) runs only for addresses starting with `/api/`. There is
  nothing there yet; sign-in arrives in later stages. Everything else is served straight from Cloudflare's
  network, free and without limits.

### The owner's decision (4 December 2026)

* **Everything goes to Cloudflare:** the public pages and, from Stage 4, sign-in and the back office (`/api/`), on
  the lab's own domain. The other option (public pages stay on GitHub Pages, Cloudflare only for `/api/`) was not
  chosen.
* **This sets the speed rule (build context E3) aside.** Measured from India on 4 December 2026, a typical request
  to the Cloudflare test site took 206 ms on the IISER network and 321 ms on Jio, against 37 ms and 102 ms on
  GitHub Pages (docs/BASELINE.md, section 6). The cause is the route, not the site: both networks reach Cloudflare
  in France (MRS) or the USA (EWR) instead of India. Caching headers, compression and the number of files are not
  the cause (the header check passes all 124 checks, with compression and HTTP/3).
* **Before the real address moves,** the speed is measured again from India, on the lab's domain, with
  `tools/speed-test.html`, so the switch is made knowing the numbers.
* **The GitHub questions wait for the launch:** whether the repository becomes private, whether GitHub Pro is
  needed, and the forwarding repository for the old address (E4). Until then the repository stays public and
  GitHub Pages stays the real address.

## 2. The one-time set-up (the owner, about 15 minutes)

You need: a computer with a web browser, your phone (for two-step sign-in), and about 15 minutes.
**Golden rule: the key you make in step D is typed or pasted in exactly one place, the GitHub page in step E.
Never into a chat (not even to Claude Code), an email, a file, or a screenshot.**

Cloudflare sometimes renames its buttons. If a button below has a slightly different name, pick the one that
means the same thing. If you get stuck, tell Claude Code which step and what you see (in words, never the key).

### A. Make the Cloudflare account and protect it

1. Open **https://dash.cloudflare.com/sign-up** in your browser.
2. Type your email address and a new, strong password (a password manager is best). Click **Sign up**
   (or **Create account**).
3. Open your email. Cloudflare sends a message; click the link in it to confirm your address.
4. Back in Cloudflare, click the **round profile icon at the top right** → **My Profile** → **Authentication**
   (on the left).
5. Under **Two-Factor Authentication**, click to set it up. Open your authenticator app on your phone
   (for example Google Authenticator or Microsoft Authenticator), scan the square code on the screen, and type the
   6-digit number the app shows.
6. Cloudflare shows **backup codes**. Print them or save them in your password manager. Do not keep them in the
   repository or in an email.

### B. Choose your workers.dev name

7. In the menu on the left, click **Workers & Pages** (it may sit under **Compute (Workers)**).
8. Look for **Subdomain** (it ends in `.workers.dev`), usually on the right side of that page.
   * If there is no name yet (it says **Set up**, or you are asked to choose one), type a short name, for example
     `vsrgroup`, and confirm. Your test site will then be `https://vsr-lab.vsrgroup.workers.dev/`.
   * If there already is a name, keep it.
9. Write the name down. It is **not** a secret; you will tell it to Claude Code.

### C. Copy your Account ID

10. On the same **Workers & Pages** page (or on your account's home page), find **Account ID**, a long mix of
    letters and numbers. Click the **copy** icon next to it. Keep this browser tab open; you paste it in step E.
    (The Account ID is not a secret, but it is kept next to the key anyway.)

### D. Make the deploy key (an "API token") that can only publish the website

These steps follow Cloudflare's new design (late 2026). The page is called **Create token** and has a
**Policies** list.

11. Open **User settings** (from the person icon at the top right) → **API credentials** → **API tokens**, then
    click the blue **Create token** button.
12. **Token name:** type `GitHub deploy (vsr-lab)`.
13. **Policies:** click **Start from scratch** (the row marked *Custom*). A small menu opens: click
    **Start with an Account policy**. Do not pick the ready-made **Edit Cloudflare Workers** row: it gives the key
    13 permissions, and it needs one.
14. **Which account:** at the top of the policy it says **Include · All accounts**. If you can click it and pick
    your own account, do so; if not, leave it (your new account is the only one).
15. **Permissions:** click the search box, type `Workers Scripts`, and tick **Edit** on **Workers Scripts**
    (if the word is **Write** instead of Edit, tick that). Tick nothing else.
16. **Token expiration:** click **1 year**. Write the end date down; you will put it in docs/SECURITY.md,
    section 5 (Claude Code can do this for you if you tell it the date).
17. **Client IP address filtering:** leave it empty (GitHub's machines change address).
18. Click **Continue to summary**. Check that it lists only *Workers Scripts* with *Edit* (and your account), then
    click **Create Token**.
19. Cloudflare shows the key **once**. Click **Copy**. Do not take a screenshot of this screen, do not close this tab
    yet, and do not paste the key anywhere except in step E.

### E. Give the key to GitHub (and only to GitHub)

20. In a new browser tab, open **https://github.com/jana22-droid/VSR-Website** and sign in.
21. Click **Settings** (the tab with the gear, at the top of the repository).
22. In the menu on the left, click **Environments** → **New environment**.
23. **Name:** type `production` exactly (all small letters) → **Configure environment**.
24. Leave **Required reviewers** switched off and **Deployment branches and tags** on **No restriction**
    (the previews for pull requests need the key too).
25. Scroll down to **Environment secrets** → **Add environment secret**.
    * **Name:** `CLOUDFLARE_API_TOKEN` (exactly; capitals and underscores)
    * **Value:** paste the key from step 19 (Ctrl+V, or Cmd+V on a Mac)
    * Click **Add secret**.
26. Click **Add environment secret** again.
    * **Name:** `CLOUDFLARE_ACCOUNT_ID`
    * **Value:** paste the Account ID from step 10
    * Click **Add secret**.
27. Go back to the Cloudflare tab with the key and close it. From now on the key lives only inside GitHub. (If it is
    ever needed again, Cloudflare can make a new one; there is no way to read the old one back, which is good.)
28. Tell Claude Code: **"Cloudflare is set up, my workers.dev name is …"**. Never send the key itself.

## 3. What happens next (Claude Code does this)

1. It re-runs the Cloudflare preview on the open Stage 1 pull request. Because there is no test site yet, that
   first run **creates the test site**, checks every header on it (about 120 checks), and writes its address on the
   pull request.
2. It puts the label `speed-check` on the pull request. GitHub then measures GitHub Pages and the test site one after
   the other from the same machine (build context E3) and shows the two side by side with a verdict.
3. It reports the numbers to you (docs/BASELINE.md, section 6). The real address moves to Cloudflare at the
   launch, after one more measurement on the lab's domain (section 1, "The owner's decision").

## 4. Every day afterwards

* **A change to `main`** (you editing a text file, a new photo, a new paper found by the IISER check): about two
  minutes later both GitHub Pages and the test site show it. The Actions tab shows a job **Cloudflare test site**
  after **deploy**; a green tick means the files were published and their headers checked.
* **Every night at 00:20 India time** both copies are rebuilt from `main`, even if nothing changed, so a member
  whose `Left:` month has just ended moves to Alumni by itself. The Actions tab shows it as a **scheduled** run.
* **A pull request**: a comment titled **Cloudflare preview** appears with the preview's address, and is updated on
  each new push. The real site does not change until the pull request is merged.
* **A speed check** at any time: Actions tab → **Speed comparison** → **Run workflow** → **Run workflow**
  (leave the address empty for the test site). The result is on the run's page, under **Summary**.

## 5. If something goes wrong

| You see | What it means | What to do |
|---|---|---|
| A grey note **"Cloudflare is not set up yet"** | GitHub found no key in the `production` environment | Check step E: the environment must be called `production` and the two secrets exactly `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` |
| **Authentication error** (code 10000), or **"Unable to authenticate request"** | The key is wrong, has expired, or lacks the permission | Make a new key (steps 11–19), then GitHub → Settings → Environments → production → `CLOUDFLARE_API_TOKEN` → ✏️ → paste → **Update secret** |
| **"You need to register a workers.dev subdomain"** | Step B was skipped | Do step B, then ask Claude Code to re-run the job |
| **Header check** failed (red cross) | A page or file is missing a security or caching header | Nothing to do: tell Claude Code; it fixes the cause. The real site (GitHub Pages) is not affected |
| **Header check** failed on `connection: TLS 1.0 refused` or `TLS 1.1 refused` (on the lab's domain) | The domain still accepts the two oldest lock types (SSL Labs would give B) | Section 7, steps 1 to 6 |
| **Check the lab's domain** failed (red cross) | The domain is not connected, a move from www or http:// is missing or wrong, or a header is wrong there | Section 8, "If the domain check fails" |
| The key was pasted somewhere it should not be | Treat it as leaked | docs/SECURITY.md, section 6, "The Cloudflare key leaked" |

## 6. For whoever looks after the site later

| What | Where |
|---|---|
| Cloudflare settings (name `vsr-lab`, files from `_site`, 404 page, Worker only for `/api/*`, workers.dev and previews on) | `wrangler.jsonc` |
| The gatekeeper and its tests | `worker/src/index.ts`, `worker/test/` (run by `npm test`) |
| Security and caching headers, Content Security Policy (with the hashes of the inline code) | `scripts/lib/headers.mjs`, written to `_site/_headers` by `npm run build` |
| Header check (run against any copy: `npm run check-headers -- <address ending in />`) | `scripts/check-headers.mjs` |
| Domain check (the moves from www and http://, then the header check on the domain: `node scripts/check-domain.mjs <domain>`) | `scripts/check-domain.mjs`, `scripts/lib/domain.mjs` (tested in `tests/unit/domain.test.mjs`) |
| The lab's domain and www (custom domains of `vsr-lab`), the www rule, DNS, DNSSEC | Cloudflare's dashboard only (section 8), never `wrangler.jsonc` |
| Launch switch: until `SITE_LIVE` = `on`, every Cloudflare address sends `X-Robots-Tag: noindex` | GitHub → Settings → Secrets and variables → Actions → Variables; read by `scripts/lib/headers.mjs` |
| Which TLS versions an address accepts (used by the header check; tested in `tests/unit/tls.test.mjs`) | `scripts/lib/tls.mjs` |
| Publishing the test site after each build of `main` (also the nightly rebuild at 00:20 India time) | `.github/workflows/deploy.yml`, job `cloudflare` |
| Previews for pull requests (the first run creates the test site) | `.github/workflows/cloudflare-preview.yml` |
| Speed comparison | `.github/workflows/speed-compare.yml`, `scripts/measure.mjs`, `scripts/compare-speed.mjs` |
| Speed test from your own computer (for India: double-click, press Start) | `tools/speed-test.html` |

**The Cloudflare copy on your own computer:** `npm run cloudflare` builds the site and serves it at
http://localhost:8787/ exactly as Cloudflare would (headers, 404 page, `/api/`), with no account needed. In a second
window: `npm run check-headers -- http://127.0.0.1:8787/`, or
`E2E_BASE=http://127.0.0.1:8787/ npm run test:e2e` for every browser test.

**Caching (build context E1):** pages and page parts `public, max-age=0, must-revalidate` (Cloudflare's default:
the browser asks each time and gets a tiny "not changed" answer when nothing changed); files whose names carry a
fingerprint (`js/`, `css/`, `fonts/*.woff2`, `img/`) `public, max-age=31536000, immutable`; `/api/` `no-store`.
Page parts live at `parts/<page>/` because Cloudflare would first redirect `parts/<page>.html` to
`parts/<page>`, costing a round trip each.

**Edge settings (E1):** HTTP/3 and automatic compression are on by default on workers.dev; the header check confirms
both on the real Cloudflare addresses. On the lab's domain they are on by default as well, and the domain check
(section 8) confirms both after every publish.

## 7. The lab's domain: the connection settings for an A+ at SSL Labs (done, December 2026)

SSL Labs (https://www.ssllabs.com/ssltest/) grades the connection itself: which versions of the lock (TLS) the
server accepts, the certificate, and the "HTTPS only" header. On 4 December 2026 the preview got **B** on all four
Cloudflare servers, for one reason only: *"This server supports TLS 1.0 and TLS 1.1. Grade capped to B."* Everything
else was already at the top: TLS 1.3 with post-quantum key exchange, a trusted certificate with no chain issues,
forward secrecy ("ROBUST"), no known weakness, and HSTS "with long duration". On workers.dev the old versions are
Cloudflare's own setting, which no account can change, so the test site and the previews stay at B. On the lab's
domain it is one setting, and the grade becomes **A+** (the "+" comes from the HSTS header the site already sends).

Switching the old versions off loses no real visitor: only browsers from about 2013 still need them (Android 4.3 and
older, Internet Explorer 10 and older, Safari 6 on OS X 10.8), and those cannot run the site's scripts anyway.

The owner did these steps in December 2026. They stay here for the record, and for Dr. Siva's own account at the
launch:

1. Open https://dash.cloudflare.com and sign in.
2. Click the lab's domain in the list.
3. In the menu on the left, click **SSL/TLS**, then **Edge Certificates**. (Cloudflare moves its menus from time to
   time. If you cannot find it, type **Minimum TLS** into the search box at the top of the page.)
4. **Always Use HTTPS**: switch it **On**.
5. **Minimum TLS Version**: choose **TLS 1.2**. If a **Save** button appears, press it.
6. **TLS 1.3**: make sure it is **On**.
7. **HTTP Strict Transport Security (HSTS)**: leave it as it is (off). The site already sends its own
   (docs/SECURITY.md, section 7); a second setting could send a different value.
8. Check: open https://www.ssllabs.com/ssltest/, type the lab's domain, press **Submit** and wait (about a minute per
   server). Every row should show **A+**.

The header check repeats the main part of step 8 after every publish: on the lab's domain it fails if TLS 1.0 or 1.1
is accepted, or if TLS 1.2 or 1.3 is missing. On workers.dev it prints a note instead, because nobody can change it
there.

Not part of the grade, nothing to do: "DNS CAA: No"; "OCSP stapling: No" (the certificate publishes revocations as a
list only, see "Revocation information: CRL" in the report, so there is nothing to staple); and the four TLS 1.2
suites marked "WEAK" (older CBC suites Cloudflare keeps for old devices; they still have forward secrecy).

## 8. The lab's domain: connecting it to the website (from 7 December 2026)

**What is decided (build context E1):** the website lives at the address **without www**
(`https://<the lab's domain>/`). The address **with www** moves there by itself and keeps the rest of the address:
`www.<domain>/people/` opens `<domain>/people/`. (One address for everything is what search engines and the "HTTPS
only" header both work best with; www stays as a door that leads to it.)

**Until the launch, the domain stays out of search engines.** Every Cloudflare address, the domain included, sends
`X-Robots-Tag: noindex`, so Google keeps showing GitHub Pages, the real site, and never lists a copy that is still
being built. This needs nothing from you: it is how every build is made until the repository variable `SITE_LIVE` is
set to `on` at the launch (below). A wrongly written `SITE_LIVE` stops the build instead of guessing.

**Already done by the owner (December 2026):**

| What | Where you can see it in Cloudflare |
|---|---|
| The domain, bought at Cloudflare; auto-renew on; DNSSEC **Active** | **Domain Registration**; the domain → **DNS** → **Settings** |
| www connected to the website (a row of type **Worker**, value `vsr-lab`) | the domain → **DNS** → **Records** |
| Section 7's connection settings, plus Automatic HTTPS Rewrites and Certificate Transparency Monitoring | the domain → **SSL/TLS** → **Edge Certificates** |
| The email records for `mail.<domain>` (Resend) and the two "no email from here" records | the domain → **DNS** → **Records** (docs/SECURITY.md, section 8) |
| The bot check (Turnstile) knows the domain | **Turnstile** → the widget → **Hostname Management** |

Four steps are left, about 10 minutes in all. Do them in this order. Cloudflare moves its menus from time to time:
if a name below is not there, type it into the search box at the top of the Cloudflare page.

### Step 1. Connect the address without www to the website

1. Open https://dash.cloudflare.com and sign in.
2. In the menu on the left, click **Workers & Pages** (it may be under **Compute**, or called **Workers**).
3. In the list in the middle, click **vsr-lab**.
4. At the top, click the **Settings** tab.
5. Find the box **Domains & Routes**. Click **+ Add** (or **Add**) in that box.
6. A panel opens on the right. Click **Custom domain**.
7. In the box, type the domain alone: no `www.`, no `https://`, no `/` at the end.
8. Click **Add domain** (or **Add Custom Domain**).
9. The box **Domains & Routes** now lists two custom domains: the one you just added and the www one from before.
   **Leave the www one there.** The certificate (the lock) for the new one is made by Cloudflare by itself, free, in
   a few minutes. Do not buy anything if a page offers it.

If Cloudflare refuses because the name "already has a record", do not delete anything: send Claude Code a
screenshot of the message.

### Step 2. Make www move to the address without www

1. Click the **Cloudflare logo** at the top left, then click the lab's domain in the list.
2. In the menu on the left, click **Rules**, then **Overview**.
3. Look for **Templates** (a button or a tab) and click it. In the list, click **Redirect from WWW to Root**, then
   **Use template** (or the template's name again). If there is no Templates button: click **Create rule** →
   **Redirect Rule**, and on the form that opens, choose the template **Redirect from WWW to Root** if offered.
4. The form is now filled in. Check that it says exactly this, and change nothing else:

   | On the form | Must say |
   |---|---|
   | If incoming requests match… | **Wildcard pattern** |
   | Request URL | `https://www.*` |
   | Then… Target URL | `https://${1}` |
   | Status code | **301** |
   | Preserve query string | ticked |

   (No template anywhere? Type the same values into the empty form yourself, with any rule name, for example
   `www to the address without www`.)
5. Click **Deploy** (or **Save**).

The rule only catches `https://www…`. A visitor who types `http://www…` is first moved to `https://www…` by
**Always Use HTTPS** (section 7), and then by this rule: two quick moves, both automatic.

### Step 3. Tell GitHub the domain, so it checks it after every publish

1. Open https://github.com/jana22-droid/VSR-Website and sign in.
2. Click **Settings** (the tab with the gear, at the top right of the repository).
3. In the menu on the left, click **Secrets and variables**, then **Actions**.
4. Click the **Variables** tab (not Secrets: a website's address is not a secret).
5. Click **New repository variable**.
6. **Name:** `SITE_ADDRESS`. **Value:** the domain alone (no `www.`, no `https://`, no `/`).
7. Click **Add variable**.

From the next publish, the job **Cloudflare test site** has a step **Check the lab's domain**. It runs
`scripts/check-domain.mjs`: the four ways in (`https://`, `http://`, `www`, `http://www`) must each end at the page
itself on `https://<domain>/` with permanent moves (301), keeping the rest of the address, and then the full header
check runs on the domain (security headers, TLS 1.2 and 1.3 offered and 1.0 and 1.1 refused, and "noindex" until the
launch). Note: the repository is public, so the domain is printed in the public Actions log. It is public anyway
(every certificate is listed in public logs), and it is the lab's address.

### Step 4. See it work with your own eyes

1. Open a **private window** in your browser (Chrome: **Ctrl+Shift+N**; Mac: **⌘+Shift+N**; Safari: **File → New
   Private Window**). A private window forgets old visits, so it shows what a new visitor sees.
2. In the address bar, type `www.` + the domain + `/people/` and press **Enter**.
3. The People page opens, and the address bar now shows the domain **without** www, still ending in `/people/`.
4. Type the domain alone and press **Enter**: the home page opens, with the lock next to the address.
5. Close the private window.
6. Optional: Actions tab → **Build & deploy website** → **Run workflow** → **Run workflow**. After about 3 minutes,
   open the run, then the job **Cloudflare test site**: the step **Check the lab's domain** has a green tick.

### Step 5 (a look, nothing to change). The free firewall rules

Build context C9 asks for Cloudflare's free firewall rules. Cloudflare switches them on by itself for every domain.
To see it: the domain → **Security** → **Settings** → in the filter, choose **Web application exploits** → the row
**Cloudflare Free Managed Ruleset** (or **Cloudflare managed ruleset**) says **On** / **Enabled**. If it is off,
send Claude Code a screenshot before switching anything.

### If the domain check fails

| The step "Check the lab's domain" says | What it means | What to do |
|---|---|---|
| `https://<domain>/ answers itself: … answered 5xx instead of the page (200)` (often 522 or 530) | The address without www is not connected to the website yet | Step 1; wait 5 minutes; run the workflow again |
| `www moves …: ends at https://www.<domain>/… instead of https://<domain>/…` | The www rule is missing or switched off | Step 2 (Rules → Overview: the rule must be listed and **On**) |
| `… a temporary move (it should be 301, permanent)` | The rule's status code is not 301 | Rules → click the rule → **Edit** → Status code **301** → **Save** |
| `ends at https://<domain>/ instead of https://<domain>/people/?from=domain-check` | The rule throws away the rest of the address | The Target URL must be exactly `https://${1}`, and **Preserve query string** ticked |
| `http://<domain> moves to https://…: ends at http://…` | **Always Use HTTPS** is off | Section 7, step 4 |
| `moves to another address` | A rule sends visitors somewhere else | Send Claude Code a screenshot of Rules → Overview; change nothing |
| `connection: TLS 1.0 refused` or `TLS 1.1 refused` | The oldest lock types are allowed again | Section 7, step 5 |
| `kept out of search engines … (sent: no X-Robots-Tag)` | Before the launch, the domain is not telling search engines to stay away | Tell Claude Code; nothing to change in Cloudflare |
| `SITE_ADDRESS should be the domain without www` (or `… the domain alone`) | The variable is written wrongly | Step 3: click the pencil next to `SITE_ADDRESS` and write the domain alone |

The real site (GitHub Pages) is never affected by any of these.

### Why the domain is not written in `wrangler.jsonc`

Custom domains can also be listed in `wrangler.jsonc`, but then every publish replaces Cloudflare's list with the
file's, and the publishing key would need more rights than "change the Worker's code". Kept in the dashboard, a
publish leaves them exactly as they are (checked in wrangler 4.171.0: it only touches custom domains when the file
lists some). `tests/unit/domain.test.mjs` fails if `routes` ever appears in the file.

### At the launch (not now)

These belong to the launch day (build context G2, step 9), with the rest of the launch list (docs/HANDOVER.md,
written in Stage 11). If the domain
moves to Dr. Siva's own Cloudflare account first (G2, step 2), steps 1 to 3 above are done again there.

1. **Speed from India, on the domain** (build context E3; section 1, "The owner's decision"): `tools/speed-test.html`
   with the domain, on the IISER network and on mobile data.
2. **Open the doors to search engines:** GitHub variable `SITE_LIVE` = `on` (Settings → Secrets and variables →
   Actions → Variables → New repository variable). From the next publish the domain has no "noindex"; the workers.dev
   addresses keep it, and the header check checks both.
3. **Tell search engines which address is the real one:** `content/lab.txt` → `SiteURL: https://<domain>/` (every
   page's canonical address and its link previews follow it).
4. **A week later**, once HTTPS has been stable: Claude Code adds `preload` to the HSTS header, then the domain is
   submitted at https://hstspreload.org (build context C8). That list checks the header on the address without
   www. Because the website itself answers there, it is the site's own header (with `preload` added) that it reads;
   had www been the main address, Cloudflare's move would answer there instead, without that header.
5. **The old address forwards to the new one** (build context E4).
