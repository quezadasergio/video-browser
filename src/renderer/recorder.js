(() => {
  let mediaStream = null;
  let mediaRecorder = null;
  let sessionId = null;
  let active = false;
  let pendingWrites = Promise.resolve();

  function pickMimeType() {
    const candidates = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm',
    ];
    for (const type of candidates) {
      if (MediaRecorder.isTypeSupported(type)) return type;
    }
    return '';
  }

  function queueChunk(blob) {
    if (!sessionId || !blob || blob.size === 0) return;
    pendingWrites = pendingWrites
      .then(async () => {
        const buffer = await blob.arrayBuffer();
        await window.videoBrowser.appendRecordingChunk(sessionId, buffer);
      })
      .catch((err) => {
        console.error('append chunk failed', err);
        window.videoBrowser.log('error', `append chunk failed: ${err.message || err}`);
      });
  }

  function withTimeout(promise, ms, label) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(
          new Error(
            `${label} timed out after ${ms}ms. On macOS, confirm Screen Recording is enabled for Electron.`
          )
        );
      }, ms);
      promise.then(
        (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        (err) => {
          clearTimeout(timer);
          reject(err);
        }
      );
    });
  }

  async function captureViaDisplayMedia(includeAudio) {
    await window.videoBrowser.log('info', 'Trying getDisplayMedia…');
    const stream = await withTimeout(
      navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: 30 },
        },
        audio: !!includeAudio,
      }),
      20000,
      'getDisplayMedia'
    );
    return stream;
  }

  async function captureViaWindowSource(includeAudio) {
    const source = await window.videoBrowser.getWindowSource();
    await window.videoBrowser.log(
      'info',
      `Trying getUserMedia with window source "${source.name}"…`
    );

    const videoConstraints = {
      mandatory: {
        chromeMediaSource: 'desktop',
        chromeMediaSourceId: source.id,
      },
    };

    // Prefer video-only first on macOS — combined audio+desktop often throws InvalidStateError
    const tryConstraints = async (withAudio) => {
      const constraints = {
        audio: withAudio
          ? {
              mandatory: {
                chromeMediaSource: 'desktop',
              },
            }
          : false,
        video: videoConstraints,
      };
      return withTimeout(
        navigator.mediaDevices.getUserMedia(constraints),
        15000,
        `getUserMedia(audio=${withAudio})`
      );
    };

    try {
      if (includeAudio) {
        try {
          return await tryConstraints(true);
        } catch (err) {
          await window.videoBrowser.log(
            'warn',
            `Window capture with audio failed (${err.message}). Retrying video-only…`
          );
        }
      }
      return await tryConstraints(false);
    } catch (err) {
      // Last resort: older constraint shape some Electron builds accept
      await window.videoBrowser.log('warn', `Retrying alternate constraints: ${err.message}`);
      return withTimeout(
        navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            chromeMediaSource: 'desktop',
            chromeMediaSourceId: source.id,
          },
        }),
        15000,
        'getUserMedia(alt)'
      );
    }
  }

  async function acquireStream(includeAudio) {
    // 1) Modern path (uses setDisplayMediaRequestHandler in main)
    if (navigator.mediaDevices.getDisplayMedia) {
      try {
        return await captureViaDisplayMedia(includeAudio);
      } catch (err) {
        await window.videoBrowser.log(
          'warn',
          `getDisplayMedia failed: ${err.message || err}. Falling back…`
        );
      }
    }

    // 2) Classic desktopCapturer window id + getUserMedia
    return captureViaWindowSource(includeAudio);
  }

  async function start({ includeAudio }) {
    if (active) return;

    await window.videoBrowser.log('info', 'Recording start requested');

    const permission = await window.videoBrowser.checkScreenPermission();
    await window.videoBrowser.log('info', `Screen permission: ${JSON.stringify(permission)}`);
    if (permission && permission.platform === 'darwin' && permission.status !== 'granted') {
      await window.videoBrowser.openScreenPrivacySettings();
      throw new Error(
        `Screen Recording permission is "${permission.status}". Enable it for Electron in System Settings → Privacy & Security → Screen Recording, then restart.`
      );
    }

    await window.videoBrowser.prepareCapture({ includeAudio: !!includeAudio });

    const session = await window.videoBrowser.createRecordingSession();
    sessionId = session.id;

    try {
      mediaStream = await acquireStream(includeAudio);
    } catch (err) {
      await window.videoBrowser.abortRecording(sessionId);
      sessionId = null;
      await window.videoBrowser.restoreCaptureLayout();
      await window.videoBrowser.log('error', `Capture failed: ${err.message || err}`);
      throw err;
    }

    if (includeAudio && mediaStream.getAudioTracks().length === 0) {
      await window.videoBrowser.log('warn', 'No audio track; continuing without audio');
    }

    if (!includeAudio) {
      for (const track of mediaStream.getAudioTracks()) {
        track.stop();
        mediaStream.removeTrack(track);
      }
    }

    // If user stops sharing via browser UI, end recording cleanly
    for (const track of mediaStream.getTracks()) {
      track.addEventListener('ended', () => {
        if (active) {
          window.videoBrowser.log('warn', 'Capture track ended');
        }
      });
    }

    pendingWrites = Promise.resolve();
    const mimeType = pickMimeType();
    mediaRecorder = new MediaRecorder(
      mediaStream,
      mimeType ? { mimeType, videoBitsPerSecond: 8_000_000 } : undefined
    );

    mediaRecorder.ondataavailable = (event) => {
      queueChunk(event.data);
    };

    mediaRecorder.onerror = (event) => {
      console.error('MediaRecorder error', event.error);
      window.videoBrowser.log(
        'error',
        `MediaRecorder: ${event.error?.message || event.error || 'unknown'}`
      );
    };

    mediaRecorder.start(1000);
    active = true;
    await window.videoBrowser.setRecordingActive(true);
    await window.videoBrowser.log('info', 'Recording active');
  }

  function stop() {
    return new Promise((resolve, reject) => {
      if (!active || !mediaRecorder) {
        resolve(null);
        return;
      }

      const recorder = mediaRecorder;
      const stream = mediaStream;
      const id = sessionId;

      recorder.onstop = async () => {
        try {
          active = false;
          await pendingWrites;

          if (stream) {
            for (const track of stream.getTracks()) track.stop();
          }
          mediaStream = null;
          mediaRecorder = null;
          sessionId = null;

          await window.videoBrowser.log('info', 'Finalizing recording…');
          const contentSize = await window.videoBrowser.getContentSize();
          const crop = await window.videoBrowser.getCaptureCrop();
          const result = await window.videoBrowser.finalizeRecording(id, contentSize, crop);
          await window.videoBrowser.restoreCaptureLayout();
          await window.videoBrowser.log('info', `Saved: ${result?.outputPath || '(none)'}`);
          resolve(result);
        } catch (err) {
          try {
            await window.videoBrowser.abortRecording(id);
          } catch {
            // ignore
          }
          try {
            await window.videoBrowser.restoreCaptureLayout();
          } catch {
            // ignore
          }
          await window.videoBrowser.log('error', `Finalize failed: ${err.message || err}`);
          reject(err);
        }
      };

      try {
        if (recorder.state !== 'inactive') recorder.stop();
        else recorder.onstop();
      } catch (err) {
        reject(err);
      }
    });
  }

  function isActive() {
    return active;
  }

  window.Recorder = { start, stop, isActive };
})();
