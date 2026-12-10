/* global PALETTE, IMPORTANCE, newBoard, newColumn, newCard, newLabel, migrate, findCard, moveCard, rowsOf,
   moveColumn, compactRows, toggleLabelOnCards, moveItem, dueStatus, emptyFilter, filterCount, matchesFilter,
   createHistory, dueSummary, sortCards, openCount, SORTS, applySorts, isDone, wipState, cardFromTemplate, templateFromCard, copyCard,
   openCardMenu, openBoardMenu, renderToday, renderSettings, dueQuickPicker, SIZES, nextStep, stampDone, doneToday,
  bindFocus, offerResume, startWhatNow, renderCardExtras, planCardIds, openPark, bindUpdates,
  stampChanges, scheduleSync, bindSync, renderResearch, renderCardSources */

/* ---------- State ---------- */

let state;
let view = 'board'; // 'board' | 'notes' | 'research' | 'today' | 'settings'
let filter = emptyFilter();
const selected = new Set(); // card ids picked with Ctrl+click, Shift+click, Space or the round select button
let selectAnchor = null; // last card clicked, for Shift+click ranges
const history = createHistory(100);
let lastSnapshot = '';
let lastCommitAt = 0;
let composerFor = null; // list id with the inline "add card" box open
let addingListRow = null; // row index with the inline "add list" box open
let openCardId = null;
let cardBoardId = null; // board of the open card; differs from the active board when opened from Today

const CARD_TYPE = 'application/x-card';
const COLUMN_TYPE = 'application/x-column';
const LABEL_TYPE = 'application/x-label';
const SVG_NS = 'http://www.w3.org/2000/svg';

const $ = (id) => document.getElementById(id);
const phone = matchMedia('(max-width: 700px)'); // iPhone and other small screens: the sidebar becomes a drawer
const board = () => state.boards.find((b) => b.id === state.activeId);
const today = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD in local time
const activeCards = (b = board()) => b.columns.flatMap((c) => c.cards.filter((k) => !k.archived));
const visibleCards = (col) => col.cards.filter((c) => !c.archived && matchesFilter(c, filter, today()));
const selectedCards = () => activeCards().filter((c) => selected.has(c.id));
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c != null && c !== false));
  return node;
}

function icon(name, cls = 'icon') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', cls);
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
}

// Four rising bars, filled up to the importance level.
function impGlyph(level) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 14 12');
  svg.setAttribute('aria-hidden', 'true');
  [3, 5.5, 8, 10.5].forEach((h, i) => {
    const r = document.createElementNS(SVG_NS, 'rect');
    Object.entries({ x: i * 3.7, y: 12 - h, width: 2.6, height: h, rx: 0.8 }).forEach(([k, v]) => r.setAttribute(k, v));
    if (i < level) r.setAttribute('class', 'on');
    svg.append(r);
  });
  return svg;
}

const formatTime = (hhmm) => new Date(`2000-01-01T${hhmm}`).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

function formatDue(iso, time = '') {
  if (time) return `${formatDue(iso)} ${formatTime(time)}`;
  const t = today();
  if (iso === t) return 'Today';
  const d = new Date(iso + 'T00:00:00');
  const opts = { day: 'numeric', month: 'short' };
  if (d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric';
  return d.toLocaleDateString(undefined, opts);
}

/* ---------- Saving and undo ---------- */

const snapshot = () => JSON.stringify({ boards: state.boards, activeId: state.activeId });

function persist() {
  window.storage.save(state).catch((err) => toast(`Changes could not be saved: ${err.message}`, { error: true }));
  scheduleSync();
}

// Call after every change to board data. Typing bursts (coalesce) become one undo step.
function commit({ coalesce = false } = {}) {
  applySorts(state.boards);
  if (stampDone(state.boards, today())) celebrate = true;
  let now = snapshot();
  if (now === lastSnapshot) return;
  // Stamp what changed, so sync can merge it with edits made on other devices.
  // shortcut: re-parses the previous snapshot on every change; fine for personal-size data, cache it if it grows large.
  stampChanges(JSON.parse(lastSnapshot).boards, state.boards, Date.now(), state.tombs);
  state.settings.pristine = false;
  now = snapshot();
  if (!(coalesce && Date.now() - lastCommitAt < 1200)) history.record(lastSnapshot);
  lastSnapshot = now;
  lastCommitAt = coalesce ? Date.now() : 0;
  persist();
}

function restore(snap, message) {
  const s = JSON.parse(snap);
  const prev = state.boards;
  state.boards = s.boards;
  state.activeId = s.activeId;
  stampChanges(prev, state.boards, Date.now(), state.tombs); // an undo is a new change for other devices
  lastSnapshot = snapshot();
  lastCommitAt = 0;
  persist();
  render();
  toast(message);
}

function undo() {
  const snap = history.undo(snapshot());
  snap ? restore(snap, 'Undone') : toast('Nothing to undo');
}

function redo() {
  const snap = history.redo(snapshot());
  snap ? restore(snap, 'Redone') : toast('Nothing to redo');
}

/* ---------- Toast, confirm, popover ---------- */

let celebrate = false; // set when a card lands in a done list; the sidebar counter does a small pop

let toastTimer;
function toast(message, { action, error = false, duration } = {}) {
  const t = $('toast');
  clearTimeout(toastTimer);
  t.className = 'toast' + (error ? ' error' : '');
  // Sit above the bulk bar when it is showing (it can wrap to two lines in a narrow window).
  t.style.bottom = $('bulk-bar').hidden ? '' : $('bulk-bar').offsetHeight + 32 + 'px';
  t.replaceChildren(el('span', { textContent: message }));
  if (action) t.append(el('button', { type: 'button', textContent: action.label, onclick: () => { t.hidden = true; action.run(); } }));
  t.hidden = false;
  toastTimer = setTimeout(() => { t.hidden = true; }, duration ?? (error ? 9000 : 5000));
}

const undoAction = { label: 'Undo', run: () => undo() };

function confirmDialog({ title, body, confirmText }) {
  const d = $('confirm-dialog');
  $('confirm-title').textContent = title;
  $('confirm-body').textContent = body;
  $('confirm-ok').textContent = confirmText;
  d.showModal();
  $('confirm-cancel').focus();
  return new Promise((resolve) => {
    const done = (v) => { d.close(); resolve(v); };
    $('confirm-ok').onclick = () => done(true);
    $('confirm-cancel').onclick = () => done(false);
    d.onclose = () => resolve(false); // Escape
  });
}

let popoverClose = null;
// anchor: an element (menu opens below it) or { x, y, returnFocus } for a right-click menu at the pointer.
function openPopover(anchor, content, cls = '') {
  closePopover();
  const isEl = anchor instanceof Element;
  const focusBack = isEl ? anchor : anchor.returnFocus;
  const pop = el('div', { className: 'popover ' + cls, role: isEl ? null : 'menu' }, content);
  // Inside an open <dialog> only the top layer is clickable, so attach there.
  ((isEl && anchor.closest('dialog')) || document.querySelector('dialog[open]') || document.body).append(pop);
  const r = isEl ? anchor.getBoundingClientRect() : { left: anchor.x, top: anchor.y, bottom: anchor.y };
  const left = Math.min(r.left, window.innerWidth - pop.offsetWidth - 12);
  const below = r.bottom + 6 + pop.offsetHeight < window.innerHeight;
  pop.style.left = Math.max(8, left) + 'px';
  pop.style.top = Math.max(8, below ? r.bottom + (isEl ? 6 : 2) : r.top - pop.offsetHeight - 6) + 'px';
  if (isEl) anchor.setAttribute('aria-expanded', 'true');

  const onDown = (e) => { if (!pop.contains(e.target) && !(isEl && anchor.contains(e.target))) closePopover(); };
  const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePopover(); focusBack?.focus(); } };
  setTimeout(() => document.addEventListener('mousedown', onDown));
  document.addEventListener('keydown', onKey, true);
  window.addEventListener('blur', closePopover, { once: true });
  popoverClose = () => {
    pop.remove();
    if (isEl) anchor.setAttribute('aria-expanded', 'false');
    document.removeEventListener('mousedown', onDown);
    document.removeEventListener('keydown', onKey, true);
    popoverClose = null;
  };
  pop.querySelector('button, input')?.focus();
  return pop;
}

