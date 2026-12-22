const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('opcRemoteLocal', {
  platform: process.platform,
  ipc: {
    invoke: (channel, ...args) => ipcRenderer.invoke('remote-local:invoke', channel, args),
    on: (channel, listener) => {
      const handler = (_event, message) => {
        if (message && message.channel === channel) listener(message.payload);
      };
      ipcRenderer.on('remote-local:event', handler);
      return () => ipcRenderer.removeListener('remote-local:event', handler);
    },
  },
  app: {
    getInfo: () => ipcRenderer.invoke('remote-local:appInfo'),
    openExternal: url => ipcRenderer.invoke('remote-local:openExternal', url),
    openLocalPath: rawPath => ipcRenderer.invoke('remote-local:invoke', 'app:openLocalPath', [rawPath]),
    revealLocalPath: rawPath => ipcRenderer.invoke('remote-local:invoke', 'app:revealLocalPath', [rawPath]),
    getFavicon: raw => ipcRenderer.invoke('remote-local:invoke', 'app:getFavicon', [raw]),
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
  capabilities: {
    list: () => ipcRenderer.invoke('remote-local:invoke', 'local-capabilities:list', []),
    getConfig: () => ipcRenderer.invoke('remote-local:invoke', 'local-capabilities:getConfig', []),
    setConfig: config => ipcRenderer.invoke('remote-local:invoke', 'local-capabilities:setConfig', [config]),
    getStatus: () => ipcRenderer.invoke('remote-local:invoke', 'local-capabilities:getStatus', []),
    detectBrowsers: () => ipcRenderer.invoke('remote-local:invoke', 'local-capabilities:detectBrowsers', []),
    openWindow: () => ipcRenderer.invoke('remote-local:invoke', 'local-capabilities:openWindow', []),
    testConnection: () => ipcRenderer.invoke('remote-local:invoke', 'local-capabilities:testConnection', []),
    resetProfile: () => ipcRenderer.invoke('remote-local:invoke', 'local-capabilities:resetProfile', []),
    stop: () => ipcRenderer.invoke('remote-local:invoke', 'local-capabilities:stop', []),
    setEnabled: (capabilityId, enabled) =>
      ipcRenderer.invoke('remote-local:invoke', 'local-capabilities:setEnabled', [capabilityId, enabled]),
    onChanged: listener => {
      const handler = (_event, message) => {
        if (message && message.channel === 'local-capabilities:changed') listener(message.payload);
      };
      ipcRenderer.on('remote-local:event', handler);
      return () => ipcRenderer.removeListener('remote-local:event', handler);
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
