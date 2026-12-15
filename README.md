# Video Browser

Minimal frameless Chromium browser (Electron) that records **page content only** (not the toolbar) to video, with optional page audio and embedded ffmpeg for MP4.

## Features

- Back / Forward / Reload + URL bar
- **Record** / **Stop**
- Toggle page-audio capture
- Options: save folder, filename template, quality, output format (MP4 default / WebM), hardware acceleration (off by default; applies on restart)
- Installable builds for macOS, Windows, and Linux

## Development

```bash
npm install
npm start
```

## Build installers

```bash
npm run dist        # current platform
npm run dist:mac
npm run dist:win
npm run dist:linux
```

Artifacts go to `release/`.

## Notes

- Recording uses Electron `webContents.getMediaSourceId()` so only the page `BrowserView` is captured.
- Page audio is **best-effort** (especially on macOS; Screen Recording permission may be required).
- Hardware acceleration defaults to **on** (needed for DRM). Changing it in Options requires restarting the app.
- Browser pages use a stock **Chrome** User-Agent (not Electron).
- Default save folder: **Documents**
- Filename template default: `{YYYY}-{MM}-{DD}_{HH}-{mm}-{ss}` (current date/time when you stop recording)
- Uses **Castlabs Electron 35+wvcus** with Widevine CDM for protected/DRM playback. First launch downloads the CDM via `components.whenReady()`.
- Protected-content preference is forced to **Allow**; `chrome://settings/content/protectedContent` opens an in-app help page.
- `npm start` runs `scripts/ensure-electron.js` (needed on macOS because Castlabs zip extraction via `extract-zip` can break framework symlinks).