// Point for a right-click menu; keyboard (Shift+F10 / Menu key) opens it at the element instead.
const menuPoint = (e, elm) => {
  if (e.clientX || e.clientY) return { x: e.clientX, y: e.clientY, returnFocus: elm };
  const r = elm.getBoundingClientRect();
  return { x: r.left + 12, y: r.top + 12, returnFocus: elm };
};
const closePopover = () => popoverClose?.();

function swatchRow(current, allowNone, onPick) {
  const colors = allowNone ? ['', ...PALETTE] : PALETTE;
  return el('div', { className: 'swatch-row' }, ...colors.map((c) => {
    const b = el('button', {
      type: 'button',
      className: 'swatch' + (c ? '' : ' none'),
      title: c ? '' : 'No color',
      ariaLabel: c ? `Color ${PALETTE.indexOf(c) + 1}` : 'No color',
      ariaPressed: String(c === current),
      onclick: () => onPick(c),
    });
    if (c) b.style.background = c;
    return b;
  }));
}

/* ---------- Render ---------- */

function render() {
  const focusedCard = document.activeElement?.closest?.('.card')?.dataset.id;
  const composerFocused = document.activeElement?.closest?.('.composer') != null;

  for (const id of selected) if (!findCard(board(), id) || findCard(board(), id).card.archived) selected.delete(id);
  if (view !== 'board') selected.clear();
  document.body.classList.toggle('selecting', selected.size > 0);
  document.body.dataset.view = view;

  renderSidebar();
  if (document.activeElement !== $('board-name')) $('board-name').value = board().name;
  $('view-title').textContent = view === 'today' ? 'Today' : 'Board settings';
  renderFilterState();
  $('tab-board').setAttribute('aria-selected', String(view === 'board'));
  $('tab-notes').setAttribute('aria-selected', String(view === 'notes'));
  $('tab-research').setAttribute('aria-selected', String(view === 'research'));
  if (view === 'today') renderToday();
  else if (view === 'settings') renderSettings();
  else if (view === 'notes') renderNotes();
  else if (view === 'research') renderResearch();
  else renderRows();
  renderBulkBar();

  if (focusedCard) document.querySelector(`.card[data-id="${focusedCard}"] .card-open`)?.focus();
  if (composerFocused || focusComposer) document.querySelector('.composer textarea')?.focus();
  focusComposer = false;
}

let focusComposer = false; // set when the composer opens, so render focuses it once
function openComposer(colId) {
  composerFor = colId;
  focusComposer = true;
  render();
}

function renderSidebar() {
  const { overdue, dueToday } = dueSummary(state.boards, today());
  const urgent = overdue + dueToday;
  $('today-btn').ariaCurrent = view === 'today' ? 'page' : null;
  $('today-count').textContent = urgent || '';
  $('today-count').title = urgent ? `${plural(dueToday, 'card')} due today, ${overdue} from earlier` : '';
  const done = doneToday(state.boards, today());
  $('done-today').hidden = !done;
  $('done-today').textContent = `${plural(done, 'card')} done today`;
  if (celebrate && done) {
    $('done-today').classList.remove('pop');
    void $('done-today').offsetWidth; // restart the animation
    $('done-today').classList.add('pop');
  }
  celebrate = false;
  document.body.classList.toggle('sidebar-collapsed', state.settings.sidebarCollapsed && !phone.matches);
  $('collapse-btn').ariaLabel = state.settings.sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar';
  $('collapse-btn').title = `${state.settings.sidebarCollapsed ? 'Expand' : 'Collapse'} sidebar (Ctrl+B)`;
  $('collapse-btn').ariaExpanded = String(!state.settings.sidebarCollapsed);

  $('board-list').replaceChildren(...state.boards.map((b) => {
    const btn = el('button', {
      type: 'button',
      ariaCurrent: view !== 'today' && b.id === state.activeId ? 'page' : null,
      title: 'Right-click for board options',
      onclick: () => switchBoard(b.id),
      oncontextmenu: (e) => { e.preventDefault(); openBoardMenu(menuPoint(e, btn), b.id); },
    }, el('span', { className: 'name', textContent: b.name || 'Untitled board' }),
    el('span', { className: 'n', textContent: activeCards(b).length, ariaLabel: `${plural(activeCards(b).length, 'card')}` }));
    return el('li', {}, btn);
  }));

  const modes = [['system', 'Auto', 'system'], ['light', 'Light', 'sun'], ['dark', 'Dark', 'moon']];
  $('theme-switch').replaceChildren(...modes.map(([mode, name, ic]) => el('button', {
    type: 'button',
    ariaPressed: String(state.settings.theme === mode),
    title: mode === 'system' ? 'Follow the Windows setting' : `${name} theme`,
    onclick: () => setTheme(mode),
  }, icon(ic), name)));
}

function switchBoard(id, nextView = ['notes', 'research'].includes(view) ? view : 'board') {
  closePopover();
  view = nextView;
  state.activeId = id;
  selected.clear();
  filter = emptyFilter();
  $('search').value = '';
  composerFor = null;
  addingListRow = null;
  commit();
  render();
}

// Windows draws the title bar from nativeTheme; the attribute covers browsers (the iPad web app).
function applyTheme(mode) {
  window.storage.setTheme(mode);
  if (mode === 'light' || mode === 'dark') document.documentElement.dataset.theme = mode;
  else delete document.documentElement.dataset.theme;
}

function setTheme(mode) {
  state.settings.theme = mode;
  applyTheme(mode);
  persist();
  renderSidebar();
}

function renderFilterState() {
  const n = filterCount(filter);
  document.body.classList.toggle('overview', Boolean(state.settings.overview));
  $('overview-btn').setAttribute('aria-pressed', String(Boolean(state.settings.overview)));
  $('filter-count').hidden = !n;
  $('filter-count').textContent = n;
  $('filter-btn').classList.toggle('active', n > 0);
  $('filter-btn').ariaLabel = n ? `Filter, ${n} active` : 'Filter';

  const summary = $('filter-summary');
  summary.hidden = !n || view !== 'board';
  if (summary.hidden) return;
  const all = activeCards();
  const shown = all.filter((c) => matchesFilter(c, filter, today())).length;
  summary.replaceChildren(
    el('span', { textContent: shown ? `Showing ${shown} of ${plural(all.length, 'card')}` : 'No cards match these filters' }),
    el('button', { type: 'button', className: 'link-btn', textContent: 'Clear filters', onclick: clearFilters })
  );
}

function clearFilters() {
  filter = emptyFilter();
  $('search').value = '';
  closePopover();
  render();
}

function renderRows() {
  const rows = rowsOf(board());
  if (!rows.length) rows.push([]); // a board with no lists still needs a row to hold "Add list"
  // While filtering, lists with no matching cards step aside so the matches sit together.
  const filtering = filterCount(filter) > 0;
  const shown = (col) => !filtering || composerFor === col.id || visibleCards(col).length > 0;
  const rowEls = rows.map((cols, i) => {
    const row = el('div', { className: 'row' }, ...cols.filter(shown).map(renderColumn),
      !board().columns.length && addingListRow !== i ? el('p', { className: 'muted board-empty', textContent: 'This board has no lists yet.' }) : '',
      renderAddList(i));
    row.dataset.row = i;
    setupColumnDropZone(row, i);
    return row;
  });
  const newRow = el('div', { className: 'new-row', textContent: 'Drop here to start a new row of lists' });
  newRow.dataset.row = rows.length;
  setupColumnDropZone(newRow, rows.length);
  const hidden = board().columns.filter((c) => !shown(c)).length;
  const note = filtering && hidden ? el('p', { className: 'filter-note', role: 'status' },
    board().columns.some(shown) ? `${plural(hidden, 'list')} with no matching cards hidden while the filter is on.` : 'No cards match this filter.',
    ' ', el('button', { type: 'button', className: 'link-btn', textContent: 'Clear filter', onclick: clearFilters })) : '';
  $('rows').replaceChildren(note, ...rowEls, newRow);
}

