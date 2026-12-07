/* global PALETTE, IMPORTANCE, newBoard, newColumn, newCard, newLabel, migrate, findCard, moveCard,
   rowsOf, moveColumn, compactRows, toggleLabelOnCards, moveItem, isOverdue */
let state;
let openCardId = null;
const selected = new Set(); // card ids picked with Ctrl+click

const CARD_TYPE = 'application/x-card';
const COLUMN_TYPE = 'application/x-column';

const $ = (id) => document.getElementById(id);
const board = () => state.boards.find((b) => b.id === state.activeId);
const today = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD in local time
const allCards = () => board().columns.flatMap((c) => c.cards);
const selectedCards = () => allCards().filter((c) => selected.has(c.id));

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function save() {
  window.storage.save(state);
}

/* ---------- Swatch popover (list and label colors) ---------- */

function openSwatches(anchor, current, allowNone, onPick) {
  document.querySelector('.swatches')?.remove();
  const colors = allowNone ? ['', ...PALETTE] : PALETTE;
  const pop = el('div', { className: 'swatches' }, ...colors.map((c) => {
    const b = el('button', {
      type: 'button',
      className: c ? '' : 'none',
      title: c || 'No color',
      ariaLabel: c ? `Color ${c}` : 'No color',
      ariaPressed: String(c === current),
      onclick: () => { pop.remove(); onPick(c); },
    });
    if (c) b.style.background = c;
    return b;
  }));
  const r = anchor.getBoundingClientRect();
  pop.style.left = r.left + 'px';
  pop.style.top = r.bottom + 4 + 'px';
  // Inside an open <dialog> only the top layer is clickable, so attach there.
  (anchor.closest('dialog') || document.body).append(pop);
  setTimeout(() => document.addEventListener('mousedown', function close(e) {
    if (pop.contains(e.target)) return;
    pop.remove();
    document.removeEventListener('mousedown', close);
  }));
}

/* ---------- Render ---------- */

function render() {
  for (const id of selected) if (!findCard(board(), id)) selected.delete(id);
  renderSidebar();
  $('board-name').value = board().name;
  renderRows();
  renderBulkBar();
}

function renderSidebar() {
  $('board-list').replaceChildren(
    ...state.boards.map((b) =>
      el('li', {}, el('button', {
        textContent: b.name || 'Untitled',
        onclick: () => { state.activeId = b.id; selected.clear(); save(); render(); },
        ariaCurrent: String(b.id === state.activeId),
      }))
    )
  );
}

function renderRows() {
  const rows = rowsOf(board());
  const rowEls = rows.map((cols, i) => {
    const row = el('div', { className: 'row' }, ...cols.map(renderColumn), addColumnButton(i));
    setupColumnDropZone(row, i);
    return row;
  });
  const newRow = el('div', { className: 'new-row', textContent: 'Drop a list here to start a new row' });
  setupColumnDropZone(newRow, rows.length);
  $('rows').replaceChildren(...rowEls, newRow);
}

function renderColumn(col) {
  const list = el('ul', { className: 'cards' }, ...col.cards.map(renderCard));
  setupCardDropZone(list, col);

  const grip = el('span', { className: 'grip', textContent: '⠿', title: 'Drag to move list', draggable: true });
  grip.ondragstart = (e) => {
    e.dataTransfer.setData(COLUMN_TYPE, col.id);
    document.body.classList.add('dragging-column');
  };
  grip.ondragend = () => document.body.classList.remove('dragging-column');

  const dot = el('button', {
    type: 'button',
    className: 'color-dot',
    title: 'List color',
    ariaLabel: `Color for list ${col.name}`,
    onclick: () => openSwatches(dot, col.color, true, (c) => { col.color = c; save(); render(); }),
  });
  if (col.color) dot.style.background = col.color;

  const header = el('div', { className: 'column-header' },
    grip,
    dot,
    el('input', {
      value: col.name,
      ariaLabel: 'List name',
      onchange: (e) => { col.name = e.target.value; save(); },
    }),
    el('span', { className: 'count', textContent: col.cards.length }),
    el('button', {
      className: 'ghost danger',
      textContent: '✕',
      title: 'Delete list',
      ariaLabel: `Delete list ${col.name}`,
      onclick: () => {
        if (col.cards.length && !confirm(`Delete "${col.name}" and its ${col.cards.length} card(s)?`)) return;
        board().columns = board().columns.filter((c) => c !== col);
        compactRows(board());
        save(); render();
      },
    })
  );

  const addBtn = el('button', {
    className: 'ghost add-card',
    textContent: '+ Add card',
    onclick: () => {
      // Electron has no window.prompt: create the card and open it for editing.
      const card = newCard('New card');
      col.cards.push(card);
      save(); render();
      openCard(card.id);
      $('card-title').select();
    },
  });

  const section = el('section', { className: 'column' }, header, list, addBtn);
  if (col.color) {
    section.classList.add('colored');
    section.style.setProperty('--col-color', col.color);
  }
  return section;
}

