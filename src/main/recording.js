const fs = require('fs');
const path = require('path');
const { app } = require('electron');
const { getSettings, qualityPreset, resolveOutputPath, setSettings } = require('./store');
const { convertWithFfmpeg, remuxOrCopyWebm } = require('./ffmpeg');

const sessions = new Map();

async function ensureDir(dir) {
  await fs.promises.mkdir(dir, { recursive: true });
}

function createSession() {
  const id = `rec-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const tempDir = path.join(app.getPath('temp'), 'video-browser');
  const tempWebm = path.join(tempDir, `${id}.webm`);
  sessions.set(id, { tempWebm, tempDir, fd: null });
  return { id, tempWebm };
}

async function openSession(id) {
  const session = sessions.get(id);
  if (!session) throw new Error('Unknown recording session');
  await ensureDir(session.tempDir);
  session.fd = await fs.promises.open(session.tempWebm, 'w');
  return session;
}

async function appendChunk(id, chunk) {
  const session = sessions.get(id);
  if (!session) throw new Error('Unknown recording session');
  if (!session.fd) await openSession(id);
  const buffer = Buffer.from(chunk);
  await session.fd.write(buffer);
}

async function finalizeSession(id, contentSize, crop = {}) {
  const session = sessions.get(id);
  if (!session) throw new Error('Unknown recording session');

  if (session.fd) {
    await session.fd.close();
    session.fd = null;
  }

  const settings = getSettings();
  const preset = qualityPreset(settings.quality);

  let width = preset.width;
  let height = preset.height;
  const fps = preset.fps;
  const cropTop = Math.max(0, Math.round(crop.cropTop || 0));

  if (!width || !height) {
    width = contentSize?.width || null;
    height = contentSize?.height || null;
  }

  const outputPath = resolveOutputPath(settings);
  await ensureDir(path.dirname(outputPath));
  setSettings({ saveDirectory: settings.saveDirectory });

  try {
    if (!fs.existsSync(session.tempWebm) || fs.statSync(session.tempWebm).size === 0) {
      throw new Error('Recording produced no data');
    }

    if (settings.format === 'webm') {
      await remuxOrCopyWebm(session.tempWebm, outputPath, { width, height, fps, cropTop });
    } else {
      await convertWithFfmpeg(session.tempWebm, outputPath, { width, height, fps, cropTop });
    }
  } finally {
    fs.promises.unlink(session.tempWebm).catch(() => {});
    sessions.delete(id);
  }

  return { outputPath, format: settings.format };
}

async function abortSession(id) {
  const session = sessions.get(id);
  if (!session) return;
  try {
    if (session.fd) await session.fd.close();
  } catch {
    // ignore
  }
  fs.promises.unlink(session.tempWebm).catch(() => {});
  sessions.delete(id);
}

module.exports = {
  createSession,
  appendChunk,
  finalizeSession,
  abortSession,
};
