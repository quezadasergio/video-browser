/**
 * EME / protected-media permissions + Chromium prefs.
 * Full DRM playback also requires a Widevine-capable Electron (Castlabs ECS).
 */

const fs = require('fs');
const path = require('path');

const EME_PERMISSIONS = new Set([
  'media',
  'mediaKeySystem',
  'protectedMediaIdentifier',
  'display-capture',
  'fullscreen',
  'pointerLock',
  'clipboard-sanitized-write',
]);

function isEmeRelatedPermission(permission, details = {}) {
  if (EME_PERMISSIONS.has(permission)) return true;

  const mediaType = details.mediaType || details.mediaTypes;
  if (permission === 'media' || mediaType === 'video' || mediaType === 'audio') {
    return true;
  }

  if (typeof permission === 'string' && /mediakey|protectedmedia|eme|widevine/i.test(permission)) {
    return true;
  }

  return false;
}

function configureSessionMediaPermissions(ses) {
  if (!ses || ses.__videoBrowserMediaConfigured) return;
  ses.__videoBrowserMediaConfigured = true;

  ses.setPermissionRequestHandler((_webContents, permission, callback, details) => {
    callback(isEmeRelatedPermission(permission, details || {}));
  });

  ses.setPermissionCheckHandler((_webContents, permission, _requestingOrigin, details) => {
    return isEmeRelatedPermission(permission, details || {});
  });

  if (typeof ses.setDevicePermissionHandler === 'function') {
    ses.setDevicePermissionHandler((_details) => true);
  }
}

function appendEmeCommandLineSwitches(app) {
  app.commandLine.appendSwitch(
    'enable-features',
    [
      'PlatformEncryptedDolbyVision',
      'EnableMediaFoundationEme',
      'HardwareMediaKeyHandling',
    ].join(',')
  );
  app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
}

/**
 * Mirror Chrome's "Allow sites to play protected content" before Chromium loads prefs.
 */
function ensureProtectedContentPreferences(app) {
  const prefsPath = path.join(app.getPath('userData'), 'Preferences');
  let prefs = {};
  try {
    if (fs.existsSync(prefsPath)) {
      prefs = JSON.parse(fs.readFileSync(prefsPath, 'utf8'));
    }
  } catch {
    prefs = {};
  }

  prefs.profile = prefs.profile || {};
  prefs.profile.default_content_setting_values =
    prefs.profile.default_content_setting_values || {};
  // 1 = Allow, 2 = Block (Chromium ContentSetting)
  prefs.profile.default_content_setting_values.protected_media_identifier = 1;

  prefs.profile.content_settings = prefs.profile.content_settings || {};
  prefs.profile.content_settings.exceptions =
    prefs.profile.content_settings.exceptions || {};
  prefs.profile.content_settings.exceptions.protected_media_identifier =
    prefs.profile.content_settings.exceptions.protected_media_identifier || {};

  try {
    fs.mkdirSync(path.dirname(prefsPath), { recursive: true });
    fs.writeFileSync(prefsPath, JSON.stringify(prefs));
  } catch (err) {
    console.warn('Could not write protected content preferences:', err.message);
  }
}

function isProtectedContentSettingsUrl(url) {
  if (!url || typeof url !== 'string') return false;
  const lower = url.toLowerCase();
  return (
    lower.startsWith('chrome://settings/content/protectedcontent') ||
    lower.startsWith('chrome://settings/content/protected-content') ||
    lower.includes('protectedcontent')
  );
}

async function waitForWidevineComponents() {
  let components;
  try {
    ({ components } = require('electron'));
  } catch {
    return { ok: false, reason: 'components-unavailable' };
  }

  if (!components || typeof components.whenReady !== 'function') {
    return { ok: false, reason: 'not-castlabs-build' };
  }

  try {
    if (typeof components.start === 'function') {
      components.start();
    }
    await components.whenReady();
    const status = typeof components.status === 'function' ? components.status() : null;
    console.log('Widevine components ready:', status);

    const widevineId = components.WIDEVINE_CDM_ID;
    const entry = widevineId && status ? status[widevineId] : null;
    // Castlabs/Chromium: "new" and "updated" both mean the CDM is present.
    // Only "not-installed" (or missing version) is a real failure.
    if (!entry || entry.status === 'not-installed' || !entry.version) {
      return {
        ok: false,
        reason: `widevine-${entry?.status || 'missing'}`,
        status,
      };
    }

    return { ok: true, status };
  } catch (err) {
    console.warn('Widevine components failed:', err.message);
    return { ok: false, reason: err.message };
  }
}

module.exports = {
  configureSessionMediaPermissions,
  appendEmeCommandLineSwitches,
  ensureProtectedContentPreferences,
  isProtectedContentSettingsUrl,
  waitForWidevineComponents,
  EME_PERMISSIONS,
};
