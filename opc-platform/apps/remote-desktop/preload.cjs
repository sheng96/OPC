const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('opcRemoteLocal', {
  platform: process.platform,
  app: {
    getInfo: () => ipcRenderer.invoke('remote-local:appInfo'),
    openExternal: url => ipcRenderer.invoke('remote-local:openExternal', url),
    openLocalPath: () => Promise.reject(new Error('远程客户端不支持打开服务器本机路径。')),
    revealLocalPath: () => Promise.reject(new Error('远程客户端不支持定位服务器本机路径。')),
    getFavicon: () => Promise.reject(new Error('本机桥不提供网站图标服务。')),
  },
  window: {
    minimize: () => ipcRenderer.invoke('remote-local:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('remote-local:toggleMaximize'),
    close: () => ipcRenderer.invoke('remote-local:close'),
  },
  notifications: {
    show: payload => ipcRenderer.invoke('remote-local:notify', payload),
    onClick: listener => {
      const handler = (_event, payload) => listener(payload);
      ipcRenderer.on('remote-local:notification-click', handler);
      return () => ipcRenderer.removeListener('remote-local:notification-click', handler);
    },
  },
  updates: {
    getSnapshot: () => ipcRenderer.invoke('remote-local:updates:getSnapshot'),
    check: () => ipcRenderer.invoke('remote-local:updates:check'),
    download: () => ipcRenderer.invoke('remote-local:updates:download'),
    install: () => ipcRenderer.invoke('remote-local:updates:install'),
    setAutoCheck: enabled => ipcRenderer.invoke('remote-local:updates:setAutoCheck', enabled),
    skipVersion: version => ipcRenderer.invoke('remote-local:updates:skipVersion', version),
    remindLater: hours => ipcRenderer.invoke('remote-local:updates:remindLater', hours),
    dismissPrompt: () => ipcRenderer.invoke('remote-local:updates:dismissPrompt'),
    openReleasePage: version => ipcRenderer.invoke('remote-local:updates:openReleasePage', version),
    onChanged: listener => {
      const handler = (_event, snapshot) => listener(snapshot);
      ipcRenderer.on('remote-local:updates:changed', handler);
      return () => ipcRenderer.removeListener('remote-local:updates:changed', handler);
    },
  },
});
