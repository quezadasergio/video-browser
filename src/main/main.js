const {
  app,
  BrowserWindow,
  BrowserView,
  ipcMain,
  dialog,
  shell,
  session,
  systemPreferences,
  desktopCapturer,
  screen,
} = require('electron');
const path = require('path');
const { getSettings, setSettings, getDefaults, qualityPreset } = require('./store');
const {
  createSession,
  appendChunk,
  finalizeSession,
  abortSession,
} = require('./recording');
const { resolveFfmpegPath } = require('./ffmpeg');
const {
  configureSessionMediaPermissions,
  appendEmeCommandLineSwitches,
  ensureProtectedContentPreferences,
  isProtectedContentSettingsUrl,
  waitForWidevineComponents,
} = require('./media-permissions');
const {
  applyChromeUserAgent,
  applyChromeUserAgentToWebContents,
} = require('./chrome-ua');

const TOOLBAR_HEIGHT = 48;

let mainWindow = null;
let browserView = null;
let optionsWindow = null;
let isRecording = false;
let captureWantsAudio = true;
let displayMediaHandlerReady = false;

function navHistory(wc) {
  if (!wc) return { canGoBack: () => false, canGoForward: () => false, goBack: () => {}, goForward: () => {} };
  if (wc.navigationHistory) return wc.navigationHistory;
  return {
    canGoBack: () => wc.canGoBack(),
    canGoForward: () => wc.canGoForward(),
    goBack: () => wc.goBack(),
    goForward: () => wc.goForward(),
  };
}

// Hardware acceleration must be set before ready. Default: ON (needed for DRM).
// Read electron-store file directly; only disable when explicitly set to false.
function shouldDisableHardwareAcceleration() {
  try {
    const fs = require('fs');
    const userData = app.getPath('userData');
    const configPath = path.join(userData, 'settings.json');
    if (fs.existsSync(configPath)) {
      const data = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      // One-time migration to ON before first getSettings() runs
      if (data.hardwareAccelerationMigratedToOn !== true) {
        data.hardwareAcceleration = true;
        data.hardwareAccelerationMigratedToOn = true;
        try {
          fs.writeFileSync(configPath, JSON.stringify(data, null, '\t'));
        } catch {
          // ignore write errors; still treat as ON this launch
        }
        return false;
      }
      if (typeof data.hardwareAcceleration === 'boolean') {
        return !data.hardwareAcceleration;
      }
    }
  } catch {
    // fall through
  }
  return false; // default ON
}

if (shouldDisableHardwareAcceleration()) {
  app.disableHardwareAcceleration();
  console.log('Hardware acceleration: disabled (from settings)');
} else {
  console.log('Hardware acceleration: enabled');
}

// Must run before ready — enables EME-related Chromium features where available
appendEmeCommandLineSwitches(app);
ensureProtectedContentPreferences(app);

function loadProtectedContentHelp() {
  if (!browserView) return;
  browserView.webContents.loadFile(
    path.join(__dirname, '../renderer/protected-content.html')
  );
}

