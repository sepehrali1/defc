const { app, BrowserWindow, shell } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');

if (!app.requestSingleInstanceLock()) app.quit();
let win;

async function start() {
  process.env.TOOLS_DIR = app.isPackaged ? path.join(process.resourcesPath, 'tools') : path.join(__dirname, 'tools');
  process.env.STATIC_DIR = path.join(__dirname, 'site');
  process.env.PORT = '0'; // any free port
  const bridge = await import(pathToFileURL(path.join(__dirname, 'server', 'bridge.mjs')).href);
  const port = await bridge.ready;
  const origin = `http://127.0.0.1:${port}`;
  win = new BrowserWindow({ width: 1360, height: 900, backgroundColor: '#07060f', title: 'Lua Deobfuscator++', autoHideMenuBar: true });
  win.loadURL(`${origin}/?bridge=${encodeURIComponent(origin)}`);
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
}
app.whenReady().then(start);
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => app.quit());
