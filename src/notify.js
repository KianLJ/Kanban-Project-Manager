/* Notifications: the morning summary, card due times, the Today's 3 nudge and the focus timer.
   The desktop app and an open browser tab check every minute. The iPad Home Screen app also subscribes to
   Web Push: a scheduled GitHub Action (scripts/push.js) reads the synced gist and sends reminders while the
   app is closed, so a subscribed device leaves those to the sender and avoids doubles.
   Loaded after sync.js (uses gh, syncCfg). */
/* global state, $, el, icon, toast, persist, render, today, openCard, findCard, defaultNotify, notificationsDue,
   gh, syncCfg, view: writable */

// Public half of the push key pair; the private half is the repo secret VAPID_PRIVATE_KEY.
const VAPID_PUBLIC = 'BKMkEls2lZdXZGxtJXMJjEosyDMEMnV0c2fzHlBWsS0-sFJgR2rqAjPzbppRX3TJySyX6H4f-ntjZfvQWd669So';
const PUSH_FILE = 'kanban-push.json';
const SENT_KEY = 'kanban-notified';
const DEVICE_KEY = 'kanban-device';

const prefs = () => (state.settings.notify ??= defaultNotify());
const pushOn = () => localStorage.getItem('kanban-push-on') === '1';
const deviceId = () => localStorage.getItem(DEVICE_KEY) || (localStorage.setItem(DEVICE_KEY, crypto.randomUUID()), localStorage.getItem(DEVICE_KEY));
const pad = (n) => String(n).padStart(2, '0');
const clock = (d = new Date()) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const canNotify = () => 'Notification' in window && Notification.permission === 'granted';

/* ---------- Showing one ---------- */

async function showNotification({ title, body, tag, card, board }) {
  if (!canNotify()) return;
  const reg = 'serviceWorker' in navigator && location.protocol === 'https:' ? await navigator.serviceWorker.getRegistration() : null;
  if (reg) { reg.showNotification(title, { body, tag, data: { card, board }, icon: 'icons/icon-192.png' }); return; }
  try {
    const n = new Notification(title, { body, tag });
    n.onclick = () => { window.storage.focus(); openFromNotification({ card, board }); };
  } catch { /* the platform refused; the Today view still lists everything */ }
}

function openFromNotification({ card, board } = {}) {
  const b = state.boards.find((x) => x.id === board);
  if (b && findCard(b, card)) { state.activeId = b.id; render(); openCard(card, b.id); }
  else { view = 'today'; render(); }
}

/* ---------- Checking every minute (desktop, and browsers without push) ---------- */

function checkNotifications() {
  const p = prefs();
  if (!p.on || pushOn() || !canNotify()) return;
  let sent = {};
  try { sent = JSON.parse(localStorage.getItem(SENT_KEY)) || {}; } catch { /* start fresh */ }
  const now = Date.now();
  for (const [k, t] of Object.entries(sent)) if (now - t > 3 * 86400000) delete sent[k];
  for (const n of notificationsDue(state.boards, state.settings.plan, p, today(), clock())) {
    if (sent[n.key]) continue;
    sent[n.key] = now;
    showNotification(n);
  }
  localStorage.setItem(SENT_KEY, JSON.stringify(sent));
}

/* ---------- Push (iPad Home Screen app) ---------- */

const b64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function readPushFile() {
  const r = await gh(`/gists/${syncCfg.gistId}`);
  const f = r.json?.files?.[PUSH_FILE];
  if (!f) return { devices: {}, sent: {} };
  const text = f.truncated ? await (await fetch(f.raw_url, { cache: 'no-store' })).text() : f.content;
  try { const d = JSON.parse(text); return { devices: d.devices || {}, sent: d.sent || {} }; } catch { return { devices: {}, sent: {} }; }
}

// Tell the GitHub sender about this device: where to push, its time zone and what it wants.
async function saveDevice(sub) {
  const file = await readPushFile();
  if (sub) file.devices[deviceId()] = { sub, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, prefs: prefs(), updated: Date.now() };
  else delete file.devices[deviceId()];
  await gh(`/gists/${syncCfg.gistId}`, { method: 'PATCH', body: { files: { [PUSH_FILE]: { content: JSON.stringify(file) } } } });
}

async function subscribePush() {
  const reg = await navigator.serviceWorker?.ready;
  if (!reg?.pushManager || !syncCfg) return false;
  const sub = (await reg.pushManager.getSubscription())
    || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(VAPID_PUBLIC) });
  await saveDevice(sub.toJSON());
  localStorage.setItem('kanban-push-on', '1');
  return true;
}

let saveTimer = null;
function prefsChanged() {
  persist();
  drawNotifyDialog();
  if (!pushOn() || !syncCfg) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try { await subscribePush(); } catch (err) { toast(`Reminder settings could not reach GitHub: ${err.message}`, { error: true }); }
  }, 1500);
}

