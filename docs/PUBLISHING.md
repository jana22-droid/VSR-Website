# Editing and publishing from the website

Stage 6 of the build (build context D5, D6, PUB-1 to PUB-6, NOTE-4). Last updated: 7 December 2026.

## 1. What this is, in plain words

* **Signed-in lab members change the website on the website.** A small pencil appears on what they may change: a
  PhD on their own card and profile, the Master and the Submaster on every member's card, the Master also on the PI
  page. Visitors never see a pencil and never download the editing code.
* **Nothing changes until "Publish changes".** Each edit waits in a tray at the bottom of the screen
  ("Publish changes (3)", with **Discard** next to it). The tray survives a reload and going to other pages of the
  site, and is forgotten when the tab is closed or the person signs out; closing the tab with changes still waiting
  makes the browser ask first.
* **Publishing makes one commit on GitHub** that names the person, with them as co-author ("Website: Dr. Siva
  updated Sharan B (About, Photo)"), through the website's own GitHub App, which may change the files of this one
  repository and nothing else. The website then rebuilds itself as it does for any change on GitHub. A small chip
  says **"Publishing... live in about 2 minutes"**, then **"Live ✓"**.
* **An edit made on GitHub in the meantime is never overwritten** (PUB-6). Each change carries the text it started
  from; if GitHub's file says something else by now, nothing is published and the person is told which part changed.
  If GitHub already says exactly what was asked (for example when Publish was pressed again because the first answer
  was lost on the way), that part is simply left out, so nothing is ever published twice.
* **Photos are made ready in the browser** (turned upright, at most 2000 pixels on the longest side, JPEG, at most
  1.5 MB), then checked and cleaned again on the server, which also removes hidden camera data (place, camera,
  date).
* **When a publish fails**, nothing on the website changes, the reason is shown at once, an email goes to the
  person, and a small red dot appears on their avatar until they open their Profile page, where **Recent changes**
  shows it (NOTE-4).
* **Not yet:** changing a name, role, ID, Joined or Left, adding or removing members, and galleries. These come in
  Stage 7. **"Show ID"** stays each person's own choice (the Master and the Submaster can set it only for someone
  who has no login).

## 2. Where everything is

```text
src/js/account-edit.js                    the pencils, the editor window, the tray, the chip (signed-in only)
src/js/account-ui.js                      the Profile page's tiles: "My profile" / "PI page", "Recent changes"
src/css/account.css                       their look (loaded only for someone signed in)
worker/src/publish.ts                     the gatekeeper's addresses: /api/publish/read, /api/publish/photo,
                                          /api/publish, /api/publish/<id>, /api/changes
supabase/functions/publish/               server function: reads a profile, takes a photo, makes the commit
supabase/functions/publish-status/        server function: is a publish live yet?
supabase/functions/_shared/publish.ts     what each role may change, the checks, the commit
supabase/functions/_shared/github.ts      the GitHub App sign-in and the few GitHub requests it makes
supabase/migrations/*_publishing.sql      the database's side: publish jobs, limits, Recent changes, the red dot
tests/sign-in/publish.spec.js             the browser tests (section 4)
tests/support/fake-github.mjs             a pretend GitHub for the tests (never the real one)
```

## 3. The rules and where each one is enforced

