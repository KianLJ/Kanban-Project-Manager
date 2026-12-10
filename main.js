const { app, BrowserWindow, ipcMain, nativeTheme, dialog, shell, net } = require('electron');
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

// Research look-up: read a web page the user pasted, for its title, author and date. Web pages only, 3 MB at most.
ipcMain.handle('fetch-page', async (_e, url) => {
  if (typeof url !== 'string' || !/^https?:\/\//i.test(url)) throw new Error('Only web links can be read.');
  const res = await net.fetch(url, { signal: AbortSignal.timeout(10000), headers: { Accept: 'text/html' } });
  if (!res.ok) throw new Error(`The page answered ${res.status}.`);
  if (!/html/i.test(res.headers.get('content-type') || '')) throw new Error('That link is not a web page.');
  return (await res.text()).slice(0, 3 * 1024 * 1024);
});

ipcMain.handle('focus', (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  if (win.isMinimized()) win.restore();
  win.focus();
});

/* ---------- Updates ----------
   The app shows every step: checking, downloading with progress, ready to restart, up to date, failed.
   States: dev | idle | checking | current | downloading | ready | error. `manual` marks a check the user asked for. */

let update = { state: app.isPackaged ? 'idle' : 'dev' };
let manualCheck = false;

function sendUpdate(next) {
  update = { ...next, manual: manualCheck };
  for (const w of BrowserWindow.getAllWindows()) w.webContents.send('update', update);
}

function checkForUpdates(manual = false) {
  if (!app.isPackaged || ['downloading', 'ready'].includes(update.state)) return;
  manualCheck = manual;
  // Failures arrive through the 'error' event; this catch only stops an unhandled rejection.
  autoUpdater.checkForUpdates().catch(() => {});
}

function setupUpdater() {
  if (!app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true; // closing the app also installs a downloaded update
  autoUpdater.on('checking-for-update', () => sendUpdate({ state: 'checking' }));
  autoUpdater.on('update-not-available', () => sendUpdate({ state: 'current' }));
  autoUpdater.on('update-available', (info) => sendUpdate({ state: 'downloading', version: info.version, percent: 0 }));
  autoUpdater.on('download-progress', (p) => sendUpdate({ state: 'downloading', version: update.version, percent: Math.floor(p.percent) }));
  autoUpdater.on('update-downloaded', (info) => sendUpdate({ state: 'ready', version: info.version }));
  autoUpdater.on('error', (err) => {
    const offline = /ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ERR_INTERNET|ERR_NAME_NOT_RESOLVED|ERR_NETWORK/i.test(String(err?.message));
    sendUpdate({ state: 'error', wasDownloading: update.state === 'downloading', version: update.version,
      message: offline ? 'You appear to be offline.' : 'GitHub could not be reached or the download failed.' });
  });
  checkForUpdates();
  setInterval(() => checkForUpdates(), 4 * 60 * 60 * 1000); // long sessions still hear about new versions
}

ipcMain.handle('update-status', () => update);
ipcMain.handle('update-check', () => { checkForUpdates(true); return update; });
// Silent install, then reopen the app: the user sees it close and come back on the new version.
ipcMain.handle('update-install', () => { if (update.state === 'ready') setImmediate(() => autoUpdater.quitAndInstall(true, true)); });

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
  // Links (the GitHub token page, a source's web page) open in the user's browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  nativeTheme.on('updated', () => win.setTitleBarOverlay(overlay()));

  // Wait for the page so it hears the first update events.
  win.webContents.once('did-finish-load', setupUpdater);
});

app.on('window-all-closed', () => app.quit());
