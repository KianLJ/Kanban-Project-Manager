/* Update status in the sidebar: checking, downloading, ready to restart, up to date, failed. Loaded last. */
/* global $, el, icon, toast, state */

let readyToastShown = false;
let updateHideTimer;

function renderUpdate(u) {
  const box = $('update-status');
  clearTimeout(updateHideTimer);
  const hide = () => { box.hidden = true; };
  const show = (...children) => {
    box.replaceChildren(...children);
    box.className = 'update-status ' + u.state;
    box.hidden = false;
  };
  const later = () => { updateHideTimer = setTimeout(hide, 6000); };

  switch (u.state) {
    case 'checking':
      // Automatic checks stay quiet; only a check the user asked for shows this.
      if (!u.manual) return hide();
      show(el('span', { textContent: 'Checking for updates…' }));
      break;
    case 'downloading': {
      const bar = el('span');
      bar.style.width = (u.percent || 0) + '%';
      show(el('span', { className: 'update-line' },
        el('span', { textContent: `Downloading version ${u.version}` }), el('span', { className: 'pct', textContent: `${u.percent || 0}%` })),
      el('span', { className: 'meter', role: 'progressbar', ariaValueNow: u.percent || 0, ariaValueMin: 0, ariaValueMax: 100, ariaLabel: 'Download progress' }, bar),
      el('span', { className: 'muted small', textContent: 'You can keep working.' }));
      break;
    }
    case 'ready':
      show(el('strong', { textContent: `Version ${u.version} is ready` }),
        el('button', { type: 'button', className: 'btn-primary', onclick: restartToUpdate }, icon('refresh'), 'Restart now'),
        el('span', { className: 'muted small', textContent: 'Takes a few seconds and reopens on its own. Or it installs next time you close the app.' }));
      if (!readyToastShown) {
        readyToastShown = true;
        toast(`Version ${u.version} is downloaded. Restart to finish updating.`, {
          action: { label: 'Restart now', run: restartToUpdate }, duration: 15000,
        });
      }
      break;
    case 'current':
      if (!u.manual) return hide();
      show(el('span', { textContent: 'You have the latest version.' }));
      later();
      break;
    case 'error':
      // A failed background check (offline at startup) is not worth interrupting for.
      if (!u.manual && !u.wasDownloading) return hide();
      show(el('span', { textContent: `${u.wasDownloading ? 'The update did not finish downloading.' : 'Could not check for updates.'} ${u.message}` }),
        el('button', { type: 'button', className: 'link-btn', textContent: 'Try again', onclick: checkForUpdatesNow }));
      break;
    case 'dev':
      if (!u.manual) return hide();
      show(el('span', { textContent: 'Updates only run in the installed app.' }));
      later();
      break;
    default:
      hide();
  }
}

async function checkForUpdatesNow() {
  const u = await window.storage.checkForUpdates();
  // Packaged builds answer through onUpdate events; dev builds and in-progress downloads answer here.
  if (u.direct || ['dev', 'downloading', 'ready'].includes(u.state)) renderUpdate({ ...u, manual: true });
}

async function restartToUpdate() {
  $('update-status').replaceChildren(el('span', { textContent: 'Saving and restarting…' }));
  $('update-status').hidden = false;
  try {
    await window.storage.save(state); // make sure nothing typed in the last moment is lost
  } catch (err) {
    toast(`Could not save before restarting: ${err.message}. The update will wait.`, { error: true });
    return;
  }
  window.storage.installUpdate();
}

async function bindUpdates() {
  $('version').onclick = checkForUpdatesNow;
  window.storage.onUpdate(renderUpdate);
  renderUpdate(await window.storage.updateStatus()); // events sent before this page listened
}