| Rule | Enforced by | Tested by |
|---|---|---|
| A PhD changes only their own profile: From, About, Email, Website, Awards, Names in papers, Show ID, Photo focus, photo | server function (`editable`) | function tests, `publish.spec.js` |
| The Master and the Submaster change any member's From, About, Email, Website, Awards, Names in papers, Photo focus, Now, Thesis and photo; "Show ID" only for someone without a login | server function | function tests, `publish.spec.js` |
| Only the Master changes the PI page | server function | function tests, `publish.spec.js` |
| Only after the email check of the day; an ended login can change nothing | database (`srv_publisher`) and server function | pgTAP, function tests |
| The browser never names a file: only "me", a card's id or "the PI page", and a field; the server finds the file on GitHub itself | server function | function tests |
| A change made on GitHub in the meantime is never overwritten (PUB-6); a publish sent twice commits once | server function (the "was" check, again just before the commit; what GitHub already says is left out) | function tests, `publish.spec.js` |
| One commit per publish, only the files that change, every other line kept byte for byte; the person as co-author with an address that cannot receive email (`website-login@vsr-lab.invalid`), so no one's real address goes into the history | server function, shared parser | function tests, unit tests |
| At most 60 changes, 20 profiles and 10 photos in one publish; 30 publishes and 40 photos an hour per person | server function, database | function tests, pgTAP |
| Photos: the browser reads any photo it can show (JPEG, PNG, WebP; HEIC on iPhones) and sends one JPEG of at most 2000 pixels and 1.5 MB; the server takes only a JPEG, removes its camera data, and signs it so that only the person who sent it can publish it | browser, then server function | function tests, `publish.spec.js` |
| The GitHub App's token covers this repository's files only, and is never sent to the browser | server function (`github.ts`) | function tests |
| Recent changes: the Master and the Submaster see everyone's, a PhD their own; 25 at a time | database (`recent_changes`) | pgTAP, unit tests |
| A failed publish: red dot until the Profile page is opened, and an email | database, server function | pgTAP, `publish.spec.js` |

## 4. Running and testing it on your own computer (optional)

Everything in docs/SIGN-IN.md, section 4 applies. `npm run auth:start` also points the local server functions at a
**pretend GitHub** on this computer (port 54399) with a made-up App key, made once for this computer only and kept
in `supabase/functions/.env` (in `.gitignore`, never printed). The browser tests start the pretend GitHub
themselves, filled with this repository's own member files and PI page, so `npm run test:sign-in` publishes,
fails and conflicts for real, without ever touching the real GitHub. The local copy cannot rebuild itself, so the
tests mark a publish as rebuilt in the local database to see **"Live ✓"**.

What the browser tests cover (computer and phone, dark and light): the pencil on one's own card only; the editor
opening instead of the profile; the tray through a reload and a page change, with no "Leave site?" question; one commit with exactly the changed lines; the new text
on the page at once; **Live**; Recent changes; a change made on GitHub in the meantime; GitHub not reachable, the
red dot and its clearing; the Master on the PI page and on every card; the Submaster's fields; a visitor never
downloading the editing code; a large photo made smaller, sent and committed without camera data; and accessibility
checks (axe, WCAG 2.1 AA) of the editor.

## 5. Switching it on online (the owner, step by step)

This is done once, together with Claude Code, after step E of docs/SIGN-IN.md (the database and the server
functions on Supabase). Until then the website simply says "Publishing is not set up yet." and changes nothing.

You will make a **GitHub App**: a "robot account" that only this website uses, allowed to change the files of this
one repository and nothing else. You will copy four values into Supabase. Never paste any of them into a chat.

> The button and menu names below are GitHub's as we know them in December 2026. GitHub's help pages could not be
> opened from Claude Code's computer to double-check them, so if a name on your screen differs a little, take the
> nearest match, or stop and ask.

### 5.1 Make the App (about 5 minutes)

1. On your computer, open a browser and sign in to GitHub as the owner of this repository.
2. Open this address: **https://github.com/settings/apps/new**
   (the long way: your round picture at the top right → **Settings** → at the very bottom of the left menu
   **Developer settings** → **GitHub Apps** → the button **New GitHub App**). GitHub may ask for your password or
   your two-step code first; that is normal.
3. **GitHub App name:** type `VSR Lab website` and something of your own after it (for example
   `VSR Lab website publisher`). The name must be unique on all of GitHub; if it says the name is taken, add a
   word.
4. **Homepage URL:** type `https://github.com/jana22-droid/VSR-Website`
5. Leave **Callback URL**, **Setup URL** and the boxes under **Identifying and authorizing users** empty / as they
   are.
6. **Webhook:** find the checkbox **Active** and **untick** it. (The website does not need GitHub to call it.)
   The **Webhook URL** box then disappears or can stay empty.
7. **Permissions** → open **Repository permissions** (click it to unfold the list) → find **Contents** → change
   **Access: No access** to **Read and write**. Change nothing else. GitHub sets **Metadata: Read-only** by itself;
   that is fine and needed.