function renderColumn(col) {
  const visible = visibleCards(col);
  const total = col.cards.filter((c) => !c.archived).length;
  const filtered = filterCount(filter) > 0;

  const list = el('ul', { className: 'cards' }, ...visible.map((c) => renderCard(c, col)));
  if (!visible.length && composerFor !== col.id) {
    list.append(el('li', { className: 'list-empty-row' }, filtered && total
      ? el('span', { className: 'list-empty', textContent: 'No matching cards' })
      : el('button', { type: 'button', className: 'list-empty', onclick: () => openComposer(col.id) }, icon('plus'), 'No cards yet. Add one')));
  }
  setupCardDropZone(list, col, visible);

  const section = el('section', { className: 'column', ariaLabel: col.name });
  section.dataset.id = col.id;

  const grip = el('span', { className: 'grip', title: 'Drag to move this list', draggable: true }, icon('grip'));
  grip.ondragstart = (e) => {
    e.dataTransfer.setData(COLUMN_TYPE, col.id);
    e.dataTransfer.setDragImage(section, 20, 20);
    section.classList.add('dragging');
    document.body.classList.add('dragging-column');
  };
  grip.ondragend = () => {
    section.classList.remove('dragging');
    document.body.classList.remove('dragging-column');
  };

  const menuBtn = el('button', {
    type: 'button',
    className: 'btn-icon',
    ariaLabel: `Options for list ${col.name}`,
    ariaHasPopup: 'true',
    onclick: () => openListMenu(menuBtn, col),
  }, icon('more'));

  const wip = wipState(col);
  let countText = filtered ? `${visible.length} of ${total}` : String(total);
  if (col.wipLimit) countText = `${filtered ? visible.length + ' of ' : ''}${total}/${col.wipLimit}`;
  const count = el('span', {
    className: 'col-count' + (wip ? ' wip-' + wip : ''),
    textContent: countText,
    title: col.wipLimit ? `Limit: ${plural(col.wipLimit, 'card')}${wip === 'over' ? '. Over the limit.' : wip === 'full' ? '. At the limit.' : ''}` : '',
  });

  const header = el('div', { className: 'column-header' },
    grip,
    el('input', {
      value: col.name,
      ariaLabel: 'List name',
      spellcheck: false,
      oninput: (e) => { col.name = e.target.value; commit({ coalesce: true }); },
      onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
    }),
    col.done ? el('span', { className: 'done-mark', title: 'Done list: cards here count as finished' }, icon('check')) : null,
    count,
    menuBtn
  );
  header.oncontextmenu = (e) => {
    if (e.target.matches('input')) return; // keep the normal text menu for the name field
    e.preventDefault();
    openListMenu(menuPoint(e, menuBtn), col);
  };
  if (wip === 'over') section.classList.add('over-limit');

  const emptyAdd = !visible.length && !(filtered && total); // the empty-list button already adds a card
  section.append(header, list, composerFor === col.id ? renderComposer(col) : emptyAdd ? '' : el('button', {
    type: 'button',
    className: 'btn-quiet add-card',
    onclick: () => openComposer(col.id),
  }, icon('plus'), 'Add card'));

  if (col.color) {
    section.classList.add('colored');
    section.style.setProperty('--col-color', col.color);
  }
  return section;
}

function renderComposer(col) {
  const input = el('textarea', { placeholder: 'What needs doing?', ariaLabel: `New card in ${col.name}`, rows: 2 });
  const first = el('input', { className: 'first-step', placeholder: 'Smallest first step (optional)', ariaLabel: 'Smallest first step, optional' });
  const add = () => {
    const title = input.value.trim();
    if (!title) return;
    const card = newCard(title);
    if (first.value.trim()) card.checklist.push({ text: first.value.trim(), done: false });
    col.cards.push(card);
    commit();
    if (!matchesFilter(card, filter, today())) toast('Card added. It is hidden by the current filter.');
    render();
  };
  const close = () => { composerFor = null; render(); };
  input.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); add(); }
    if (e.key === 'Escape') { e.preventDefault(); close(); }
  };
  first.onkeydown = (e) => {
    if (e.key === 'Enter') { e.preventDefault(); add(); input.focus(); }
    if (e.key === 'Escape') { e.preventDefault(); close(); }
  };
  const templates = board().templates;
  const tplBtn = templates.length ? el('button', {
    type: 'button',
    className: 'btn-quiet',
    ariaHasPopup: 'true',
    onclick: () => openPopover(tplBtn, el('div', {},
      el('div', { className: 'menu-heading', textContent: 'New card from template' }),
      ...templates.map((t) => el('button', {
        type: 'button',
        className: 'menu-item',
        textContent: t.name,
        onclick: () => {
          closePopover();
          const card = cardFromTemplate(t);
          if (input.value.trim()) card.title = input.value.trim();
          col.cards.push(card);
          commit();
          composerFor = null;
          render();
          openCard(card.id);
        },
      })))),
  }, 'Template') : null;

  const box = el('div', { className: 'composer' }, input, first, el('div', { className: 'composer-actions' },
    el('button', { type: 'button', className: 'btn-primary', textContent: 'Add card', onclick: () => { add(); input.focus(); } }),
    tplBtn,
    el('button', { type: 'button', className: 'btn-icon', ariaLabel: 'Close', onclick: close }, icon('x')),
    !tplBtn && el('span', { className: 'muted', textContent: 'Enter adds, Esc closes' })
  ));
  // Close when focus leaves the box with nothing typed (but not while its template menu is open).
  box.addEventListener('focusout', () => setTimeout(() => {
    if (composerFor === col.id && !box.contains(document.activeElement) && !document.activeElement?.closest('.popover')
      && !input.value.trim() && document.hasFocus()) close();
  }));
  return box;
}

function renderLabelChips(card) {
  const labels = board().labels.filter((l) => card.labels.includes(l.id));
  if (!labels.length) return null;
  return el('div', { className: 'card-labels' }, ...labels.map((l) => {
    const s = el('span', l.name
      ? { className: 'label-chip', textContent: l.name }
      : { className: 'label-bar', title: 'Unnamed label' });
    s.style.background = l.color;
    return s;
  }));
}

function renderCard(card, col) {
  const tickDone = !board().columns.some((c) => c.done); // no done list: the corner tick finishes the card
  const li = el('li', { className: 'card' + (selected.has(card.id) ? ' selected' : '') + (card.done && !col.done ? ' is-done' : ''), draggable: true });
  li.dataset.id = card.id;

  const open = el('button', { type: 'button', className: 'card-open', textContent: card.title || 'Untitled card' });
  open.onclick = (e) => {
    if (e.shiftKey) selectRange(col, card.id);
    else if (e.ctrlKey || e.metaKey || selected.size) toggleSelect(card.id); // while selecting, a tap adds or removes
    else { selectAnchor = card.id; openCard(card.id); }
  };
  open.onkeydown = (e) => cardKeydown(e, card);
  open.onkeyup = (e) => { if (e.key === ' ') e.preventDefault(); };
  li.oncontextmenu = (e) => { e.preventDefault(); openCardMenu(menuPoint(e, open), card.id, board().id); };

  const meta = el('div', { className: 'card-meta' });
  if (card.importance) {
    meta.append(el('span', { className: `meta imp imp-${card.importance}`, title: 'Importance' },
      impGlyph(card.importance), IMPORTANCE[card.importance]));
  }
  if (card.size) meta.append(el('span', { className: 'meta', title: 'Size' }, icon('clock'), SIZES[card.size]));
  if (card.due) {
    const status = col.done ? '' : dueStatus(card.due, today()); // finished cards are never overdue
    const label = { overdue: 'Was due ', today: '', soon: 'Due soon: ', '': 'Due ' }[status];
    meta.append(el('span', { className: `meta due-chip ${status}`, title: label + card.due },
      icon('cal'), status === 'overdue' ? `Was due ${formatDue(card.due)}` : formatDue(card.due, card.dueTime)));
  }
  if (card.checklist.length) {
    const done = card.checklist.filter((i) => i.done).length;
    meta.append(el('span', {
      className: 'meta' + (done === card.checklist.length ? ' complete' : ''),
      title: `Checklist: ${done} of ${card.checklist.length} done`,
    }, icon('check'), `${done}/${card.checklist.length}`));
  }
  if (card.desc.trim()) meta.append(el('span', { className: 'meta', title: 'Has notes' }, icon('notes')));

  li.append(...[
    renderLabelChips(card),
    el('div', { className: 'card-title' }, open),
    !isDone(col, card) && nextStep(card) && el('div', { className: 'next-step', title: 'Next step' }, icon('next'), nextStep(card)),
    meta.childElementCount && !card.done ? meta : null,
    tickDone ? el('button', {
      type: 'button',
      className: 'card-select card-tick',
      ariaLabel: card.done ? `Mark ${card.title} as not done` : `Mark ${card.title} as done`,
      ariaPressed: String(card.done),
      title: card.done ? 'Done. Tap to undo' : 'Mark done',
      onclick: () => toggleCardDone(col, card),
    }, icon('select')) : el('button', {
      type: 'button',
      className: 'card-select',
      ariaLabel: `Select ${card.title}`,
      ariaPressed: String(selected.has(card.id)),
      title: 'Select (Ctrl+click, Shift+click for a range)',
      onclick: (e) => (e.shiftKey ? selectRange(col, card.id) : toggleSelect(card.id)),
    }, icon('select')),
  ].filter(Boolean));

  li.ondragstart = (e) => {
    e.dataTransfer.setData(CARD_TYPE, card.id);
    li.classList.add('dragging');
  };
  li.ondragend = () => li.classList.remove('dragging');
  return li;
}

