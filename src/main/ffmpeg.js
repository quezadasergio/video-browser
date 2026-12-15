const path = require('path');
const fs = require('fs');
const { app } = require('electron');
const ffmpeg = require('fluent-ffmpeg');

function resolveFfmpegPath() {
  let ffmpegPath = require('ffmpeg-static');
  if (!ffmpegPath) {
    throw new Error('ffmpeg-static binary not found');
  }

  // electron-builder asar unpack
  if (ffmpegPath.includes('app.asar')) {
    ffmpegPath = ffmpegPath.replace('app.asar', 'app.asar.unpacked');
  }

  // Packaged resources fallback
  if (!fs.existsSync(ffmpegPath)) {
    const candidate = path.join(
      process.resourcesPath || '',
      'app.asar.unpacked',
      'node_modules',
      'ffmpeg-static',
      process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
    );
    if (fs.existsSync(candidate)) {
      ffmpegPath = candidate;
    }
  }

  if (app.isPackaged && !fs.existsSync(ffmpegPath)) {
    const alt = path.join(
      path.dirname(app.getAppPath()),
      'app.asar.unpacked',
      'node_modules',
      'ffmpeg-static',
      process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'
    );
    if (fs.existsSync(alt)) {
      ffmpegPath = alt;
    }
  }

  ffmpeg.setFfmpegPath(ffmpegPath);
  return ffmpegPath;
}

function buildVideoFilters({ width, height, cropTop = 0 }) {
  const filters = [];
  if (cropTop > 0) {
    // Remove toolbar strip captured with the window
    filters.push(`crop=iw:ih-${cropTop}:0:${cropTop}`);
  }
  if (width && height) {
    filters.push(
      `scale=${width}:${height}:force_original_aspect_ratio=decrease`,
      `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`
    );
  }
  return filters;
}

function convertWithFfmpeg(inputPath, outputPath, { width, height, fps, cropTop = 0 }) {
  resolveFfmpegPath();

  return new Promise((resolve, reject) => {
    const filters = buildVideoFilters({ width, height, cropTop });

    const command = ffmpeg(inputPath)
      .outputOptions([
        '-c:v', 'libx264',
        '-preset', 'fast',
        '-crf', '23',
        '-pix_fmt', 'yuv420p',
        '-c:a', 'aac',
        '-b:a', '192k',
        '-movflags', '+faststart',
        '-r', String(fps || 30),
      ])
      .on('error', (err) => reject(err))
      .on('end', () => resolve(outputPath));

    if (filters.length) {
      command.videoFilters(filters);
    }

    command.save(outputPath);
  });
}

function remuxOrCopyWebm(inputPath, outputPath, { width, height, fps, cropTop = 0 }) {
  resolveFfmpegPath();

  const filters = buildVideoFilters({ width, height, cropTop });

  // If no filters needed, just copy file
  if (!filters.length) {
    return fs.promises.copyFile(inputPath, outputPath).then(() => outputPath);
  }

  return new Promise((resolve, reject) => {
    ffmpeg(inputPath)
      .videoFilters(filters)
      .outputOptions(['-c:v', 'libvpx-vp9', '-c:a', 'copy', '-r', String(fps || 30)])
      .on('error', (err) => {
        // Fallback: copy as-is if re-encode fails
        fs.copyFile(inputPath, outputPath, (copyErr) => {
          if (copyErr) reject(err);
          else resolve(outputPath);
        });
      })
      .on('end', () => resolve(outputPath))
      .save(outputPath);
  });
}

module.exports = {
  resolveFfmpegPath,
  convertWithFfmpeg,
  remuxOrCopyWebm,
};