function createWindow() {
  const isMac = process.platform === 'darwin';

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 800,
    minHeight: 500,
    show: false,
    frame: false,
    titleBarStyle: isMac ? 'hidden' : undefined,
    trafficLightPosition: isMac ? { x: 14, y: 14 } : undefined,
    backgroundColor: '#1a1a1a',
    webPreferences: {
      preload: path.join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));

  browserView = new BrowserView({
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      navigateOnDragDrop: true,
      // Allow EME / Clear Key paths in the page guest
      enableBlinkFeatures: 'EncryptedMediaPersistQualityForBackgroundTabs',
    },
  });

  mainWindow.setBrowserView(browserView);
  layoutBrowserView();
  configureSessionMediaPermissions(browserView.webContents.session);
  applyChromeUserAgent(browserView.webContents.session, app);
  applyChromeUserAgentToWebContents(browserView.webContents);

  browserView.webContents.loadURL('about:blank');

  browserView.webContents.setWindowOpenHandler(({ url }) => {
    // Keep single-tab: navigate current view instead of opening new windows
    if (isProtectedContentSettingsUrl(url)) {
      loadProtectedContentHelp();
      return { action: 'deny' };
    }
    if (url && url !== 'about:blank') {
      browserView.webContents.loadURL(url);
    }
    return { action: 'deny' };
  });

  browserView.webContents.on('will-navigate', (event, url) => {
    if (isProtectedContentSettingsUrl(url)) {
      event.preventDefault();
      loadProtectedContentHelp();
    }
  });

  browserView.webContents.on('did-navigate', (_e, url) => {
    if (isProtectedContentSettingsUrl(url)) {
      loadProtectedContentHelp();
      return;
    }
    sendNavState(url);
  });
  browserView.webContents.on('did-navigate-in-page', (_e, url) => {
    sendNavState(url);
  });
  browserView.webContents.on('did-finish-load', () => {
    sendNavState(browserView.webContents.getURL());
  });
  browserView.webContents.on('page-title-updated', (_e, title) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('page:title', title || 'Video Browser');
      mainWindow.setTitle(title ? `${title} — Video Browser` : 'Video Browser');
    }
  });

  mainWindow.on('resize', layoutBrowserView);
  mainWindow.on('maximize', layoutBrowserView);
  mainWindow.on('unmaximize', () => {
    layoutBrowserView();
    notifyWindowState();
  });
  mainWindow.on('maximize', notifyWindowState);
  mainWindow.on('enter-full-screen', notifyWindowState);
  mainWindow.on('leave-full-screen', notifyWindowState);

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    notifyWindowState();
  });

  mainWindow.on('closed', () => {
    browserView = null;
    mainWindow = null;
  });
}

function layoutBrowserView() {
  if (!mainWindow || !browserView) return;
  const [width, height] = mainWindow.getContentSize();
  // Keep toolbar visible so Stop remains clickable; crop toolbar in ffmpeg later
  browserView.setBounds({
    x: 0,
    y: TOOLBAR_HEIGHT,
    width,
    height: Math.max(0, height - TOOLBAR_HEIGHT),
  });
}

function getCaptureCrop() {
  if (!mainWindow) return { cropTop: 0, scaleFactor: 1 };
  const bounds = mainWindow.getBounds();
  const display = screen.getDisplayMatching(bounds);
  const scaleFactor = display?.scaleFactor || 1;
  return {
    cropTop: Math.round(TOOLBAR_HEIGHT * scaleFactor),
    scaleFactor,
    toolbarHeight: TOOLBAR_HEIGHT,
  };
}

async function findAppWindowSource() {
  const sources = await desktopCapturer.getSources({
    types: ['window'],
    thumbnailSize: { width: 0, height: 0 },
    fetchWindowIcons: false,
  });

  const title = mainWindow?.getTitle() || '';
  const match =
    sources.find((s) => title && s.name === title) ||
    sources.find((s) => /video browser/i.test(s.name)) ||
    sources.find((s) => /electron/i.test(s.name)) ||
    sources[0];

  if (!match) {
    throw new Error('Could not find this window in desktopCapturer sources');
  }
  return { id: match.id, name: match.name };
}

function setupDisplayMediaHandler(ses) {
  if (!ses || displayMediaHandlerReady) return;
  displayMediaHandlerReady = true;

  ses.setDisplayMediaRequestHandler(
    async (request, callback) => {
      try {
        const sources = await desktopCapturer.getSources({
          types: ['window', 'screen'],
          thumbnailSize: { width: 0, height: 0 },
          fetchWindowIcons: false,
        });

        const title = mainWindow?.getTitle() || '';
        const video =
          sources.find((s) => title && s.name === title) ||
          sources.find((s) => /video browser/i.test(s.name)) ||
          sources.find((s) => s.id.startsWith('window:') && /electron/i.test(s.name)) ||
          sources.find((s) => s.id.startsWith('window:')) ||
          sources[0];

        if (!video) {
          console.warn('[main] No display media source available');
          callback({});
          return;
        }

        console.log('[main] displayMedia →', video.name, video.id);
        const result = { video };
        if (request.audioRequested && captureWantsAudio) {
          // System/loopback audio (best-effort page audio)
          result.audio = 'loopback';
        }
        callback(result);
      } catch (err) {
        console.error('[main] displayMedia handler error:', err);
        callback({});
      }
    },
    { useSystemPicker: false }
  );
}