// Overview: lists wrap to fit the screen and cards shrink to their titles, so a full board reads at a glance.
function toggleOverview() {
  state.settings.overview = !state.settings.overview;
  persist();
  render();
}

function toggleCardDone(col, card) {
  card.done = !card.done;
  // Finished cards drop to the bottom of their list, out of the way.
  if (card.done) col.cards.push(...col.cards.splice(col.cards.indexOf(card), 1));
  commit();
  render();
  if (card.done) toast(`Done: “${card.title}”`, { action: undoAction });
}

function toggleSelect(id) {
  selected.has(id) ? selected.delete(id) : selected.add(id);
  selectAnchor = id;
  render();
}

// Shift+click: select every visible card between the last clicked card and this one, in the same list.
function selectRange(col, id) {
  const ids = visibleCards(col).map((c) => c.id);
  const from = ids.indexOf(selectAnchor);
  const to = ids.indexOf(id);
  if (from === -1) return toggleSelect(id);
  for (const x of ids.slice(Math.min(from, to), Math.max(from, to) + 1)) selected.add(x);
  render();
}

function selectAll(cards) {
  for (const c of cards) selected.add(c.id);
  render();
  toast(`${plural(selected.size, 'card')} selected`);
}

function renderAddList(row) {
  if (addingListRow !== row) {
    return el('button', {
      type: 'button',
      className: 'btn-quiet add-column',
      onclick: () => { addingListRow = row; render(); $('new-list-name').focus(); },
    }, icon('plus'), 'Add list');
  }
  const input = el('input', { id: 'new-list-name', placeholder: 'List name', ariaLabel: 'New list name' });
  const close = () => { addingListRow = null; render(); };
  const add = () => {
    const name = input.value.trim();
    if (!name) return close();
    const b = board();
    const last = b.columns.findLastIndex((c) => c.row === row);
    b.columns.splice(last + 1, 0, newColumn(name, row));
    addingListRow = null;
    commit();
    render();
  };
  input.onkeydown = (e) => {
    if (e.key === 'Enter') add();
    if (e.key === 'Escape') close();
  };
  return el('div', { className: 'add-column-form' }, input, el('div', { className: 'composer-actions' },
    el('button', { type: 'button', className: 'btn-primary', textContent: 'Add list', onclick: add }),
    el('button', { type: 'button', className: 'btn-icon', ariaLabel: 'Cancel', onclick: close }, icon('x'))
  ));
}

/* ---------- List menu ---------- */

function openListMenu(anchor, col) {
  const b = board();
  const rows = rowsOf(b);
  const rowCols = rows[col.row];
  const pos = rowCols.indexOf(col);
  const move = (row, index) => { closePopover(); moveColumn(b, col.id, row, index); commit(); render(); };

  const item = (text, onclick, cls = '') => el('button', { type: 'button', className: 'menu-item ' + cls, textContent: text, onclick });
  // Picking a sort keeps the list sorted from then on; picking it again goes back to arranging by hand.
  const sortBy = (key, label) => {
    const on = col.sortBy === key;
    const b = item(label, () => {
      closePopover();
      col.sortBy = on ? '' : key;
      commit();
      render();
      toast(on ? `“${col.name}” is back to your own order` : `“${col.name}” stays sorted by ${label.toLowerCase()}`, { action: undoAction });
    }, on ? 'on' : '');
    b.setAttribute('aria-pressed', String(on));
    return b;
  };

  const limit = el('input', {
    type: 'number', min: 0, max: 999, value: col.wipLimit || '', placeholder: 'None',
    className: 'limit-input', id: 'wip-input',
    onchange: (e) => {
      col.wipLimit = Math.max(0, Math.min(999, parseInt(e.target.value, 10) || 0));
      commit();
      render();
    },
    onkeydown: (e) => { if (e.key === 'Enter') { e.target.dispatchEvent(new Event('change')); closePopover(); } },
  });

  const visible = visibleCards(col);
  openPopover(anchor, el('div', { className: 'list-menu' },
    el('div', { className: 'menu-heading', textContent: 'List color' }),
    swatchRow(col.color, true, (c) => { col.color = c; closePopover(); commit(); render(); }),
    el('div', { className: 'menu-sep' }),
    el('div', { className: 'menu-heading', textContent: col.sortBy ? 'Always sorted by (tap again to stop)' : 'Keep cards sorted by' }),
    el('div', { className: 'menu-row' }, ...Object.entries(SORTS).map(([k, label]) => sortBy(k, label))),
    el('div', { className: 'menu-sep' }),
    el('label', { className: 'menu-field', htmlFor: 'wip-input' }, 'Card limit', limit),
    item(col.done ? 'Unmark as done list' : 'Mark as done list', () => {
      col.done = !col.done;
      closePopover();
      commit();
      render();
      toast(col.done ? `Cards in “${col.name}” now count as finished` : `“${col.name}” is no longer a done list`);
    }),
    visible.length > 0 && item(`Select all ${plural(visible.length, 'card')}`, () => { closePopover(); selectAll(visible); }),
    el('div', { className: 'menu-sep' }),
    pos > 0 && item('Move left', () => move(col.row, pos - 1)),
    pos < rowCols.length - 1 && item('Move right', () => move(col.row, pos + 2)),
    col.row > 0 && item('Move to row above', () => move(col.row - 1, rows[col.row - 1].length)),
    item(col.row < rows.length - 1 ? 'Move to row below' : 'Move to a new row', () => move(col.row + 1, rows[col.row + 1]?.length ?? 0)),
    el('div', { className: 'menu-sep' }),
    item('Delete list', () => { closePopover(); deleteList(col); }, 'danger')
  ));
}

async function deleteList(col) {
  const n = col.cards.length;
  if (n && !(await confirmDialog({
    title: `Delete “${col.name}”?`,
    body: `Its ${plural(n, 'card')} will be deleted too. You can undo this with Ctrl+Z.`,
    confirmText: 'Delete list',
  }))) return;
  board().columns = board().columns.filter((c) => c !== col);
  compactRows(board());
  commit();
  render();
  toast(`Deleted list “${col.name}”`, { action: undoAction });
}

/* ---------- Drag and drop ---------- */

// Number of children whose midpoint is before the cursor, along one axis.
const dropIndex = (children, e, axis) => children.filter((c) => {
  const r = c.getBoundingClientRect();
  return axis === 'x' ? r.left + r.width / 2 < e.clientX : r.top + r.height / 2 < e.clientY;
}).length;

// Position among visible cards to a position in col.cards (hidden cards keep their places).
function realIndex(col, visible, i) {
  if (i < visible.length) return col.cards.indexOf(visible[i]);
  return visible.length ? col.cards.indexOf(visible.at(-1)) + 1 : col.cards.length;
}

function setupCardDropZone(list, col, visible) {
  list.ondragover = (e) => {
    if (!e.dataTransfer.types.includes(CARD_TYPE)) return;
    e.preventDefault();
    list.classList.add('drag-over');
  };
  list.ondragleave = (e) => { if (!list.contains(e.relatedTarget)) list.classList.remove('drag-over'); };
  list.ondrop = (e) => {
    const id = e.dataTransfer.getData(CARD_TYPE);
    if (!id) return;
    e.preventDefault();
    list.classList.remove('drag-over');
    dropCards(col, visible, id, [...list.querySelectorAll(':scope > .card')], e);
  };
}

