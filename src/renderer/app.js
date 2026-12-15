(() => {
  const api = window.videoBrowser;

  const el = {
    back: document.getElementById('btn-back'),
    forward: document.getElementById('btn-forward'),
    reload: document.getElementById('btn-reload'),
    form: document.getElementById('url-form'),
    url: document.getElementById('url-input'),
    record: document.getElementById('btn-record'),
    stop: document.getElementById('btn-stop'),
    audio: document.getElementById('btn-audio'),
    options: document.getElementById('btn-options'),
    toast: document.getElementById('status-toast'),
    windowControls: document.getElementById('window-controls'),
    min: document.getElementById('btn-min'),
    max: document.getElementById('btn-max'),
    close: document.getElementById('btn-close'),
    audioOn: document.querySelector('.icon-audio-on'),
    audioOff: document.querySelector('.icon-audio-off'),
  };

  let audioCapture = true;
  let toastTimer = null;

  function showToast(message, { actionLabel, onAction } = {}) {
    el.toast.hidden = false;
    el.toast.innerHTML = '';
    const text = document.createElement('span');
    text.textContent = message;
    el.toast.appendChild(text);

    if (actionLabel && onAction) {
      el.toast.appendChild(document.createTextNode(' '));
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'linkish';
      btn.textContent = actionLabel;
      btn.addEventListener('click', onAction);
      el.toast.appendChild(btn);
    }

    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.toast.hidden = true;
    }, 6000);
  }

  function setAudioUi(on) {
    audioCapture = on;
    el.audio.classList.toggle('active', on);
    el.audio.setAttribute('aria-pressed', String(on));
    el.audio.title = `Page audio capture: ${on ? 'On' : 'Off'}`;
    el.audioOn.hidden = !on;
    el.audioOff.hidden = on;
  }

  function setRecordingUi(recording) {
    document.body.classList.toggle('recording', recording);
    el.record.disabled = recording;
    el.stop.disabled = !recording;
    el.record.classList.toggle('recording', recording);
    el.record.textContent = recording ? 'Recording…' : 'Record';
    el.options.disabled = recording;
    el.audio.disabled = recording;
  }

  function applyNavState(state) {
    if (!state) return;
    if (document.activeElement !== el.url) {
      el.url.value = state.url === 'about:blank' ? '' : state.url;
    }
    el.back.disabled = !state.canGoBack;
    el.forward.disabled = !state.canGoForward;
  }

  async function initWindowControls() {
    const state = await api.getWindowState();
    document.body.classList.add(`platform-${state.platform}`);
    if (state.platform !== 'darwin') {
      el.windowControls.hidden = false;
    }
  }

  el.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const value = el.url.value.trim();
    await api.go(value || 'about:blank');
    el.url.blur();
  });

  el.back.addEventListener('click', () => api.back());
  el.forward.addEventListener('click', () => api.forward());
  el.reload.addEventListener('click', (e) => api.reload(e.metaKey || e.ctrlKey));

  el.audio.addEventListener('click', async () => {
    setAudioUi(!audioCapture);
    await api.setSettings({ audioCapture });
  });

  el.record.addEventListener('click', async () => {
    if (!window.Recorder) {
      showToast('Recorder failed to load. Restart the app.');
      return;
    }
    try {
      showToast('Starting recording…');
      el.record.disabled = true;
      await window.Recorder.start({ includeAudio: audioCapture });
      setRecordingUi(true);
      showToast('Recording started');
    } catch (err) {
      setRecordingUi(false);
      const msg = err?.message || String(err);
      showToast(`Could not start recording: ${msg}`);
      console.error(err);
      api.log?.('error', `Record button failed: ${msg}`);
    }
  });

  el.stop.addEventListener('click', async () => {
    el.stop.disabled = true;
    showToast('Saving recording…');
    try {
      const result = await window.Recorder.stop();
      setRecordingUi(false);
      if (result?.outputPath) {
        showToast(`Saved: ${result.outputPath}`, {
          actionLabel: 'Show in folder',
          onAction: () => api.showInFolder(result.outputPath),
        });
      } else {
        showToast('Recording stopped');
      }
    } catch (err) {
      setRecordingUi(false);
      showToast(`Save failed: ${err.message || err}`);
      console.error(err);
    }
  });

  el.options.addEventListener('click', () => {
    api.openOptions().catch((err) => {
      console.error(err);
      showToast(`Could not open options: ${err.message || err}`);
    });
  });

  el.min.addEventListener('click', () => api.minimize());
  el.max.addEventListener('click', () => api.maximizeToggle());
  el.close.addEventListener('click', () => api.close());

  api.onNavState(applyNavState);
  api.onWindowState((state) => {
    document.body.classList.toggle('maximized', !!state.isMaximized);
  });
  api.onRecordingState((state) => setRecordingUi(!!state.active));
  api.onOptionsSaved((payload) => {
    if (payload?.hardwareAccelerationChanged) {
      showToast('Hardware acceleration setting saved. Applies on restart.');
    } else {
      showToast('Options saved');
    }
  });

  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'l') {
      e.preventDefault();
      el.url.focus();
      el.url.select();
    }
    if ((e.metaKey || e.ctrlKey) && e.key === ',') {
      e.preventDefault();
      api.openOptions().catch(console.error);
    }
    if (e.key === 'F5') {
      e.preventDefault();
      api.reload(e.ctrlKey || e.metaKey);
    }
  });

  (async function boot() {
    await initWindowControls();
    const settings = await api.getSettings();
    setAudioUi(settings.audioCapture !== false);
    setRecordingUi(false);
    const nav = await api.getNavState();
    applyNavState(nav);
    el.url.value = '';
    el.url.focus();
  })();
})();
