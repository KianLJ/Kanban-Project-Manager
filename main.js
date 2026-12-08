const { app, BrowserWindow, ipcMain, nativeTheme, dialog } = require('electron');
const { autoUpdater } = require('electron-updater');
const path = require('path');
const fs = require('fs');

const dataFile = () => path.join(app.getPath('userData'), 'data.json');

// Title bar buttons are drawn by Windows; keep their colors in step with the app theme.
const overlay = () => (nativeTheme.shouldUseDarkColors
  ? { color: '#1b1c1f', symbolColor: '#c9cbd1', height: 48 }
  : { color: '#efeeea', symbolColor: '#3a3c42', height: 48 });

ipcMain.handle('load', () => {
  try {
    return { data: JSON.parse(fs.readFileSync(dataFile(), 'utf8')) };
  } catch (err) {
    if (err.code === 'ENOENT') return { data: null };
    // Keep the unreadable file so a bad parse never wipes the user's boards.
    const backup = dataFile() + '.corrupt-' + Date.now();
    fs.copyFileSync(dataFile(), backup);
    return { data: null, error: `Your saved boards could not be read. The file was kept as ${backup}` };
  }
});

ipcMain.handle('save', (_e, data) => {
  // Write to a temp file then rename, so a crash mid-write cannot truncate data.json.
  const tmp = dataFile() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, dataFile());
});

ipcMain.handle('version', () => app.getVersion());

ipcMain.handle('set-theme', (_e, mode) => {
  nativeTheme.themeSource = ['light', 'dark'].includes(mode) ? mode : 'system';
});

const jsonFilter = [{ name: 'Kanban export', extensions: ['json'] }];

// Returns the saved path, or null if the user cancelled.
ipcMain.handle('export-file', async (e, text, defaultName) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    defaultPath: path.join(app.getPath('documents'), defaultName),
    filters: jsonFilter,
  });
  if (canceled || !filePath) return null;
  fs.writeFileSync(filePath, text);
  return filePath;
});

// Returns the file's text, or null if the user cancelled. The renderer validates it.
ipcMain.handle('import-file', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const { canceled, filePaths } = await dialog.showOpenDialog(win, { filters: jsonFilter, properties: ['openFile'] });
  if (canceled || !filePaths.length) return null;
  if (fs.statSync(filePaths[0]).size > 50 * 1024 * 1024) throw new Error('That file is over 50 MB, too large to be a Kanban export.');
  return fs.readFileSync(filePaths[0], 'utf8');
});

ipcMain.handle('focus', (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (win.isMinimized()) win.restore();
  win.focus();
});

app.setAppUserModelId('local.kanban.projectmanager'); // needed for Windows notifications

app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#17181a' : '#f7f6f3',
    titleBarStyle: 'hidden',
    titleBarOverlay: overlay(),
    // The installed app takes its icon from the exe; this covers `npm start`.
    icon: app.isPackaged ? undefined : path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  win.loadFile(path.join(__dirname, 'src', 'index.html'));
  nativeTheme.on('updated', () => win.setTitleBarOverlay(overlay()));

  // Checks GitHub Releases, downloads in the background, installs on next quit.
  // Errors (offline, no release yet) are logged only, so the app still opens.
  if (app.isPackaged) autoUpdater.checkForUpdatesAndNotify().catch((err) => console.error(err));
});

app.on('window-all-closed', () => app.quit());
