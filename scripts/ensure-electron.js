#!/usr/bin/env node
/**
 * Castlabs Electron's extract-zip often breaks macOS framework symlinks.
 * This script downloads + extracts with platform-native tools when needed.
 */
const { execFileSync, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const https = require('https');
const http = require('http');

const electronDir = path.join(__dirname, '..', 'node_modules', 'electron');
const distDir = path.join(electronDir, 'dist');
const pathTxt = path.join(electronDir, 'path.txt');

function readVersion() {
  const pkg = JSON.parse(fs.readFileSync(path.join(electronDir, 'package.json'), 'utf8'));
  return pkg.version; // e.g. 35.1.4+wvcus
}

function platformAsset(version) {
  const plat = process.platform;
  const arch = process.arch;
  let name;
  if (plat === 'darwin') {
    name = `electron-v${version}-darwin-${arch}.zip`;
  } else if (plat === 'win32') {
    name = `electron-v${version}-win32-${arch === 'ia32' ? 'ia32' : 'x64'}.zip`;
  } else {
    name = `electron-v${version}-linux-${arch === 'arm64' ? 'arm64' : 'x64'}.zip`;
  }
  const tag = encodeURIComponent(`v${version}`);
  const url = `https://github.com/castlabs/electron-releases/releases/download/${tag}/${name}`;
  return { name, url };
}

function electronBinaryRelative() {
  if (process.platform === 'darwin') return 'Electron.app/Contents/MacOS/Electron';
  if (process.platform === 'win32') return 'electron.exe';
  return 'electron';
}

function binaryExists() {
  try {
    const rel = fs.existsSync(pathTxt)
      ? fs.readFileSync(pathTxt, 'utf8').trim()
      : electronBinaryRelative();
    return fs.existsSync(path.join(distDir, rel));
  } catch {
    return false;
  }
}

function download(url, dest) {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(dest);
    const get = url.startsWith('https') ? https.get : http.get;
    const request = (currentUrl, redirects = 0) => {
      const lib = currentUrl.startsWith('https') ? https : http;
      lib
        .get(currentUrl, (res) => {
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            res.resume();
            if (redirects > 10) return reject(new Error('Too many redirects'));
            return request(res.headers.location, redirects + 1);
          }
          if (res.statusCode !== 200) {
            reject(new Error(`Download failed: ${res.statusCode} ${currentUrl}`));
            res.resume();
            return;
          }
          res.pipe(file);
          file.on('finish', () => file.close(() => resolve()));
        })
        .on('error', reject);
    };
    request(url);
  });
}

async function ensure() {
  if (!fs.existsSync(electronDir)) {
    console.warn('electron package missing; run npm install first');
    return;
  }

  if (binaryExists()) {
    // Normalize path.txt (no trailing newline issues)
    fs.writeFileSync(pathTxt, electronBinaryRelative());
    return;
  }

  const version = readVersion();
  const { url, name } = platformAsset(version);
  console.log(`Downloading Castlabs Electron ${version} (${name})…`);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'castlabs-electron-'));
  const zipPath = path.join(tmpDir, name);

  try {
    await download(url, zipPath);
    fs.rmSync(distDir, { recursive: true, force: true });
    fs.mkdirSync(distDir, { recursive: true });

    if (process.platform === 'darwin') {
      execFileSync('ditto', ['-x', '-k', zipPath, distDir], { stdio: 'inherit' });
      try {
        execFileSync('xattr', ['-cr', path.join(distDir, 'Electron.app')], { stdio: 'ignore' });
      } catch {
        // ignore
      }
    } else if (process.platform === 'win32') {
      // PowerShell Expand-Archive
      spawnSync(
        'powershell.exe',
        ['-NoProfile', '-Command', `Expand-Archive -Path '${zipPath}' -DestinationPath '${distDir}' -Force`],
        { stdio: 'inherit' }
      );
    } else {
      execFileSync('unzip', ['-o', zipPath, '-d', distDir], { stdio: 'inherit' });
    }

    fs.writeFileSync(pathTxt, electronBinaryRelative());
    if (!binaryExists()) {
      throw new Error('Electron binary missing after extract');
    }
    console.log('Castlabs Electron ready.');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

ensure().catch((err) => {
  console.error(err);
  process.exit(1);
});
