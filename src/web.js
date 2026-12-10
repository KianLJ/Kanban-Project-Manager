/* Browser version of window.storage, for the iPad web app. The desktop app's preload.js defines
   window.storage first, so in Electron this file does nothing. Loaded before every other script. */
(() => {
  if (window.storage) return;
  document.documentElement.classList.add('web');
  const VERSION = '__VERSION__'; // filled in by scripts/build-web.js

  /* ---------- Saving: IndexedDB, kept on the device ---------- */

  let dbPromise;
  const db = () => (dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('kanban', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }));
  const tx = async (mode, fn) => {
    const store = (await db()).transaction('kv', mode).objectStore('kv');
    return new Promise((resolve, reject) => {
      const req = fn(store);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  };

  // Ask the browser not to clear our data under storage pressure.
  navigator.storage?.persist?.().catch(() => {});

  /* ---------- Updates: the service worker caches the app for offline use ---------- */

  let onUpdate = () => {};
  let reg = null;
  const ready = async () => {
    let version = 'a new version';
    try { version = (await (await fetch('version.json', { cache: 'no-store' })).json()).version; } catch { /* offline */ }
    onUpdate({ state: 'ready', version });
  };
  const watch = (r) => {
    reg = r;
    if (r.waiting && navigator.serviceWorker.controller) ready();
    r.addEventListener('updatefound', () => {
      const w = r.installing;
      w?.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) ready();
      });
    });
  };
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').then(watch).catch(() => {});
    let reloading = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!reloading) { reloading = true; location.reload(); }
    });
  }

  /* ---------- Files ---------- */

  async function exportFile(text, name) {
    const file = new File([text], name, { type: 'application/json' });
    // iPad: the share sheet offers Save to Files, iCloud Drive and other apps.
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file] }); return `the place you chose (${name})`; } catch (err) {
        if (err.name === 'AbortError') return null;
      }
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    return `Downloads (${name})`;
  }

  function importFile() {
    return new Promise((resolve, reject) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json,application/json';
      input.onchange = async () => {
        const f = input.files[0];
        if (!f) return resolve(null);
        if (f.size > 50 * 1024 * 1024) return reject(new Error('That file is over 50 MB, too large to be a Kanban export.'));
        resolve(await f.text());
      };
      input.addEventListener('cancel', () => resolve(null));
      input.click();
    });
  }

  window.storage = {
    load: async () => {
      const text = await tx('readonly', (s) => s.get('data'));
      if (text == null) return { data: null };
      try { return { data: JSON.parse(text) }; } catch {
        await tx('readwrite', (s) => s.put(text, 'data-corrupt-' + Date.now()));
        return { data: null, error: 'Your saved boards could not be read. A copy was kept on this device.' };
      }
    },
    save: (data) => tx('readwrite', (s) => s.put(JSON.stringify(data), 'data')),
    version: async () => VERSION,
    setTheme: async () => {},
    focus: async () => window.focus(),
    exportFile,
    importFile,
    updateStatus: async () => ({ state: 'idle' }),
    checkForUpdates: async () => {
      if (!reg) return { state: 'dev' };
      try { await reg.update(); } catch {
        return { state: 'error', direct: true, message: 'You appear to be offline.' };
      }
      // A found update announces itself through onUpdate once it has downloaded.
      return reg.waiting || reg.installing ? { state: 'idle' } : { state: 'current', direct: true };
    },
    installUpdate: async () => {
      if (reg?.waiting) reg.waiting.postMessage('skip-waiting');
      // Home Screen apps on iPad do not always report the switch, so reload regardless.
      setTimeout(() => location.reload(), 1500);
    },
    onUpdate: (cb) => { onUpdate = cb; },
  };
})();
