const { app, BrowserWindow, session, ipcMain, shell, Notification, net } = require('electron');
const path = require('node:path');
const { createUpdateService } = require('./updater.cjs');

const { mkdirSync, mkdtempSync } = require('node:fs');
app.setName('Buddy Remote');
app.setAppUserModelId('com.buddy.remote');
const smoke = process.argv.includes('--remote-smoke');
const userData = smoke ? mkdtempSync(path.join(app.getPath('temp'), 'buddy-check-')) : path.join(app.getPath('appData'), 'Buddy Remote');
mkdirSync(userData, { recursive: true });
app.setPath('userData', userData);

function openWindow() {
  const win = new BrowserWindow({
    title: 'Buddy Remote', width: 1280, height: 860, minWidth: 960, minHeight: 650,
    autoHideMenuBar: true,
    show: !smoke,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  if (smoke) {
    win.webContents.on('console-message', (_event, details) => console.log('renderer:', details.message));
    win.webContents.on('did-fail-load', (_event, code, description) => console.error('load failed:', code, description));
    win.webContents.on('render-process-gone', (_event, details) => console.error('renderer gone:', details));
    const timer = setTimeout(() => app.exit(1), 20000);
    win.webContents.once('did-finish-load', async () => {
      const ok = await win.webContents.executeJavaScript(
        "new Promise(resolve => setTimeout(() => resolve(!!document.querySelector('input[type=url]') && !!crypto.subtle), 1200))",
      );
      console.log('Remote desktop connection screen / WebCrypto:', ok);
      clearTimeout(timer);
      app.exit(ok ? 0 : 1);
    });
  }
  win.on('focus', () => win.flashFrame(false));
  void win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  return win;
}

app.whenReady().then(() => {
  const ownWindow = event => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || event.senderFrame !== event.sender.mainFrame) throw new Error('Unauthorized local window request');
    return win;
  };
  ipcMain.handle('remote-local:appInfo', event => {
    ownWindow(event);
    return { name: app.getName(), version: app.getVersion(), platform: process.platform, arch: process.arch, packaged: app.isPackaged, userDataPath: app.getPath('userData'), versions: { electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node } };
  });
  ipcMain.handle('remote-local:openExternal', async (event, value) => {
    ownWindow(event);
    try { const url = new URL(value); if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Only HTTP(S) external URLs are supported'); await shell.openExternal(url.href); return { ok: true }; }
    catch (error) { return { ok: false, error: String(error) }; }
  });
  ipcMain.handle('remote-local:minimize', event => ownWindow(event).minimize());
  ipcMain.handle('remote-local:toggleMaximize', event => { const win = ownWindow(event); win.isMaximized() ? win.unmaximize() : win.maximize(); return win.isMaximized(); });
  ipcMain.handle('remote-local:close', event => ownWindow(event).close());
  const activeNotifications = new Set();
  const updates = createUpdateService({ app, net, shell, getWindows: () => BrowserWindow.getAllWindows() });
  ipcMain.handle('remote-local:updates:getSnapshot', (event) => { ownWindow(event); return updates.getSnapshot(); });
  ipcMain.handle('remote-local:updates:check', (event) => { ownWindow(event); return updates.check({ manual: true }); });
  ipcMain.handle('remote-local:updates:download', (event) => { ownWindow(event); return updates.download(); });
  ipcMain.handle('remote-local:updates:install', (event) => { ownWindow(event); return updates.install(); });
  ipcMain.handle('remote-local:updates:setAutoCheck', (event, enabled) => { ownWindow(event); return updates.setAutoCheck(enabled); });
  ipcMain.handle('remote-local:updates:skipVersion', (event, version) => { ownWindow(event); return updates.skipVersion(version); });
  ipcMain.handle('remote-local:updates:remindLater', (event, hours) => { ownWindow(event); return updates.remindLater(hours); });
  ipcMain.handle('remote-local:updates:dismissPrompt', (event) => { ownWindow(event); return updates.dismissPrompt(); });
  ipcMain.handle('remote-local:updates:openReleasePage', (event, version) => { ownWindow(event); return updates.openReleasePage(version); });
  void updates.init();
  ipcMain.handle('remote-local:notify', (event, payload) => {
    const win = ownWindow(event);
    if (!Notification.isSupported()) return { ok: false, reason: 'unsupported' };
    const title = typeof payload?.title === 'string' ? payload.title.trim() : '';
    const body = typeof payload?.body === 'string' ? payload.body.trim() : '';
    const conversationId = typeof payload?.conversationId === 'string' && payload.conversationId ? payload.conversationId : undefined;
    if (!title || !body) return { ok: false, reason: 'invalid' };
    const notification = new Notification({ title: title.slice(0, 120), body: body.slice(0, 240), silent: payload?.silent === true });
    const release = () => activeNotifications.delete(notification);
    notification.on('click', () => {
      release();
      const target = win.isDestroyed() ? openWindow() : win;
      if (target.isMinimized()) target.restore();
      target.show();
      target.focus();
      if (conversationId) {
        if (target.webContents.isLoading()) target.webContents.once('did-finish-load', () => target.webContents.send('remote-local:notification-click', { conversationId }));
        else target.webContents.send('remote-local:notification-click', { conversationId });
      }
    });
    notification.on('close', release);
    notification.on('failed', release);
    activeNotifications.add(notification);
    notification.show();
    if (payload?.attention === true) {
      if (process.platform === 'darwin') app.dock?.bounce('informational');
      else win.flashFrame(true);
    }
    return { ok: true };
  });
  session.defaultSession.setPermissionRequestHandler((_view, permission, callback) => {
    callback(['clipboard-sanitized-write', 'local-network-access', 'loopback-network'].includes(permission));
  });
  openWindow();
  app.on('activate', () => {
    if (!BrowserWindow.getAllWindows().length) openWindow();
  });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
