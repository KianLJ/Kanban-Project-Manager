# Kanban Project Manager

Desktop kanban board for Windows, built with Electron.

- Multiple boards, columns start as To Do / Doing / Done
- Cards: title, description, color labels, due dates (overdue in red), checklists
- Drag cards between and within columns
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
