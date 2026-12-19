const { app, BrowserWindow, shell, Menu, Notification, Tray, nativeImage } = require('electron');
const path = require('node:path');

const APP_URL = 'https://sjj5hrgc48-ux.github.io/moie-svitlo-22./';
let win;
let widget;
let tray;
let isQuitting = false;

function openExternalLinks(window) {
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
}

function createWindow() {
  if (win && !win.isDestroyed()) {
    win.show();
    win.focus();
    return;
  }
  win = new BrowserWindow({
    width: 1180, height: 850, minWidth: 850, minHeight: 650,
    backgroundColor: '#090d12',
    autoHideMenuBar: true,
    title: 'Моє світло 2.2',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  win.loadURL(APP_URL);
  openExternalLinks(win);
  win.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      win.hide();
    }
  });
  win.on('closed', () => { win = null; });
}

function createWidget() {
  if (widget && !widget.isDestroyed()) {
    widget.show();
    widget.focus();
    return;
  }
  widget = new BrowserWindow({
    width: 390,
    height: 270,
    minWidth: 350,
    minHeight: 240,
    maxWidth: 520,
    maxHeight: 360,
    resizable: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    backgroundColor: '#090d12',
    title: 'Моє світло 2.2 — віджет',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  widget.loadURL(APP_URL);
  openExternalLinks(widget);
  widget.webContents.on('did-finish-load', async () => {
    try {
      await widget.webContents.insertCSS(`
        html, body { min-width: 0 !important; background: #090d12 !important; overflow: hidden !important; }
        .app { width: 100% !important; max-width: none !important; margin: 0 !important; padding: 10px !important; }
        header { margin-bottom: 9px !important; }
        .bolt { width: 34px !important; height: 34px !important; border-radius: 10px !important; font-size: 22px !important; }
        h1 { font-size: 17px !important; }
        header button { width: 34px !important; height: 34px !important; font-size: 20px !important; }
        .hero { margin: 0 !important; padding: 13px !important; border-radius: 15px !important; }
        .hero-line { font-size: 8px !important; }
        .hero-status { margin: 13px 0 !important; }
        .hero-status strong { font-size: 31px !important; }
        .hero-status b { font-size: 13px !important; }
        .hero-foot { font-size: 10px !important; padding-top: 9px !important; }
        .notify-strip, .date-head, nav, .card, .legend-card, .warning, footer { display: none !important; }
      `);
    } catch (e) { console.error('Widget styling failed', e); }
  });
  widget.on('closed', () => { widget = null; });
}

function createTray() {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#17352e"/><path d="M18 3 8 18h7l-1 11 10-16h-7z" fill="#8fe47b"/></svg>';
  tray = new Tray(nativeImage.createFromDataURL('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)));
  tray.setToolTip('Моє світло 2.2');
  const menu = Menu.buildFromTemplate([
    { label: 'Відкрити графік', click: createWindow },
    { label: 'Показати віджет', click: createWidget },
    { type: 'separator' },
    { label: 'Вийти з програми', click: () => { isQuitting = true; app.quit(); } }
  ]);
  tray.setContextMenu(menu);
  tray.on('double-click', createWidget);
}

app.whenReady().then(() => {
  app.setAppUserModelId('ua.moiesvitlo.queue22');
  createWindow();
  createTray();
  app.on('activate', () => createWindow());
});

app.on('before-quit', () => { isQuitting = true; });
app.on('window-all-closed', () => {
  // The tray icon keeps the application available in the background.
});
