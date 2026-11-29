const { app, BrowserWindow, ipcMain, globalShortcut, shell, Menu } = require("electron");

// youtube-chat（キー不要のYouTubeライブチャット）：未インストールでも起動できるよう guarded
let YoutubeChatLib = null;
try { YoutubeChatLib = require("youtube-chat"); } catch (e) { YoutubeChatLib = null; }

// electron-updater（自動アップデート）：未インストールでも起動できるよう guarded
let autoUpdater = null;
try { ({ autoUpdater } = require("electron-updater")); } catch (e) { autoUpdater = null; }
const path = require("path");
const fs = require("fs");

let mainWindow = null;
let overlayWindow = null;
let miniWindow = null;

// ミニ窓ポップアップ（別窓ミニ画面・コメント別窓）の既定動作：
// デフォルトで最前面に表示する。設定から切り替え可能（mini:setPopupAlwaysOnTop）。
let miniPopupAlwaysOnTop = true;

function applyMiniPopupAlwaysOnTopToOpenPopups() {
  for (const win of BrowserWindow.getAllWindows()) {
    if (win === mainWindow || win === overlayWindow || win === miniWindow) continue;
    if (!win.isDestroyed()) win.setAlwaysOnTop(miniPopupAlwaysOnTop);
  }
}

const dataDir = path.join(app.getPath("userData"), "StreamPulseData");
const storeFile = path.join(dataDir, "store.json");

const DEFAULT_WORDPARTY_RULES = [
  { id: "wp-1", keyword: "草", effect: "float", label: "🌿 草ウェーブ", color: "#34d399", se: "pop", obsScene: "" },
  { id: "wp-2", keyword: "神", effect: "burst", label: "✨ 神演出！", color: "#fbbf24", se: "fanfare", obsScene: "" },
  { id: "wp-3", keyword: "うおお", effect: "banner", label: "🔥 HYPE MAX 🔥", color: "#f43f5e", se: "alert", obsScene: "" }
];

function ensureStore() {
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
  if (!fs.existsSync(storeFile)) {
    fs.writeFileSync(
      storeFile,
      JSON.stringify(
        {
          settings: {
            sens: 1.0,
            thresh: 65,
            cool: 30,
            words: "草, www, 神, すごい, うおお, 天才, 最高, ナイス, ！, !",
            ngWords: "",
            ngUsers: "",
            ttsMode: "off",
            ttsRate: 1.1,
            seMode: "on",
            sePreset: "chime",
            customSeUrl: "",
            translateMode: "off",
            translateTarget: "ja",
            obsHost: "ws://127.0.0.1:4455",
            obsEnabled: false,
            obsHighlightScene: "",
            webhookUrl: "",
            wordPartyEnabled: true,
            wordPartyRules: DEFAULT_WORDPARTY_RULES,
            offset: 0,
            ytPollSec: 4000,
            twChannel: "",
            overlayTheme: "transparent-card",
            overlayFontSize: 20,
            overlayMaxItems: 10,
            overlayAutoHideSec: 0,
            overlayClickThrough: false,
            overlayAlwaysOnTop: true
          },
          seenUsers: {},
          userMemos: {}
        },
        null,
        2
      ),
      "utf-8"
    );
  }
}

function readStore() {
  ensureStore();
  try {
    return JSON.parse(fs.readFileSync(storeFile, "utf-8"));
  } catch (e) {
    return { settings: {}, seenUsers: {}, userMemos: {} };
  }
}

function writeStore(data) {
  ensureStore();
  fs.writeFileSync(storeFile, JSON.stringify(data, null, 2), "utf-8");
}

