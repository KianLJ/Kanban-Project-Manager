# Kanban Project Manager

Desktop kanban board for Windows, built with Electron.

- Multiple boards, lists start as To Do / Doing / Done
- Lists: drag by the grip (or use the list menu) to reorder or wrap into multiple rows; set a list color
- Labels: named per board, drag to reorder in the Labels dialog
- Cards: title, notes, importance (Low to Critical), labels, due dates, checklists
- Add cards inline: type, press Enter, keep typing the next one
- Search and filter by text, label, importance and due date
- Undo and redo (Ctrl+Z / Ctrl+Y); cards are archived, not deleted, and can be restored
- Built to help with ADHD: starting a task and staying on it
  - "What now?" (or press F) picks one card for you and says why
  - Focus mode: one card, its next step, and a 5, 15 or 25 minute timer; the board hides while it runs
  - Ctrl+Space parks a distracting thought in an Inbox list without leaving what you are doing
  - Each card shows its next step (the first unchecked checklist item); new cards can take a smallest first step
  - Today's 3: pick up to three cards for the day; everything else stays out of sight until they are done
  - Size tags (5 min, 30 min, 2 h), time focused per card, "done today" count, calm wording for late cards
  - Doing lists default to a limit of 3; the app offers to resume where you left off
- Ctrl+B collapses the sidebar
- Select many cards (Ctrl+click, Shift+click for a range, Ctrl+A, or Space) and change labels, importance, due date or list together, or archive them
- Right-click a card, list or board for its options (Shift+F10 from the keyboard)
- Today view: overdue, due today, due this week and high-importance cards from every board
- Per list: sort by importance, due date or title; set a card limit; mark it as a done list (its cards are never overdue)
- Card templates: save any card as a template, start new cards from it
- Board settings page: details, real stats, lists, labels, templates, export and import
- Export a board or all boards to JSON and import them back (imports add boards, never replace)
- Keyboard shortcuts: press `?` in the app for the list
- A daily Windows notification when cards are due today or overdue
- Light and dark themes, following Windows by default
- Data saved to `%APPDATA%\kanban-project-manager\data.json`

## Reading a full board

- **Overview** (toolbar, or press O) fits every list on one screen and shrinks cards to their titles.
- **Keep cards sorted by** (list menu) re-sorts the list after every change until you pick it again.
- Boards with no done list get a tick on each card: ticked cards are crossed out, smaller, and sink to the bottom.
- On iPad: hold a card for its menu, hold and move to drag it; drag lists by their grip.

## iPad (web app) and sync

The same app runs in a browser and installs to the iPad Home Screen, working offline:

1. One time: on GitHub, open the repo's **Settings > Pages** and set **Source** to **GitHub Actions**.
   Every push to `main` then publishes the web app to `https://kianlj.github.io/Kanban-Project-Manager/`.
2. On the iPad, open that address in Safari, tap **Share > Add to Home Screen**.

On an iPhone the same steps work. On a phone the boards and Today open from the menu button at the top left,
Board / Notes / Research sit at the bottom, lists are swiped sideways, and cards open full screen.

Sync keeps boards the same on every device through a secret gist on your GitHub account:

1. In the app, click **Sync is off** (bottom of the sidebar) and follow the link to create a token with only **gist** ticked.
2. Paste the token and press Connect. Do the same on each device with the same token.

Each device keeps a full copy and works offline. When online it merges with the gist every 30 seconds and after
changes. Edits to different cards on different devices all survive; if the same card is edited on two devices,
the newer edit wins. The token is stored on the device only (never in exports). Build the web app locally with
`npm run build:web` (output in `web-dist/`).

## Notes

