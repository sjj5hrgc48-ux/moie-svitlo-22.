const { app, BrowserWindow, shell, Menu, Notification } = require('electron');
const path = require('node:path');
const APP_URL = 'https://sjj5hrgc48-ux.github.io/moie-svitlo-22./';
let win;
function createWindow() {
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
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.on('closed', () => { win = null; });
}
app.whenReady().then(() => {
  app.setAppUserModelId('ua.moiesvitlo.queue22');
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
