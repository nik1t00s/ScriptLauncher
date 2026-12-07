const { contextBridge, ipcRenderer } = require("electron");
function subscribe(channel, callback) {
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}
contextBridge.exposeInMainWorld("api", {
  getLibrary: () => ipcRenderer.invoke("library:get"),
  addScript: (entry) => ipcRenderer.invoke("script:add", entry),
  updateScript: (id, patch) => ipcRenderer.invoke("script:update", id, patch),
  removeScript: (id) => ipcRenderer.invoke("script:remove", id),
  runScript: (id, args) => ipcRenderer.invoke("script:run", id, args),
  stopRun: (id) => ipcRenderer.invoke("run:stop", id),
  getRuns: () => ipcRenderer.invoke("run:list"),
  pickFile: () => ipcRenderer.invoke("dialog:pickFile"),
  showInFolder: (file) => ipcRenderer.invoke("shell:showInFolder", file),
  addRepo: (url) => ipcRenderer.invoke("repo:add", url),
  updateRepo: (id) => ipcRenderer.invoke("repo:update", id),
  removeRepo: (id, deleteFiles) =>
    ipcRenderer.invoke("repo:remove", id, deleteFiles),
  scanRepo: (id) => ipcRenderer.invoke("repo:scan", id),
  addScannedScripts: (id, files) =>
    ipcRenderer.invoke("repo:addScanned", id, files),
  onRunStarted: (callback) => subscribe("run:started", callback),
  onRunOutput: (callback) => subscribe("run:output", callback),
  onRunExit: (callback) => subscribe("run:exit", callback),
});

contextBridge.exposeInMainWorld("tools", {
  catalog: () => ipcRenderer.invoke("tools:catalog"),
  jobs: () => ipcRenderer.invoke("tools:jobs"),
  initial: () => ipcRenderer.invoke("tools:initial"),
  addRoot: () => ipcRenderer.invoke("tools:addRoot"),
  removeRoot: (id) => ipcRenderer.invoke("tools:removeRoot", id),
  preview: (id, action) => ipcRenderer.invoke("tools:preview", id, action),
  execute: (id) => ipcRenderer.invoke("tools:execute", id),
  discard: (id) => ipcRenderer.invoke("tools:discard", id),
  diff: (id, file, staged) =>
    ipcRenderer.invoke("tools:diff", id, file, staged),
  onOpen: (callback) => subscribe("tools:open", callback),
});
