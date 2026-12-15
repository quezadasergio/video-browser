const Store = require('electron-store');
const { app } = require('electron');
const path = require('path');

const defaults = {
  saveDirectory: '',
  filenameTemplate: '{YYYY}-{MM}-{DD}_{HH}-{mm}-{ss}',
  quality: '1080p30',
  format: 'mp4',
  hardwareAcceleration: true,
  audioCapture: true,
};

const LEGACY_FILENAME_TEMPLATE = 'recording-{YYYY}-{MM}-{DD}-{HH}{mm}{ss}';

const store = new Store({
  name: 'settings',
  defaults,
});

function getDefaults() {
  return { ...defaults };
}

function defaultSaveDirectory() {
  return app.getPath('documents');
}

function getSettings() {
  const settings = { ...defaults, ...store.store };

  // Migrate previous default filename template
  if (!settings.filenameTemplate || settings.filenameTemplate === LEGACY_FILENAME_TEMPLATE) {
    settings.filenameTemplate = defaults.filenameTemplate;
    store.set('filenameTemplate', defaults.filenameTemplate);
  }

  // One-time: flip legacy HA default (off) → on for DRM playback
  if (!store.get('hardwareAccelerationMigratedToOn')) {
    store.set('hardwareAcceleration', true);
    store.set('hardwareAccelerationMigratedToOn', true);
    settings.hardwareAcceleration = true;
  }

  const documentsPath = defaultSaveDirectory();
  const downloadsPath = app.getPath('downloads');

  // Migrate previous default (Downloads) → Documents
  if (!settings.saveDirectory || settings.saveDirectory === downloadsPath) {
    settings.saveDirectory = documentsPath;
    store.set('saveDirectory', documentsPath);
  }

  return settings;
}

function setSettings(partial) {
  const next = { ...getSettings(), ...partial };
  for (const [key, value] of Object.entries(partial)) {
    store.set(key, value);
  }
  return getSettings();
}

function applyFilenameTemplate(template, date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  const map = {
    '{YYYY}': String(date.getFullYear()),
    '{MM}': pad(date.getMonth() + 1),
    '{DD}': pad(date.getDate()),
    '{HH}': pad(date.getHours()),
    '{mm}': pad(date.getMinutes()),
    '{ss}': pad(date.getSeconds()),
  };
  let name = template || defaults.filenameTemplate;
  for (const [token, value] of Object.entries(map)) {
    name = name.split(token).join(value);
  }
  return name.replace(/[<>:"/\\|?*\x00-\x1F]/g, '-');
}

function qualityPreset(id) {
  const presets = {
    '720p30': { width: 1280, height: 720, fps: 30, label: '720p · 30 fps' },
    '1080p30': { width: 1920, height: 1080, fps: 30, label: '1080p · 30 fps' },
    '1080p60': { width: 1920, height: 1080, fps: 60, label: '1080p · 60 fps' },
    native30: { width: null, height: null, fps: 30, label: 'Native · 30 fps' },
  };
  return presets[id] || presets['1080p30'];
}

function resolveOutputPath(settings, date = new Date()) {
  const base = applyFilenameTemplate(settings.filenameTemplate, date);
  const ext = settings.format === 'webm' ? 'webm' : 'mp4';
  return path.join(settings.saveDirectory, `${base}.${ext}`);
}

module.exports = {
  store,
  getDefaults,
  getSettings,
  setSettings,
  applyFilenameTemplate,
  qualityPreset,
  resolveOutputPath,
};
