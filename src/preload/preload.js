const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('videoBrowser', {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  getDefaults: () => ipcRenderer.invoke('settings:defaults'),
  setSettings: (partial) => ipcRenderer.invoke('settings:set', partial),
  chooseDirectory: () => ipcRenderer.invoke('settings:choose-directory'),
  openOptions: () => ipcRenderer.invoke('options:open'),
  optionsSaved: (payload) => ipcRenderer.invoke('options:saved', payload),
  onOptionsSaved: (cb) => {
    const listener = (_e, payload) => cb(payload);
    ipcRenderer.on('options:saved', listener);
    return () => ipcRenderer.removeListener('options:saved', listener);
  },

  go: (url) => ipcRenderer.invoke('nav:go', url),
  back: () => ipcRenderer.invoke('nav:back'),
  forward: () => ipcRenderer.invoke('nav:forward'),
  reload: (ignoreCache) => ipcRenderer.invoke('nav:reload', ignoreCache),
  getNavState: () => ipcRenderer.invoke('nav:get-state'),
  onNavState: (cb) => {
    const listener = (_e, state) => cb(state);
    ipcRenderer.on('nav:state', listener);
    return () => ipcRenderer.removeListener('nav:state', listener);
  },
  onPageTitle: (cb) => {
    const listener = (_e, title) => cb(title);
    ipcRenderer.on('page:title', listener);
    return () => ipcRenderer.removeListener('page:title', listener);
  },

  minimize: () => ipcRenderer.invoke('window:minimize'),
  maximizeToggle: () => ipcRenderer.invoke('window:maximize-toggle'),
  close: () => ipcRenderer.invoke('window:close'),
  getWindowState: () => ipcRenderer.invoke('window:get-state'),
  onWindowState: (cb) => {
    const listener = (_e, state) => cb(state);
    ipcRenderer.on('window:state', listener);
    return () => ipcRenderer.removeListener('window:state', listener);
  },

  getSourceId: () => ipcRenderer.invoke('recording:get-source-id'),
  getWindowSource: () => ipcRenderer.invoke('recording:get-window-source'),
  prepareCapture: (opts) => ipcRenderer.invoke('recording:prepare-capture', opts),
  restoreCaptureLayout: () => ipcRenderer.invoke('recording:restore-capture-layout'),
  getCaptureCrop: () => ipcRenderer.invoke('recording:get-capture-crop'),
  getContentSize: () => ipcRenderer.invoke('recording:get-content-size'),
  getRecordingHints: () => ipcRenderer.invoke('recording:get-constraints-hint'),
  createRecordingSession: () => ipcRenderer.invoke('recording:create-session'),
  appendRecordingChunk: (id, chunk) => ipcRenderer.invoke('recording:append-chunk', { id, chunk }),
  finalizeRecording: (id, contentSize, crop) =>
    ipcRenderer.invoke('recording:finalize', { id, contentSize, crop }),
  abortRecording: (id) => ipcRenderer.invoke('recording:abort', { id }),
  setRecordingActive: (active) => ipcRenderer.invoke('recording:set-active', active),
  showInFolder: (filePath) => ipcRenderer.invoke('recording:show-in-folder', filePath),
  checkScreenPermission: () => ipcRenderer.invoke('recording:check-screen-permission'),
  openScreenPrivacySettings: () => ipcRenderer.invoke('recording:open-screen-privacy'),
  log: (level, message) => ipcRenderer.invoke('log', { level, message }),
  onRecordingState: (cb) => {
    const listener = (_e, state) => cb(state);
    ipcRenderer.on('recording:state', listener);
    return () => ipcRenderer.removeListener('recording:state', listener);
  },

  getAppInfo: () => ipcRenderer.invoke('app:get-info'),
});
