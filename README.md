# Video Browser

Minimal frameless Chromium browser (Electron) that records **page content** to video (toolbar cropped on export), with optional page audio and embedded ffmpeg for MP4.

This project is meant to be run with **`npm start`** (not as a shipped installer).

## Features

- Back / Forward / Reload + URL bar
- **Record** / **Stop**
- Toggle page-audio capture
- Options: save folder, filename template, quality, output format (MP4 default / WebM), hardware acceleration (on by default; applies on restart)

## Prerequisites

- Node.js 18+ recommended
- Python 3.7+ (for Castlabs EVS VMP signing)
- macOS: **Screen Recording** permission for Electron (System Settings → Privacy & Security → Screen Recording)

## Install & run

```bash
npm install
npm start
```

`npm install` / `npm start` run `scripts/ensure-electron.js`, which downloads the Castlabs Electron binary when needed (required on macOS because stock `extract-zip` can break framework symlinks).

## Castlabs setup (required for DRM / Netflix-style playback)

Stock Electron cannot play Widevine-protected sites. This app depends on **Castlabs Electron for Content Security (ECS)** and a **production VMP signature** from Castlabs **EVS**.

Official references:

- [castlabs/electron-releases](https://github.com/castlabs/electron-releases)
- [EVS wiki](https://github.com/castlabs/electron-releases/wiki/EVS)

### 1. Use the Castlabs Electron dependency

`package.json` already pins ECS, for example:

```text
electron@github:castlabs/electron-releases#v35.1.4+wvcus
```

After `npm install`, confirm the binary exists (ensure-electron should print nothing if already present).

On first app launch the main process calls `components.whenReady()` so the **Widevine CDM** can install/update. You should see something like:

```text
Widevine components ready: { … status: 'new' | 'updated', version: '…' }
Widevine CDM ready for protected playback
Hardware acceleration: enabled
```

### 2. Install the EVS client (once per machine)

```bash
python3 -m pip install --upgrade castlabs-evs
```

Optional isolated env:

```bash
python3 -m venv ~/.evs
~/.evs/bin/pip install --upgrade castlabs-evs
# then use: ~/.evs/bin/python -m castlabs_evs.…
```

### 3. Create a free EVS account (once)

Interactive signup (needs a real email + confirmation code):

```bash
python3 -m castlabs_evs.account signup
```

If the code email is delayed:

```bash
python3 -m castlabs_evs.account resend
python3 -m castlabs_evs.account confirm-signup
```

On another machine later:

```bash
python3 -m castlabs_evs.account reauth
```

### 4. Sign this app’s Electron binary (production VMP)

Unsigned / development-only signatures typically fail commercial DRM (e.g. Netflix **E100**). Sign the folder that **contains** `Electron.app` (macOS) or the Electron executable (Windows):

```bash
npm run sign-vmp
# equivalent:
# python3 -m castlabs_evs.vmp sign-pkg node_modules/electron/dist
```

Use **streaming** signatures (default). Verify:

```bash
npm run verify-vmp
```

You want output like: `Signature is valid: streaming, … days left`.

**Important:** If `ensure-electron` re-downloads Electron, you must run `npm run sign-vmp` again.

### 5. macOS Screen Recording

Recording the window and some capture paths require Screen Recording access for **Electron**. Grant it, then fully quit and `npm start` again.

### 6. Netflix / DRM troubleshooting

| Symptom | What to try |
| --- | --- |
| E100 / DRM failure | Confirm ECS build, CDM ready logs, then `npm run verify-vmp` / re-run `npm run sign-vmp` |
| M7399-1260-00000026 (or similar “refresh browser data”) | Quit all app instances, then `npm run clear-profile` and `npm start` (logs in again) |
| GLES / black video with DRM | Keep hardware acceleration **on** (Options → restart) |
| Record button does nothing / Invalid state | Use current code (`getDisplayMedia` / window capturer); check terminal `[renderer]` logs; confirm Screen Recording |

Clear corrupted Chromium profile data (keeps `settings.json` + Widevine CDM cache):

```bash
# app must be fully quit
npm run clear-profile
npm start
```

## npm scripts

| Script | Purpose |
| --- | --- |
| `npm start` | Ensure Electron binary + launch the app |
| `npm run sign-vmp` | EVS production VMP sign of `node_modules/electron/dist` |
| `npm run verify-vmp` | Verify the VMP signature |
| `npm run clear-profile` | Wipe local Chromium profile (keeps `settings.json` and Widevine CDM) |

## Notes

- Window capture records the app window; ffmpeg **crops the toolbar** on export so the file is page content.
- Page / loopback audio is **best-effort**.
- Hardware acceleration defaults to **on** (needed for DRM). Changing it in Options requires restart.
- Pages use a stock **Chrome** User-Agent and Client Hints.
- Default save folder: **Documents**
- Filename template default: `{YYYY}-{MM}-{DD}_{HH}-{mm}-{ss}`
- Protected-content preference is forced to **Allow**; `chrome://settings/content/protectedContent` opens an in-app help page.
