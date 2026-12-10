/* Sync across devices through a secret GitHub gist. Offline first: every device keeps its full copy and
   saves locally as always; when online it merges with the gist (see mergeSync in store.js) and writes back.
   The token and gist id live in this device's localStorage only, never in data.json or exports. */
/* global state, board, $, el, icon, toast, render, persist, history, snapshot, mergeSync, pruneTombs, newBoard,
   lastSnapshot: writable */

const GIST_FILE = 'kanban-sync.json';
const GIST_DESC = 'Kanban Project Manager sync (private data, do not share this link)';
const API = 'https://api.github.com';
const CFG_KEY = 'kanban-sync';
const TOKEN_URL = 'https://github.com/settings/tokens/new?scopes=gist&description=Kanban%20Project%20Manager%20sync';

let syncCfg = null; // { token, gistId, login }
let syncing = false;
let syncAgain = false;
let held = false; // remote changes waiting for the user to stop typing
let syncTimer = null;
let lastRemote = null; // { etag, text } so unchanged polls cost nothing
let syncStatus = { state: 'off' }; // off | syncing | synced | offline | error
let lastSynced = 0;
let lastWrite = 0;
let pausedUntil = 0; // GitHub asked us to slow down: no calls before this time

const loadCfg = () => { try { return JSON.parse(localStorage.getItem(CFG_KEY)); } catch { return null; } };
const saveCfg = (c) => (c ? localStorage.setItem(CFG_KEY, JSON.stringify(c)) : localStorage.removeItem(CFG_KEY));

/* ---------- GitHub API ---------- */

class SyncError extends Error {
  constructor(message, kind) { super(message); this.kind = kind; }
}

