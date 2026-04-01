const { app, BrowserWindow, clipboard, ipcMain, globalShortcut, Tray, Menu, nativeImage } = require('electron');
const path = require('path');
const Store = require('electron-store');
const AutoLaunch = require('auto-launch');

// Prevent multiple instances
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

let store;
let autoLauncher;

let mainWindow;
let tray;
let lastClipboardContent = '';
let lastClipboardImage = null;
let clipboardWatcher = null;
let queueModeActive = false;
let pasteQueue = [];

function getHistory() {
  return store.get('history', []);
}

function saveHistory(history) {
  store.set('history', history);
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 480,
    height: 700,
    minWidth: 380,
    minHeight: 500,
    frame: false,
    transparent: false,
    backgroundColor: '#f5f5f7',
    show: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadFile('index.html');

  mainWindow.on('close', (e) => {
    e.preventDefault();
    mainWindow.hide();
  });
}

function toggleWindow() {
  if (mainWindow.isVisible()) {
    mainWindow.hide();
  } else {
    const { screen } = require('electron');
    const cursorPoint = screen.getCursorScreenPoint();
    const display = screen.getDisplayNearestPoint(cursorPoint);
    const { width, height } = display.workAreaSize;
    const { x: dX, y: dY } = display.workArea;
    const winBounds = mainWindow.getBounds();

    const x = dX + width - winBounds.width - 12;
    const y = dY + height - winBounds.height - 12;
    mainWindow.setPosition(x, y);
    mainWindow.showInactive();
  }
}

function createTray() {
  // Create a simple 16x16 tray icon
  const icon = nativeImage.createFromBuffer(
    Buffer.alloc(16 * 16 * 4, 0), { width: 16, height: 16 }
  );
  tray = new Tray(icon);
  tray.setToolTip('Smart Clipboard (Ctrl+Alt+V)');
  updateTrayMenu();
  tray.on('click', toggleWindow);
}

function updateTrayMenu() {
  const isAutoLaunch = store.get('autoLaunch', true);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Show (Ctrl+Alt+V)', click: toggleWindow },
    { type: 'separator' },
    {
      label: 'Start with Windows',
      type: 'checkbox',
      checked: isAutoLaunch,
      click: async (menuItem) => {
        store.set('autoLaunch', menuItem.checked);
        if (menuItem.checked) {
          await autoLauncher.enable();
        } else {
          await autoLauncher.disable();
        }
        updateTrayMenu();
      }
    },
    { type: 'separator' },
    { label: 'Quit', click: () => { app.isQuitting = true; app.quit(); } }
  ]));
}

