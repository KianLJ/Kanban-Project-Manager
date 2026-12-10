/* The Today view and the Board settings page. Both render into #rows. Loaded after app.js. */
/* global isDone, toggleCardDone, openNote, noteCards, state, board, el, icon, impGlyph, formatDue, plural, today, IMPORTANCE, dueStatus, dueSummary,
   todayItems, openCount, findCard, moveCard, commit, render, renderSidebar, toast, undoAction, openCard,
   openCardMenu, menuPoint, openPopover, closePopover, swatchRow, openLabels, confirmDialog, exportToFile,
   deleteBoard, parseImport, switchBoard, $, planItems, PLAN_MAX, nextStep, SIZES, isOverdue, dueQuickPicker,
   startWhatNow, openFocus, toggleTodayPlan, formatDuration */

// Re-rendering replaces every element; put focus back on the control that had it.
function keepFocus(draw) {
  const key = document.activeElement?.dataset?.key;
  draw();
  if (key) document.querySelector(`[data-key="${key}"]`)?.focus();
}

/* ---------- Today ---------- */

let showRest = false; // reveal the other sections while Today's 3 still has open cards

function renderToday() {
  const t = today();
  const plan = planItems(state.boards, state.settings.plan, t);
  const planIds = plan.map((i) => i.card.id);
  const openPlan = plan.filter((i) => !isDone(i.col, i.card));
  const buckets = todayItems(state.boards, t);
  for (const k of Object.keys(buckets)) buckets[k] = buckets[k].filter((i) => !planIds.includes(i.card.id));
  const sections = [
    ['overdue', 'From earlier'],
    ['today', 'Due today'],
    ['week', 'Due in the next 7 days'],
    ['important', 'High importance, no date soon'],
  ].filter(([k]) => buckets[k].length);
  const restCount = sections.reduce((n, [k]) => n + buckets[k].length, 0);

  const page = el('div', { className: 'page today-page' });

  // Today's 3 comes first: a short list is easier to start than a long one.
  const planHead = el('h2', { id: 'today-plan' }, 'Today’s 3', el('span', { className: 'n', textContent: plan.length ? `${plan.length - openPlan.length} of ${plan.length} done` : '' }));
  const planBody = plan.length
    ? el('ul', { className: 'today-list' }, ...plan.map((item) => renderTodayItem(item, t, { inPlan: true })))
    : el('p', { className: 'muted', textContent: restCount
      ? `Pick up to ${PLAN_MAX} cards to work on today with + Today below. Everything else stays out of sight until they are done.`
      : `Pick up to ${PLAN_MAX} cards for today: right-click any card on a board and choose Add to Today’s 3.` });
  const allDone = plan.length > 0 && !openPlan.length;
  page.append(el('section', { className: 'today-section plan' + (allDone ? ' all-done' : ''), ariaLabel: 'Today’s 3' },
    planHead,
    allDone ? el('p', { className: 'plan-win', textContent: 'All done. That is a good day’s work.' }) : '',
    planBody,
    openPlan.length ? el('button', { type: 'button', className: 'btn-primary', onclick: startWhatNow }, icon('play'), 'Start focusing') : ''));

  // Notes from today's lectures and sessions, from every board.
  const notesToday = state.boards.flatMap((nb) => (nb.notes || []).filter((n) => n.date === t).map((note) => ({ nb, note })));
  if (notesToday.length) {
    page.append(el('section', { className: 'today-section notes-today', ariaLabel: 'Today’s notes' },
      el('h2', {}, 'Today’s notes', el('span', { className: 'n', textContent: notesToday.length })),
      el('ul', { className: 'today-list' }, ...notesToday.map(({ nb, note }) => el('li', { className: 'today-item' },
        el('button', { type: 'button', className: 'today-open', onclick: () => openNote(nb.id, note.id) },
          el('span', { className: 'card-title', textContent: note.title || 'Untitled note' }),
          el('span', { className: 'where', textContent: `${nb.name} · ${plural(noteCards(nb, note.id).length, 'card')}` })))))));
  }

  const hideRest = openPlan.length > 0 && !showRest;
  if (restCount && hideRest) {
    page.append(el('button', { type: 'button', className: 'btn-quiet show-rest', onclick: () => { showRest = true; render(); } },
      `Show everything else (${restCount})`));
  } else {
    if (restCount && openPlan.length) {
      page.append(el('button', { type: 'button', className: 'btn-quiet show-rest', onclick: () => { showRest = false; render(); } },
        'Hide everything else'));
    }
    for (const [key, title] of sections) {
      page.append(el('section', { className: 'today-section ' + key, ariaLabel: title },
        el('h2', {}, title, el('span', { className: 'n', textContent: buckets[key].length })),
        el('ul', { className: 'today-list' }, ...buckets[key].map((item) => renderTodayItem(item, t, { inPlan: false })))));
    }
    if (!restCount && !plan.length) {
      page.append(el('div', { className: 'state-msg' },
        el('p', { textContent: 'Nothing is due this week and nothing open is marked High or Critical.' }),
        el('p', { className: 'muted small', textContent: 'Cards with a due date, or with High or Critical importance, show up here from every board.' })));
    }
  }
  keepFocus(() => $('rows').replaceChildren(page));
}

