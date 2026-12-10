const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("permissionHelp", {
  view: () => ipcRenderer.invoke("perm-help:view"),
  granted: () => ipcRenderer.invoke("perm-help:granted"),
  drag: () => ipcRenderer.send("perm-help:drag"),
  reveal: () => ipcRenderer.invoke("perm-help:reveal"),
  close: () => ipcRenderer.send("perm-help:close"),
});
