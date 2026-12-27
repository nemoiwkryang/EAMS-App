const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("betterEamsBridge", {
  getInitialState: () => ipcRenderer.invoke("app:get-state"),
  navigate: (urlOrPath) => ipcRenderer.invoke("nav:go", urlOrPath),
  goBack: () => ipcRenderer.invoke("nav:back"),
  goForward: () => ipcRenderer.invoke("nav:forward"),
  reload: () => ipcRenderer.invoke("nav:reload"),
  refreshAuth: () => ipcRenderer.invoke("auth:refresh"),
  checkBetterEamsUpdate: () => ipcRenderer.invoke("bettereams:update"),
  toggleDevTools: () => ipcRenderer.invoke("view:devtools"),
  setZoomFactor: (factor) => ipcRenderer.invoke("view:zoom-set", factor),
  stepZoomFactor: (delta) => ipcRenderer.invoke("view:zoom-step", delta),
  resetZoomFactor: () => ipcRenderer.invoke("view:zoom-reset"),
  onStateChange: (callback) => {
    const handler = (_event, state) => callback(state);
    ipcRenderer.on("app:state", handler);
    return () => ipcRenderer.removeListener("app:state", handler);
  },
});

contextBridge.exposeInMainWorld("betterEamsAi", {
  getConfig: () => ipcRenderer.invoke("ai:get-config"),
  saveConfig: (patch) => ipcRenderer.invoke("ai:save-config", patch),
  resetConfig: () => ipcRenderer.invoke("ai:reset-config"),
  listModels: (override) => ipcRenderer.invoke("ai:list-models", override),
  getContextPreview: () => ipcRenderer.invoke("ai:context-preview"),
  runTool: (name, args) => ipcRenderer.invoke("ai:run-tool", { name, args }),
  chat: (payload) => ipcRenderer.send("ai:chat", payload),
  abort: (requestId) => ipcRenderer.invoke("ai:abort", requestId),
  toggleSidebar: (open) => ipcRenderer.invoke("ai:sidebar-toggle", open),
  setSidebarWidth: (width) => ipcRenderer.invoke("ai:sidebar-width", width),
  openExternal: (url) => ipcRenderer.invoke("open:external", url),
  setEamsVisible: (visible) => ipcRenderer.invoke("view:set-eams-visible", visible),
  onEvent: (callback) => {
    const handler = (_event, event) => callback(event);
    ipcRenderer.on("ai:event", handler);
    return () => ipcRenderer.removeListener("ai:event", handler);
  },
  onResult: (callback) => {
    const handler = (_event, result) => callback(result);
    ipcRenderer.on("ai:result", handler);
    return () => ipcRenderer.removeListener("ai:result", handler);
  },
  onConfigChange: (callback) => {
    const handler = (_event, config) => callback(config);
    ipcRenderer.on("ai:config", handler);
    return () => ipcRenderer.removeListener("ai:config", handler);
  },
});

contextBridge.exposeInMainWorld("betterEamsCourse", {
  listSemesters: () => ipcRenderer.invoke("course:list-semesters"),
  getCatalog: (payload) => ipcRenderer.invoke("course:get-catalog", payload || {}),
  refreshCatalog: (payload) => ipcRenderer.invoke("course:refresh-catalog", payload || {}),
  togglePanel: (open) => ipcRenderer.invoke("course:panel-toggle", open),
});