function renderTodayItem({ board: b, col, card }, t, { inPlan }) {
  const open = el('button', {
    type: 'button',
    className: 'today-open',
    onclick: () => openCard(card.id, b.id),
  }, el('span', { className: 'card-title', textContent: card.title || 'Untitled card' }),
  el('span', { className: 'where', textContent: nextStep(card) && !isDone(col, card) ? `Next: ${nextStep(card)}` : `${b.name} · ${col.name}` }));
  open.dataset.card = card.id;
  open.dataset.key = 'today-' + card.id;

  const meta = el('span', { className: 'card-meta' });
  if (card.importance) {
    meta.append(el('span', { className: `meta imp imp-${card.importance}` }, impGlyph(card.importance), IMPORTANCE[card.importance]));
  }
  if (card.size) meta.append(el('span', { className: 'meta' }, icon('clock'), SIZES[card.size]));
  if (card.due && !isDone(col, card)) {
    const status = dueStatus(card.due, t);
    meta.append(el('span', { className: `meta due-chip ${status}` }, icon('cal'),
      status === 'overdue' ? `Was due ${formatDue(card.due)}` : formatDue(card.due, card.dueTime)));
  }

  const btn = (text, ic, onclick, title = '') => {
    const x = el('button', { type: 'button', className: 'btn-quiet', title, onclick }, ic ? icon(ic) : '', text);
    x.dataset.key = `${text}-${card.id}`;
    return x;
  };
  const doneCol = b.columns.find((c) => c.done);
  const actions = el('span', { className: 'today-actions' });
  if (isDone(col, card)) {
    actions.append(el('span', { className: 'meta complete' }, icon('check'), 'Done'));
  } else {
    if (inPlan) actions.append(btn('Focus', 'play', () => openFocus(b.id, card.id, { reason: 'From your Today’s 3' })));
    if (!inPlan) actions.append(btn('Today', 'plus', () => toggleTodayPlan(b.id, card.id), 'Add to Today’s 3'));
    if (!inPlan && isOverdue(card.due, t)) {
      const r = btn('Reschedule', 'cal', () => openPopover(r, dueQuickPicker((due) => { card.due = due; closePopover(); commit(); render(); })));
      actions.append(r);
    }
    if (doneCol) {
      actions.append(btn('Done', 'check', () => {
        moveCard(b, card.id, doneCol.id, doneCol.cards.length);
        commit();
        render();
        toast(`Moved “${card.title}” to ${doneCol.name}`, { action: undoAction });
      }, `Move to “${doneCol.name}” on ${b.name}`));
    } else {
      actions.append(btn('Done', 'check', () => toggleCardDone(col, card), 'Tick this card off'));
    }
  }
  if (inPlan) {
    actions.append(el('button', {
      type: 'button', className: 'btn-icon', ariaLabel: `Remove ${card.title} from Today’s 3`, title: 'Remove from Today’s 3',
      onclick: () => toggleTodayPlan(b.id, card.id),
    }, icon('x')));
  }

  const li = el('li', { className: 'today-item' + (isDone(col, card) ? ' is-done' : '') }, open, meta, actions);
  li.oncontextmenu = (e) => { e.preventDefault(); openCardMenu(menuPoint(e, open), card.id, b.id); };
  return li;
}

/* ---------- Board settings ---------- */