async function gh(path, { token = syncCfg?.token, method = 'GET', body, etag } = {}) {
  let res;
  try {
    res = await fetch(API + path, {
      method,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(etag ? { 'If-None-Match': etag } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    });
  } catch {
    throw new SyncError('No connection. Changes are saved on this device and will sync when you are back online.', 'offline');
  }
  if (res.status === 304) return { notModified: true };
  if (res.status === 401) throw new SyncError('GitHub did not accept the token. It may have expired or been deleted. Connect again with a new token.', 'auth');
  const why = async () => { try { return (await res.clone().json()).message || ''; } catch { return ''; } };
  if (res.status === 403 || res.status === 429) {
    const msg = await why();
    const reset = Number(res.headers.get('x-ratelimit-reset')) * 1000;
    const retry = Number(res.headers.get('retry-after')) * 1000;
    if (retry || res.headers.get('x-ratelimit-remaining') === '0' || /rate limit/i.test(msg)) {
      // Too many saves in a short time (GitHub's limit on gist edits): wait it out, then carry on by itself.
      pausedUntil = Date.now() + (retry || (reset > Date.now() ? reset - Date.now() : 60 * 1000));
      throw new SyncError(`GitHub asked for a pause after many saves. Sync resumes by itself at ${new Date(pausedUntil).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. Your changes are safe here.`, 'wait');
    }
    throw new SyncError(`The token does not have permission to use gists (GitHub said: “${msg || 'forbidden'}”). Create one with the gist box ticked.`, 'auth');
  }
  if (res.status === 404) return { missing: true };
  if (!res.ok) {
    const msg = await why();
    throw new SyncError(`GitHub returned an error (${res.status}${msg ? `: ${msg}` : ''}). Sync tries again by itself.`, 'server');
  }
  return { json: await res.json(), etag: res.headers.get('etag') };
}

async function findGist(token) {
  for (let page = 1; page <= 10; page++) {
    const { json } = await gh(`/gists?per_page=100&page=${page}`, { token });
    const hit = json.find((g) => g.description === GIST_DESC && g.files[GIST_FILE]);
    if (hit) return hit.id;
    if (json.length < 100) return null;
  }
  return null;
}

// The gist's file text, or null when it has gone. Large files come back truncated: fetch them in full.
async function readRemote() {
  const r = await gh(`/gists/${syncCfg.gistId}`, { etag: lastRemote?.etag });
  if (r.notModified) return lastRemote.text;
  if (r.missing) return null;
  const file = r.json.files[GIST_FILE];
  if (!file) return null;
  let text = file.content;
  if (file.truncated) {
    try { text = await (await fetch(file.raw_url, { cache: 'no-store' })).text(); } catch {
      throw new SyncError('No connection. Changes are saved on this device and will sync when you are back online.', 'offline');
    }
  }
  lastRemote = { etag: r.etag, text };
  return text;
}

async function writeRemote(text) {
  const r = await gh(`/gists/${syncCfg.gistId}`, { method: 'PATCH', body: { files: { [GIST_FILE]: { content: text } } } });
  lastRemote = null; // the next read fetches the new version and its etag
  return r;
}

const createGist = async (token, text) =>
  (await gh('/gists', { token, method: 'POST', body: { description: GIST_DESC, public: false, files: { [GIST_FILE]: { content: text } } } })).json.id;

/* ---------- Merging into the app ---------- */

const localCopy = () => ({ boards: state.boards, tombs: state.tombs, plan: state.settings.plan });
const payload = (m) => JSON.stringify({ v: 1, boards: m.boards, tombs: m.tombs, plan: m.plan });
const normal = (copy) => payload(mergeSync(copy, { boards: [], tombs: {} }));

// Text from the gist, checked enough that a broken file can never wipe local boards.
function parseRemote(text) {
  if (text == null) return null;
  try {
    const d = JSON.parse(text);
    if (d && Array.isArray(d.boards) && d.boards.every((b) => b && Array.isArray(b.columns))) return { boards: d.boards, tombs: d.tombs || {}, plan: d.plan };
  } catch { /* fall through */ }
  throw new SyncError('The sync file on GitHub could not be read. Nothing was changed here.', 'server');
}

// Someone is typing or a card is open: applying now would yank text out from under them. Next round applies it.
const busyEditing = () => Boolean(document.querySelector('dialog[open]:not(#sync-dialog)')) || Boolean(document.body.dataset.drawing)
  || document.activeElement?.matches?.('input:not(#search), textarea');

function applyMerged(m) {
  state.boards = m.boards.length ? m.boards : [newBoard('My board')];
  state.tombs = m.tombs;
  if (m.plan) state.settings.plan = m.plan;
  if (!board()) state.activeId = state.boards[0].id;
  lastSnapshot = snapshot(); // merged data is not a new local change
  history.clear(); // undoing past a sync would silently revert the other device's edits
  window.storage.save(state).catch((err) => toast(`Changes could not be saved: ${err.message}`, { error: true }));
  render();
}

async function syncNow() {
  if (!syncCfg) return;
  if (syncing) { syncAgain = true; return; }
  if (Date.now() < pausedUntil) { scheduleSync(); return; }
  syncing = true;
  setSyncStatus({ state: 'syncing' });
  try {
    const remote = parseRemote(await readRemote());
    if (!remote) {
      // The gist was deleted on GitHub: start a fresh one from this device.
      syncCfg.gistId = await createGist(syncCfg.token, payload(mergeSync(localCopy(), { boards: [], tombs: {} })));
      saveCfg(syncCfg);
    } else {
      const merged = mergeSync(localCopy(), remote);
      pruneTombs(merged.tombs, Date.now());
      const text = payload(merged);
      if (text !== normal(localCopy())) {
        held = busyEditing();
        if (!held) applyMerged(merged);
      }
      if (text !== normal(remote)) { lastWrite = Date.now(); await writeRemote(text); }
    }
    lastSynced = Date.now();
    setSyncStatus({ state: 'synced' });
  } catch (err) {
    // Only a token problem needs the user; everything else retries by itself.
    setSyncStatus({ state: { offline: 'offline', auth: 'error' }[err.kind] || 'waiting', message: err.message, auth: err.kind === 'auth' });
    if (err.kind !== 'auth') scheduleSync(Math.max(30 * 1000, pausedUntil - Date.now()));
  } finally {
    syncing = false;
    if (syncAgain) { syncAgain = false; scheduleSync(4000); }
  }
}

// Called on every local save; batches a burst of edits into one write.
// Writes are spaced at least 15 s apart: GitHub limits how often a gist can be edited.
function scheduleSync(delay = 4000) {
  if (!syncCfg) return;
  delay = Math.max(delay, lastWrite + 15 * 1000 - Date.now(), pausedUntil - Date.now());
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncNow, delay);
}

/* ---------- Connecting ---------- */

async function connectSync(token) {
  token = token.trim();
  if (!token) return;
  setSyncStatus({ state: 'syncing' });
  try {
    const me = await gh('/user', { token });
    if (me.missing) throw new SyncError('GitHub did not accept the token.', 'auth');
    let gistId = await findGist(token);
    if (gistId) {
      syncCfg = { token, gistId, login: me.json.login };
      const remote = parseRemote(await readRemote());
      // A brand-new device with only the starter board takes the synced boards as they are.
      if (remote && state.settings.pristine) {
        applyMerged({ ...remote, boards: remote.boards });
        state.settings.pristine = false;
      }
    } else {
      gistId = await createGist(token, payload(mergeSync(localCopy(), { boards: [], tombs: {} })));
      syncCfg = { token, gistId, login: me.json.login };
    }
    saveCfg(syncCfg);
    await syncNow();
    drawSyncDialog();
    toast(`Sync is on. Boards sync with GitHub as @${syncCfg.login}.`);
  } catch (err) {
    syncCfg = loadCfg();
    const msg = err.kind === 'auth' && /did not accept/.test(err.message)
      ? 'GitHub did not accept that token. Check it was copied in full, with no spaces.' : err.message;
    setSyncStatus({ state: syncCfg ? 'error' : 'off', message: msg, auth: true });
    drawSyncDialog(msg);
  }
}

