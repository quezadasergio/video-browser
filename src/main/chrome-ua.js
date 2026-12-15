/**
 * Present as stock Chrome so sites like Netflix don't treat us as Electron.
 */

function chromeMajor() {
  const chrome = process.versions.chrome || '131.0.0.0';
  return chrome.split('.')[0] || '131';
}

function chromeUserAgent() {
  const major = chromeMajor();
  if (process.platform === 'darwin') {
    return `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
  }
  if (process.platform === 'win32') {
    return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
  }
  return `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

function chromePlatform() {
  if (process.platform === 'darwin') return '"macOS"';
  if (process.platform === 'win32') return '"Windows"';
  return '"Linux"';
}

function applyChromeUserAgent(ses, app) {
  const ua = chromeUserAgent();
  const major = chromeMajor();

  if (app && typeof app.userAgentFallback !== 'undefined') {
    app.userAgentFallback = ua;
  }

  if (!ses || ses.__videoBrowserUaConfigured) return ua;
  ses.__videoBrowserUaConfigured = true;

  try {
    ses.setUserAgent(ua);
  } catch (err) {
    console.warn('setUserAgent failed:', err.message);
  }

  ses.webRequest.onBeforeSendHeaders((details, callback) => {
    const headers = { ...details.requestHeaders };
    headers['User-Agent'] = ua;
    headers['sec-ch-ua'] = `"Google Chrome";v="${major}", "Chromium";v="${major}", "Not_A Brand";v="24"`;
    headers['sec-ch-ua-mobile'] = '?0';
    headers['sec-ch-ua-platform'] = chromePlatform();
    // Drop Electron fingerprints if present
    delete headers['Electron'];
    delete headers['X-Electron'];
    callback({ requestHeaders: headers });
  });

  return ua;
}

function applyChromeUserAgentToWebContents(webContents) {
  if (!webContents || webContents.isDestroyed()) return;
  try {
    webContents.setUserAgent(chromeUserAgent());
  } catch (err) {
    console.warn('webContents.setUserAgent failed:', err.message);
  }
}

module.exports = {
  chromeUserAgent,
  chromeMajor,
  applyChromeUserAgent,
  applyChromeUserAgentToWebContents,
};
