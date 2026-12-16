const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('opcRemoteLocal', {
  platform: process.platform,
  app: {
    getInfo: () => ipcRenderer.invoke('remote-local:appInfo'),
    openExternal: url => ipcRenderer.invoke('remote-local:openExternal', url),
    openLocalPath: () => Promise.reject(new Error('远程客户端不支持打开 NAS 本机路径。')),
    revealLocalPath: () => Promise.reject(new Error('远程客户端不支持定位 NAS 本机路径。')),
    getFavicon: () => Promise.reject(new Error('本机桥不提供网站图标服务。')),
  },
  window: {
    minimize: () => ipcRenderer.invoke('remote-local:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('remote-local:toggleMaximize'),
    close: () => ipcRenderer.invoke('remote-local:close'),
  },
});