function renderLabelChips(card) {
  const labels = board().labels.filter((l) => card.labels.includes(l.id));
  if (!labels.length) return null;
  return el('div', { className: 'card-labels' }, ...labels.map((l) => {
    const s = el('span', { className: l.name ? 'named' : '', textContent: l.name, title: l.name });
    s.style.background = l.color;
    return s;
  }));
}

function renderCard(card) {
  const li = el('li', { className: 'card', draggable: true, tabIndex: 0 });
  li.dataset.id = card.id;
  if (selected.has(card.id)) li.classList.add('selected');
  const imp = IMPORTANCE[card.importance];
  if (card.importance) li.style.setProperty('--imp', imp.color);

  const chips = renderLabelChips(card);
  if (chips) li.append(chips);
  li.append(el('div', { className: 'card-title', textContent: card.title }));

  const meta = el('div', { className: 'card-meta' });
  if (card.importance) {
    const badge = el('span', { className: 'importance', textContent: '▲ ' + imp.name });
    badge.style.color = imp.color;
    meta.append(badge);
  }
  if (card.due) {
    meta.append(el('span', {
      className: isOverdue(card.due, today()) ? 'overdue' : '',
      textContent: '📅 ' + card.due,
    }));
  }
  if (card.checklist.length) {
    const done = card.checklist.filter((i) => i.done).length;
    meta.append(el('span', {
      className: done === card.checklist.length ? 'complete' : '',
      textContent: `☑ ${done}/${card.checklist.length}`,
    }));
  }
  if (card.desc) meta.append(el('span', { textContent: '≡', title: 'Has description' }));
  if (meta.childElementCount) li.append(meta);

  const toggleSelect = () => {
    selected.has(card.id) ? selected.delete(card.id) : selected.add(card.id);
    render();
  };
  li.onclick = (e) => (e.ctrlKey || e.metaKey ? toggleSelect() : openCard(card.id));
  li.onkeydown = (e) => {
    if (e.key === 'Enter') openCard(card.id);
    if (e.key === ' ') { e.preventDefault(); toggleSelect(); }
  };
  li.ondragstart = (e) => {
    e.dataTransfer.setData(CARD_TYPE, card.id);
    li.classList.add('dragging');
  };
  li.ondragend = () => li.classList.remove('dragging');
  return li;
}

function addColumnButton(row) {
  return el('button', {
    className: 'ghost add-column',
    textContent: '+ Add list',
    onclick: () => {
      const col = newColumn('New list', row);
      const b = board();
      const last = b.columns.findLastIndex((c) => c.row === row);
      b.columns.splice(last + 1, 0, col);
      save(); render();
      $('rows').querySelectorAll('.row')[row].querySelector('.column:last-of-type input').select();
    },
  });
}

/* ---------- Drag and drop ---------- */

// Number of children whose midpoint is before the cursor, along one axis.
const dropIndex = (children, e, axis) => children.filter((c) => {
  const r = c.getBoundingClientRect();
  return axis === 'x' ? r.left + r.width / 2 < e.clientX : r.top + r.height / 2 < e.clientY;
}).length;

function setupCardDropZone(list, col) {
  list.ondragover = (e) => {
    if (!e.dataTransfer.types.includes(CARD_TYPE)) return;
    e.preventDefault();
    list.classList.add('drag-over');
  };
  list.ondragleave = () => list.classList.remove('drag-over');
  list.ondrop = (e) => {
    const id = e.dataTransfer.getData(CARD_TYPE);
    if (!id) return;
    e.preventDefault();
    list.classList.remove('drag-over');
    let index = dropIndex([...list.children], e, 'y');
    // Dragging a selected card moves the whole selection, in selection order.
    const ids = selected.has(id) ? [...selected] : [id];
    for (const cardId of ids) {
      moveCard(board(), cardId, col.id, index);
      index = findCard(board(), cardId).index + 1;
    }
    save(); render();
  };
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
    moveColumn(board(), id, row, dropIndex([...zone.querySelectorAll(':scope > .column')], e, 'x'));
    save(); render();
  };
}

