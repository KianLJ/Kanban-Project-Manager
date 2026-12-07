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

## Build the .exe

```powershell
npm run dist
```

Output: `dist\Kanban Project Manager 0.1.0.exe` (portable, no installer).
