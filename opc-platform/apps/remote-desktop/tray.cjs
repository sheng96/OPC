const { execFile } = require('node:child_process');

const LINUX_TRAY_CHECK_INTERVAL_MS = 10_000;
const STATUS_NOTIFIER_WATCHER = 'org.kde.StatusNotifierWatcher';

function hasLinuxTrayHost() {
  return new Promise((resolve) => {
    execFile('gdbus', [
      'call', '--session', '--dest', STATUS_NOTIFIER_WATCHER,
      '--object-path', '/StatusNotifierWatcher', '--method', 'org.freedesktop.DBus.Properties.Get',
      STATUS_NOTIFIER_WATCHER, 'IsStatusNotifierHostRegistered',
    ], { encoding: 'utf8', timeout: 1_000 }, (error, stdout) => {
      resolve(!error && /^\(<true>,\s*\)$/.test(String(stdout).trim()));
    });
  });
}

/** 关闭窗口时隐藏到系统托盘，托盘菜单负责重新打开与彻底退出。 */
function createMainWindowTray({ platform, iconPath, locale, showWindow, onHiddenChanged }) {
  let tray = null;
  let win = null;
  let hidden = false;
  let disposed = false;
  let pollTimer;

  function destroyTray() {
    if (tray && !tray.isDestroyed()) tray.destroy();
    tray = null;
  }

  function setHidden(next) {
    if (hidden === next) return;
    hidden = next;
    onHiddenChanged?.(next);
  }

  function createTray() {
    let nextTray;
    try {
      const icon = require('electron').nativeImage.createFromPath(iconPath);
      if (icon.isEmpty()) return;
      const { Menu, Tray } = require('electron');
      nextTray = new Tray(icon);
      const zh = locale.toLowerCase().startsWith('zh');
      nextTray.setToolTip('Buddy Remote');
      nextTray.setContextMenu(Menu.buildFromTemplate([
        { label: zh ? '打开 Buddy Remote' : 'Open Buddy Remote', click: showWindow },
        { label: zh ? '退出 Buddy Remote' : 'Quit Buddy Remote', click: () => require('electron').app.quit() },
      ]));
      if (platform !== 'darwin') nextTray.on('click', showWindow);
      tray = nextTray;
    } catch {
      nextTray?.destroy();
    }
  }

  function returnWindowToTaskbar() {
    if (!hidden || !win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    if (!win.isVisible()) win.show();
    win.minimize();
    setHidden(false);
  }

  async function refreshLinuxTray() {
    const hasHost = await hasLinuxTrayHost();
    if (disposed) return;
    if (hasHost && (!tray || tray.isDestroyed())) createTray();
    if (!hasHost) {
      destroyTray();
      returnWindowToTaskbar();
    }
    if (!tray || tray.isDestroyed()) returnWindowToTaskbar();
    pollTimer = setTimeout(() => void refreshLinuxTray(), LINUX_TRAY_CHECK_INTERVAL_MS);
    pollTimer.unref();
  }

  function hideToTray() {
    if (!win || win.isDestroyed()) return;
    if (disposed || !tray || tray.isDestroyed()) {
      win.minimize();
      return;
    }
    if (hidden) return;
    setHidden(true);
    win.hide();
  }

  function onWindowClose(event) {
    if (!win || disposed) return;
    event.preventDefault();
    hideToTray();
  }

  function onWindowShown() {
    if (win?.isVisible()) setHidden(false);
  }

  function attachWindow(nextWin) {
    if (disposed || win === nextWin) return;
    detachWindow();
    win = nextWin;
    win.on('close', onWindowClose);
    win.on('show', onWindowShown);
    win.on('restore', onWindowShown);
    win.once('closed', detachWindow);
    if (platform === 'win32') win.once('session-end', dispose);
  }

  function detachWindow() {
    const current = win;
    win = null;
    if (current && !current.isDestroyed()) {
      current.off('close', onWindowClose);
      current.off('show', onWindowShown);
      current.off('restore', onWindowShown);
      current.off('closed', detachWindow);
      if (platform === 'win32') current.off('session-end', dispose);
    }
    setHidden(false);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    require('electron').app.off('before-quit', dispose);
    clearTimeout(pollTimer);
    detachWindow();
    destroyTray();
  }

  require('electron').app.once('before-quit', dispose);
  if (iconPath) {
    if (platform === 'linux') void refreshLinuxTray();
    else createTray();
  }

  return { attachWindow, dispose, isHidden: () => hidden };
}

module.exports = { createMainWindowTray };
