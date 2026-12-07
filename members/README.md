# 👋 Lab members — add or update a profile here

Every person on the website comes from this folder. **Upload a photo and a small
text file with the same name, and the website updates itself in about 2 minutes.**
No coding needed.

```
members/
  2026/                         ← one folder per batch (the year they joined)
    Kota Janardhana Sai.jpg     ← photo
    Kota Janardhana Sai.txt     ← details (same name as the photo)
  2025/
    Sharan B.jpg
    Sharan B.txt
```

## Add yourself (from the GitHub website or app)

1. Open the folder for your batch, e.g. **`members/2026`**.
   *New batch?* Click **Add file → Create new file** and type `2027/Your Name.txt` — the folder is created for you.
2. Click **Add file → Upload files** and drop in **both** files:
   * `Your Name.jpg` — your photo (JPG, PNG or WebP; a normal phone photo is fine, any size)
   * `Your Name.txt` — your details (copy the template below)
3. Click the green **Commit changes** button. Done ✅
   Watch progress under the **Actions** tab — when the tick turns green the site is live.

## The text file

Copy [`_TEMPLATE.txt`](./_TEMPLATE.txt) or this:

```
Name: Anu Raj
Role: BS-MS Major Project Student
ID: IMS23001
Joined: August 2027
From: Kerala
About: One or two sentences about what you work on.
Email: anu@iisertvm.ac.in
```

Only **Name** and **Role** are really needed; leave out any line you don't want shown.

| Line | What it does |
|---|---|
| `Name:` | Full name shown on the card |
| `Role:` | e.g. `PhD Scholar`, `Integrated PhD`, `MSc Project Student`, `BS-MS Major Project Student`, `Postdoctoral Fellow`, `Visiting Student`. The words decide the group (PhD / Project / Postdoc / Visiting). |
| `ID:` | Roll number, e.g. `IMS22150` |
| `Show ID:` | Whether your roll number is shown on the site. Leave the line out (or write `yes`) to show it; write `Show ID: no` to hide it from your card, your profile and what screen readers say. Anything other than yes or no also hides it, to be safe. |
| `Joined:` | e.g. `August 2026` (used for "since …" and ordering) |
| `Left:` | When someone finishes (or will finish), add e.g. `Left: June 2027`. They stay a current member until the end of June 2027 (India time) and move to **Alumni** on 1 July by themselves: the site is rebuilt every night just after midnight. A month that has already passed moves them at once. Write a month and a year (or just a year, which counts until December) |
| `Now:` | Current position of an alumnus, e.g. `Postdoc @ University of Vienna, Austria` |
| `Thesis:` | Thesis title (shown for PhD alumni) |
| `About:` | A sentence or two about your work |
| `From:` | Home town / state |
| `Award:` | One line per award (repeat the line for more) |
| `Email:` / `Website:` | Optional contact links |
| `Focus:` | If the card crops your head, write `Focus: top` (or `center`, `bottom`, or `50% 30%`). Clicking a card always shows the full, uncropped photo. |
| `Alias:` | Other ways your name is printed in papers (e.g. `Alias: Diksha Pandey`), so it is highlighted in the publication list |

## Good to know

* **Photo and text file must have the same name** (`Anu Raj.jpg` + `Anu Raj.txt`). If they don't, the site still tries to match them by the name inside the text file.
* No photo yet? That's fine — a coloured avatar with initials is shown until you add one.
* **iPhone photos:** HEIC files can't be shown in browsers. Use *Settings → Camera → Formats → Most Compatible*, or upload a screenshot/JPG.
* Lines starting with `#` are ignored. Files whose names start with `_` (like `_TEMPLATE.txt`) are ignored.
* Project students who have left can also simply be listed in `content/past-members.txt` (one line each). A line
  there is shown exactly as written, so to hide a roll number, leave out the `(IMS20047)` part of the line.
* How long each kind of member usually stays (BS-MS major, MSc and IPhD projects: until June of the year after
  joining; PhD: no automatic end date) is written in [`content/tenure.txt`](../content/tenure.txt). When members are added
  through the website, their `Left:` line is filled in from it.
* To see who becomes an alumnus when, build the site as it will look on a given day on your own computer:
  `SITE_TODAY=2027-07-01 npm run build` (only for trying out; GitHub always builds for today).
