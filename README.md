# Kanban Project Manager

Desktop kanban board for Windows, built with Electron.

- Multiple boards, lists start as To Do / Doing / Done
- Lists: drag by the grip to reorder or wrap into multiple rows; set a list color
- Labels: named per board, drag to reorder in the Labels dialog
- Cards: title, description, importance (Low to Critical), labels, due dates (overdue in red), checklists
- Ctrl+click cards to select several, then apply labels, importance, move or delete in bulk
- Drag cards between and within lists (dragging a selected card moves the whole selection)
- Data saved to `%APPDATA%\kanban-project-manager\data.json`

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

GitHub Actions builds the installer and publishes a GitHub Release. Installed copies check for updates on launch, download in the background, and install when the app closes.
