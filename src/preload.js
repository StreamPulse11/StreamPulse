const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("streamPulseAPI", {
  getStore: () => ipcRenderer.invoke("store:get"),
  saveStore: (payload) => ipcRenderer.invoke("store:save", payload),
  toggleOverlay: (opts) => ipcRenderer.invoke("overlay:toggle", opts),
  setOverlayClickThrough: (enabled) => ipcRenderer.invoke("overlay:setClickThrough", enabled),
  setOverlayAlwaysOnTop: (enabled) => ipcRenderer.invoke("overlay:setAlwaysOnTop", enabled),
  setMainAlwaysOnTop: (enabled) => ipcRenderer.invoke("main:setAlwaysOnTop", enabled),
  setMainMiniMode: (enabled) => ipcRenderer.invoke("main:setMiniMode", enabled),
  setMiniPopupAlwaysOnTop: (enabled) => ipcRenderer.invoke("mini:setPopupAlwaysOnTop", enabled),
  toggleMini: () => ipcRenderer.invoke("mini:toggle"),
  sendSyncPayload: (payload) => ipcRenderer.send("sync:payload", payload),
  triggerWordParty: (wpEvent) => ipcRenderer.send("wordparty:trigger", wpEvent),
  addMarker: (label, type = "manual") => ipcRenderer.send("marker:add", { label, type }),
  clearOverlay: () => ipcRenderer.send("overlay:clear"),
  openExternal: (url) => ipcRenderer.invoke("shell:openExternal", url),
  startYoutubeChat: (liveId) => ipcRenderer.invoke("ytchat:start", liveId),
  stopYoutubeChat: () => ipcRenderer.invoke("ytchat:stop"),
  onYoutubeChatMessage: (cb) => ipcRenderer.on("ytchat:message", (_e, item) => cb(item)),
  onYoutubeChatError: (cb) => ipcRenderer.on("ytchat:error", (_e, err) => cb(err)),
  onSyncPayload: (cb) => ipcRenderer.on("sync:payload", (_e, data) => cb(data)),
  onWordPartyTrigger: (cb) => ipcRenderer.on("wordparty:trigger", (_e, data) => cb(data)),
  onMarkerAdd: (cb) => ipcRenderer.on("marker:add", (_e, data) => cb(data)),
  onOverlayClear: (cb) => ipcRenderer.on("overlay:clear", () => cb()),
  onOverlayState: (cb) => ipcRenderer.on("overlay-state", (_e, data) => cb(data)),
  onMiniState: (cb) => ipcRenderer.on("mini-state", (_e, data) => cb(data))
});