function disconnectSync() {
  syncCfg = null;
  lastRemote = null;
  saveCfg(null);
  clearTimeout(syncTimer);
  setSyncStatus({ state: 'off' });
  drawSyncDialog();
  toast('This device no longer syncs. Its boards stay here, and the copy on GitHub is untouched.');
}

/* ---------- Status and panel ---------- */

function ago(t) {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
}

function setSyncStatus(next) {
  syncStatus = next;
  drawSyncButton();
  if ($('sync-dialog').open) drawSyncDialog();
}

function syncLabel() {
  switch (syncStatus.state) {
    case 'off': return 'Sync is off';
    case 'syncing': return 'Syncing…';
    case 'synced': return `Synced ${ago(lastSynced)}`;
    case 'offline': return 'Offline, saved here';
    case 'waiting': return 'Sync paused, retrying';
    default: return 'Sync needs attention';
  }
}

function drawSyncButton() {
  const b = $('sync-btn');
  b.className = 'sync-btn ' + syncStatus.state;
  b.replaceChildren(icon('sync'), el('span', { className: 'name', textContent: syncLabel() }));
  b.title = syncStatus.message || 'Sync across devices';
}

function drawSyncDialog(error = '') {
  const body = $('sync-body');
  if (!syncCfg) {
    const input = el('input', { id: 'sync-token', type: 'password', autocomplete: 'off', spellcheck: false, placeholder: 'ghp_… or github_pat_…' });
    const go = () => connectSync(input.value);
    input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } };
    body.replaceChildren(
      el('p', { textContent: 'Your boards are kept in a secret gist on your GitHub account. Every device still works offline and catches up when it is online.' }),
      el('ol', { className: 'sync-steps' },
        el('li', {}, 'Create a token on GitHub with only the ', el('strong', { textContent: 'gist' }), ' box ticked: ',
          el('a', { href: TOKEN_URL, target: '_blank', rel: 'noopener', textContent: 'open the token page' }), '.'),
        el('li', { textContent: 'Copy the token, paste it below and press Connect.' }),
        el('li', { textContent: 'On your other devices, paste the same token. They find the same gist by themselves.' })),
      el('label', { className: 'field', htmlFor: 'sync-token' }, el('span', { className: 'field-label', textContent: 'GitHub token' }), input),
      error ? el('p', { className: 'sync-error', role: 'alert', textContent: error }) : '',
      el('div', { className: 'dialog-actions' },
        el('button', { type: 'button', className: 'btn-primary', textContent: syncStatus.state === 'syncing' ? 'Connecting…' : 'Connect', disabled: syncStatus.state === 'syncing', onclick: go })),
      el('p', { className: 'muted small', textContent: 'The token is stored on this device only and can do nothing except read and write your gists. A secret gist is unlisted, not locked: keep its link to yourself.' }));
    if (syncStatus.state !== 'syncing') setTimeout(() => input.focus());
    return;
  }
  body.replaceChildren(
    el('p', {}, 'Syncing with GitHub as ', el('strong', { textContent: '@' + syncCfg.login }), '.'),
    el('p', { className: 'sync-state ' + syncStatus.state, role: 'status', textContent: syncStatus.message || syncLabel() }),
    el('div', { className: 'dialog-actions' },
      el('button', { type: 'button', className: 'btn-quiet', textContent: 'Disconnect this device', onclick: disconnectSync }),
      el('button', { type: 'button', className: 'btn-primary', disabled: syncStatus.state === 'syncing', onclick: syncNow }, icon('sync'), 'Sync now')),
    syncStatus.auth ? el('p', { className: 'muted small', textContent: 'To fix a token problem: disconnect, create a new token, and connect again. Your boards stay on this device.' }) : '');
}

function bindSync() {
  syncCfg = loadCfg();
  $('sync-btn').onclick = () => { drawSyncDialog(); $('sync-dialog').showModal(); };
  setSyncStatus({ state: syncCfg ? 'syncing' : 'off' });
  syncNow(); // all of these do nothing until a token is connected
  // Poll for other devices' changes: often while in use, rarely in the background.
  setInterval(() => { if (document.visibilityState === 'visible') syncNow(); }, 30 * 1000);
  setInterval(() => { if (document.visibilityState !== 'visible') syncNow(); }, 5 * 60 * 1000);
  setInterval(drawSyncButton, 30 * 1000); // keeps "Synced 3 min ago" honest
  window.addEventListener('online', () => syncNow());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncNow(); });
  // Changes held back while typing get applied as soon as the field loses focus.
  document.addEventListener('focusout', () => { if (held) scheduleSync(800); });
}
