const { app, BrowserWindow, ipcMain } = require('electron');
const { autoUpdater } = require('electron-updater');
const path = require('path');
const fs = require('fs');

const dataFile = () => path.join(app.getPath('userData'), 'data.json');

ipcMain.handle('load', () => {
  try {
    return JSON.parse(fs.readFileSync(dataFile(), 'utf8'));
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    // Keep the unreadable file so a bad parse never wipes the user's boards.
    fs.copyFileSync(dataFile(), dataFile() + '.corrupt-' + Date.now());
    return null;
  }
});

ipcMain.handle('version', () => app.getVersion());

ipcMain.handle('save', (_e, data) => {
  // Write to a temp file then rename, so a crash mid-write cannot truncate data.json.
  const tmp = dataFile() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, dataFile());
});

app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: 1300,
    height: 820,
    backgroundColor: '#15171c',
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js') },
  });
  win.loadFile(path.join(__dirname, 'src', 'index.html'));

  // Checks GitHub Releases, downloads in the background, installs on next quit.
  // Errors (offline, no release yet) are logged only, so the app still opens.
  if (app.isPackaged) autoUpdater.checkForUpdatesAndNotify().catch((err) => console.error(err));
});

app.on('window-all-closed', () => app.quit());