// Drop a dragged card (with the rest of the selection, if it is selected) at the point's place in a list.
function dropCards(col, visible, id, cardEls, point) {
  let index = realIndex(col, visible, dropIndex(cardEls, point, 'y'));
  const ids = selected.has(id) ? [...selected] : [id];
  for (const cardId of ids) {
    moveCard(board(), cardId, col.id, index);
    index = findCard(board(), cardId).index + 1;
  }
  commit();
  render();
}

function dropColumn(zone, row, id, point) {
  // Position among the lists on screen to a position in the row (lists hidden by a filter keep their places).
  const els = [...zone.querySelectorAll(':scope > .column')];
  const i = dropIndex(els, point, 'x');
  const rowIds = board().columns.filter((c) => c.row === row).map((c) => c.id);
  const index = i < els.length ? rowIds.indexOf(els[i].dataset.id) : els.length ? rowIds.indexOf(els.at(-1).dataset.id) + 1 : rowIds.length;
  moveColumn(board(), id, row, index);
  commit();
  render();
}

function setupColumnDropZone(zone, row) {
  zone.ondragover = (e) => {
    if (!e.dataTransfer.types.includes(COLUMN_TYPE)) return;
    e.preventDefault();
    zone.classList.add('drag-over');
  };
  zone.ondragleave = (e) => { if (!zone.contains(e.relatedTarget)) zone.classList.remove('drag-over'); };
  zone.ondrop = (e) => {
    const id = e.dataTransfer.getData(COLUMN_TYPE);
    if (!id) return;
    e.preventDefault();
    document.body.classList.remove('dragging-column');
    dropColumn(zone, row, id, e);
  };
}

/* ---------- Keyboard on cards ---------- */

function cardKeydown(e, card) {
  const found = findCard(board(), card.id);
  const cols = [...document.querySelectorAll('.column')];
  const colEl = e.target.closest('.column');
  const ci = cols.indexOf(colEl);
  const buttons = (c) => [...c.querySelectorAll('.card-open')];
  const mine = buttons(colEl);
  const i = mine.indexOf(e.target);
  const arrows = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };

  if (e.key === ' ') {
    e.preventDefault();
    toggleSelect(card.id);
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault();
    archiveCards(selected.has(card.id) ? selectedCards() : [card]);
  } else if (arrows[e.key] && e.altKey) {
    e.preventDefault();
    const [dx, dy] = arrows[e.key];
    const visible = visibleCards(found.col);
    const vi = visible.indexOf(card);
    if (dy) {
      const target = vi + dy;
      if (target < 0 || target >= visible.length) return;
      moveCard(board(), card.id, found.col.id, realIndex(found.col, visible, dy > 0 ? target + 1 : target));
    } else {
      const targetEl = cols[ci + dx];
      if (!targetEl) return;
      const toCol = board().columns.find((c) => c.id === targetEl.dataset.id);
      moveCard(board(), card.id, toCol.id, realIndex(toCol, visibleCards(toCol), vi));
    }
    commit();
    render();
  } else if (arrows[e.key]) {
    e.preventDefault();
    const [dx, dy] = arrows[e.key];
    if (dy) mine[i + dy]?.focus();
    else {
      for (let j = ci + dx; j >= 0 && j < cols.length; j += dx) {
        const other = buttons(cols[j]);
        if (other.length) { other[Math.min(i, other.length - 1)].focus(); break; }
      }
    }
  }
}

/* ---------- Archive ---------- */

function archiveCards(cards) {
  if (!cards.length) return;
  for (const c of cards) c.archived = true;
  for (const c of cards) selected.delete(c.id);
  commit();
  render();
  toast(cards.length === 1 ? `Archived “${cards[0].title}”` : `Archived ${plural(cards.length, 'card')}`, { action: undoAction });
}

function renderArchiveList() {
  const items = board().columns.flatMap((col) => col.cards.filter((c) => c.archived).map((card) => ({ card, col })));
  if (!items.length) {
    $('archive-list').replaceChildren(el('li', { className: 'archive-empty' },
      'Nothing archived. Archived cards wait here so you can restore them.'));
    return;
  }
  $('archive-list').replaceChildren(...items.map(({ card, col }) => el('li', {},
    el('div', { className: 't' }, el('span', { textContent: card.title }), el('small', { textContent: `From ${col.name}` })),
    el('button', {
      type: 'button',
      className: 'btn-quiet',
      onclick: () => { card.archived = false; commit(); render(); renderArchiveList(); toast(`Restored “${card.title}”`); },
    }, icon('undo'), 'Restore'),
    el('button', {
      type: 'button',
      className: 'btn-icon',
      ariaLabel: `Delete “${card.title}” permanently`,
      title: 'Delete permanently',
      onclick: async () => {
        if (!(await confirmDialog({
          title: 'Delete this card permanently?',
          body: `“${card.title}” will be removed. You can still undo this with Ctrl+Z before closing the app.`,
          confirmText: 'Delete card',
        }))) return;
        col.cards = col.cards.filter((c) => c !== card);
        commit();
        render();
        renderArchiveList();
      },
    }, icon('trash'))
  )));
}

/* ---------- Bulk bar ---------- */

function renderBulkBar() {
  const bar = $('bulk-bar');
  const cards = selectedCards();
  bar.hidden = !cards.length;
  if (!cards.length) return;

  const labelsBtn = el('button', {
    type: 'button',
    className: 'btn-quiet',
    ariaHasPopup: 'true',
    onclick: () => openPopover(labelsBtn, labelPickerFor(() => selectedCards(), (id) => {
      toggleLabelOnCards(selectedCards(), id);
      commit();
      render();
    }), 'filter-pop'),
  }, icon('tag'), 'Labels');

  const impBtn = el('button', {
    type: 'button',
    className: 'btn-quiet',
    ariaHasPopup: 'true',
    onclick: () => openPopover(impBtn, el('div', {}, ...IMPORTANCE.map((name, i) => el('button', {
      type: 'button',
      className: 'menu-item',
      onclick: () => {
        for (const c of selectedCards()) c.importance = i;
        closePopover();
        commit();
        render();
      },
    }, el('span', { className: `imp imp-${i}` }, impGlyph(i)), name)))),
  }, el('span', { className: 'imp' }, impGlyph(3)), 'Importance');

  const moveBtn = el('button', {
    type: 'button',
    className: 'btn-quiet',
    ariaHasPopup: 'true',
    onclick: () => openPopover(moveBtn, el('div', {},
      el('div', { className: 'menu-heading', textContent: 'Move to list' }),
      ...board().columns.map((col) => el('button', {
        type: 'button',
        className: 'menu-item',
        textContent: col.name,
        onclick: () => {
          for (const c of selectedCards()) moveCard(board(), c.id, col.id, col.cards.length);
          closePopover();
          commit();
          render();
        },
      })))),
  }, 'Move to…');

  const dueBtn = el('button', {
    type: 'button',
    className: 'btn-quiet',
    ariaHasPopup: 'true',
    onclick: () => openPopover(dueBtn, dueQuickPicker((due) => {
      for (const c of selectedCards()) c.due = due;
      closePopover();
      commit();
      render();
    })),
  }, icon('cal'), 'Due date');

  bar.replaceChildren(
    el('strong', { textContent: `${cards.length} selected` }),
    el('span', { className: 'bulk-sep' }),
    labelsBtn,
    impBtn,
    dueBtn,
    moveBtn,
    el('button', { type: 'button', className: 'btn-quiet', onclick: () => archiveCards(cards) }, icon('archive'), 'Archive'),
    el('span', { className: 'bulk-sep' }),
    el('button', { type: 'button', className: 'btn-quiet', onclick: () => { selected.clear(); render(); } }, 'Clear')
  );
}

// Label chips for a popover; pressed when every target card has the label.
function labelPickerFor(getCards, onToggle, b = board()) {
  const wrap = el('div', {});
  const draw = () => {
    const cards = getCards();
    const labels = b.labels;
    wrap.replaceChildren(
      el('div', { className: 'field-label', textContent: 'Labels' }),
      labels.length ? el('div', { className: 'chip-picker' }, ...labels.map((l) => labelChip(l,
        cards.length > 0 && cards.every((c) => c.labels.includes(l.id)),
        () => { onToggle(l.id); draw(); }))) : el('p', { className: 'muted small', textContent: 'This board has no labels yet.' })
    );
  };
  draw();
  return wrap;
}