function sendNavState(url) {
  if (!mainWindow || mainWindow.isDestroyed() || !browserView) return;
  const history = navHistory(browserView.webContents);
  mainWindow.webContents.send('nav:state', {
    url: url || browserView.webContents.getURL(),
    canGoBack: history.canGoBack(),
    canGoForward: history.canGoForward(),
    isLoading: browserView.webContents.isLoading(),
  });
}

function notifyWindowState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('window:state', {
    isMaximized: mainWindow.isMaximized(),
    isFullScreen: mainWindow.isFullScreen(),
    platform: process.platform,
  });
}

function openOptionsWindow() {
  if (optionsWindow && !optionsWindow.isDestroyed()) {
    optionsWindow.focus();
    return optionsWindow;
  }

  optionsWindow = new BrowserWindow({
    width: 480,
    height: 520,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    show: false,
    parent: mainWindow || undefined,
    modal: !!mainWindow,
    frame: false,
    title: 'Options',
    backgroundColor: '#222226',
    webPreferences: {
      preload: path.join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  optionsWindow.loadFile(path.join(__dirname, '../renderer/options.html'));

  optionsWindow.once('ready-to-show', () => {
    if (optionsWindow && !optionsWindow.isDestroyed()) {
      optionsWindow.show();
      optionsWindow.focus();
    }
  });

  optionsWindow.on('closed', () => {
    optionsWindow = null;
  });

  return optionsWindow;
}

function dialogParent() {
  if (optionsWindow && !optionsWindow.isDestroyed()) return optionsWindow;
  return mainWindow;
}

function registerIpc() {
  ipcMain.handle('settings:get', () => getSettings());
  ipcMain.handle('settings:defaults', () => getDefaults());
  ipcMain.handle('settings:set', (_e, partial) => setSettings(partial || {}));

  ipcMain.handle('options:open', () => {
    openOptionsWindow();
    return { ok: true };
  });

  ipcMain.handle('options:saved', (_e, payload) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('options:saved', payload || {});
    }
    return { ok: true };
  });

  ipcMain.handle('settings:choose-directory', async () => {
    const settings = getSettings();
    const result = await dialog.showOpenDialog(dialogParent(), {
      title: 'Choose save folder',
      defaultPath: settings.saveDirectory,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || !result.filePaths[0]) {
      return { canceled: true };
    }
    // Don't persist until Options → Save; only return the chosen path
    return { canceled: false, saveDirectory: result.filePaths[0] };
  });

  ipcMain.handle('nav:go', async (_e, rawUrl) => {
    if (!browserView) return { ok: false };
    let url = String(rawUrl || '').trim();
    if (!url) {
      browserView.webContents.loadURL('about:blank');
      return { ok: true, url: 'about:blank' };
    }
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url)) {
      if (url.includes(' ') || !url.includes('.')) {
        url = `https://www.google.com/search?q=${encodeURIComponent(url)}`;
      } else {
        url = `https://${url}`;
      }
    }
    if (isProtectedContentSettingsUrl(url)) {
      loadProtectedContentHelp();
      return { ok: true, url: 'protected-content' };
    }
    try {
      await browserView.webContents.loadURL(url);
      return { ok: true, url };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('nav:back', () => {
    const history = navHistory(browserView?.webContents);
    if (history.canGoBack()) history.goBack();
  });

  ipcMain.handle('nav:forward', () => {
    const history = navHistory(browserView?.webContents);
    if (history.canGoForward()) history.goForward();
  });

  ipcMain.handle('nav:reload', (_e, ignoreCache) => {
    if (!browserView) return;
    if (ignoreCache) browserView.webContents.reloadIgnoringCache();
    else browserView.webContents.reload();
  });

  ipcMain.handle('nav:get-state', () => {
    if (!browserView) {
      return { url: 'about:blank', canGoBack: false, canGoForward: false, isLoading: false };
    }
    const history = navHistory(browserView.webContents);
    return {
      url: browserView.webContents.getURL(),
      canGoBack: history.canGoBack(),
      canGoForward: history.canGoForward(),
      isLoading: browserView.webContents.isLoading(),
    };
  });

  ipcMain.handle('window:minimize', () => mainWindow?.minimize());
  ipcMain.handle('window:maximize-toggle', () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
    notifyWindowState();
  });
  ipcMain.handle('window:close', () => mainWindow?.close());
  ipcMain.handle('window:get-state', () => ({
    isMaximized: mainWindow?.isMaximized() ?? false,
    isFullScreen: mainWindow?.isFullScreen() ?? false,
    platform: process.platform,
  }));

  ipcMain.handle('log', (_e, { level, message }) => {
    const line = `[renderer] ${message}`;
    if (level === 'error') console.error(line);
    else if (level === 'warn') console.warn(line);
    else console.log(line);
    return true;
  });

  ipcMain.handle('recording:check-screen-permission', () => {
    if (process.platform !== 'darwin') {
      return { platform: process.platform, status: 'granted' };
    }
    try {
      const status = systemPreferences.getMediaAccessStatus('screen');
      return { platform: 'darwin', status };
    } catch (err) {
      return { platform: 'darwin', status: 'unknown', error: err.message };
    }
  });

  ipcMain.handle('recording:open-screen-privacy', async () => {
    if (process.platform === 'darwin') {
      await shell.openExternal(
        'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'
      );
    }
    return true;
  });

  ipcMain.handle('recording:get-source-id', (event) => {
    if (!browserView) throw new Error('Browser view not ready');
    try {
      const id = browserView.webContents.getMediaSourceId(event.sender);
      console.log('[main] getMediaSourceId ok');
      return id;
    } catch (err) {
      console.error('[main] getMediaSourceId failed:', err);
      throw err;
    }
  });

  ipcMain.handle('recording:get-window-source', async () => findAppWindowSource());

  ipcMain.handle('recording:prepare-capture', async (_e, opts = {}) => {
    captureWantsAudio = opts.includeAudio !== false;
    layoutBrowserView();
    return { ok: true, crop: getCaptureCrop() };
  });

  ipcMain.handle('recording:restore-capture-layout', async () => {
    layoutBrowserView();
    return { ok: true };
  });

  ipcMain.handle('recording:get-capture-crop', () => getCaptureCrop());

  ipcMain.handle('recording:get-content-size', () => {
    if (!browserView) return { width: 1280, height: 720 };
    const bounds = browserView.getBounds();
    return { width: bounds.width, height: bounds.height };
  });

  ipcMain.handle('recording:get-constraints-hint', () => {
    const settings = getSettings();
    const preset = qualityPreset(settings.quality);
    return {
      fps: preset.fps,
      width: preset.width,
      height: preset.height,
      audioCapture: settings.audioCapture,
      format: settings.format,
    };
  });

  ipcMain.handle('recording:create-session', async () => createSession());

  ipcMain.handle('recording:append-chunk', async (_e, { id, chunk }) => {
    await appendChunk(id, chunk);
  });

  ipcMain.handle('recording:finalize', async (_e, { id, contentSize, crop }) => {
    isRecording = false;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('recording:state', { active: false });
    }
    return finalizeSession(id, contentSize, crop || getCaptureCrop());
  });

  ipcMain.handle('recording:abort', async (_e, { id }) => {
    isRecording = false;
    await abortSession(id);
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('recording:state', { active: false });
    }
  });

  ipcMain.handle('recording:set-active', (_e, active) => {
    isRecording = !!active;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('recording:state', { active: isRecording });
    }
    return { active: isRecording };
  });

  ipcMain.handle('recording:show-in-folder', async (_e, filePath) => {
    if (filePath) shell.showItemInFolder(filePath);
  });

  ipcMain.handle('app:get-info', () => ({
    version: app.getVersion(),
    platform: process.platform,
    hardwareAccelerationDisabled: shouldDisableHardwareAcceleration(),
  }));
}

app.whenReady().then(async () => {
  try {
    resolveFfmpegPath();
  } catch (err) {
    console.warn('ffmpeg path warning:', err.message);
  }

  configureSessionMediaPermissions(session.defaultSession);
  applyChromeUserAgent(session.defaultSession, app);
  setupDisplayMediaHandler(session.defaultSession);

  // Ensure store migration (HA on, etc.) runs before windows open
  getSettings();

  // Castlabs ECS: install/enable Widevine CDM before any page can use DRM
  const widevine = await waitForWidevineComponents();
  if (!widevine.ok) {
    console.warn(
      'Widevine CDM not ready (%s). Protected streaming may still fail. Use Castlabs Electron builds.',
      widevine.reason
    );
  } else {
    console.log('Widevine CDM ready for protected playback');
  }

  registerIpc();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
