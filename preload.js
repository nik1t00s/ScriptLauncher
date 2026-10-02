const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getLibrary: () => ipcRenderer.invoke('library:get'),

  addScript: (entry) => ipcRenderer.invoke('script:add', entry),
  updateScript: (id, patch) => ipcRenderer.invoke('script:update', id, patch),
  removeScript: (id) => ipcRenderer.invoke('script:remove', id),
  runScript: (id, extraArgs) => ipcRenderer.invoke('script:run', id, extraArgs),
  stopRun: (runId) => ipcRenderer.invoke('run:stop', runId),
  pickFile: () => ipcRenderer.invoke('dialog:pickFile'),
  showInFolder: (filePath) => ipcRenderer.invoke('shell:showInFolder', filePath),

  addRepo: (url) => ipcRenderer.invoke('repo:add', url),
  updateRepo: (repoId) => ipcRenderer.invoke('repo:update', repoId),
  removeRepo: (repoId, deleteFiles) => ipcRenderer.invoke('repo:remove', repoId, deleteFiles),
  scanRepo: (repoId) => ipcRenderer.invoke('repo:scan', repoId),
  addScannedScripts: (repoId, files) => ipcRenderer.invoke('repo:addScanned', repoId, files),

  onRunStarted: (cb) => ipcRenderer.on('run:started', (_e, payload) => cb(payload)),
  onRunOutput: (cb) => ipcRenderer.on('run:output', (_e, payload) => cb(payload)),
  onRunExit: (cb) => ipcRenderer.on('run:exit', (_e, payload) => cb(payload)),
});
