const { app, BrowserWindow, shell, Menu, Tray, nativeImage, ipcMain, screen } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const APP_URL = 'https://sjj5hrgc48-ux.github.io/moie-svitlo-22./';
const WIDGET_WIDTH = 390;
const WIDGET_HEIGHT = 224;
const STATE_FILE = path.join(app.getPath('userData'), 'widget-position.json');

let win;
let tray;
let isQuitting = false;
let widgetMode = false;
let fullBounds = null;
let savePositionTimer = null;

function openExternalLinks(window) {
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
}

function widgetBounds() {
  let saved = null;
  try { saved = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch {}
  const base = saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)
    ? { x: saved.x, y: saved.y, width: WIDGET_WIDTH, height: WIDGET_HEIGHT }
    : (() => {
        const area = screen.getPrimaryDisplay().workArea;
        return {
          x: area.x + area.width - WIDGET_WIDTH - 20,
          y: area.y + 35,
          width: WIDGET_WIDTH,
          height: WIDGET_HEIGHT
        };
      })();
  const area = screen.getDisplayMatching(base).workArea;
  return {
    x: Math.max(area.x, Math.min(base.x, area.x + area.width - WIDGET_WIDTH)),
    y: Math.max(area.y, Math.min(base.y, area.y + area.height - WIDGET_HEIGHT)),
    width: WIDGET_WIDTH,
    height: WIDGET_HEIGHT
  };
}

function saveWidgetPosition() {
  if (!win || win.isDestroyed() || !widgetMode) return;
  clearTimeout(savePositionTimer);
  savePositionTimer = setTimeout(() => {
    try {
      const { x, y } = win.getBounds();
      fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
      fs.writeFileSync(STATE_FILE, JSON.stringify({ x, y }));
    } catch {}
  }, 250);
}

function widgetCss() {
  return `
    html, body {
      width: 100% !important; height: 100% !important; min-width: 0 !important;
      margin: 0 !important; padding: 0 !important; overflow: hidden !important;
      background: transparent !important;
    }
    body { border-radius: 18px !important; }
    .app {
      width: 100% !important; max-width: none !important; height: 100% !important;
      margin: 0 !important; padding: 9px 10px !important;
      overflow: hidden !important; border: 1px solid #345247 !important;
      border-radius: 18px !important; background: #090d12 !important;
    }
    header {
      margin: 0 0 8px !important; min-height: 35px !important;
      -webkit-app-region: drag !important; cursor: move !important;
    }
    header button { -webkit-app-region: no-drag !important; }
    .brand { gap: 9px !important; }
    .brand small { display: none !important; }
    .bolt { width: 32px !important; height: 32px !important; border-radius: 9px !important; font-size: 21px !important; }
    h1 { font-size: 16px !important; margin: 0 !important; }
    header > button {
      width: 32px !important; height: 32px !important; flex: 0 0 32px !important;
      border-radius: 9px !important; font-size: 19px !important;
    }
    #desktop-window-controls { gap: 5px !important; margin-left: 6px !important; }
    #desktop-window-controls button {
      width: 30px !important; height: 32px !important; padding: 0 !important;
      border: 1px solid #30404d !important; border-radius: 9px !important;
      background: #17212c !important; color: #e8eef3 !important;
      font-size: 17px !important; line-height: 1 !important;
      -webkit-app-region: no-drag !important; cursor: pointer !important;
    }
    #desktop-window-controls button:last-child { color: #ff9b9b !important; }
    .hero { margin: 0 !important; padding: 11px 12px !important; border-radius: 13px !important; }
    .hero-line { gap: 6px !important; font-size: 8px !important; }
    .tag { display: none !important; }
    .hero-status { margin: 9px 0 !important; }
    .hero-status strong { font-size: 30px !important; line-height: 1 !important; }
    .hero-status b { font-size: 12px !important; }
    .hero-foot { gap: 7px !important; padding-top: 7px !important; font-size: 9px !important; }
    .hero-foot b { white-space: nowrap !important; }
    .notify-strip, .date-head, nav, .card, .legend-card, .warning, footer { display: none !important; }
  `;
}

function windowChromeScript(isWidget) {
  const buttons = isWidget
    ? '<button type="button" data-action="full" title="Відкрити повний графік">↗</button><button type="button" data-action="hide" title="Сховати віджет">×</button>'
    : '<button type="button" data-action="minimize" title="Згорнути">—</button><button type="button" data-action="maximize" title="Розгорнути / відновити">□</button><button type="button" data-action="hide" title="Сховати у трей">×</button>';
  return `(() => {
    const header = document.querySelector('header');
    if (!header || document.getElementById('desktop-window-controls')) return;
    header.style.webkitAppRegion = 'drag';
    header.querySelectorAll('button').forEach(button => button.style.webkitAppRegion = 'no-drag');
    const controls = document.createElement('div');
    controls.id = 'desktop-window-controls';
    controls.style.cssText = 'display:flex;align-items:center;-webkit-app-region:no-drag';
    controls.innerHTML = ${JSON.stringify(buttons)};
    controls.addEventListener('click', event => {
      const action = event.target.closest('button')?.dataset.action;
      if (!action || !window.moieDesktop) return;
      if (action === 'full') window.moieDesktop.showFull();
      if (action === 'hide') window.moieDesktop.hide();
      if (action === 'minimize') window.moieDesktop.minimize();
      if (action === 'maximize') window.moieDesktop.toggleMaximize();
    });
    header.appendChild(controls);
  })();`;
}

