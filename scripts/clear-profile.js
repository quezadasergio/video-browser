#!/usr/bin/env node
/**
 * Clears Chromium profile data that often breaks Netflix (M7399-*).
 * Keeps app settings.json and the downloaded WidevineCdm component.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const userData = path.join(
  os.homedir(),
  'Library',
  'Application Support',
  'video-browser'
);

// Windows / Linux fallbacks if someone runs this elsewhere
function resolveUserData() {
  if (process.platform === 'darwin') return userData;
  if (process.platform === 'win32') {
    return path.join(process.env.APPDATA || '', 'video-browser');
  }
  return path.join(os.homedir(), '.config', 'video-browser');
}

const root = resolveUserData();
const keep = new Set(['settings.json', 'WidevineCdm', 'component_crx_cache']);

if (!fs.existsSync(root)) {
  console.log('No profile at', root);
  process.exit(0);
}

for (const entry of fs.readdirSync(root)) {
  if (keep.has(entry)) continue;
  const full = path.join(root, entry);
  fs.rmSync(full, { recursive: true, force: true });
  console.log('removed', entry);
}

console.log('Profile cleared. Kept:', [...keep].join(', '));
console.log('Quit all Video Browser windows, then run: npm start');
