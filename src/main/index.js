// MultiStream — main process entry.

const { app, BrowserWindow, session, shell } = require('electron');
const path = require('path');
const log = require('./logger');
const { store } = require('./store');
const {
  PARTITIONS,
  ALLOWED_WEBVIEW_HOSTS,
  RENDERER_ORIGIN,
} = require('../shared/constants');
const ipc = require('./ipc');
const poller = require('./poller');
const rendererServer = require('./rendererServer');

let mainWindow = null;

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function hostAllowed(urlStr) {
  try {
    const u = new URL(urlStr);
    if (u.protocol === 'about:' || u.protocol === 'data:') return true;
    if (!/^https?:$/.test(u.protocol)) return false;
    const host = u.hostname.toLowerCase();
    return ALLOWED_WEBVIEW_HOSTS.some((h) => host === h || host.endsWith('.' + h));
  } catch (_) {
    return false;
  }
}

function hardenWebContents(contents) {
  // Block renderer/main-window navigation away from the app shell. The shell is
  // now served from the local renderer server, so only that origin is allowed.
  contents.on('will-navigate', (e, url) => {
    if (contents === mainWindow?.webContents) {
      if (!url.startsWith(RENDERER_ORIGIN + '/') && url !== RENDERER_ORIGIN) {
        e.preventDefault();
        log.warn('Blocked main-window navigation to', url);
      }
      return;
    }
  });

  contents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  contents.on('will-attach-webview', (_e, webPreferences, params) => {
    delete webPreferences.preload;
    delete webPreferences.preloadURL;
    webPreferences.nodeIntegration = false;
    webPreferences.nodeIntegrationInSubFrames = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    webPreferences.webSecurity = true;
    if (!hostAllowed(params.src)) {
      log.warn('Blocked webview attach for disallowed src', params.src);
      params.src = 'about:blank';
    }
  });
}

app.on('web-contents-created', (_e, contents) => {
  if (contents.getType() === 'webview') {
    contents.on('will-navigate', (e, url) => {
      if (!hostAllowed(url)) {
        e.preventDefault();
        log.warn('Blocked webview navigation to', url);
      }
    });
    contents.setWindowOpenHandler(({ url }) => {
      if (/^https:\/\//i.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    contents.on('will-redirect', (e, url) => {
      if (!hostAllowed(url)) {
        e.preventDefault();
        log.warn('Blocked webview redirect to', url);
      }
    });
  } else {
    hardenWebContents(contents);
  }
});

function createWindow() {
  const b = store.get('windowBounds') || {};
  mainWindow = new BrowserWindow({
    width: b.width || 1600,
    height: b.height || 900,
    x: b.x,
    y: b.y,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#0e0e10',
    title: 'MultiStream',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false, // preload uses require(); no node in renderer itself
      webviewTag: true,
      spellcheck: false,
    },
  });

  if (b.maximized) mainWindow.maximize();
  mainWindow.loadURL(`${RENDERER_ORIGIN}/renderer/index.html`);

  // Surface renderer console warnings/errors into the rotating log file.
  mainWindow.webContents.on('console-message', (_e, level, message, line, sourceId) => {
    if (level >= 2) log.warn(`[renderer] ${message} (${sourceId}:${line})`);
  });

  const saveBounds = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const maximized = mainWindow.isMaximized();
    const bounds = mainWindow.getNormalBounds();
    store.set('windowBounds', { ...bounds, maximized });
  };
  mainWindow.on('resize', debounce(saveBounds, 500));
  mainWindow.on('move', debounce(saveBounds, 500));
  mainWindow.on('close', saveBounds);
  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  poller.start(mainWindow);
}

function debounce(fn, ms) {
  let t;
  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}

// A permissive-but-scoped permission handler for the webview partitions.
function setupSessions() {
  for (const part of Object.values(PARTITIONS)) {
    const s = session.fromPartition(part);
    s.setPermissionRequestHandler((_wc, permission, cb) => {
      // Allow media playback bits the sites need; deny the rest.
      const ok = ['media', 'fullscreen', 'pointerLock', 'idle-detection', 'background-sync'];
      cb(ok.includes(permission));
    });
    s.setPermissionCheckHandler(() => true);
  }
}

app.whenReady().then(async () => {
  log.init();
  log.info('MultiStream starting', app.getVersion(), 'electron', process.versions.electron);
  setupSessions();
  ipc.register();
  ipc.applyStartOnLogin(store.get('settings.startOnLogin'));
  try {
    await rendererServer.start();
  } catch (e) {
    log.error('Cannot start renderer server — aborting:', e.message);
    app.quit();
    return;
  }
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  poller.stop();
  rendererServer.stop();
  if (process.platform !== 'darwin') app.quit();
});

process.on('uncaughtException', (e) => log.error('uncaughtException', e && e.stack ? e.stack : e));
process.on('unhandledRejection', (e) => log.error('unhandledRejection', e && e.stack ? e.stack : e));