function labelChip(l, pressed, onclick) {
  const dot = el('span', { className: 'dot' });
  dot.style.background = l.color;
  return el('button', { type: 'button', className: 'chip', ariaPressed: String(pressed), onclick },
    dot, l.name ? l.name : el('span', { className: 'unnamed', textContent: 'Unnamed' }));
}

/* ---------- Filter popover ---------- */

function openFilter() {
  const btn = $('filter-btn');
  const pop = openPopover(btn, el('div', {}), 'filter-pop');
  const seg = (options, current, onPick) => el('div', { className: 'seg' }, ...options.map(([value, name]) => el('button', {
    type: 'button', textContent: name, ariaPressed: String(current === value), onclick: () => onPick(value),
  })));
  const draw = () => {
    const labels = board().labels;
    pop.replaceChildren(
      // Pressed label chips filter to cards that have any of them.
      el('div', {},
        el('div', { className: 'field-label', textContent: 'Labels' }),
        labels.length ? el('div', { className: 'chip-picker' }, ...labels.map((l) => labelChip(l, filter.labels.includes(l.id), () => {
          filter.labels = filter.labels.includes(l.id) ? filter.labels.filter((x) => x !== l.id) : [...filter.labels, l.id];
          update();
        }))) : el('p', { className: 'muted small', textContent: 'This board has no labels yet.' })),
      el('div', {}, el('div', { className: 'field-label', textContent: 'Importance' }),
        seg([[0, 'Any'], [1, 'Low+'], [2, 'Medium+'], [3, 'High+'], [4, 'Critical']], filter.minImportance,
          (v) => { filter.minImportance = v; update(); })),
      el('div', {}, el('div', { className: 'field-label', textContent: 'Due' }),
        seg([['', 'Any'], ['overdue', 'Overdue'], ['today', 'Today'], ['week', 'Next 7 days'], ['none', 'No date']], filter.due,
          (v) => { filter.due = v; update(); })),
      el('div', {}, el('div', { className: 'field-label', textContent: 'Size' }),
        seg([['', 'Any'], ...Object.entries(SIZES)], filter.size, (v) => { filter.size = v; update(); })),
      filterCount(filter) ? el('button', { type: 'button', className: 'link-btn', textContent: 'Clear all filters', onclick: clearFilters }) : ''
    );
  };
  const update = () => { render(); draw(); };
  draw();
}

/* ---------- Card dialog ---------- */

function openCard(id, boardId = state.activeId) {
  closePopover();
  openCardId = id;
  cardBoardId = boardId;
  fillCardDialog();
  // On touch, start on Close so the keyboard stays down until the user taps a field.
  $('card-dialog').querySelector('[data-close]').autofocus = lastPointer === 'touch';
  $('card-dialog').showModal();
  autosize($('card-title'));
  if (lastPointer !== 'touch') $('card-title').focus();
}

const cardBoard = () => state.boards.find((b) => b.id === cardBoardId) || board();
const currentCard = () => findCard(cardBoard(), openCardId);
const autosize = (t) => { t.style.height = 'auto'; t.style.height = t.scrollHeight + 'px'; };

function fillCardDialog() {
  const { card, col } = currentCard();
  $('card-title').value = card.title;
  $('card-desc').value = card.desc;
  $('card-due').value = card.due;
  $('card-due-time').value = card.dueTime || '';
  $('card-due-time').hidden = !card.due;
  $('clear-due').hidden = !card.due;
  $('card-where').textContent = `In ${col.name}, on ${cardBoard().name}`;
  const from = card.noteId && findNote(card.noteId);
  $('card-from-note').hidden = !from;
  if (from) {
    $('card-from-note').replaceChildren('From the note ', el('button', {
      type: 'button', className: 'link-btn', textContent: from.note.title || 'Untitled note',
      onclick: () => { $('card-dialog').close(); openNote(from.board.id, from.note.id); },
    }), from.note.date ? `, ${formatDue(from.note.date)}` : '');
  }
  $('card-list').replaceChildren(...cardBoard().columns.map((c) => el('option', { value: c.id, textContent: c.name, selected: c === col })));
  renderImportancePicker(card);
  renderCardLabels(card);
  renderChecklist(card);
  renderCardExtras(card);
  renderCardSources(card);
}

function renderImportancePicker(card) {
  $('card-importance').replaceChildren(...IMPORTANCE.map((name, i) => el('button', {
    type: 'button',
    className: `imp imp-${i}`,
    ariaPressed: String(card.importance === i),
    onclick: () => { card.importance = i; renderImportancePicker(card); commit(); render(); },
  }, impGlyph(i), name)));
}

function renderCardLabels(card) {
  const labels = cardBoard().labels;
  $('card-labels').replaceChildren(...labels.map((l) => labelChip(l, card.labels.includes(l.id), () => {
    card.labels = card.labels.includes(l.id) ? card.labels.filter((x) => x !== l.id) : [...card.labels, l.id];
    renderCardLabels(card);
    commit();
    render();
  })), el('button', { type: 'button', className: 'link-btn', textContent: labels.length ? 'Edit labels' : 'Create labels', onclick: openLabels }));
}

function renderChecklist(card) {
  const done = card.checklist.filter((i) => i.done).length;
  const total = card.checklist.length;
  $('check-progress').textContent = total ? `${done} of ${total}` : '';
  $('check-meter').hidden = !total;
  $('check-meter').firstElementChild.style.width = total ? (done / total) * 100 + '%' : '0';
  $('checklist').replaceChildren(...card.checklist.map((item) => {
    const update = (opts) => { commit(opts); renderChecklist(card); render(); };
    return el('li', { className: item.done ? 'done' : '' },
      el('input', { type: 'checkbox', checked: item.done, ariaLabel: `Done: ${item.text}`,
        onchange: (e) => { item.done = e.target.checked; update(); } }),
      el('input', { type: 'text', value: item.text, ariaLabel: 'Checklist item',
        oninput: (e) => { item.text = e.target.value; commit({ coalesce: true }); render(); } }),
      el('button', { type: 'button', className: 'btn-icon', ariaLabel: `Remove ${item.text}`,
        onclick: () => { card.checklist = card.checklist.filter((i) => i !== item); update(); } }, icon('x'))
    );
  }));
}

function bindCardDialog() {
  const field = (id, key) => {
    $(id).addEventListener('input', () => {
      const found = currentCard();
      if (!found) return;
      found.card[key] = $(id).value;
      commit({ coalesce: true });
      render();
    });
  };
  field('card-title', 'title');
  field('card-desc', 'desc');
  $('card-title').addEventListener('input', () => autosize($('card-title')));
  $('card-title').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('card-desc').focus(); } });

  $('card-due').onchange = () => {
    const card = currentCard().card;
    card.due = $('card-due').value;
    if (!card.due) { card.dueTime = ''; $('card-due-time').value = ''; }
    $('clear-due').hidden = !card.due;
    $('card-due-time').hidden = !card.due;
    commit();
    render();
  };
  $('card-due-time').onchange = () => { currentCard().card.dueTime = $('card-due-time').value; commit(); render(); };
  $('clear-due').onclick = () => { $('card-due').value = ''; $('card-due').onchange(); };

  $('card-list').onchange = () => {
    const toCol = cardBoard().columns.find((c) => c.id === $('card-list').value);
    moveCard(cardBoard(), openCardId, toCol.id, toCol.cards.length);
    commit();
    render();
    $('card-where').textContent = `In ${toCol.name}, on ${cardBoard().name}`;
  };

  $('duplicate-card').onclick = () => {
    const copy = duplicateCard(cardBoard(), openCardId);
    fillCardDialogFor(copy.id);
    toast('Duplicated. You are now editing the copy.', { action: undoAction });
  };
  $('save-template').onclick = () => saveAsTemplate(cardBoard(), currentCard().card);

  $('new-check').onkeydown = (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const text = e.target.value.trim();
    if (!text) return;
    const { card } = currentCard();
    card.checklist.push({ text, done: false });
    e.target.value = '';
    commit();
    renderChecklist(card);
    render();
  };

  $('archive-card').onclick = () => {
    const { card } = currentCard();
    $('card-dialog').close();
    archiveCards([card]);
  };

  $('card-dialog').addEventListener('close', () => {
    const found = currentCard();
    if (found && !found.card.title.trim()) { found.card.title = 'Untitled card'; commit(); render(); }
    document.querySelector(`.card[data-id="${openCardId}"] .card-open, [data-card="${openCardId}"]`)?.focus();
    openCardId = null;
    cardBoardId = null;
  });

  for (const btn of document.querySelectorAll('[data-close]')) btn.onclick = () => btn.closest('dialog').close();
}