function renderSettings() {
  const b = board();
  const t = today();
  const cards = b.columns.flatMap((c) => c.cards);
  const archived = cards.filter((c) => c.archived).length;
  const finished = b.columns.filter((c) => c.done).reduce((n, c) => n + openCount(c), 0);
  const open = cards.length - archived - finished;
  const { overdue } = dueSummary([b], t);
  const soon = todayItems([b], t);
  const dueWeek = soon.today.length + soon.week.length;
  const pct = open + finished ? Math.round((finished / (open + finished)) * 100) : 0;

  const stat = (value, label, cls = '') => el('div', { className: 'stat ' + cls },
    el('strong', { textContent: value }), el('span', { textContent: label }));

  const section = (title, ...children) => el('section', { className: 'settings-section' },
    el('h2', { textContent: title }), ...children);

  const nameInput = el('input', {
    value: b.name,
    id: 'set-name',
    oninput: (e) => { b.name = e.target.value; commit({ coalesce: true }); renderSidebar(); },
    onblur: () => { if (!b.name.trim()) { b.name = 'Untitled board'; commit(); render(); } },
  });
  nameInput.dataset.key = 'set-name';
  const descInput = el('textarea', {
    value: b.desc,
    id: 'set-desc',
    rows: 3,
    placeholder: 'What this board is for, who it is shared with, anything worth remembering',
    oninput: (e) => { b.desc = e.target.value; commit({ coalesce: true }); },
  });
  descInput.dataset.key = 'set-desc';

  const page = el('div', { className: 'page settings-page' },
    section('Details',
      el('label', { className: 'field', htmlFor: 'set-name' }, el('span', { className: 'field-label', textContent: 'Name' }), nameInput),
      el('label', { className: 'field', htmlFor: 'set-desc' }, el('span', { className: 'field-label', textContent: 'Description' }), descInput),
      b.createdAt && el('p', { className: 'muted small', textContent: `Created ${formatDue(b.createdAt)}` })),

    section('Overview',
      el('div', { className: 'stats' },
        stat(open, open === 1 ? 'open card' : 'open cards'),
        stat(finished, 'finished'),
        stat(`${pct}%`, 'complete'),
        stat(overdue, 'overdue', overdue ? 'bad' : ''),
        stat(dueWeek, 'due in 7 days'),
        stat(archived, 'archived'),
        stat(formatDuration(cards.reduce((n, c) => n + (c.timeSpent || 0), 0)).replace('less than a minute', '0 min'), 'focused')),
      !b.columns.some((c) => c.done) && el('p', { className: 'muted small',
        textContent: 'No list is marked as a done list, so nothing counts as finished. Mark one below.' })),

    section('Lists', renderListTable(b)),

    section('Labels',
      b.labels.length
        ? el('div', { className: 'chip-row' }, ...b.labels.map((l) => {
          const s = el('span', { className: 'label-chip', textContent: l.name || 'Unnamed' });
          s.style.background = l.color;
          return s;
        }))
        : el('p', { className: 'muted', textContent: 'No labels yet.' }),
      el('button', { type: 'button', className: 'btn-quiet', onclick: openLabels }, icon('tag'), 'Edit labels')),

    section('Card templates', renderTemplates(b)),

    section('Backup',
      el('p', { className: 'muted small', textContent: 'Exports are JSON files you can keep as a backup or import on another PC. Importing adds boards and never replaces existing ones.' }),
      el('div', { className: 'button-row' },
        el('button', { type: 'button', className: 'btn-quiet', onclick: () => exportToFile([b], b.name) }, 'Export this board'),
        el('button', { type: 'button', className: 'btn-quiet', onclick: () => exportToFile(state.boards, 'kanban-all-boards') }, `Export all ${plural(state.boards.length, 'board')}`),
        el('button', { type: 'button', className: 'btn-quiet', onclick: importBoards }, 'Import boards…'))),

    section('Delete',
      el('p', { className: 'muted small', textContent: 'Deletes the board with all its lists and cards. Ctrl+Z brings it back until you close the app.' }),
      el('button', { type: 'button', className: 'btn-danger', onclick: () => deleteBoard(b) }, 'Delete this board'))
  );
  keepFocus(() => $('rows').replaceChildren(page));
}

