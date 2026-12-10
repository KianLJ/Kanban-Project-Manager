/* Focus mode, "What now?", the parking lot and "pick up where you left off". Loaded after views.js. */
/* global isDone, toggleCardDone, state, board, el, icon, $, today, findCard, nextStep, pickNext, planItems, togglePlan, SIZES,
   commit, persist, render, toast, plural, moveCard, newColumn, newCard, formatDue, isOverdue, IMPORTANCE,
   cardBoardId, openCardId */

const LENGTHS = [5, 15, 25];
const BREAK_MIN = 5;

const focus = {
  boardId: null,
  cardId: null,
  skip: [], // cards already offered by "Show another card"
  phase: 'ready', // ready | work | paused | break | end
  remaining: 0, // seconds left in the current session or break
  endsAt: 0,
  segmentStart: 0, // when the running work segment started, for time spent
  timer: null,
  reason: '',
};

const focusFound = () => {
  const b = state.boards.find((x) => x.id === focus.boardId);
  const found = b && findCard(b, focus.cardId);
  return found ? { board: b, ...found } : null;
};
const planCardIds = () => planItems(state.boards, state.settings.plan, today()).map((i) => i.card.id);
const mmss = (secs) => `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;

// "<1 min", "25 min", "1 h 20 min"
function formatDuration(secs) {
  const m = Math.round(secs / 60);
  if (m < 1) return 'less than a minute';
  const h = Math.floor(m / 60);
  return h ? `${h} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`;
}

// One line on why "What now?" picked this card, so the choice feels trustworthy.
function pickReason({ board: b, col, card }) {
  const t = today();
  if (planCardIds().includes(card.id)) return 'From your Today’s 3';
  if (isOverdue(card.due, t)) return `Still open from ${formatDue(card.due)}`;
  if (card.due === t) return 'Due today';
  if (card.importance >= 3) return `${IMPORTANCE[card.importance]} importance`;
  if (b.columns.indexOf(col) > 0) return `Already in ${col.name}`;
  if (card.size === '5m') return 'A quick one, about 5 minutes';
  return `Next up in ${col.name}`;
}

/* ---------- Opening and closing ---------- */

function startWhatNow() {
  const item = pickNext(state.boards, today(), [], planCardIds());
  if (!item) { toast('There are no open cards to pick from. Add a card first.'); return; }
  focus.skip = [];
  openFocus(item.board.id, item.card.id, { reason: pickReason(item) });
}

function openFocus(boardId, cardId, { reason = '' } = {}) {
  for (const d of document.querySelectorAll('dialog[open]')) if (d.id !== 'focus-dialog') d.close();
  stopTimer();
  Object.assign(focus, { boardId, cardId, reason, phase: 'ready', remaining: state.settings.focusMinutes * 60 });
  $('focus-again').hidden = false;
  if (!focusFound()) return;
  state.settings.lastFocus = { boardId, cardId };
  persist();
  if (!$('focus-dialog').open) $('focus-dialog').showModal();
  drawFocus();
  $('focus-start').focus();
}

function showAnother() {
  if (focus.phase === 'work') pauseWork();
  focus.skip.push(focus.cardId);
  let item = pickNext(state.boards, today(), focus.skip, planCardIds());
  if (!item) {
    focus.skip = [focus.cardId];
    item = pickNext(state.boards, today(), focus.skip, planCardIds());
    if (!item) { toast('This is the only open card.'); return; }
    toast('That was every open card. Starting again from the top.');
  }
  openFocus(item.board.id, item.card.id, { reason: pickReason(item) });
}

// Runs on Exit focus and on Esc (the dialog's own close).
function leaveFocus() {
  if (focus.phase === 'work') pauseWork();
  stopTimer();
  focus.phase = 'ready';
  document.title = 'Kanban Project Manager';
  render();
}

/* ---------- Timer ---------- */

function stopTimer() {
  clearInterval(focus.timer);
  focus.timer = null;
}

function runTimer(seconds, phase) {
  stopTimer();
  focus.phase = phase;
  focus.remaining = seconds;
  focus.endsAt = Date.now() + seconds * 1000;
  if (phase === 'work') focus.segmentStart = Date.now();
  // Wall-clock based, so a busy or throttled window never makes the timer drift.
  focus.timer = setInterval(() => {
    focus.remaining = Math.max(0, Math.ceil((focus.endsAt - Date.now()) / 1000));
    drawClock();
    if (!focus.remaining) timerDone();
  }, 250);
  drawFocus();
}

function logWork() {
  const found = focusFound();
  if (!found || !focus.segmentStart) return;
  found.card.timeSpent += Math.round((Date.now() - focus.segmentStart) / 1000);
  focus.segmentStart = 0;
  commit();
}

function pauseWork() {
  logWork();
  stopTimer();
  focus.phase = 'paused';
  drawFocus();
}

function timerDone() {
  stopTimer();
  chime();
  const found = focusFound();
  if (focus.phase === 'work') {
    logWork();
    focus.phase = 'end';
    const msg = `${state.settings.focusMinutes} minutes done on “${found?.card.title ?? 'this card'}”. What next?`;
    $('focus-end-msg').textContent = msg;
    notifyIfAway(msg);
  } else {
    focus.phase = 'ready';
    focus.remaining = state.settings.focusMinutes * 60;
    focus.reason = 'Break over. Start when you are ready.';
    notifyIfAway('Break over.');
  }
  drawFocus();
  (focus.phase === 'end' ? $('focus-again') : $('focus-start')).focus();
}

function notifyIfAway(body) {
  if (document.hasFocus() || !('Notification' in window)) return;
  let n;
  try { n = new Notification('Kanban focus', { body }); } catch { return; }
  n.onclick = () => window.storage.focus();
}

// Two soft notes. Short and quiet on purpose: a cue, not an alarm.
function chime() {
  try {
    const ctx = new AudioContext();
    [660, 880].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f;
      const t = ctx.currentTime + i * 0.22;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.12, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6);
      o.connect(g).connect(ctx.destination);
      o.start(t);
      o.stop(t + 0.65);
    });
    setTimeout(() => ctx.close(), 1500);
  } catch { /* no audio device: the on-screen message is enough */ }
}

/* ---------- Drawing ---------- */

function drawClock() {
  $('focus-time').textContent = mmss(focus.remaining);
  const running = focus.phase === 'work' || focus.phase === 'break';
  document.title = running ? `${mmss(focus.remaining)} ${focus.phase === 'break' ? 'break' : 'focus'} · Kanban` : 'Kanban Project Manager';
}

function drawFocus() {
  const found = focusFound();
  if (!found) { $('focus-dialog').close(); return; }
  const { board: b, col, card } = found;
  const step = nextStep(card);
  const doneCol = b.columns.find((c) => c.done);
  const p = focus.phase;

  $('focus-where').textContent = `${b.name} · ${col.name}${card.timeSpent ? ` · focused ${formatDuration(card.timeSpent)} so far` : ''}`;
  $('focus-reason').textContent = focus.reason;
  $('focus-reason').hidden = !focus.reason;
  $('focus-title').textContent = card.title || 'Untitled card';

  const steps = card.checklist.filter((i) => i.text.trim());
  $('focus-step').textContent = step || (steps.length ? 'Every step is done. Finish the card, or add another step.' : 'No steps yet.');
  $('focus-step').className = step ? 'has-step' : 'muted';
  $('focus-first').hidden = Boolean(step);
  $('focus-first-input').placeholder = steps.length ? 'Add another step and press Enter' : 'What is the smallest first step? Type it and press Enter';
  $('focus-checklist').replaceChildren(...card.checklist.filter((i) => i.text.trim()).map((item) => el('li', { className: item.done ? 'done' : '' },
    el('label', {},
      el('input', { type: 'checkbox', checked: item.done, onchange: (e) => { item.done = e.target.checked; commit(); drawFocus(); render(); } }),
      el('span', { textContent: item.text })))));

  document.querySelector('.focus-step').hidden = isDone(col, card);
  $('focus-checklist').hidden = isDone(col, card);
  $('focus-timer').hidden = p === 'end';
  $('focus-end').hidden = p !== 'end';
  drawClock();
  $('focus-phase').textContent = { ready: 'Ready', work: 'Focusing', paused: 'Paused', break: 'On a break', end: '' }[p];

  $('focus-lengths').replaceChildren(...LENGTHS.map((m) => el('button', {
    type: 'button',
    textContent: `${m} min`,
    ariaPressed: String(state.settings.focusMinutes === m),
    disabled: p !== 'ready',
    onclick: () => { state.settings.focusMinutes = m; focus.remaining = m * 60; persist(); drawFocus(); },
  })));

  const start = $('focus-start');
  start.replaceChildren(icon(p === 'work' ? 'pause' : 'play'),
    { ready: 'Start', work: 'Pause', paused: 'Resume', break: 'Skip break', end: '' }[p] || '');
  $('focus-skip').hidden = p === 'work' || p === 'break';
  $('focus-done').hidden = isDone(col, card);
  $('focus-done').textContent = doneCol ? `Move to ${doneCol.name}` : 'Mark done';
  $('focus-dialog').classList.toggle('running', p === 'work');
}

/* ---------- Parking lot ---------- */

function openPark() {
  if ($('park-dialog').open) return;
  const b = $('focus-dialog').open ? focusFound()?.board ?? board() : board();
  $('park-dialog').dataset.board = b.id;
  $('park-where').textContent = `Saved as a card in Inbox on ${b.name}. Esc to cancel.`;
  $('park-input').value = '';
  $('park-dialog').showModal();
  $('park-input').focus();
}

function park(text) {
  const b = state.boards.find((x) => x.id === $('park-dialog').dataset.board) || board();
  let inbox = b.columns.find((c) => /^inbox$/i.test(c.name.trim()));
  if (!inbox) {
    inbox = newColumn('Inbox', 0);
    b.columns.unshift(inbox);
  }
  inbox.cards.unshift(newCard(text));
  commit();
  render();
  toast(`Parked in Inbox on ${b.name}`);
}

/* ---------- Resume ---------- */

function offerResume() {
  const last = state.settings.lastFocus;
  if (!last) return;
  const b = state.boards.find((x) => x.id === last.boardId);
  const found = b && findCard(b, last.cardId);
  if (!found || found.card.archived || isDone(found.col, found.card)) return;
  toast(`Pick up where you left off: “${found.card.title}”`, {
    action: { label: 'Resume', run: () => openFocus(b.id, found.card.id, { reason: 'Where you left off' }) },
    duration: 20000,
  });
}

/* ---------- Card dialog extras: size, Today's 3, time spent ---------- */

function renderCardExtras(card) {
  $('card-size').replaceChildren(...[['', 'None'], ...Object.entries(SIZES)].map(([v, name]) => el('button', {
    type: 'button',
    textContent: name,
    ariaPressed: String(card.size === v),
    onclick: () => { card.size = v; commit(); render(); renderCardExtras(card); },
  })));
  const inPlan = planCardIds().includes(card.id);
  $('plan-card').lastElementChild.textContent = inPlan ? 'Remove from Today’s 3' : 'Add to Today’s 3';
  $('card-focused').hidden = !card.timeSpent;
  $('card-focused').textContent = `Focused ${formatDuration(card.timeSpent)} on this card.`;
}

function toggleTodayPlan(boardId, cardId) {
  if (!togglePlan(state.settings, today(), boardId, cardId)) {
    toast(`Today’s 3 is full. Finish or remove one first.`);
    return false;
  }
  persist();
  render();
  return true;
}

/* ---------- Wiring ---------- */

function bindFocus() {
  $('what-now-btn').onclick = startWhatNow;
  $('focus-exit').onclick = () => $('focus-dialog').close();
  $('focus-dialog').addEventListener('close', leaveFocus);
  $('focus-start').onclick = () => {
    const p = focus.phase;
    if (p === 'work') pauseWork();
    else if (p === 'break') timerDone();
    else runTimer(p === 'paused' ? focus.remaining : state.settings.focusMinutes * 60, 'work');
  };
  $('focus-skip').onclick = showAnother;
  $('focus-switch').onclick = showAnother;
  $('focus-again').onclick = () => runTimer(state.settings.focusMinutes * 60, 'work');
  $('focus-break').onclick = () => { focus.reason = ''; runTimer(BREAK_MIN * 60, 'break'); };
  $('focus-done').onclick = () => {
    const found = focusFound();
    const doneCol = found.board.columns.find((c) => c.done);
    if (focus.phase === 'work') logWork();
    stopTimer();
    if (doneCol) {
      moveCard(found.board, found.card.id, doneCol.id, doneCol.cards.length);
      commit();
      render();
    } else if (!found.card.done) toggleCardDone(found.col, found.card);
    chime();
    focus.phase = 'end';
    $('focus-end-msg').textContent = `“${found.card.title}” is done. Nice work.`;
    $('focus-again').hidden = true; // nothing left to keep going on
    drawFocus();
    $('focus-switch').focus();
  };

  $('focus-first-input').onkeydown = (e) => {
    if (e.key !== 'Enter' || !e.target.value.trim()) return;
    e.preventDefault();
    focusFound().card.checklist.push({ text: e.target.value.trim(), done: false });
    e.target.value = '';
    commit();
    render();
    drawFocus();
  };

  $('park-input').onkeydown = (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const text = e.target.value.trim();
    $('park-dialog').close();
    if (text) park(text);
  };

  $('focus-card').onclick = () => { const b = cardBoardId, c = openCardId; $('card-dialog').close(); openFocus(b, c); };
  $('plan-card').onclick = () => { if (toggleTodayPlan(cardBoardId, openCardId)) renderCardExtras(findCard(state.boards.find((b) => b.id === cardBoardId), openCardId).card); };

  // Ctrl+Space parks a thought from anywhere, even inside a dialog.
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.code === 'Space') { e.preventDefault(); openPark(); }
  }, true);
}