Each board has a **Notes** tab next to Board: one note per lecture or session, dated. The Notes page shows them as
cards grouped **By week** or **By topic** (give a note a topic such as "Lectures" next to its title), with a search
that also looks inside attached slides. Open a note to write; **All notes**, **Newer**/**Older** and **New note** sit
above it, even with slides open. Type with light formatting
(`# heading`, `- bullet`, `- [ ] to-do`, `**bold**`), or add a drawing and write with Apple Pencil. Once the Pencil
touches a drawing, fingers on it are ignored, so a resting palm leaves no marks.

Put the cursor on a line and press **Line to card** (or Ctrl+Enter) to add it to the board's first list. The card
remembers its note: the card shows "From the note ...", and the note lists its cards. Today shows the day's notes.

### Lecture slides and documents

Press **Attach slides** in a note (or drop files onto it on the PC) to add PowerPoint (`.pptx`) or Word (`.docx`)
files. Click a file to read it beside the note. Slides are drawn as they look in PowerPoint: pictures (with their crop),
text, shapes, arrows, the template's background and design, tables, charts and SmartArt, each in its place. Switch to
**Text** for tidy cards with each slide's bullets, tables, pictures and speaker notes. Word files are drawn as Word
shows them: fonts, sizes, colours, spacing, numbered and bulleted lists, tables with their borders and shading, and
pictures, on white sheets that start a new sheet at each page break (Word may split long sections into more pages).
Switch to **Text** for a plain reading view. **Add to note** copies a slide's points into your note. Note search
also finds text inside attached files.

The readable text syncs to your other devices. The original file and its pictures stay on the device that added them
(the sync gist is too small for them); use the download button there to open the original. Older `.ppt` and `.doc`
files need saving as `.pptx` or `.docx` first.

### Notes from Claude

Press **Claude notes** in a note to have Claude write a summary, key points, definitions, likely exam topics and a
to-do list (naming matching cards) from the note's attached files and your board. The first time, paste an API key
from your Anthropic account ([console.anthropic.com](https://console.anthropic.com/settings/keys)). The key stays on
that device: it is not synced or exported. The dialog lists what will be sent to Anthropic and roughly what it costs
before anything is sent; untick anything you want to keep back. Claude's notes are added below what you wrote.

## Research and references

Each board has a **Research** tab for the articles, books and web pages you use. Paste a DOI, an ISBN or a web
link and press **Look up** to fill in the authors, title, year and publisher (from Crossref or Open Library; only
what you paste is sent), or fill a source in by hand. Each source keeps quotes with page numbers, your own notes, a
status (To read, Reading, Read) and tags.

References use Harvard style. **Copy reference**, **Copy citation** and **Copy with citation** (for a quote) are on
each source, and **Reference list** copies the list for the sources shown, A to Z, keeping italics when pasted into
Word or Google Docs. Filter by a tag (for example the assignment) first to get the list for one piece of work.

In a note, **Cite** inserts a citation such as (Smith, 2023, p. 4) where the cursor is and lists the source under
the note. A card's **Sources** section links sources to an assignment. Each source shows where it is used.

The desktop app reads a web page's title, author and date itself. The iPad web app can only read DOIs and ISBNs;
for other links it saves the link and today's date, and you add the rest.

## Notifications

Click **Notifications** in the sidebar: a morning summary, reminders at a card's due time (set the time next to
the due date), an afternoon nudge if Today's 3 are still open, and the focus timer. The desktop app and open
browser tabs check every minute.

For the iPad Home Screen app to get reminders while it is closed, a scheduled GitHub Action
(`.github/workflows/notify.yml`, every 15 minutes, can run late) sends them by Web Push. One-time setup, in the repo's
**Settings > Secrets and variables > Actions**:

- `GIST_TOKEN`: a GitHub token with only the **gist** scope (the same kind sync uses).
- `VAPID_PRIVATE_KEY`: the private push key. Its public half is in `src/notify.js`.

GitHub pauses scheduled workflows after 60 days with no commits; re-enable it on the Actions tab if that happens.

## Develop

```powershell
npm install
npm start
```

## Test

```powershell
npm test
```

## Build the installer locally

```powershell
npm run dist
```

Output: `dist\Kanban Project Manager Setup <version>.exe`.

## Release an update

1. Bump `version` in `package.json` and commit.
2. Tag and push:

```powershell
git tag v0.3.0
git push origin v0.3.0
```

GitHub Actions builds the installer and publishes a GitHub Release. Installed copies check on launch and every 4 hours, show download progress in the sidebar, then offer **Restart now** (the app installs silently and reopens). If you skip that, the update installs when the app closes. The first launch on a new version shows "Updated to version X". Click the version number in the sidebar to check by hand.