function detectContentType(text) {
  if (!text || typeof text !== 'string') return { type: 'text', label: '📄 Text' };

  const trimmed = text.trim();

  // Sensitive data detection
  if (/^\d{4,8}$/.test(trimmed)) return { type: 'sensitive', label: '🔒 OTP' };
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return { type: 'text', label: '📧 Email' };
  if (/^[\+]?[(]?[0-9]{1,4}[)]?[-\s\./0-9]{7,}$/.test(trimmed)) return { type: 'sensitive', label: '🔒 Phone' };

  // URL
  if (/^(https?:\/\/|www\.)[^\s]+$/i.test(trimmed)) return { type: 'link', label: '🔗 Link' };

  // JSON
  try {
    if ((trimmed.startsWith('{') && trimmed.endsWith('}')) ||
        (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
      JSON.parse(trimmed);
      return { type: 'code', label: '💻 JSON', language: 'json' };
    }
  } catch {}

  // HTML
  if (/<\/?[a-z][\s\S]*>/i.test(text) && (text.includes('</') || text.includes('/>'))) {
    return { type: 'code', label: '💻 HTML', language: 'html' };
  }

  // CSS
  if (/[.#][\w-]+\s*\{[\s\S]*\}/.test(text) || /@media|@keyframes|@import/.test(text)) {
    return { type: 'code', label: '💻 CSS', language: 'css' };
  }

  // JS/TS
  const jsPatterns = [
    /\b(const|let|var|function|class|import|export|async|await|=>)\b/,
    /\b(interface|type|enum|namespace|declare)\b.*[{=]/,
    /\bconsole\.(log|error|warn)\b/,
    /\brequire\s*\(/,
  ];
  if (jsPatterns.filter(p => p.test(text)).length >= 2) return { type: 'code', label: '💻 JS/TS', language: 'javascript' };

  // Python
  if (/\b(def |class |import |from .+ import|print\(|if __name__)/.test(text) &&
      /:\s*$|^\s{4}/m.test(text)) {
    return { type: 'code', label: '💻 Python', language: 'python' };
  }

  // SQL
  if (/\b(SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|FROM|WHERE|JOIN)\b/i.test(text) &&
      /\b(FROM|WHERE|TABLE|INTO|VALUES)\b/i.test(text)) {
    return { type: 'code', label: '💻 SQL', language: 'sql' };
  }

  // Shell
  if (/^(#!\/bin\/(bash|sh)|npm |yarn |git |docker |curl |wget )/m.test(text)) {
    return { type: 'code', label: '💻 Shell', language: 'bash' };
  }

  // JSON-like key-value pairs: "key": value or 'key': value
  if (/["'][\w-]+["']\s*:\s*.+/.test(trimmed)) return { type: 'code', label: '💻 Code', language: 'json' };

  // Generic code — lowered threshold to catch small snippets
  const codeIndicators = [
    (text.match(/[{};]/g) || []).length > 1,
    (text.match(/^\s{2,}/gm) || []).length > 1,
    /\/\/|\/\*|\*\/|#\s/.test(text),
    /[=!<>]=|&&|\|\||\+\+|--/.test(text),
    /\b(true|false|null|undefined|none|nil)\b/i.test(text),
    /\w+\s*\(.*\)/.test(text),
    /\w+\.\w+/.test(text),
  ];
  if (codeIndicators.filter(Boolean).length >= 2) {
    return { type: 'code', label: '💻 Code', language: 'plaintext' };
  }

  // Color detection
  const hexPattern = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
  const rgbPattern = /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}/i;
  const hslPattern = /^hsla?\(\s*\d{1,3}\s*,\s*\d{1,3}%?\s*,\s*\d{1,3}%?/i;
  if (hexPattern.test(trimmed) || rgbPattern.test(trimmed) || hslPattern.test(trimmed)) {
    return { type: 'color', label: '🎨 Color', color: trimmed };
  }

  if (text.split('\n').length > 3) return { type: 'snippet', label: '📋 Snippet' };

  return { type: 'text', label: '📄 Text' };
}

// Lightweight clipboard watcher using native change detection
// Only checks clipboard when the OS signals a change via polling at a low rate
function startClipboardWatcher() {
  // We still poll, but at a very low frequency (1.5s) and only when the app is in the background.
  // The key difference: the window is hidden and uses near-zero resources.
  // Electron doesn't expose native clipboard change events, so minimal polling is the standard approach.
  clipboardWatcher = setInterval(() => {
    checkClipboard();
  }, 1500);
}

function checkClipboard() {
  // Check for image first
  const img = clipboard.readImage();
  if (!img.isEmpty()) {
    const dataUrl = img.toDataURL();
    if (dataUrl !== lastClipboardImage) {
      lastClipboardImage = dataUrl;
      lastClipboardContent = '';
      const history = getHistory();
      const entry = {
        id: Date.now(),
        content: dataUrl,
        type: 'image',
        label: '🖼️ Image',
        timestamp: new Date().toISOString(),
        pinned: false,
      };
      history.unshift(entry);
      if (history.length > 200) history.pop();
      saveHistory(history);
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('clipboard-update', history);
      }
      return;
    }
  }

  // Check for text
  const text = clipboard.readText();
  if (text && text !== lastClipboardContent) {
    lastClipboardContent = text;
    lastClipboardImage = null;
    const detected = detectContentType(text);
    const history = getHistory();
    const entry = {
      id: Date.now(),
      content: text,
      ...detected,
      timestamp: new Date().toISOString(),
      pinned: false,
    };
    history.unshift(entry);
    if (history.length > 200) history.pop();
    saveHistory(history);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('clipboard-update', history);
    }
  }
}

// ── App lifecycle ──

// If a second instance is launched, show the existing window
app.on('second-instance', () => {
  if (mainWindow) {
    toggleWindow();
  }
});

app.whenReady().then(async () => {
  store = new Store({
    name: 'clipboard-history',
    defaults: { history: [], autoLaunch: true }
  });

  autoLauncher = new AutoLaunch({
    name: 'Smart Clipboard',
    path: process.execPath,
    isHidden: true,
  });

  createWindow();
  createTray();
  startClipboardWatcher();

  // Global hotkey to toggle the clipboard window
  // Try multiple combos in case one is taken by another app
  const shortcuts = ['CommandOrControl+Alt+V', 'CommandOrControl+Alt+H', 'CommandOrControl+Alt+C', 'CommandOrControl+Shift+H', 'Super+Shift+V'];
  let registeredShortcut = null;
  for (const key of shortcuts) {
    if (globalShortcut.register(key, toggleWindow)) {
      registeredShortcut = key;
      console.log(`Registered global shortcut: ${key}`);
      break;
    }
    console.log(`Failed to register ${key}, trying next...`);
  }
  if (!registeredShortcut) {
    console.error('Could not register any global shortcut!');
  }

  ipcMain.handle('get-shortcut', () => registeredShortcut || 'None');

  // Enable auto-launch on first run
  if (store.get('autoLaunch', true)) {
    try { await autoLauncher.enable(); } catch {}
  }

  // Sync lastClipboardContent so we don't re-add existing content on launch
  lastClipboardContent = clipboard.readText() || '';
  const img = clipboard.readImage();
  if (!img.isEmpty()) lastClipboardImage = img.toDataURL();

  // IPC handlers
  ipcMain.handle('get-history', () => getHistory());

  ipcMain.handle('copy-to-clipboard', (_, text) => {
    clipboard.writeText(text);
    lastClipboardContent = text;
  });

  // Copy and paste into the previously focused app
  ipcMain.handle('copy-and-paste', async (_, text) => {
    clipboard.writeText(text);
    lastClipboardContent = text;
    mainWindow.hide();
  });

  ipcMain.handle('delete-entry', (_, id) => {
    const history = getHistory().filter(e => e.id !== id);
    saveHistory(history);
    return history;
  });

  ipcMain.handle('toggle-pin', (_, id) => {
    const history = getHistory();
    const entry = history.find(e => e.id === id);
    if (entry) entry.pinned = !entry.pinned;
    saveHistory(history);
    return history;
  });

  ipcMain.handle('clear-history', () => {
    const history = getHistory().filter(e => e.pinned);
    saveHistory(history);
    return history;
  });

  ipcMain.handle('window-minimize', () => mainWindow.hide());
  ipcMain.handle('window-close', () => mainWindow.hide());
  ipcMain.handle('app-quit', () => { app.isQuitting = true; app.quit(); });

  // Theme
  ipcMain.handle('get-theme', () => store.get('theme', 'light'));
  ipcMain.handle('set-theme', (_, theme) => store.set('theme', theme));

  // Quick actions
  ipcMain.handle('open-url', (_, url) => {
    const { shell } = require('electron');
    shell.openExternal(url);
  });

  ipcMain.handle('format-json', (_, id) => {
    const history = getHistory();
    const entry = history.find(e => e.id === id);
    if (entry) {
      try {
        const formatted = JSON.stringify(JSON.parse(entry.content), null, 2);
        entry.content = formatted;
        saveHistory(history);
        clipboard.writeText(formatted);
        lastClipboardContent = formatted;
      } catch {}
    }
    return history;
  });

  ipcMain.handle('minify-json', (_, id) => {
    const history = getHistory();
    const entry = history.find(e => e.id === id);
    if (entry) {
      try {
        const minified = JSON.stringify(JSON.parse(entry.content));
        entry.content = minified;
        saveHistory(history);
        clipboard.writeText(minified);
        lastClipboardContent = minified;
      } catch {}
    }
    return history;
  });

  ipcMain.handle('uppercase-text', (_, id) => {
    const history = getHistory();
    const entry = history.find(e => e.id === id);
    if (entry) {
      entry.content = entry.content.toUpperCase();
      saveHistory(history);
      clipboard.writeText(entry.content);
      lastClipboardContent = entry.content;
    }
    return history;
  });

  ipcMain.handle('lowercase-text', (_, id) => {
    const history = getHistory();
    const entry = history.find(e => e.id === id);
    if (entry) {
      entry.content = entry.content.toLowerCase();
      saveHistory(history);
      clipboard.writeText(entry.content);
      lastClipboardContent = entry.content;
    }
    return history;
  });

  // Clipboard queue
  ipcMain.handle('queue-add', (_, id) => {
    const history = getHistory();
    const entry = history.find(e => e.id === id);
    if (entry && entry.type !== 'image') {
      pasteQueue.push({ id: entry.id, content: entry.content });
    }
    return { queue: pasteQueue, active: queueModeActive };
  });

  ipcMain.handle('queue-remove', (_, id) => {
    pasteQueue = pasteQueue.filter(e => e.id !== id);
    if (pasteQueue.length === 0) deactivateQueueMode();
    return { queue: pasteQueue, active: queueModeActive };
  });

  ipcMain.handle('queue-clear', () => {
    pasteQueue = [];
    deactivateQueueMode();
    return { queue: pasteQueue, active: queueModeActive };
  });

  ipcMain.handle('queue-get', () => ({ queue: pasteQueue, active: queueModeActive }));

  ipcMain.handle('queue-start', () => {
    if (pasteQueue.length > 0) activateQueueMode();
    return { queue: pasteQueue, active: queueModeActive };
  });

  ipcMain.handle('queue-stop', () => {
    deactivateQueueMode();
    return { queue: pasteQueue, active: queueModeActive };
  });
});

function activateQueueMode() {
  if (queueModeActive) return;
  queueModeActive = true;
  // Pre-load the first item into clipboard
  if (pasteQueue.length > 0) {
    clipboard.writeText(pasteQueue[0].content);
    lastClipboardContent = pasteQueue[0].content;
  }
  // Listen for clipboard reads — after each paste, advance the queue
  startQueueWatcher();
  notifyRenderer();
}

function deactivateQueueMode() {
  queueModeActive = false;
  stopQueueWatcher();
  notifyRenderer();
}

let queueWatchInterval = null;
let lastQueuePasteContent = '';

function startQueueWatcher() {
  stopQueueWatcher();
  registerQueuePaste();
}

function registerQueuePaste() {
  globalShortcut.register('CommandOrControl+V', () => {
    if (pasteQueue.length === 0) {
      deactivateQueueMode();
      return;
    }
    // Take the current item off the queue
    const current = pasteQueue.shift();
    clipboard.writeText(current.content);
    lastClipboardContent = current.content;

    // Unregister our intercept so the real Ctrl+V goes through
    globalShortcut.unregister('CommandOrControl+V');

    // Simulate the actual paste
    const { exec } = require('child_process');
    exec('powershell -Command "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.SendKeys]::SendWait(\'^v\')"', () => {
      // After paste completes, re-register if there are more items
      if (pasteQueue.length > 0) {
        setTimeout(() => {
          registerQueuePaste();
          notifyRenderer();
        }, 300);
      } else {
        deactivateQueueMode();
      }
    });
    notifyRenderer();
  });
}

function stopQueueWatcher() {
  try { globalShortcut.unregister('CommandOrControl+V'); } catch {}
}

function notifyRenderer() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('queue-update', { queue: pasteQueue, active: queueModeActive });
  }
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
  else mainWindow.show();
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (clipboardWatcher) clearInterval(clipboardWatcher);
});

app.on('before-quit', () => {
  app.isQuitting = true;
  if (clipboardWatcher) clearInterval(clipboardWatcher);
  if (mainWindow) {
    mainWindow.removeAllListeners('close');
    mainWindow.close();
  }
});