// Switch the open card dialog to another card on the same board.
function fillCardDialogFor(id) {
  openCardId = id;
  fillCardDialog();
  autosize($('card-title'));
  $('card-title').select();
}

function duplicateCard(b, id) {
  const { col, index, card } = findCard(b, id);
  const copy = copyCard(card);
  copy.title = card.title + ' (copy)';
  col.cards.splice(index + 1, 0, copy);
  commit();
  render();
  return copy;
}

function saveAsTemplate(b, card) {
  const t = templateFromCard(card, card.title);
  b.templates.push(t);
  commit();
  render();
  toast(`Saved “${t.name}” as a template. Use it from Add card, or manage it in Board settings.`);
}

/* ---------- Labels dialog ---------- */

// The labels dialog edits the open card's board, or the active board.
const labelsBoard = () => (openCardId ? cardBoard() : board());

function openLabels() {
  renderLabelList();
  $('labels-dialog').showModal();
}

function renderLabelList() {
  const labels = labelsBoard().labels;
  if (!labels.length) {
    $('label-list').replaceChildren(el('li', { className: 'archive-empty' }, 'No labels yet. Add one to start grouping cards.'));
    return;
  }
  const after = () => { commit(); renderLabelList(); render(); if (openCardId) renderCardLabels(currentCard().card); };

  $('label-list').replaceChildren(...labels.map((l, i) => {
    const swatch = el('button', {
      type: 'button',
      className: 'label-swatch',
      ariaLabel: `Change color of ${l.name || 'unnamed label'}`,
      ariaHasPopup: 'true',
      onclick: () => openPopover(swatch, swatchRow(l.color, false, (c) => { l.color = c; closePopover(); after(); })),
    });
    swatch.style.background = l.color;

    const name = el('input', {
      value: l.name,
      placeholder: 'Name this label',
      ariaLabel: 'Label name. Alt+Up or Alt+Down to reorder.',
      oninput: (e) => { l.name = e.target.value; commit({ coalesce: true }); render(); },
      onkeydown: (e) => {
        if (!e.altKey || !['ArrowUp', 'ArrowDown'].includes(e.key)) return;
        e.preventDefault();
        const to = e.key === 'ArrowUp' ? i - 1 : i + 2;
        if (to < 0 || to > labels.length) return;
        moveItem(labels, i, to);
        after();
        $('label-list').querySelectorAll('input')[labels.indexOf(l)].focus();
      },
    });

    const li = el('li', { draggable: true },
      el('span', { className: 'grip', title: 'Drag to reorder' }, icon('grip')),
      swatch,
      name,
      el('button', {
        type: 'button',
        className: 'btn-icon',
        ariaLabel: `Delete label ${l.name || 'unnamed'}`,
        onclick: async () => {
          const lb = labelsBoard();
          const used = activeCards(lb).filter((c) => c.labels.includes(l.id)).length;
          if (used && !(await confirmDialog({
            title: `Delete label “${l.name || 'Unnamed'}”?`,
            body: `It will be removed from ${plural(used, 'card')}. You can undo this with Ctrl+Z.`,
            confirmText: 'Delete label',
          }))) return;
          lb.labels = labels.filter((x) => x !== l);
          for (const col of lb.columns) for (const c of col.cards) c.labels = c.labels.filter((x) => x !== l.id);
          filter.labels = filter.labels.filter((x) => x !== l.id);
          after();
        },
      }, icon('trash'))
    );
    const half = (e) => { const r = li.getBoundingClientRect(); return e.clientY > r.top + r.height / 2; };
    li.ondragstart = (e) => e.dataTransfer.setData(LABEL_TYPE, String(i));
    li.ondragover = (e) => {
      if (!e.dataTransfer.types.includes(LABEL_TYPE)) return;
      e.preventDefault();
      li.classList.toggle('drop-after', half(e));
      li.classList.toggle('drop-before', !half(e));
    };
    li.ondragleave = () => li.classList.remove('drop-after', 'drop-before');
    li.ondrop = (e) => {
      e.preventDefault();
      moveItem(labels, Number(e.dataTransfer.getData(LABEL_TYPE)), half(e) ? i + 1 : i);
      after();
    };
    return li;
  }));
}

function bindLabels() {
  $('labels-btn').onclick = openLabels;
  $('add-label').onclick = () => {
    const b = labelsBoard();
    b.labels.push(newLabel('', PALETTE[b.labels.length % PALETTE.length]));
    commit();
    renderLabelList();
    render();
    [...$('label-list').querySelectorAll('input')].at(-1).focus();
  };
}

/* ---------- Boards and header ---------- */

function bindBoards() {
  $('add-board').onclick = () => {
    const b = newBoard('Untitled board');
    state.boards.push(b);
    switchBoard(b.id);
    $('board-name').select();
  };
  $('board-name').oninput = (e) => { board().name = e.target.value; commit({ coalesce: true }); renderSidebar(); };
  $('board-name').onkeydown = (e) => { if (e.key === 'Enter') e.target.blur(); };
  $('board-name').onblur = () => { if (!board().name.trim()) { board().name = 'Untitled board'; commit(); render(); } };

  $('board-menu-btn').onclick = () => openBoardMenu($('board-menu-btn'), board().id);
  $('today-btn').onclick = () => { closePopover(); view = 'today'; render(); };
  $('back-btn').onclick = () => { closePopover(); view = 'board'; render(); };
  $('tab-board').onclick = () => { closePopover(); view = 'board'; render(); };
  $('tab-notes').onclick = () => { closePopover(); view = 'notes'; render(); };
  $('tab-research').onclick = () => { closePopover(); view = 'research'; render(); };

  $('archive-btn').onclick = () => { renderArchiveList(); $('archive-dialog').showModal(); };
  $('overview-btn').onclick = toggleOverview;
  $('filter-btn').onclick = openFilter;
  $('show-help').onclick = () => $('help-dialog').showModal();

  $('search').oninput = (e) => { filter.text = e.target.value; render(); };
  $('search').onkeydown = (e) => {
    if (e.key === 'Escape') { e.target.value = ''; filter.text = ''; render(); e.target.blur(); }
    if (e.key === 'Enter' || e.key === 'ArrowDown') document.querySelector('.card-open')?.focus();
  };
}

/* ---------- Sidebar ---------- */

/* ---------- Phone drawer: the sidebar slides in from the left ---------- */

function setDrawer(open) {
  document.body.classList.toggle('drawer-open', open);
  $('menu-btn').ariaExpanded = String(open);
  if (open) $('sidebar').querySelector('button[aria-current="page"], button')?.focus();
}

function bindDrawer() {
  $('menu-btn').onclick = () => setDrawer(!document.body.classList.contains('drawer-open'));
  $('scrim').onclick = () => setDrawer(false);
  // Picking a board, Today or What now closes the drawer; the theme switch and sync keep it open
  $('sidebar').addEventListener('click', (e) => {
    if (phone.matches && e.target.closest('button') && !e.target.closest('.sidebar-foot')) setDrawer(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && document.body.classList.contains('drawer-open')) { setDrawer(false); $('menu-btn').focus(); }
  });
  phone.addEventListener('change', () => { if (!phone.matches) setDrawer(false); renderSidebar(); });
}

function toggleSidebar() {
  state.settings.sidebarCollapsed = !state.settings.sidebarCollapsed;
  persist();
  renderSidebar();
}

/* ---------- Panning ---------- */