function showWindow() {
  if (!win || win.isDestroyed()) return;
  win.show();
  win.focus();
}

function setWidgetMode(enabled) {
  if (!win || win.isDestroyed()) {
    createWindow();
    if (!win) return;
  }
  if (widgetMode === enabled) {
    showWindow();
    return;
  }

  if (!widgetMode && !win.isMaximized()) fullBounds = win.getBounds();
  widgetMode = enabled;
  win.hide();

  if (enabled) {
    win.setMinimumSize(WIDGET_WIDTH, WIDGET_HEIGHT);
    win.setMaximumSize(WIDGET_WIDTH, WIDGET_HEIGHT);
    win.setResizable(false);
    win.setMaximizable(false);
    win.setAlwaysOnTop(true);
    win.setSkipTaskbar(true);
    win.setBackgroundColor('#00000000');
    win.setTitle('Моє світло 2.2 — віджет');
    win.setBounds(widgetBounds());
  } else {
    win.setMinimumSize(850, 650);
    win.setMaximumSize(0, 0);
    win.setResizable(true);
    win.setMaximizable(true);
    win.setAlwaysOnTop(false);
    win.setSkipTaskbar(false);
    win.setBackgroundColor('#090d12');
    win.setTitle('Моє світло 2.2');
    const area = screen.getPrimaryDisplay().workArea;
    const bounds = fullBounds || {
      x: area.x + Math.round((area.width - 1180) / 2),
      y: area.y + Math.round((area.height - 850) / 2),
      width: 1180,
      height: 850
    };
    win.setBounds(bounds);
  }

  win.loadURL(APP_URL);
}

function createWindow() {
  if (win && !win.isDestroyed()) {
    setWidgetMode(false);
    return;
  }

  win = new BrowserWindow({
    width: 1180,
    height: 850,
    minWidth: 850,
    minHeight: 650,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#090d12',
    autoHideMenuBar: true,
    title: 'Моє світло 2.2',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  win.webContents.on('did-finish-load', async () => {
    if (!win || win.isDestroyed()) return;
    try {
      if (widgetMode) await win.webContents.insertCSS(widgetCss());
      await win.webContents.executeJavaScript(windowChromeScript(widgetMode));
    } catch (error) {
      console.error('Не вдалося оформити вікно:', error);
    }
    if (win && !win.isDestroyed()) showWindow();
  });

  win.loadURL(APP_URL);
  openExternalLinks(win);

  win.on('move', saveWidgetPosition);
  win.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      win.hide();
    }
  });
  win.on('closed', () => {
    clearTimeout(savePositionTimer);
    win = null;
    widgetMode = false;
  });
}

function senderIsMainWindow(event) {
  return win && !win.isDestroyed() && event.sender === win.webContents;
}

ipcMain.on('moie:hide', (event) => {
  if (senderIsMainWindow(event)) win.hide();
});
ipcMain.on('moie:minimize', (event) => {
  if (senderIsMainWindow(event)) win.minimize();
});
ipcMain.on('moie:maximize', (event) => {
  if (!senderIsMainWindow(event)) return;
  if (win.isMaximized()) win.unmaximize();
  else win.maximize();
});
ipcMain.on('moie:show-full', (event) => {
  if (senderIsMainWindow(event)) setWidgetMode(false);
});

function createTray() {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#17352e"/><path d="M18 3 8 18h7l-1 11 10-16h-7z" fill="#8fe47b"/></svg>';
  tray = new Tray(nativeImage.createFromDataURL('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)));
  tray.setToolTip('Моє світло 2.2');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Відкрити повний графік', click: () => setWidgetMode(false) },
    { label: 'Показати віджет на робочому столі', click: () => setWidgetMode(true) },
    { label: 'Сховати вікно', click: () => win && win.hide() },
    { type: 'separator' },
    { label: 'Вийти з програми', click: () => { isQuitting = true; app.quit(); } }
  ]));
  tray.on('double-click', () => setWidgetMode(true));
  tray.on('click', () => {
    if (win && !win.isDestroyed() && !win.isVisible()) setWidgetMode(widgetMode);
  });
}

app.whenReady().then(() => {
  app.setAppUserModelId('ua.moiesvitlo.queue22');
  ipcMain.on('moie:hide', () => {});
  createWindow();
  createTray();
  app.on('activate', () => createWindow());
});

app.on('before-quit', () => {
  isQuitting = true;
  saveWidgetPosition();
});
app.on('window-all-closed', () => {});
