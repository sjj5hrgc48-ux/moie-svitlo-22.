const { app, BrowserWindow, shell, Menu, Tray, nativeImage } = require('electron');

const APP_URL = 'https://sjj5hrgc48-ux.github.io/moie-svitlo-22./';
let win;
let tray;
let isQuitting = false;
let widgetMode = false;

function openExternalLinks(window) {
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
}

function widgetCss() {
  return `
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
  `;
}

function applyMode() {
  if (!win || win.isDestroyed()) return;
  if (widgetMode) {
    win.setMinimumSize(350, 240);
    win.setMaximumSize(520, 360);
    win.setSize(390, 270);
    win.setAlwaysOnTop(true);
    win.setSkipTaskbar(true);
    win.setResizable(true);
    win.setTitle('Моє світло 2.2 — віджет');
    win.webContents.insertCSS(widgetCss()).catch(() => {});
  } else {
    win.setMinimumSize(850, 650);
    win.setMaximumSize(0, 0);
    win.setSize(1180, 850);
    win.setAlwaysOnTop(false);
    win.setSkipTaskbar(false);
    win.setResizable(true);
    win.setTitle('Моє світло 2.2');
    win.loadURL(APP_URL);
  }
  win.center();
  win.show();
  win.focus();
}

function setWidgetMode(enabled) {
  if (!win || win.isDestroyed()) return;
  if (widgetMode === enabled) {
    win.show();
    win.focus();
    return;
  }
  widgetMode = enabled;
  if (enabled) {
    win.webContents.once('did-finish-load', () => {
      win.webContents.insertCSS(widgetCss()).catch(() => {});
    });
    win.loadURL(APP_URL);
    win.setMinimumSize(350, 240);
    win.setMaximumSize(520, 360);
    win.setSize(390, 270);
    win.setAlwaysOnTop(true);
    win.setSkipTaskbar(true);
    win.setTitle('Моє світло 2.2 — віджет');
  } else {
    win.setMinimumSize(850, 650);
    win.setMaximumSize(0, 0);
    win.setSize(1180, 850);
    win.setAlwaysOnTop(false);
    win.setSkipTaskbar(false);
    win.setTitle('Моє світло 2.2');
    win.loadURL(APP_URL);
  }
  win.center();
  win.show();
  win.focus();
}

function createWindow() {
  if (win && !win.isDestroyed()) {
    setWidgetMode(false);
    return;
  }
  win = new BrowserWindow({
    width: 1180, height: 850, minWidth: 850, minHeight: 650,
    backgroundColor: '#090d12',
    autoHideMenuBar: true,
    title: 'Моє світло 2.2',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  win.loadURL(APP_URL);
  openExternalLinks(win);
  win.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      win.hide();
    }
  });
  win.on('closed', () => { win = null; widgetMode = false; });
}

function createTray() {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#17352e"/><path d="M18 3 8 18h7l-1 11 10-16h-7z" fill="#8fe47b"/></svg>';
  tray = new Tray(nativeImage.createFromDataURL('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)));
  tray.setToolTip('Моє світло 2.2');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Відкрити повний графік', click: () => setWidgetMode(false) },
    { label: 'Показати віджет', click: () => setWidgetMode(true) },
    { type: 'separator' },
    { label: 'Вийти з програми', click: () => { isQuitting = true; app.quit(); } }
  ]));
  tray.on('double-click', () => setWidgetMode(true));
}

app.whenReady().then(() => {
  app.setAppUserModelId('ua.moiesvitlo.queue22');
  createWindow();
  createTray();
  app.on('activate', () => createWindow());
});
app.on('before-quit', () => { isQuitting = true; });
app.on('window-all-closed', () => {});
