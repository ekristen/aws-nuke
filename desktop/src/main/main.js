'use strict';
// Desktop entry: starts the local server on 127.0.0.1 with a per-launch token and opens the window.
const { app, BrowserWindow, shell, Menu, dialog } = require('electron');
const path = require('path');
const { createServer } = require('../server/server');
const { resolveDataDir } = require('../engine/tools');

let win;
let srv;

function resourcesDir() {
  return app.isPackaged ? process.resourcesPath : path.join(__dirname, '..', '..', 'resources');
}

async function start() {
  // The profile folder can be moved in Settings; the choice is kept next to the default folder.
  const defaultDataDir = path.join(app.getPath('userData'), 'data');
  const folderChoiceFile = path.join(app.getPath('userData'), 'folder-choice.json');
  const picked = resolveDataDir(defaultDataDir, folderChoiceFile);
  const dataDir = picked.dir;
  srv = createServer({
    mode: 'desktop', dataDir, resourcesDir: resourcesDir(), version: app.getVersion(),
    defaultDataDir, folderChoiceFile, folderProblem: picked.problem, defaultSaveDir: path.join(app.getPath('documents'), 'Material AWS Nuke'),
    installDir: app.isPackaged ? path.dirname(process.execPath) : path.join(__dirname, '..', '..'),
    onRestart: () => { app.relaunch(); app.exit(0); },
    openPath: (p) => shell.openPath(p),
    showItem: (p) => shell.showItemInFolder(p),
    pickPath: async ({ kind, ext, title, start: from }) => {
      const r = await dialog.showOpenDialog(win, { title: title || (kind === 'file' ? 'Choose a file' : 'Choose a folder'), defaultPath: from, properties: kind === 'file' ? ['openFile'] : ['openDirectory', 'createDirectory'], filters: kind === 'file' && ext && ext.length ? [{ name: ext.join(', '), extensions: ext.map((x) => String(x).replace(/^\./, '')) }, { name: 'All files', extensions: ['*'] }] : undefined });
      return r.canceled || !r.filePaths[0] ? null : r.filePaths[0];
    },
  });
  await new Promise((resolve) => srv.server.listen(0, '127.0.0.1', resolve));
  const port = srv.server.address().port;
  win = new BrowserWindow({
    width: 1440,
    height: 940,
    minWidth: 1100,
    minHeight: 720,
    backgroundColor: '#07060c',
    title: 'Material AWS Nuke',
    show: false,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.once('ready-to-show', () => win.show());
  // Links to AWS sign-in pages open in the user's browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(`http://127.0.0.1:${port}/`)) e.preventDefault(); });
  // The page asks to stay open while a real run is going. Ask before closing instead of closing silently.
  win.webContents.on('will-prevent-unload', (e) => {
    const choice = dialog.showMessageBoxSync(win, {
      type: 'warning',
      buttons: ['Stay on the battlefield', 'Stop the run and close'],
      defaultId: 0,
      cancelId: 0,
      title: 'A real run is in progress',
      message: 'A real run is in progress.',
      detail: 'Closing the window stops aws-nuke part way through. Resources already deleted stay deleted.',
    });
    if (choice === 1) e.preventDefault();
  });
  await win.loadURL(`http://127.0.0.1:${port}/#t=${srv.appToken}`);
}

Menu.setApplicationMenu(null);
app.whenReady().then(start);
app.on('window-all-closed', () => {
  for (const { run } of srv ? srv.runs.values() : []) if (run.status === 'running') run.stop();
  app.quit();
});
