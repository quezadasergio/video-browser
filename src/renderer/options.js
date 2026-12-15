(() => {
  const api = window.videoBrowser;

  const el = {
    form: document.getElementById('options-form'),
    close: document.getElementById('btn-options-close'),
    cancel: document.getElementById('btn-options-cancel'),
    chooseDir: document.getElementById('btn-choose-dir'),
    directory: document.getElementById('opt-directory'),
    template: document.getElementById('opt-template'),
    quality: document.getElementById('opt-quality'),
    format: document.getElementById('opt-format'),
    hwaccel: document.getElementById('opt-hwaccel'),
  };

  function closeWindow() {
    window.close();
  }

  async function load() {
    const settings = await api.getSettings();
    el.directory.value = settings.saveDirectory || '';
    el.template.value = settings.filenameTemplate || '';
    el.quality.value = settings.quality || '1080p30';
    el.format.value = settings.format || 'mp4';
    el.hwaccel.checked = !!settings.hardwareAcceleration;
  }

  el.close.addEventListener('click', closeWindow);
  el.cancel.addEventListener('click', closeWindow);

  el.chooseDir.addEventListener('click', async () => {
    const result = await api.chooseDirectory();
    if (result && !result.canceled && result.saveDirectory) {
      el.directory.value = result.saveDirectory;
    }
  });

  el.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const prev = await api.getSettings();
    const next = {
      saveDirectory: el.directory.value,
      filenameTemplate: el.template.value.trim() || prev.filenameTemplate,
      quality: el.quality.value,
      format: el.format.value,
      hardwareAcceleration: el.hwaccel.checked,
    };
    await api.setSettings(next);
    await api.optionsSaved({
      hardwareAccelerationChanged: prev.hardwareAcceleration !== next.hardwareAcceleration,
    });
    closeWindow();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeWindow();
  });

  load().catch((err) => console.error(err));
})();