8. **Where can this GitHub App be installed?** → choose **Only on this account**.
9. Press the green button at the bottom: **Create GitHub App**.

### 5.2 Note the App ID, and make the key (about 2 minutes)

1. You are now on the App's page (**General**). Near the top, under **About**, there is **App ID:** followed by a
   number (for example `1234567`). Leave this tab open; you will copy this number in 5.4.
2. Scroll down to **Private keys** and press **Generate a private key**. Your browser downloads a file ending in
   `.private-key.pem` (into your **Downloads** folder). This file is the App's password: keep it to yourself.

### 5.3 Put the App on this repository only (about 2 minutes)

1. In the App's left menu, click **Install App**.
2. Next to your account name, press **Install**.
3. Choose **Only select repositories**, open the **Select repositories** list, and pick **VSR-Website**.
   (Never choose "All repositories".)
4. Press **Install**.
5. Look at the address bar of the browser. It now ends in `/settings/installations/` and a number (for example
   `.../settings/installations/56789012`). That number is the **installation ID**. Leave this tab open too.

### 5.4 Type the four values into Supabase (about 5 minutes)

1. In another tab, open **https://supabase.com/dashboard**, open the project **vsr-test**, then in the left menu
   **Edge Functions** → **Secrets** (sometimes shown as **Manage secrets**).
2. Add these four, one by one (**Name** on the left, **Value** on the right), then save:

   | Name | Value |
   |---|---|
   | `GITHUB_APP_ID` | the App ID number from 5.2 |
   | `GITHUB_APP_INSTALLATION_ID` | the installation ID number from 5.3 |
   | `GITHUB_REPOSITORY` | `jana22-droid/VSR-Website` |
   | `GITHUB_APP_PRIVATE_KEY` | the whole text of the `.pem` file (below) |

   For the key: open the `.pem` file from **Downloads** with a plain text editor (Windows: right-click → **Open
   with** → **Notepad**; Mac: right-click → **Open With** → **TextEdit**). Select everything (Ctrl+A on Windows,
   Cmd+A on Mac), copy (Ctrl+C / Cmd+C), and paste it into the **Value** box. It must start with
   `-----BEGIN RSA PRIVATE KEY-----` and end with `-----END RSA PRIVATE KEY-----`. If the box squeezes it onto one
   line, that is fine.
3. After saving, **delete the `.pem` file** from Downloads and empty the Recycle Bin / Trash. If it is ever needed
   again, GitHub makes a new one in a second (5.2), and the old one can then be deleted on the App's page.
4. Tell Claude Code "GitHub App done". Claude Code then checks, without seeing any value, that publishing works:
   the website's answer to an editor opening changes from "Publishing is not set up yet." to the profile's text.

### 5.5 If the main branch ever gets protection rules

Today the repository's main branch has no protection rules or rulesets, so nothing else is needed. If rules are
added later (for example "require a pull request before merging"), the website could no longer publish
("GitHub did not accept the change"). Then: repository **Settings** → **Rules** → **Rulesets** → the rule →
**Bypass list** → **Add bypass** → choose the App → save.

## 6. If something goes wrong

| What the person sees | What it means | What to do |
|---|---|---|
| "Publishing is not set up yet." | One of the four Supabase secrets is missing or mistyped | 5.4 again; the `publish` function's log (Supabase → Edge Functions → publish → Logs) names which one, never its value |
| "GitHub did not accept the change (a rule on the main branch)." | A protection rule on main | 5.5 |
| "GitHub could not be reached just now." | GitHub was busy or down | Try again later; nothing was changed |
| "Someone changed ... on GitHub in the meantime" | An edit on GitHub since the editor opened | Reload the page and make the change again |
| "You have published 30 times in the last hour." | The hourly limit | Wait; the message says how long |
| The chip says "Saved on GitHub. The website has not updated yet" | The commit is on GitHub, the rebuild took more than 20 minutes | GitHub → **Actions** → the newest **Deploy** run shows why |
| The App's key was leaked or lost | | App page → **Private keys** → **Generate a private key**, put the new one in Supabase (5.4), then delete the old key on the App page |
