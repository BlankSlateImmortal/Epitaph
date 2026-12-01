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


  // ---- the connect form (author view only; works on a phone, where there is no console) ----
  function mountPanel() {
    if (document.getElementById('es-root')) return;
    const css = document.createElement('style');
    css.textContent = `
      #es-root{position:fixed;right:12px;bottom:12px;z-index:9999;font:14px/1.4 system-ui,sans-serif;color:#eee}
      #es-open{background:#1b1f27;color:#f3c969;border:1px solid #f3c969;border-radius:8px;padding:8px 12px;cursor:pointer}
      #es-panel{display:none;width:min(320px,calc(100vw - 24px));margin-bottom:8px;padding:12px;background:#11141a;border:1px solid #f3c969;border-radius:10px;box-shadow:0 8px 24px rgba(0,0,0,.5)}
      #es-root.open #es-panel{display:block}
      #es-panel label{display:block;margin-top:8px;font-size:12px;opacity:.8}
      #es-panel input{width:100%;box-sizing:border-box;margin-top:4px;padding:8px;background:#0b0d11;color:#eee;border:1px solid #444;border-radius:6px;font:13px monospace}
      #es-panel button{margin-top:10px;margin-right:6px;padding:8px 10px;border-radius:6px;border:1px solid #f3c969;background:#f3c969;color:#11141a;cursor:pointer}
      #es-panel button.alt{background:transparent;color:#f3c969}
      #es-msg{margin-top:8px;font-size:12px;min-height:1em;opacity:.9}`;
    document.head.appendChild(css);
    const root = document.createElement('div');
    root.id = 'es-root';
    root.innerHTML = `
      <div id="es-panel">
        <strong>Author sync</strong>
        <div id="es-state" style="margin-top:4px;font-size:12px;opacity:.8"></div>
        <label>Private repo<input id="es-repo" placeholder="BlankSlateImmortal/notes-data" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
        <label>Token<input id="es-token" type="password" placeholder="github_pat_…" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
        <div>
          <button id="es-connect" type="button">Connect</button>
          <button id="es-now" class="alt" type="button">Sync now</button>
          <button id="es-off" class="alt" type="button">Forget</button>
        </div>
        <div id="es-msg" aria-live="polite"></div>
      </div>
      <button id="es-open" type="button" aria-expanded="false">Sync</button>`;
    document.body.appendChild(root);

    const $ = (id) => root.querySelector('#' + id);
    const paint = () => {
      const st = status;
      const cfg = json(CFG_KEY, null);
      $('es-state').textContent = !cfg ? 'Not connected on this device.' : `Connected to ${cfg.repo}. ${st.at ? 'Last synced ' + new Date(st.at).toLocaleString() : 'Not synced yet.'}`;
      $('es-repo').value = cfg ? cfg.repo : $('es-repo').value;
      $('es-msg').textContent = st.state === 'running' ? 'Syncing…' : st.state === 'error' ? st.message : st.message || '';
    };
    const msg = (t) => { $('es-msg').textContent = t; };
    $('es-open').addEventListener('click', () => {
      const open = !root.classList.contains('open');
      root.classList.toggle('open', open);
      $('es-open').setAttribute('aria-expanded', String(open));
      paint();
    });
    $('es-connect').addEventListener('click', async () => {
      const repo = $('es-repo').value.trim().replace(/^https:\/\/github\.com\//, '').replace(/\/$/, '');
      const token = $('es-token').value.trim();
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo) || !token) { msg('Type the repo as owner/name, and paste the token.'); return; }
      $('es-token').value = '';
      msg('Connecting…');
      try { await window.EpitaphSync.connect(repo, token); } catch (e) { msg(e.message); }
      paint();
    });
    $('es-now').addEventListener('click', async () => { msg('Syncing…'); await syncNow(); paint(); });
    $('es-off').addEventListener('click', () => { window.EpitaphSync.disconnect(); $('es-token').value = ''; paint(); });
    window.addEventListener('epitaph-sync', paint);
    paint();
  }

  // Shown only in author view on the page; a reader never sees it.
  function showWhenAuthor() {
    const show = () => {
      const author = document.documentElement.classList.contains('is-author') && document.documentElement.classList.contains('mode-author');
      if (author) mountPanel();
      const el = document.getElementById('es-root');
      if (el) el.hidden = !author;
    };
    show();
    if (window.EpitaphMode && EpitaphMode.onChange) EpitaphMode.onChange(show);
    window.addEventListener('storage', show);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', showWhenAuthor); else showWhenAuthor();

  // Once per load, quietly, in author mode, when configured.
  window.addEventListener('load', () => { if (json(CFG_KEY, null)) syncNow(); });
  window.addEventListener('online', () => { if (json(CFG_KEY, null)) syncNow(); });
})();
