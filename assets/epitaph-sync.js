// Author sync (Epitaph): keeps the author's edits in step between devices through the PRIVATE data repo that notes-app uses.
// Only the author's data goes: the keys in AUTHOR_KEYS. Reader progress, map prefs and this browser's mode stay on the device.
// The sync code itself lives in notes-app (js/sync-gh.js, js/sync-kv.js) and is imported from there, so there is one copy.
// The repo and token are kept in this site's localStorage ('epitaph-sync'); that is per browser, and the token only reaches
// the private repo. Runs only in author mode (EpitaphMode.isAuthor()). Exposes window.EpitaphSync.
(function () {
  'use strict';
  const NOTES = 'https://blankslateimmortal.github.io/notes-app/js/';
  const FILE = 'epitaph.json';
  const AUTHOR_KEYS = ['epitaph-character-profiles'];
  const CFG_KEY = 'epitaph-sync', BASE_KEY = 'epitaph-sync-base', CHANGED_KEY = 'epitaph-sync-changed';
  const BRANCH = 'main';

  const json = (k, fb) => { try { return JSON.parse(localStorage.getItem(k)) ?? fb; } catch (e) { return fb; } };
  const put = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  const isAuthor = () => !!(window.EpitaphMode && EpitaphMode.isAuthor());

  // The local side, as { key: { value, at } }. `at` is when this browser first saw the value differ from the last sync.
  function readLocal() {
    const base = json(BASE_KEY, {}), changed = json(CHANGED_KEY, {});
    const out = {}, now = new Date().toISOString();
    for (const k of AUTHOR_KEYS) {
      const raw = localStorage.getItem(k);
      if (raw === null) continue;
      let value; try { value = JSON.parse(raw); } catch (e) { continue; }
      const same = base[k] === JSON.stringify(value);
      if (same) delete changed[k]; else changed[k] = changed[k] || now;
      out[k] = { value, at: changed[k] || base.__at || now };
    }
    put(CHANGED_KEY, changed);
    return out;
  }

  async function client(cfg) {
    const { client } = await import(NOTES + 'sync-gh.js');
    return client(cfg);
  }

  const status = { state: 'idle', message: '', at: null };
  const emit = () => window.dispatchEvent(new CustomEvent('epitaph-sync', { detail: { ...status } }));
  const setStatus = (p) => { Object.assign(status, p); emit(); };

  async function syncNow() {
    const cfg = json(CFG_KEY, null);
    if (!cfg || !cfg.repo || !cfg.token) return { status: 'off' };
    if (!isAuthor()) return { status: 'reader' };
    if (navigator.onLine === false) return { status: 'offline' };
    setStatus({ state: 'running', message: '' });
    try {
      const { syncKv } = await import(NOTES + 'sync-kv.js');
      const gh = await client(cfg);
      const info = await gh.repoInfo();
      if (!info.private) throw new Error('That repo is public. Author data only syncs to a private repo.');
      const r = await syncKv({
        gh, branch: info.branch,
        source: {
          file: FILE,
          read: async () => readLocal(),
          write: async (k, value) => localStorage.setItem(k, JSON.stringify(value)),
          base: async () => json(BASE_KEY, {}),
          saveBase: async (b) => { put(BASE_KEY, { ...b, __at: new Date().toISOString() }); put(CHANGED_KEY, {}); },
        },
      });
      setStatus({ state: 'idle', message: '', at: new Date().toISOString() });
      if (r.backups.length) setStatus({ message: `${r.backups.length} value(s) changed on both devices; the older copy is kept in the data repo's history.` });
      return { status: 'synced', ...r };
    } catch (e) {
      setStatus({ state: 'error', message: e instanceof TypeError ? 'No connection to GitHub.' : e.message });
      return { status: 'error', message: status.message };
    }
  }

  window.EpitaphSync = {
    connect(repo, token) {
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo || '') || !token) throw new Error('Type the repo as owner/name, and the token.');
      put(CFG_KEY, { repo, token });
      return syncNow();
    },
    disconnect() { localStorage.removeItem(CFG_KEY); setStatus({ state: 'off', message: '' }); },
    syncNow,
    status: () => ({ ...status, configured: !!json(CFG_KEY, null) }),
    keys: () => AUTHOR_KEYS.slice(),
  };

  // Once per load, quietly, in author mode, when configured.
  window.addEventListener('load', () => { if (json(CFG_KEY, null)) syncNow(); });
  window.addEventListener('online', () => { if (json(CFG_KEY, null)) syncNow(); });
})();