function renderListTable(b) {
  const head = el('tr', {}, ...['List', 'Color', 'Cards', 'Card limit', 'Done list'].map((h) => el('th', { scope: 'col', textContent: h })));
  const rows = b.columns.map((col) => {
    const key = (k) => `${k}-${col.id}`;
    const name = el('input', {
      value: col.name,
      ariaLabel: 'List name',
      oninput: (e) => { col.name = e.target.value; commit({ coalesce: true }); },
      onblur: () => { if (!col.name.trim()) { col.name = 'Untitled list'; commit(); render(); } },
    });
    name.dataset.key = key('name');

    const swatch = el('button', {
      type: 'button',
      className: 'label-swatch' + (col.color ? '' : ' none'),
      ariaLabel: `Color of ${col.name}`,
      ariaHasPopup: 'true',
      onclick: () => openPopover(swatch, swatchRow(col.color, true, (c) => { col.color = c; closePopover(); commit(); render(); })),
    });
    swatch.dataset.key = key('color');
    if (col.color) swatch.style.background = col.color;

    const limit = el('input', {
      type: 'number', min: 0, max: 999, value: col.wipLimit || '', placeholder: 'None',
      className: 'limit-input',
      ariaLabel: `Card limit for ${col.name}`,
      onchange: (e) => { col.wipLimit = Math.max(0, Math.min(999, parseInt(e.target.value, 10) || 0)); commit(); render(); },
    });
    limit.dataset.key = key('limit');

    const done = el('input', {
      type: 'checkbox',
      checked: col.done,
      ariaLabel: `${col.name} is a done list`,
      onchange: (e) => { col.done = e.target.checked; commit(); render(); },
    });
    done.dataset.key = key('done');

    const n = openCount(col);
    const over = col.wipLimit && n > col.wipLimit;
    return el('tr', {},
      el('td', {}, name),
      el('td', {}, swatch),
      el('td', { className: over ? 'wip-over' : '', textContent: over ? `${n}, over limit` : n }),
      el('td', {}, limit),
      el('td', {}, done));
  });
  return el('div', {},
    el('table', { className: 'list-table' }, el('thead', {}, head), el('tbody', {}, ...rows)),
    el('p', { className: 'muted small', textContent: 'Cards in a done list count as finished: they are never overdue and stay out of Today.' }));
}

function renderTemplates(b) {
  if (!b.templates.length) {
    return el('p', { className: 'muted', textContent: 'No templates yet. Open a card and choose Save as template, then pick it from Add card.' });
  }
  return el('ul', { className: 'template-list' }, ...b.templates.map((tpl) => {
    const name = el('input', {
      value: tpl.name,
      ariaLabel: 'Template name',
      oninput: (e) => { tpl.name = e.target.value; commit({ coalesce: true }); },
      onblur: () => { if (!tpl.name.trim()) { tpl.name = tpl.title || 'Untitled template'; commit(); render(); } },
    });
    name.dataset.key = 'tpl-' + tpl.id;
    const parts = [
      tpl.importance && IMPORTANCE[tpl.importance],
      tpl.labels.length && plural(tpl.labels.length, 'label'),
      tpl.checklist.length && plural(tpl.checklist.length, 'checklist item'),
    ].filter(Boolean);
    return el('li', {},
      name,
      el('span', { className: 'muted small', textContent: parts.join(', ') }),
      el('button', {
        type: 'button',
        className: 'btn-icon',
        ariaLabel: `Delete template ${tpl.name}`,
        onclick: () => {
          b.templates = b.templates.filter((x) => x !== tpl);
          commit();
          render();
          toast(`Deleted template “${tpl.name}”`, { action: undoAction });
        },
      }, icon('trash')));
  }));
}

async function importBoards() {
  let text;
  try {
    text = await window.storage.importFile();
  } catch (err) {
    toast(`Could not read the file: ${err.message}`, { error: true });
    return;
  }
  if (text == null) return; // cancelled
  let boards;
  try {
    boards = parseImport(text);
  } catch (err) {
    toast(`Import failed: ${err.message}`, { error: true });
    return;
  }
  state.boards.push(...boards);
  switchBoard(boards[0].id);
  toast(boards.length === 1 ? `Imported “${boards[0].name}”` : `Imported ${plural(boards.length, 'board')}`, { action: undoAction });
}