/* ---------- Turning on ---------- */

async function enableNotifications() {
  if (!('Notification' in window)) {
    drawNotifyDialog('This browser cannot show notifications. On iPad, open Kanban from its Home Screen icon, not from Safari.');
    return;
  }
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') {
    drawNotifyDialog('Notifications are blocked. On iPad: Settings > Notifications > Kanban > Allow Notifications. On Windows: Settings > System > Notifications.');
    return;
  }
  prefs().on = true;
  persist();
  let note = '';
  const web = 'serviceWorker' in navigator && location.protocol === 'https:';
  if (web) {
    if (!syncCfg) note = 'Reminders show while the app is open. Turn on Sync to also get them when it is closed.';
    else {
      try { if (!(await subscribePush())) note = 'This browser has no push support, so reminders show only while the app is open.'; }
      catch (err) { note = `Push could not be set up (${err.message}). Reminders show while the app is open.`; }
    }
  }
  drawNotifyDialog(note);
  checkNotifications();
}

async function disableNotifications() {
  prefs().on = false;
  persist();
  if (pushOn()) {
    localStorage.removeItem('kanban-push-on');
    try {
      const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
      await sub?.unsubscribe();
      if (syncCfg) await saveDevice(null);
    } catch { /* the sender drops dead subscriptions by itself */ }
  }
  drawNotifyDialog();
}

/* ---------- Panel ---------- */

function drawNotifyDialog(note = '') {
  const p = prefs();
  const body = $('notify-body');
  const timeRow = (key, label, hint) => {
    const on = el('input', { type: 'checkbox', id: `n-${key}`, checked: Boolean(p[key]),
      onchange: (e) => { p[key] = e.target.checked ? (p[`${key}Last`] || defaultNotify()[key]) : ''; prefsChanged(); } });
    const time = el('input', { type: 'time', value: p[key] || defaultNotify()[key], disabled: !p[key], ariaLabel: `${label} time`,
      onchange: (e) => { if (e.target.value) { p[key] = e.target.value; p[`${key}Last`] = e.target.value; prefsChanged(); } } });
    return el('div', { className: 'notify-row' },
      el('label', { htmlFor: `n-${key}` }, on, el('span', {}, el('strong', { textContent: label }), el('span', { className: 'muted small', textContent: hint }))), time);
  };
  const toggle = (key, label, hint) => el('div', { className: 'notify-row' },
    el('label', { htmlFor: `n-${key}` },
      el('input', { type: 'checkbox', id: `n-${key}`, checked: Boolean(p[key]), onchange: (e) => { p[key] = e.target.checked; prefsChanged(); } }),
      el('span', {}, el('strong', { textContent: label }), el('span', { className: 'muted small', textContent: hint }))));

  if (!p.on || !canNotify()) {
    body.replaceChildren(
      el('p', { textContent: 'Get a nudge for the things that matter today, even when Kanban is not on screen.' }),
      note ? el('p', { className: 'sync-error', role: 'alert', textContent: note }) : '',
      el('div', { className: 'dialog-actions' }, el('button', { type: 'button', className: 'btn-primary', onclick: enableNotifications }, icon('bell'), 'Turn on notifications')));
    return;
  }
  const where = pushOn() ? 'This device gets reminders even when the app is closed. They can arrive up to about 30 minutes late.'
    : 'Reminders show while the app is open, including when it is minimised.';
  body.replaceChildren(
    el('p', { className: 'muted small', textContent: where }),
    note ? el('p', { className: 'sync-error', role: 'status', textContent: note }) : '',
    timeRow('morning', 'Morning summary', 'Cards due today and older ones still open.'),
    toggle('dueTimes', 'Due times', 'When a card with a due time reaches it. Set the time next to the due date.'),
    timeRow('nudge', 'Today’s 3 nudge', 'If any of your Today’s 3 are still open.'),
    toggle('focus', 'Focus timer', 'When a focus session or break ends while you are away.'),
    el('div', { className: 'dialog-actions' },
      el('button', { type: 'button', className: 'btn-quiet', onclick: disableNotifications }, 'Turn off'),
      el('button', { type: 'button', className: 'btn-quiet', onclick: () => showNotification({ title: 'Kanban', body: 'Notifications work. This is what a reminder looks like.', tag: 'test' }) }, 'Send a test')));
}

function bindNotify() {
  $('notify-btn').onclick = () => { drawNotifyDialog(); $('notify-dialog').showModal(); };
  navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data?.type === 'open') openFromNotification(e.data); });
  const opened = new URLSearchParams(location.search);
  if (opened.get('card')) {
    history.replaceState(null, '', location.pathname);
    openFromNotification({ card: opened.get('card'), board: opened.get('board') });
  }
  checkNotifications();
  setInterval(checkNotifications, 60 * 1000);
}
