# ✏️ Website text

Everything written on the website lives in these plain-text files. Edit a file on GitHub
(click it → ✏️ pencil icon → change the text → **Commit changes**) and the site updates in about 2 minutes.

| File | What it controls |
|---|---|
| `lab.txt` | Lab name, home-page headline and intro, address, phone, email, "Join us" text |
| `pi.txt` + `pi.jpg` | Principal Investigator page (bio, positions, education, awards, teaching) — replace `pi.jpg` to change the photo |
| `publications.txt` | All publications. **New papers are added automatically** from the PI's IISER TVM publication page (cover art too). By hand: add a new paper **at the top** (copy any block); numbering and counts update automatically |
| `news.txt` | Group updates / awards (newest first) |
| `research.txt` | Research themes (text, figure, tags). `Figure: esipt`, `isc`, `triplet` or `cpp` shows a built-in animated diagram; `Image: path` shows a picture instead |
| `funding.txt` | Projects, computing facility, software |
| `collaborators.txt` | Collaborators (joint papers are counted automatically) |
| `past-members.txt` | Past project and visiting students (one line each) |
| `tenure.txt` | How long each kind of member usually stays (e.g. BS-MS major, MSc and IPhD project: until June of the year after joining). Members added through the website get their `Left:` date from it |

**Format:** `Key: value` lines. In files with several entries, entries are separated by a line
with three dashes `---`. Lines starting with `#` are comments. Long text can continue on the
next line. Images are referenced by their path, e.g. `Image: assets/images/my-photo.jpg`.

Current members and alumni with profiles are in the [`members/`](../members) folder; photos for
the gallery go in [`gallery/`](../gallery).