/* ---------- Bulk actions ---------- */

function renderBulkBar() {
  const bar = $('bulk-bar');
  const cards = selectedCards();
  bar.hidden = !cards.length;
  if (!cards.length) return;

  const labelButtons = board().labels.map((l) => {
    const b = el('button', {
      type: 'button',
      className: 'label-toggle',
      textContent: l.name || ' ',
      title: l.name || 'Unnamed label',
      ariaLabel: `Toggle label ${l.name || l.color}`,
      ariaPressed: String(cards.every((c) => c.labels.includes(l.id))),
      onclick: () => { toggleLabelOnCards(selectedCards(), l.id); save(); render(); },
    });
    b.style.background = l.color;
    return b;
  });

  const importance = el('select', {
    ariaLabel: 'Set importance',
    onchange: (e) => {
      for (const c of selectedCards()) c.importance = Number(e.target.value);
      save(); render();
    },
  }, el('option', { textContent: 'Importance…', value: '', disabled: true, selected: true }),
  ...IMPORTANCE.map((imp, i) => el('option', { value: i, textContent: imp.name })));

  const move = el('select', {
    ariaLabel: 'Move to list',
    onchange: (e) => {
      const col = board().columns.find((c) => c.id === e.target.value);
      for (const c of selectedCards()) moveCard(board(), c.id, col.id, col.cards.length);
      save(); render();
    },
  }, el('option', { textContent: 'Move to…', value: '', disabled: true, selected: true }),
  ...board().columns.map((c) => el('option', { value: c.id, textContent: c.name })));

  bar.replaceChildren(
    el('strong', { textContent: `${cards.length} selected` }),
    el('div', { className: 'bulk-labels' }, ...labelButtons),
    importance,
    move,
    el('button', {
      type: 'button',
      className: 'ghost danger',
      textContent: 'Delete',
      onclick: () => {
        if (!confirm(`Delete ${cards.length} card(s)?`)) return;
        for (const col of board().columns) col.cards = col.cards.filter((c) => !selected.has(c.id));
        selected.clear();
        save(); render();
      },
    }),
    el('button', { type: 'button', className: 'ghost', textContent: 'Clear (Esc)', onclick: () => { selected.clear(); render(); } })
  );
}

/* ---------- Card dialog ---------- */

function openCard(id) {
  openCardId = id;
  const { card } = findCard(board(), id);
  $('card-title').value = card.title;
  $('card-desc').value = card.desc;
  $('card-due').value = card.due;
  renderImportancePicker(card);
  renderLabelPicker(card);
  renderChecklist(card);
  $('card-dialog').showModal();
}

const currentCard = () => findCard(board(), openCardId)?.card;

function renderImportancePicker(card) {
  $('card-importance').replaceChildren(...IMPORTANCE.map((imp, i) => {
    const b = el('button', {
      type: 'button',
      textContent: imp.name,
      ariaPressed: String(card.importance === i),
      onclick: () => { card.importance = i; renderImportancePicker(card); save(); render(); },
    });
    if (imp.color) b.style.setProperty('--imp', imp.color);
    return b;
  }));
}

function renderLabelPicker(card) {
  $('card-labels').replaceChildren(...board().labels.map((l) => {
    const b = el('button', {
      type: 'button',
      className: 'label-toggle',
      textContent: l.name || ' ',
      title: l.name || 'Unnamed label',
      ariaLabel: `Label ${l.name || l.color}`,
      ariaPressed: String(card.labels.includes(l.id)),
      onclick: () => {
        card.labels = card.labels.includes(l.id) ? card.labels.filter((x) => x !== l.id) : [...card.labels, l.id];
        renderLabelPicker(card);
        save(); render();
      },
    });
    b.style.background = l.color;
    return b;
  }));
}

function renderChecklist(card) {
  const done = card.checklist.filter((i) => i.done).length;
  $('check-progress').textContent = card.checklist.length ? `(${done}/${card.checklist.length})` : '';
  $('checklist').replaceChildren(...card.checklist.map((item) => {
    const update = () => { save(); renderChecklist(card); render(); };
    return el('li', { className: item.done ? 'done' : '' },
      el('input', { type: 'checkbox', checked: item.done, ariaLabel: 'Done',
        onchange: (e) => { item.done = e.target.checked; update(); } }),
      el('input', { type: 'text', value: item.text, ariaLabel: 'Checklist item',
        onchange: (e) => { item.text = e.target.value; update(); } }),
      el('button', { type: 'button', className: 'ghost danger', textContent: '✕', ariaLabel: 'Remove item',
        onclick: () => { card.checklist = card.checklist.filter((i) => i !== item); update(); } })
    );
  }));
}