// electron-store：設定保存。未インストール（またはESMで読めない）場合は従来の store.json 方式のまま。
// 現在の electron-store はESM専用のため dynamic import で読む。古いCJS版でも .default 経由で対応。
let ElectronStore = null;
let electronStore = null;
let electronStoreReady = false;
async function initElectronStore() {
  if (electronStoreReady) return;
  electronStoreReady = true;
  try {
    const mod = await import("electron-store");
    const StoreClass = (mod && mod.default) ? mod.default : mod;
    ElectronStore = StoreClass;
    electronStore = new StoreClass({ name: "streampulse", defaults: { settings: {}, seenUsers: {}, userMemos: {} } });
    // 従来の store.json からの移行（一度だけ）
    try {
      if (fs.existsSync(storeFile)) {
        const legacy = JSON.parse(fs.readFileSync(storeFile, "utf-8"));
        if (legacy && (legacy.settings || legacy.seenUsers || legacy.userMemos)) {
          if (!electronStore.get("settings")) electronStore.set("settings", legacy.settings || {});
          if (!electronStore.get("seenUsers")) electronStore.set("seenUsers", legacy.seenUsers || {});
          if (!electronStore.get("userMemos")) electronStore.set("userMemos", legacy.userMemos || {});
          electronStore.set("_migratedFromStoreJson", true);
        }
      }
    } catch (e) {}
  } catch (e) {
    electronStore = null;
  }
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 900,
    minWidth: 980,
    minHeight: 660,
    title: "StreamPulse Desktop (exe版) v2",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.loadFile(path.join(__dirname, "index.html"));
  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  // window.open で開くミニ窓ポップアップ（別窓ミニ画面・コメント別窓）の既定動作。
  // 最前面＋透過＋フレームレスにすることで、OBS取り込み時に文字だけが映るようにする。
  mainWindow.webContents.setWindowOpenHandler(() => {
    return {
      action: "allow",
      overrideBrowserWindowOptions: {
        alwaysOnTop: miniPopupAlwaysOnTop,
        transparent: true,
        frame: false
      }
    };
  });
}

function createOverlayWindow(options = {}) {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.focus();
    return overlayWindow;
  }
  const alwaysOnTop = options.alwaysOnTop !== undefined ? Boolean(options.alwaysOnTop) : true;
  overlayWindow = new BrowserWindow({
    width: 540,
    height: 680,
    transparent: true,
    frame: false,
    alwaysOnTop,
    skipTaskbar: false,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlayWindow.loadFile(path.join(__dirname, "..", "overlay", "comment-overlay.html"));

  if (options.clickThrough) {
    overlayWindow.setIgnoreMouseEvents(true, { forward: true });
  }

  overlayWindow.on("closed", () => {
    overlayWindow = null;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("overlay-state", { open: false });
    }
  });

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("overlay-state", { open: true });
  }
  return overlayWindow;
}

function createMiniWindow() {
  if (miniWindow && !miniWindow.isDestroyed()) {
    miniWindow.focus();
    return miniWindow;
  }
  miniWindow = new BrowserWindow({
    width: 370,
    height: 370,
    alwaysOnTop: true,
    autoHideMenuBar: true,
    title: "StreamPulse ミニコントローラ",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  miniWindow.loadFile(path.join(__dirname, "mini.html"));
  miniWindow.on("closed", () => {
    miniWindow = null;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send("mini-state", { open: false });
    }
  });

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("mini-state", { open: true });
  }
  return miniWindow;
}

ipcMain.handle("store:get", async () => {
  await initElectronStore();
  if (electronStore) return { settings: electronStore.get("settings") || {}, seenUsers: electronStore.get("seenUsers") || {}, userMemos: electronStore.get("userMemos") || {} };
  return readStore();
});
ipcMain.handle("store:save", async (_e, payload) => {
  await initElectronStore();
  if (electronStore) {
    const settings = { ...(electronStore.get("settings") || {}), ...(payload.settings || {}) };
    electronStore.set("settings", settings);
    if (payload.seenUsers !== undefined) electronStore.set("seenUsers", payload.seenUsers);
    if (payload.userMemos !== undefined) electronStore.set("userMemos", payload.userMemos);
    return { settings, seenUsers: electronStore.get("seenUsers") || {}, userMemos: electronStore.get("userMemos") || {} };
  }
  const current = readStore();
  const next = {
    settings: { ...current.settings, ...(payload.settings || {}) },
    seenUsers: payload.seenUsers !== undefined ? payload.seenUsers : current.seenUsers,
    userMemos: payload.userMemos !== undefined ? payload.userMemos : current.userMemos
  };
  writeStore(next);
  return next;
});