// Scrollbars are hidden, so dragging the empty board background scrolls it.
function bindPan() {
  const rows = $('rows');
  rows.addEventListener('mousedown', (e) => {
    if (view !== 'board' || e.button !== 0 || !(e.target === rows || e.target.classList.contains('row'))) return;
    const start = { x: e.clientX, y: e.clientY, left: rows.scrollLeft, top: rows.scrollTop };
    rows.classList.add('panning');
    const move = (m) => {
      rows.scrollLeft = start.left - (m.clientX - start.x);
      rows.scrollTop = start.top - (m.clientY - start.y);
    };
    const up = () => {
      rows.classList.remove('panning');
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    e.preventDefault();
  });
}

/* ---------- Touch ---------- */

let lastPointer = 'mouse'; // 'touch' on the iPad: the card dialog then opens without popping up the keyboard

// Touch has no right-click and no hover. Hold a card, list header or board for half a second to open its
// menu; keep the finger down and move to drag the card instead. Lists move by their grip straight away.
// The browser's own drag is off for touch, because on iPad it lifts the card on every hold.
function bindTouch() {
  let press = null; // the finger that is down: { x, y, target, dragEl, grip, held, timer }
  let drag = null; // what it is dragging: { kind, id, el, ghost, dx, dy }
  let swallowClick = false;
  const far = (e) => Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10;
  const clearOver = () => document.querySelectorAll('.drag-over').forEach((x) => x.classList.remove('drag-over'));
  const under = (e, sel) => document.elementFromPoint(e.clientX, e.clientY)?.closest(sel);

  document.addEventListener('pointerdown', (e) => {
    lastPointer = e.pointerType;
    swallowClick = false; // a drag can end with no click, so never carry this over to the next tap
    if (e.pointerType !== 'touch' || drag) return;
    release();
    const t = e.target;
    press = { x: e.clientX, y: e.clientY, target: t, dragEl: t.closest('[draggable="true"]'), grip: t.closest('.grip'), held: false };
    if (press.dragEl) press.dragEl.draggable = false;
    if (press.grip || t.closest('input, textarea')) return;
    press.timer = setTimeout(() => {
      const m = t.closest('.card, .today-item, .column-header, #board-list button');
      if (!m) return;
      press.held = true;
      swallowClick = true; // lifting the finger must not also open the card
      m.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: press.x, clientY: press.y }));
    }, 450);
  }, { capture: true, passive: true });

  document.addEventListener('pointermove', (e) => {
    if (!press || e.pointerType !== 'touch') return;
    if (drag) return moveDrag(e);
    if (!far(e)) return;
    clearTimeout(press.timer);
    const card = press.target.closest('.card');
    if (press.grip) startDrag('column', press.grip.closest('.column'), e);
    else if (press.held && card) { closePopover(); startDrag('card', card, e); }
  }, { passive: true });

  // While holding or dragging, a moving finger must not scroll the board.
  document.addEventListener('touchmove', (e) => { if (drag || press?.held || press?.grip) e.preventDefault(); }, { passive: false });
  document.addEventListener('pointerup', (e) => finish(e, false), true);
  document.addEventListener('pointercancel', (e) => finish(e, true), true);
  document.addEventListener('click', (e) => {
    if (!swallowClick) return;
    swallowClick = false;
    if (!e.target.closest('.popover')) { e.preventDefault(); e.stopPropagation(); }
  }, true);

  function release() {
    if (!press) return;
    clearTimeout(press.timer);
    if (press.dragEl) press.dragEl.draggable = true;
    press = null;
  }

  function startDrag(kind, el, e) {
    const r = el.getBoundingClientRect();
    const ghost = el.cloneNode(true);
    ghost.classList.add('touch-ghost');
    ghost.style.width = r.width + 'px';
    document.body.append(ghost);
    el.classList.add('dragging');
    if (kind === 'column') document.body.classList.add('dragging-column');
    drag = { kind, id: el.dataset.id, el, ghost, dx: press.x - r.left, dy: press.y - r.top, last: e };
    moveDrag(e);
    // Keep scrolling while the finger rests near an edge, not only while it moves.
    const tick = () => {
      if (!drag) return;
      const p = drag.last;
      const box = $('rows').getBoundingClientRect();
      const edge = (v, lo, hi) => (v < lo + 70 ? -12 : v > hi - 70 ? 12 : 0);
      const sx = edge(p.clientX, box.left, box.right);
      const sy = edge(p.clientY, box.top, box.bottom);
      if (sx || sy) { $('rows').scrollBy(sx, sy); markTarget(p); }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  function moveDrag(e) {
    drag.last = { clientX: e.clientX, clientY: e.clientY };
    drag.ghost.style.transform = `translate(${e.clientX - drag.dx}px, ${e.clientY - drag.dy}px)`;
    markTarget(e);
  }

  function markTarget(p) {
    clearOver();
    const target = drag.kind === 'card' ? under(p, '.column')?.querySelector('.cards') : under(p, '.new-row, .row');
    target?.classList.add('drag-over');
  }

  function finish(e, cancelled) {
    if (e.pointerType !== 'touch') return;
    if (drag) {
      const d = drag;
      drag = null;
      d.ghost.remove();
      // Find the drop target before the drag styling goes, since the new-row target only shows during a drag.
      const colEl = d.kind === 'card' && under(e, '.column');
      const zone = d.kind === 'column' && under(e, '.new-row, .row');
      const row = zone ? Number(zone.dataset.row) : -1;
      d.el.classList.remove('dragging');
      document.body.classList.remove('dragging-column');
      clearOver();
      swallowClick = true;
      if (!cancelled) {
        const col = colEl && board().columns.find((c) => c.id === colEl.dataset.id);
        if (col) dropCards(col, visibleCards(col), d.id, [...colEl.querySelectorAll('.cards > .card')], e);
        if (zone) dropColumn(zone, row, d.id, e);
      }
    }
    release();
  }
}

/* ---------- Global keyboard ---------- */

function bindKeys() {
  document.addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]')) return;
    const inField = e.target.matches('input, textarea, select');
    const ctrl = e.ctrlKey || e.metaKey;

    if (ctrl && !inField && (e.key === 'z' || e.key === 'Z')) { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (ctrl && !inField && e.key === 'y') { e.preventDefault(); redo(); return; }
    if (ctrl && (e.key === 'b' || e.key === 'B')) { e.preventDefault(); toggleSidebar(); return; }
    if (ctrl && !inField && e.key === 'a' && view === 'board') {
      e.preventDefault();
      selectAll(board().columns.flatMap(visibleCards));
      return;
    }
    if (inField || ctrl || e.altKey) return;

    if (e.key === '/') { e.preventDefault(); if (view !== 'board') { view = 'board'; render(); } $('search').focus(); }
    else if (e.key === 'f' || e.key === 'F') { e.preventDefault(); startWhatNow(); }
    else if ((e.key === 'o' || e.key === 'O') && view === 'board') { e.preventDefault(); toggleOverview(); }
    else if (e.key === '?') { e.preventDefault(); $('help-dialog').showModal(); }
    else if ((e.key === 'n' || e.key === 'N') && view === 'board') {
      e.preventDefault();
      const colId = e.target.closest?.('.column')?.dataset.id || board().columns[0]?.id;
      if (colId) openComposer(colId);
    } else if (e.key === 'Escape') {
      if (view !== 'board') { view = 'board'; render(); }
      else if (selected.size) { selected.clear(); render(); }
      else if (filterCount(filter)) clearFilters();
    }
  });
}


/* ---------- Start ---------- */

async function init() {
  let res;
  try {
    res = await window.storage.load();
  } catch (err) {
    $('rows').replaceChildren(el('div', { className: 'state-msg' },
      el('p', { textContent: `Your boards could not be opened: ${err.message}` }),
      el('button', { type: 'button', className: 'btn-primary', textContent: 'Try again', onclick: () => location.reload() })));
    return;
  }
  state = res.data;
  if (!state) {
    const b = newBoard('My board');
    state = { boards: [b], activeId: b.id, settings: { pristine: true } }; // pristine: sync may replace it
  }
  migrate(state);
  if (!board()) state.activeId = state.boards[0].id;
  applyTheme(state.settings.theme);
  lastSnapshot = snapshot();

  bindBoards();
  bindCardDialog();
  bindLabels();
  bindKeys();
  bindPan();
  bindTouch();
  bindFocus();
  $('collapse-btn').onclick = toggleSidebar;
  bindDrawer();
  render();

  const version = await window.storage.version();
  $('version').textContent = 'v' + version;
  // Existing data with a different saved version means this launch is the first after an update.
  const updated = Boolean(res.data) && state.settings.lastVersion !== version;
  state.settings.lastVersion = version;
  persist();
  if (res.error) toast(res.error, { error: true });
  else if (updated) {
    toast(`Updated to version ${version}. All your boards are here.`, { duration: 8000 });
    setTimeout(offerResume, 8500);
  } else offerResume();
  bindUpdates();
  bindSync();
  bindNotify();

}

// Wait for menus.js and views.js, which load after this file.
document.addEventListener('DOMContentLoaded', init);