function bindDialog() {
  const field = (id, key) => {
    $(id).oninput = () => {
      const card = currentCard();
      if (!card) return;
      card[key] = $(id).value;
      save(); render();
    };
  };
  field('card-title', 'title');
  field('card-desc', 'desc');
  field('card-due', 'due');

  $('new-check').onkeydown = (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault(); // Enter would otherwise submit and close the dialog
    const text = e.target.value.trim();
    const card = currentCard();
    if (!text || !card) return;
    card.checklist.push({ text, done: false });
    e.target.value = '';
    save(); renderChecklist(card); render();
  };

  $('delete-card').onclick = () => {
    const found = findCard(board(), openCardId);
    if (!found || !confirm(`Delete card "${found.card.title}"?`)) return;
    found.col.cards.splice(found.index, 1);
    $('card-dialog').close();
    save(); render();
  };
}

/* ---------- Labels dialog ---------- */

function renderLabelList() {
  const labels = board().labels;
  $('label-list').replaceChildren(...labels.map((l, i) => {
    const swatch = el('button', {
      type: 'button',
      className: 'color-dot',
      ariaLabel: `Color for label ${l.name}`,
      onclick: () => openSwatches(swatch, l.color, false, (c) => { l.color = c; save(); renderLabelList(); render(); }),
    });
    swatch.style.background = l.color;

    const li = el('li', { draggable: true },
      el('span', { className: 'grip', textContent: '⠿', title: 'Drag to reorder' }),
      swatch,
      el('input', {
        value: l.name,
        placeholder: 'Unnamed',
        ariaLabel: 'Label name',
        onchange: (e) => { l.name = e.target.value; save(); render(); },
      }),
      el('button', {
        type: 'button',
        className: 'ghost danger',
        textContent: '✕',
        ariaLabel: `Delete label ${l.name}`,
        onclick: () => {
          const used = allCards().filter((c) => c.labels.includes(l.id)).length;
          if (used && !confirm(`Remove "${l.name || 'this label'}" from ${used} card(s)?`)) return;
          board().labels = labels.filter((x) => x !== l);
          for (const c of allCards()) c.labels = c.labels.filter((x) => x !== l.id);
          save(); renderLabelList(); render();
        },
      })
    );
    li.ondragstart = (e) => e.dataTransfer.setData('application/x-label', String(i));
    li.ondragover = (e) => { if (e.dataTransfer.types.includes('application/x-label')) e.preventDefault(); };
    li.ondrop = (e) => {
      e.preventDefault();
      const from = Number(e.dataTransfer.getData('application/x-label'));
      const r = li.getBoundingClientRect();
      moveItem(labels, from, e.clientY > r.top + r.height / 2 ? i + 1 : i);
      save(); renderLabelList(); render();
    };
    return li;
  }));
}

function bindLabels() {
  $('edit-labels').onclick = () => { renderLabelList(); $('labels-dialog').showModal(); };
  $('add-label').onclick = () => {
    const b = board();
    b.labels.push(newLabel('', PALETTE[b.labels.length % PALETTE.length]));
    save(); renderLabelList(); render();
    $('label-list').querySelector('li:last-child input').focus();
  };
}

/* ---------- Boards ---------- */

function bindBoards() {
  $('add-board').onclick = () => {
    const b = newBoard('New board');
    state.boards.push(b);
    state.activeId = b.id;
    selected.clear();
    save(); render();
    $('board-name').select();
  };
  $('board-name').onchange = (e) => { board().name = e.target.value; save(); renderSidebar(); };
  $('delete-board').onclick = () => {
    if (!confirm(`Delete board "${board().name}" and all its cards?`)) return;
    state.boards = state.boards.filter((b) => b.id !== state.activeId);
    if (!state.boards.length) state.boards.push(newBoard('My Board'));
    state.activeId = state.boards[0].id;
    selected.clear();
    save(); render();
  };
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && selected.size && !document.querySelector('dialog[open]')) {
      selected.clear();
      render();
    }
  });
}

(async function init() {
  state = await window.storage.load();
  if (!state) {
    const b = newBoard('My Board');
    state = { boards: [b], activeId: b.id };
  }
  migrate(state);
  bindBoards();
  bindDialog();
  bindLabels();
  render();
  $('version').textContent = 'v' + (await window.storage.version());
})();