// ---------- YouTube：キー不要チャット（youtube-chat・非公式）----------
// youtube-chat 未インストール時は { ok: false, error: "not-installed" } を返し、描画側はAPIキー方式へ案内する。
// 取得に失敗したとき（429等）は start() が false を返す。描画側がトーストで知らせる。
let ytChat = null;
function ytChatStopInternal() {
  try { if (ytChat && typeof ytChat.stop === "function") ytChat.stop(); } catch (e) {}
  ytChat = null;
}
ipcMain.handle("ytchat:start", async (_e, liveId) => {
  if (!YoutubeChatLib) return { ok: false, error: "not-installed" };
  if (!liveId || typeof liveId !== "string") return { ok: false, error: "no-live-id" };
  ytChatStopInternal();
  try {
    const chat = new YoutubeChatLib.LiveChat({ liveId });
    ytChat = chat;
    chat.on("chat", (item) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("ytchat:message", item);
    });
    chat.on("error", (err) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("ytchat:error", { message: (err && err.message) || String(err) });
    });
    const ok = await chat.start();
    if (!ok) { ytChatStopInternal(); return { ok: false, error: "start-failed" }; }
    return { ok: true };
  } catch (e) {
    ytChatStopInternal();
    return { ok: false, error: (e && e.message) || "start-error" };
  }
});
ipcMain.handle("ytchat:stop", () => {
  ytChatStopInternal();
  return { ok: true };
});
ipcMain.handle("overlay:toggle", (_e, opts = {}) => {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.close();
    return { open: false };
  }
  createOverlayWindow(opts);
  return { open: true };
});

ipcMain.handle("overlay:setClickThrough", (_e, enabled) => {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.setIgnoreMouseEvents(Boolean(enabled), { forward: true });
  }
  return { clickThrough: Boolean(enabled) };
});

ipcMain.handle("overlay:setAlwaysOnTop", (_e, enabled) => {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.setAlwaysOnTop(Boolean(enabled));
  }
  return { alwaysOnTop: Boolean(enabled) };
});

ipcMain.handle("main:setAlwaysOnTop", (_e, enabled) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setAlwaysOnTop(Boolean(enabled));
  }
  return { alwaysOnTop: Boolean(enabled) };
});

let mainWindowPrevBounds = null;

ipcMain.handle("main:setMiniMode", (_e, enabled) => {
  if (!mainWindow || mainWindow.isDestroyed()) return { miniMode: Boolean(enabled) };
  const on = Boolean(enabled);
  if (on) {
    if (!mainWindowPrevBounds) mainWindowPrevBounds = mainWindow.getBounds();
    mainWindow.setSize(480, 720);
  } else if (mainWindowPrevBounds) {
    mainWindow.setBounds(mainWindowPrevBounds);
    mainWindowPrevBounds = null;
  }
  return { miniMode: on };
});

ipcMain.handle("mini:toggle", () => {
  if (miniWindow && !miniWindow.isDestroyed()) {
    miniWindow.close();
    return { open: false };
  }
  createMiniWindow();
  return { open: true };
});

ipcMain.handle("mini:setPopupAlwaysOnTop", (_e, enabled) => {
  miniPopupAlwaysOnTop = Boolean(enabled);
  applyMiniPopupAlwaysOnTopToOpenPopups();
  return { miniPopupAlwaysOnTop };
});

ipcMain.on("sync:payload", (_e, payload) => {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.webContents.send("sync:payload", payload);
  }
  if (miniWindow && !miniWindow.isDestroyed()) {
    miniWindow.webContents.send("sync:payload", payload);
  }
});

ipcMain.on("wordparty:trigger", (_e, wpEvent) => {
  if (overlayWindow && !overlayWindow.isDestroyed()) {
    overlayWindow.webContents.send("wordparty:trigger", wpEvent);
  }
});

ipcMain.on("marker:add", (_e, { label, type }) => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("marker:add", { label, type });
  }
});

ipcMain.on("overlay:clear", () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("overlay:clear");
  }
});

ipcMain.handle("shell:openExternal", async (_e, url) => {
  if (typeof url === "string" && (url.startsWith("https://") || url.startsWith("http://"))) {
    await shell.openExternal(url);
  }
});

app.whenReady().then(() => {
  // 上のメニューバー（File/Edit/View…）を完全に消す。Altキーを押しても表示されない
  Menu.setApplicationMenu(null);
  ensureStore();
  createMainWindow();

  // 自動アップデート：パッケージ版（exe化後）でのみ確認する。未設定の間は何もしない。
  if (app.isPackaged && autoUpdater) {
    try { autoUpdater.checkForUpdatesAndNotify(); } catch (e) {}
  }

  const shortcuts = [
    ["CommandOrControl+Shift+1", "神プレイ・見どころ"],
    ["CommandOrControl+Shift+2", "爆笑・おもしろ"],
    ["CommandOrControl+Shift+3", "トーク・話題転換"],
    ["CommandOrControl+Shift+4", "告知・重要"]
  ];
  for (const [accel, label] of shortcuts) {
    globalShortcut.register(accel, () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("marker:add", { label, type: "manual" });
      }
    });
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on("will-quit", () => {
  ytChatStopInternal();
  globalShortcut.unregisterAll();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
