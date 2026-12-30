const { app, BrowserWindow, session, ipcMain, shell, Notification, net, powerMonitor } = require('electron');
const path = require('node:path');
const { createUpdateService } = require('./updater.cjs');
const { createShortcutService } = require('./shortcuts.cjs');
const { createWallpaperService, registerWallpaperScheme, handleWallpaperProtocol } = require('./wallpaper.cjs');
const { createMainWindowTray } = require('./tray.cjs');
const { createFaviconService } = require('./favicon.cjs');
const { createFileService } = require('./files.cjs');
const { createLocalCapabilityService } = require('./localCapabilities.cjs');
const { createDesktopCapabilityService } = require('./desktopCapability.cjs');
const { acquirePrimaryInstance } = require('./singleInstance.cjs');
const desktopLogging = require('./logging.cjs');

const { mkdirSync, mkdtempSync } = require('node:fs');
app.setName('Buddy Remote');
app.setAppUserModelId('com.buddy.remote');
const smoke = process.argv.includes('--remote-smoke');
const userData = smoke ? mkdtempSync(path.join(app.getPath('temp'), 'buddy-check-')) : path.join(app.getPath('appData'), 'Buddy Remote');
mkdirSync(userData, { recursive: true });
app.setPath('userData', userData);
const logFile = desktopLogging.init({ dir: path.join(userData, 'logs'), fileName: 'desktop.log' });
const log = desktopLogging.createLogger('desktop');
const primary = acquirePrimaryInstance({
  app,
  skip: smoke,
  onSecondInstance: () => {
    log.info('收到二次激活，聚焦已有窗口');
    if (app.isReady()) showMainWindow();
    else void app.whenReady().then(showMainWindow);
  },
});
if (!primary) return;
process.on('uncaughtException', (error) => log.error('主进程未捕获异常', { error }));
process.on('unhandledRejection', (reason) => log.error('主进程未处理 Promise 拒绝', { error: reason }));
registerWallpaperScheme();

const assetPath = name => path.join(__dirname, 'assets', name);
let mainWindow = null;
let shortcutService = null;
let wallpapers = null;
let tray = null;
let favicons = null;
let desktopCapability = null;
let localCapabilities = null;
let wallpaperPowerState = {
  windowVisible: true,
  windowFocused: true,
  windowMinimized: false,
  systemSuspended: false,
  onBattery: false,
};

function broadcastLocal(channel, payload) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('remote-local:event', { channel, payload });
  }
}

function showMainWindow() {
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : openWindow();
  if (process.platform === 'darwin') app.focus({ steal: true });
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  win.focus();
  return win;
}

