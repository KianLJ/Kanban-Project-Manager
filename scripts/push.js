// Sends reminders to devices whose Kanban app is closed (Web Push). Run on a schedule by
// .github/workflows/notify.yml with the secrets GIST_TOKEN (a GitHub token with the gist scope) and
// VAPID_PRIVATE_KEY (the private half of the key pair whose public half is in src/notify.js).
// Reads the synced gist, works out what each device should see now in its own time zone (the same rules
// the app uses, from src/store.js), pushes what has not been sent yet and records it in the gist.
const webpush = require('web-push');
const { notificationsDue, migrate } = require('../src/store.js');

const API = 'https://api.github.com';
const DESC = 'Kanban Project Manager sync (private data, do not share this link)';
const VAPID_PUBLIC = 'BKMkEls2lZdXZGxtJXMJjEosyDMEMnV0c2fzHlBWsS0-sFJgR2rqAjPzbppRX3TJySyX6H4f-ntjZfvQWd669So';
const token = process.env.GIST_TOKEN;
if (!token || !process.env.VAPID_PRIVATE_KEY) {
  console.log('GIST_TOKEN or VAPID_PRIVATE_KEY secret is not set: nothing to do.');
  process.exit(0);
}
webpush.setVapidDetails('https://github.com/KianLJ/Kanban-Project-Manager', VAPID_PUBLIC, process.env.VAPID_PRIVATE_KEY);

async function gh(path, opts = {}) {
  const res = await fetch(API + path, {
    ...opts,
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
  });
  if (!res.ok) throw new Error(`GitHub ${res.status} on ${path}`);
  return res.json();
}

async function fileText(f) {
  return f.truncated ? (await fetch(f.raw_url)).text() : f.content;
}

// The device's own date and clock, so "8:30" means 8:30 where the iPad is.
function localNow(tz) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date()).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` };
}

async function main() {
  let gist = null;
  for (let page = 1; page <= 10 && !gist; page++) {
    const list = await gh(`/gists?per_page=100&page=${page}`);
    gist = list.find((g) => g.description === DESC && g.files['kanban-sync.json']);
    if (list.length < 100) break;
  }
  if (!gist) return console.log('No sync gist found for this token.');
  const full = await gh(`/gists/${gist.id}`);
  const pushFile = full.files['kanban-push.json'];
  if (!pushFile) return console.log('No device has turned on reminders yet.');
  const data = JSON.parse(await fileText(full.files['kanban-sync.json']));
  const push = JSON.parse(await fileText(pushFile));
  const state = migrate({ boards: data.boards, settings: {} });
  push.sent ||= {};
  let changed = false;

  for (const [id, dev] of Object.entries(push.devices || {})) {
    if (!dev.prefs?.on || !dev.sub) continue;
    const { date, time } = localNow(dev.tz || 'UTC');
    for (const n of notificationsDue(state.boards, data.plan, dev.prefs, date, time)) {
      const key = `${id}:${n.key}`;
      if (push.sent[key]) continue;
      try {
        await webpush.sendNotification(dev.sub, JSON.stringify(n), { TTL: 3600 });
        console.log('sent', n.key.split(':')[0], 'to', id.slice(0, 8));
      } catch (err) {
        console.log('push failed', err.statusCode, 'for', id.slice(0, 8));
        if (err.statusCode === 404 || err.statusCode === 410) { delete push.devices[id]; changed = true; break; }
        continue;
      }
      push.sent[key] = Date.now();
      changed = true;
    }
  }
  for (const [k, t] of Object.entries(push.sent)) if (Date.now() - t > 3 * 86400000) { delete push.sent[k]; changed = true; }
  if (changed) {
    await gh(`/gists/${gist.id}`, { method: 'PATCH', body: JSON.stringify({ files: { 'kanban-push.json': { content: JSON.stringify(push) } } }) });
  }
}

main().catch((err) => { console.error(err.message); process.exit(1); });
