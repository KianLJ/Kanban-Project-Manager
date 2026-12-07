/* global newBoard, newCard, findCard, moveCard, isOverdue, LABEL_COLORS */
let state;
let openCardId = null;

const $ = (id) => document.getElementById(id);
const board = () => state.boards.find((b) => b.id === state.activeId);
const today = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD in local time

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function save() {
  window.storage.save(state);
}

/* ---------- Render ---------- */

function render() {
  renderSidebar();
  const b = board();
  $('board-name').value = b.name;
  $('columns').replaceChildren(...b.columns.map(renderColumn), addColumnButton());
}

function renderSidebar() {
  $('board-list').replaceChildren(
    ...state.boards.map((b) =>
      el('li', {}, el('button', {
        textContent: b.name || 'Untitled',
        onclick: () => { state.activeId = b.id; save(); render(); },
        ariaCurrent: String(b.id === state.activeId),
      }))
    )
  );
}

function renderColumn(col) {
  const list = el('ul', { className: 'cards' }, ...col.cards.map(renderCard));
  setupDropZone(list, col);

  const header = el('div', { className: 'column-header' },
    el('input', {
      value: col.name,
      ariaLabel: 'Column name',
      onchange: (e) => { col.name = e.target.value; save(); },
    }),
    el('span', { className: 'count', textContent: col.cards.length }),
    el('button', {
      className: 'ghost danger',
      textContent: '✕',
      title: 'Delete column',
      ariaLabel: `Delete column ${col.name}`,
      onclick: () => {
        if (col.cards.length && !confirm(`Delete "${col.name}" and its ${col.cards.length} card(s)?`)) return;
        board().columns = board().columns.filter((c) => c !== col);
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

  return el('section', { className: 'column' }, header, list, addBtn);
}

function renderCard(card) {
  const li = el('li', { className: 'card', draggable: true, tabIndex: 0 });
  li.dataset.id = card.id;

  if (card.labels.length) {
    li.append(el('div', { className: 'card-labels' },
      ...card.labels.map((c) => { const s = el('span'); s.style.background = c; return s; })));
  }
  li.append(el('div', { className: 'card-title', textContent: card.title }));

  const meta = el('div', { className: 'card-meta' });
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

  li.onclick = () => openCard(card.id);
  li.onkeydown = (e) => { if (e.key === 'Enter') openCard(card.id); };
  li.ondragstart = (e) => {
    e.dataTransfer.setData('text/plain', card.id);
    li.classList.add('dragging');
  };
  li.ondragend = () => li.classList.remove('dragging');
  return li;
}

function addColumnButton() {
  return el('button', {
    className: 'ghost add-column',
    textContent: '+ Add column',
    onclick: () => {
      board().columns.push({ id: Math.random().toString(36).slice(2, 10), name: 'New column', cards: [] });
      save(); render();
      $('columns').querySelector('.column:last-of-type input').select();
    },
  });
}

/* ---------- Drag and drop ---------- */

function setupDropZone(list, col) {
  list.ondragover = (e) => {
    e.preventDefault();
    list.classList.add('drag-over');
  };
  list.ondragleave = () => list.classList.remove('drag-over');
  list.ondrop = (e) => {
    e.preventDefault();
    list.classList.remove('drag-over');
    const id = e.dataTransfer.getData('text/plain');
    // Drop index = number of cards whose midpoint is above the cursor.
    const index = [...list.children].filter((c) => {
      const r = c.getBoundingClientRect();
      return r.top + r.height / 2 < e.clientY;
    }).length;
    moveCard(board(), id, col.id, index);
    save(); render();
  };
}

/* ---------- Card dialog ---------- */

function openCard(id) {
  openCardId = id;
  const { card } = findCard(board(), id);
  $('card-title').value = card.title;
  $('card-desc').value = card.desc;
  $('card-due').value = card.due;
  renderLabelPicker(card);
  renderChecklist(card);
  $('card-dialog').showModal();
}

const currentCard = () => findCard(board(), openCardId)?.card;

function renderLabelPicker(card) {
  $('card-labels').replaceChildren(...LABEL_COLORS.map((color) => {
    const b = el('button', {
      type: 'button',
      ariaLabel: `Label ${color}`,
      ariaPressed: String(card.labels.includes(color)),
      onclick: () => {
        card.labels = card.labels.includes(color)
          ? card.labels.filter((c) => c !== color)
          : LABEL_COLORS.filter((c) => c === color || card.labels.includes(c));
        renderLabelPicker(card);
        save(); render();
      },
    });
    b.style.background = color;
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

/* ---------- Boards ---------- */

function bindBoards() {
  $('add-board').onclick = () => {
    const b = newBoard('New board');
    state.boards.push(b);
    state.activeId = b.id;
    save(); render();
    $('board-name').select();
  };
  $('board-name').onchange = (e) => { board().name = e.target.value; save(); renderSidebar(); };
  $('delete-board').onclick = () => {
    if (!confirm(`Delete board "${board().name}" and all its cards?`)) return;
    state.boards = state.boards.filter((b) => b.id !== state.activeId);
    if (!state.boards.length) state.boards.push(newBoard('My Board'));
    state.activeId = state.boards[0].id;
    save(); render();
  };
}

(async function init() {
  state = await window.storage.load();
  if (!state) {
    const b = newBoard('My Board');
    state = { boards: [b], activeId: b.id };
  }
  bindBoards();
  bindDialog();
  render();
  $('version').textContent = 'v' + (await window.storage.version());
})();
