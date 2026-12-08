// Pure data functions. Loaded by the page as a script and by Node tests via require.
const uid = () => Math.random().toString(36).slice(2, 10);

const PALETTE = ['#e5534b', '#d4a72c', '#57ab5a', '#4d9de0', '#986ee2', '#e275ad', '#3fb5b0', '#8b949e'];

// Index = card.importance. Separate from labels on purpose.
const IMPORTANCE = ['None', 'Low', 'Medium', 'High', 'Critical'];

const newLabel = (name, color) => ({ id: uid(), name, color });

function newBoard(name) {
  return {
    id: uid(),
    name,
    labels: PALETTE.slice(0, 6).map((c) => newLabel('', c)),
    columns: ['To Do', 'Doing', 'Done'].map((n) => newColumn(n)),
  };
}

function newColumn(name, row = 0) {
  return { id: uid(), name, color: '', row, cards: [] };
}

function newCard(title) {
  return { id: uid(), title, desc: '', labels: [], importance: 0, due: '', checklist: [], archived: false };
}

// Upgrade data saved by older versions. Safe to run on already-current data.
function migrate(state) {
  state.settings = { theme: 'system', lastReminder: '', ...state.settings };
  for (const board of state.boards) {
    if (!board.labels) {
      // v0.1/v0.2 stored label colors directly on cards; turn each color into a board label.
      board.labels = PALETTE.slice(0, 6).map((c) => newLabel('', c));
      const byColor = Object.fromEntries(board.labels.map((l) => [l.color, l.id]));
      for (const col of board.columns) {
        for (const card of col.cards) {
          card.labels = card.labels.map((color) => {
            if (!byColor[color]) {
              const l = newLabel('', color);
              board.labels.push(l);
              byColor[color] = l.id;
            }
            return byColor[color];
          });
        }
      }
    }
    for (const col of board.columns) {
      col.color ??= '';
      col.row ??= 0;
      for (const card of col.cards) {
        card.importance ??= 0;
        card.archived ??= false;
      }
    }
  }
  return state;
}

function findCard(board, cardId) {
  for (const col of board.columns) {
    const i = col.cards.findIndex((c) => c.id === cardId);
    if (i !== -1) return { col, index: i, card: col.cards[i] };
  }
  return null;
}

function moveCard(board, cardId, toColId, toIndex) {
  const from = findCard(board, cardId);
  const to = board.columns.find((c) => c.id === toColId);
  if (!from || !to) return;
  from.col.cards.splice(from.index, 1);
  // Removing from earlier in the same list shifts the target slot up by one.
  if (from.col === to && from.index < toIndex) toIndex--;
  to.cards.splice(Math.max(0, Math.min(toIndex, to.cards.length)), 0, from.card);
}

// Columns grouped into rows (top to bottom), each row in array order.
function rowsOf(board) {
  const rows = [];
  for (const col of board.columns) (rows[col.row] ||= []).push(col);
  return rows.filter(Boolean);
}

// Put a column at position `index` within `row`. A row past the last one creates a new row.
function moveColumn(board, colId, row, index) {
  const col = board.columns.find((c) => c.id === colId);
  if (!col) return;
  const sameRow = board.columns.filter((c) => c.row === row);
  const oldIndex = sameRow.indexOf(col);
  if (oldIndex !== -1 && oldIndex < index) index--;

  board.columns.splice(board.columns.indexOf(col), 1);
  col.row = row;
  const others = board.columns.filter((c) => c.row === row);
  const before = others[index];
  const at = before
    ? board.columns.indexOf(before)
    : others.length ? board.columns.indexOf(others.at(-1)) + 1 : board.columns.length;
  board.columns.splice(at, 0, col);
  compactRows(board);
}

// Renumber rows 0..n so emptied rows disappear.
function compactRows(board) {
  const used = [...new Set(board.columns.map((c) => c.row))].sort((a, b) => a - b);
  for (const c of board.columns) c.row = used.indexOf(c.row);
}

// Add the label to every card, or remove it from all if every card already has it.
function toggleLabelOnCards(cards, labelId) {
  const all = cards.every((c) => c.labels.includes(labelId));
  for (const c of cards) {
    c.labels = all ? c.labels.filter((l) => l !== labelId) : [...new Set([...c.labels, labelId])];
  }
}

function moveItem(list, from, to) {
  const [item] = list.splice(from, 1);
  list.splice(from < to ? to - 1 : to, 0, item);
}

// Dates are 'YYYY-MM-DD'; string compare works for ISO dates.
const isOverdue = (due, today) => Boolean(due) && due < today;

function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString('en-CA');
}

// 'overdue' | 'today' | 'soon' (next 2 days) | '' for no date or later.
function dueStatus(due, today) {
  if (!due) return '';
  if (due < today) return 'overdue';
  if (due === today) return 'today';
  return due <= addDays(today, 2) ? 'soon' : '';
}

const emptyFilter = () => ({ text: '', labels: [], minImportance: 0, due: '' });

const filterCount = (f) =>
  (f.text.trim() ? 1 : 0) + (f.labels.length ? 1 : 0) + (f.minImportance ? 1 : 0) + (f.due ? 1 : 0);

// f.labels matches cards with any of the chosen labels. f.due: '', overdue, today, week, none.
function matchesFilter(card, f, today) {
  const text = f.text.trim().toLowerCase();
  if (text && !(card.title + '\n' + card.desc).toLowerCase().includes(text)) return false;
  if (f.labels.length && !f.labels.some((l) => card.labels.includes(l))) return false;
  if (card.importance < f.minImportance) return false;
  if (f.due === 'overdue' && !isOverdue(card.due, today)) return false;
  if (f.due === 'today' && card.due !== today) return false;
  if (f.due === 'week' && !(card.due && card.due <= addDays(today, 7))) return false;
  if (f.due === 'none' && card.due) return false;
  return true;
}

// Undo/redo over serialized snapshots.
function createHistory(limit = 100) {
  const undo = [];
  const redo = [];
  return {
    record(snapshot) {
      undo.push(snapshot);
      if (undo.length > limit) undo.shift();
      redo.length = 0;
    },
    undo(current) {
      if (!undo.length) return null;
      redo.push(current);
      return undo.pop();
    },
    redo(current) {
      if (!redo.length) return null;
      undo.push(current);
      return redo.pop();
    },
  };
}

// Count non-archived cards due today or overdue, across all boards.
function dueSummary(boards, today) {
  let overdue = 0;
  let dueToday = 0;
  for (const b of boards) {
    for (const col of b.columns) {
      for (const c of col.cards) {
        if (c.archived) continue;
        if (isOverdue(c.due, today)) overdue++;
        else if (c.due === today) dueToday++;
      }
    }
  }
  return { overdue, dueToday };
}

if (typeof module !== 'undefined') {
  module.exports = {
    PALETTE, IMPORTANCE, newBoard, newColumn, newCard, newLabel, migrate, findCard, moveCard,
    rowsOf, moveColumn, compactRows, toggleLabelOnCards, moveItem, isOverdue, addDays, dueStatus,
    emptyFilter, filterCount, matchesFilter, createHistory, dueSummary,
  };
}
