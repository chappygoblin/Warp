// Narrow contextBridge surface. The coding agent extends this per docs/BUILD_SPEC.md.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  ping: () => ipcRenderer.invoke('ping'),
});