function openWindow() {
  const win = new BrowserWindow({
    title: 'Buddy Remote', width: 1280, height: 860, minWidth: 960, minHeight: 650,
    autoHideMenuBar: true,
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 6 } }
      : { titleBarStyle: 'hidden' }),
    show: !smoke,
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true },
  });
  mainWindow = win;
  win.webContents.on('render-process-gone', () => {
    localCapabilities?.disconnectTasks();
    void desktopCapability?.disconnect();
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.on('console-message', (_event, details) => {
    if (smoke) {
      console.log('renderer:', details.message);
      return;
    }
    const level = details.level;
    const isError = level === 'error' || level === 3;
    const isWarning = level === 'warning' || level === 2;
    if (!isError && !isWarning) return;
    const text = `${details.message} (${details.sourceId ?? ''}:${details.lineNumber ?? 0})`;
    if (isError) log.error(text);
    else log.warn(text);
  });
  if (smoke) {
    win.webContents.on('did-fail-load', (_event, code, description) => console.error('load failed:', code, description));
    win.webContents.on('render-process-gone', (_event, details) => console.error('renderer gone:', details));
    const timer = setTimeout(() => app.exit(1), 20000);
    win.webContents.once('did-finish-load', async () => {
      const ok = await win.webContents.executeJavaScript(
        "new Promise(resolve => setTimeout(() => resolve(!!document.querySelector('input[type=url]') && !!crypto.subtle && !!window.opcRemoteLocal?.ipc), 1200))",
      );
      console.log('Remote desktop connection screen / WebCrypto:', ok);
      clearTimeout(timer);
      app.exit(ok ? 0 : 1);
    });
  }
  win.on('focus', () => win.flashFrame(false));
  attachWindowState(win);
  tray?.attachWindow(win);
  win.on('closed', () => { if (mainWindow === win) mainWindow = null; });
  void win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  return win;
}

function publishPowerState(patch) {
  const next = { ...wallpaperPowerState, ...patch };
  const changed = Object.keys(next).some(key => next[key] !== wallpaperPowerState[key]);
  if (!changed) return;
  wallpaperPowerState = next;
  broadcastLocal('wallpaper:powerState', next);
}

function attachWindowState(win) {
  const visible = () => win.isVisible();
  const focused = () => win.isFocused();
  const minimized = () => win.isMinimized();
  const sync = () => publishPowerState({ windowVisible: visible(), windowFocused: focused(), windowMinimized: minimized() });
  for (const event of ['focus', 'blur', 'minimize', 'restore', 'hide', 'show']) win.on(event, sync);
  win.on('hide', () => publishPowerState({ windowVisible: false, windowFocused: false }));
  win.on('show', () => publishPowerState({ windowVisible: true }));
  sync();
}

app.whenReady().then(() => {
  log.info('桌面客户端启动', { version: app.getVersion(), userData, logFile: logFile.filePath });
  const ownWindow = event => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || event.senderFrame !== event.sender.mainFrame) throw new Error('Unauthorized local window request');
    return win;
  };
  const safeAppPath = name => { try { return app.getPath(name); } catch { return undefined; } };
  const files = createFileService({
    allowedRoots: [userData, safeAppPath('downloads'), safeAppPath('documents'), safeAppPath('desktop'), safeAppPath('temp')].filter(Boolean),
  });
  localCapabilities = createLocalCapabilityService({
    prefsPath: path.join(userData, 'local-capabilities.json'),
    userDataDir: userData,
    resetBuiltinProfile: async () => {
      const engineSession = session.fromPartition('persist:buddy-browser');
      await engineSession.clearStorageData();
      await engineSession.clearCache();
    },
    onChanged: views => broadcastLocal('local-capabilities:changed', views),
  });
  desktopCapability = createDesktopCapabilityService({ userDataDir: userData, onEvent: broadcastLocal });
  void desktopCapability.initialize().catch(error => log.warn('桌面运行时初始化失败', { error }));
  wallpapers = createWallpaperService(path.join(userData, 'wallpapers'));
  favicons = createFaviconService({ net });
  handleWallpaperProtocol(session.defaultSession, path.join(userData, 'wallpapers'));
  shortcutService = createShortcutService({
    prefsPath: path.join(userData, 'shortcut-prefs.json'),
    isHeadless: smoke,
    onSummon: () => {
      const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
      if (win && win.isVisible() && !win.isMinimized() && win.isFocused()) {
        win.minimize();
        return;
      }
      if (process.platform === 'darwin') app.focus({ steal: true });
      const target = showMainWindow();
      target.webContents.send('remote-local:event', { channel: 'shortcuts:summoned', payload: undefined });
    },
    onChanged: snapshot => broadcastLocal('shortcuts:changed', snapshot),
  });
  if (!smoke) {
    const trayIconPath = process.platform === 'win32' ? assetPath('icon.ico') : process.platform === 'darwin' ? assetPath('trayTemplate.png') : assetPath('icon.png');
    tray = createMainWindowTray({
      platform: process.platform,
      iconPath: trayIconPath,
      locale: app.getLocale(),
      showWindow: showMainWindow,
    });
  }
  const localHandlers = {
    'shortcuts:get': () => shortcutService.getSnapshot(),
    'shortcuts:update': (_event, args) => shortcutService.update(args[0]),
    'shortcuts:reset': () => shortcutService.reset(),
    'shortcuts:setGlobalSuspended': (_event, args) => {
      if (typeof args[0] !== 'boolean') throw new Error('shortcuts:setGlobalSuspended 参数非法');
      shortcutService.setGlobalSuspended(args[0]);
    },
    'wallpaper:choose': (event) => wallpapers.choose(ownWindow(event)),
    'wallpaper:importFile': (_event, args) => {
      if (typeof args[0] !== 'string' || !args[0].trim()) throw new Error('wallpaper:importFile 需要文件路径');
      return wallpapers.importFromPath(args[0]);
    },
    'wallpaper:importBytes': (_event, args) => {
      const input = args[0] || {};
      return wallpapers.importBytes({ name: input.name, bytes: Buffer.from(input.bytes ?? []) });
    },
    'wallpaper:savePoster': (_event, args) => {
      const input = args[0];
      if (!input || typeof input.filename !== 'string' || typeof input.dataUrl !== 'string') {
        throw new Error('wallpaper:savePoster 参数缺少 filename/dataUrl');
      }
      return wallpapers.savePoster({
        filename: input.filename,
        dataUrl: input.dataUrl,
        ...(typeof input.width === 'number' ? { width: input.width } : {}),
        ...(typeof input.height === 'number' ? { height: input.height } : {}),
        ...(typeof input.durationSec === 'number' ? { durationSec: input.durationSec } : {}),
      });
    },
    'wallpaper:getCurrent': () => wallpapers.getCurrent(),
    'wallpaper:clear': () => wallpapers.clear(),
    'wallpaper:getPowerState': () => wallpaperPowerState,
    'app:getFavicon': (_event, args) => favicons.getFavicon(args[0]),
    'app:openLocalPath': (_event, args) => files.openLocalPath(args[0]),
    'app:revealLocalPath': (_event, args) => files.revealLocalPath(args[0]),
    'file:saveAs': (event, args) => files.saveAs(ownWindow(event), args[0]),
    'file:openTemp': (_event, args) => files.openTemp(args[0]),
    'local-capabilities:list': () => localCapabilities.list(),
    'local-capabilities:getConfig': () => localCapabilities.getConfig(),
    'local-capabilities:setConfig': (_event, args) => localCapabilities.setConfig(args[0]),
    'local-capabilities:getStatus': () => localCapabilities.getStatus(),
    'local-capabilities:detectBrowsers': () => localCapabilities.detectBrowsers(),
    'local-capabilities:openWindow': () => localCapabilities.openWindow(),
    'local-capabilities:testConnection': () => localCapabilities.testConnection(),
    'local-capabilities:resetProfile': () => localCapabilities.resetProfile(),
    'local-capabilities:stop': () => localCapabilities.stop(),
    'local-capabilities:disconnect': () => { localCapabilities.disconnectTasks(); return { ok: true }; },
    'local-capabilities:setEnabled': (_event, args) => localCapabilities.setEnabled(args[0], args[1]),
    'local-capability:invoke': (_event, args) => args[0]?.capability === 'desktop'
      ? desktopCapability.invoke(args[0]) : localCapabilities.invokeTask(args[0]),
    ...Object.fromEntries([
      'status', 'install', 'uninstall', 'doctor', 'permissions', 'permissionsGuide',
      'getSettings', 'setSettings', 'listApps', 'listWindows', 'disconnect',
    ].map(action => ['desktop:' + action, (_event, args) => desktopCapability.localInvoke('desktop:' + action, args)])),
  };
  ipcMain.handle('remote-local:invoke', async (event, channel, args) => {
    ownWindow(event);
    if (typeof channel !== 'string' || !Array.isArray(args)) throw new Error('Invalid local invoke request');
    const handler = Object.prototype.hasOwnProperty.call(localHandlers, channel) ? localHandlers[channel] : null;
    if (!handler) throw new Error(`当前版本不支持本机能力：${channel}`);
    return handler(event, args);
  });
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
      const target = showMainWindow();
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

  const resetBrowserTasks = () => {
    localCapabilities.disconnectTasks();
    broadcastLocal('local-capabilities:changed', localCapabilities.list());
  };
  const onSuspend = () => { resetBrowserTasks(); publishPowerState({ systemSuspended: true }); void desktopCapability.setSystemState({ suspended: true }); };
  const onResume = () => { publishPowerState({ systemSuspended: false }); void desktopCapability.setSystemState({ suspended: false }); };
  const onLock = () => { resetBrowserTasks(); publishPowerState({ systemSuspended: true, windowFocused: false }); void desktopCapability.setSystemState({ locked: true }); };
  const onUnlock = () => { publishPowerState({ systemSuspended: false }); void desktopCapability.setSystemState({ locked: false }); };
  const onBattery = () => publishPowerState({ onBattery: true });
  const onAc = () => publishPowerState({ onBattery: false });
  powerMonitor.on('suspend', onSuspend);
  powerMonitor.on('resume', onResume);
  powerMonitor.on('lock-screen', onLock);
  powerMonitor.on('unlock-screen', onUnlock);
  powerMonitor.on('on-battery', onBattery);
  powerMonitor.on('on-ac', onAc);
  app.on('before-quit', () => {
    powerMonitor.off('suspend', onSuspend);
    powerMonitor.off('resume', onResume);
    powerMonitor.off('lock-screen', onLock);
    powerMonitor.off('unlock-screen', onUnlock);
    powerMonitor.off('on-battery', onBattery);
    powerMonitor.off('on-ac', onAc);
    tray?.dispose();
    shortcutService?.dispose();
    localCapabilities?.dispose();
    void desktopCapability.dispose();
    updates.dispose?.();
  });

  openWindow();
  app.on('activate', () => {
    if (mainWindow && !mainWindow.isDestroyed()) showMainWindow();
    else openWindow();
  });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
