// Pure data functions. Loaded by the page as a script and by Node tests via require.
const uid = () => Math.random().toString(36).slice(2, 10);

const PALETTE = ['#e5534b', '#d4a72c', '#57ab5a', '#4d9de0', '#986ee2', '#e275ad', '#3fb5b0', '#8b949e'];

// Index = card.importance. Separate from labels on purpose.
const IMPORTANCE = ['None', 'Low', 'Medium', 'High', 'Critical'];

const newLabel = (name, color) => ({ id: uid(), name, color });

// Rough card sizes, for time blindness: pick a quick one when energy is low.
const SIZES = { '5m': '5 min', '30m': '30 min', '2h': '2 h' };
const PLAN_MAX = 3; // "Today's 3"


function newBoard(name) {
  const columns = ['To Do', 'Doing', 'Done'].map((n) => newColumn(n));
  columns[1].wipLimit = 3; // starting fewer things at once is the point
  columns[2].done = true;
  return {
    id: uid(),
    name,
    desc: '',
    createdAt: new Date().toLocaleDateString('en-CA'),
    labels: PALETTE.slice(0, 6).map((c) => newLabel('', c)),
    templates: [],
    columns,
  };
}

// wipLimit: 0 = no limit. done: cards here count as finished (not overdue, not in Today).
function newColumn(name, row = 0) {
  return { id: uid(), name, color: '', row, wipLimit: 0, done: false, cards: [] };
}

function newCard(title) {
  return { id: uid(), title, desc: '', labels: [], importance: 0, due: '', checklist: [], archived: false,
    size: '', timeSpent: 0, doneAt: '' };
}

// Upgrade data saved by older versions. Safe to run on already-current data.
function migrate(state) {
  state.settings = {
    theme: 'system', lastReminder: '', focusMinutes: 15, lastFocus: null, sidebarCollapsed: false,
    plan: { date: '', ids: [] }, ...state.settings,
  };
  // One time: give existing Doing lists the new default limit of 3, unless they already have one.
  const applyDoingLimit = state.boards && !state.settings.doingLimitApplied;
  state.settings.doingLimitApplied = true;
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
    board.desc ??= '';
    board.templates ??= [];
    for (const col of board.columns) {
      col.color ??= '';
      col.row ??= 0;
      col.wipLimit ??= 0;
      if (applyDoingLimit && !col.wipLimit && /^doing$/i.test(col.name.trim())) col.wipLimit = 3;
      col.done ??= /^done$/i.test(col.name.trim());
      for (const card of col.cards) {
        card.importance ??= 0;
        card.archived ??= false;
        card.size ??= '';
        card.timeSpent ??= 0;
        // Cards finished before v0.6 have no date: 'before' keeps them out of "done today".
        card.doneAt ??= col.done ? 'before' : '';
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

const emptyFilter = () => ({ text: '', labels: [], minImportance: 0, due: '', size: '' });

const filterCount = (f) =>
  (f.text.trim() ? 1 : 0) + (f.labels.length ? 1 : 0) + (f.minImportance ? 1 : 0) + (f.due ? 1 : 0) + (f.size ? 1 : 0);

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
  if (f.size && card.size !== f.size) return false;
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

// Open (not archived) cards in lists that are not marked done, with their board and list.
function* openCards(boards) {
  for (const board of boards) {
    for (const col of board.columns) {
      if (col.done) continue;
      for (const card of col.cards) if (!card.archived) yield { board, col, card };
    }
  }
}

// Count cards due today or overdue, across all boards. Done lists and archived cards are skipped.
function dueSummary(boards, today) {
  let overdue = 0;
  let dueToday = 0;
  for (const { card } of openCards(boards)) {
    if (isOverdue(card.due, today)) overdue++;
    else if (card.due === today) dueToday++;
  }
  return { overdue, dueToday };
}

// Buckets for the Today view. Each card lands in the first bucket it fits.
function todayItems(boards, today) {
  const out = { overdue: [], today: [], week: [], important: [] };
  const weekEnd = addDays(today, 7);
  for (const item of openCards(boards)) {
    const { due, importance } = item.card;
    if (isOverdue(due, today)) out.overdue.push(item);
    else if (due === today) out.today.push(item);
    else if (due && due <= weekEnd) out.week.push(item);
    else if (importance >= 3) out.important.push(item);
  }
  const byDue = (a, b) => a.card.due.localeCompare(b.card.due) || b.card.importance - a.card.importance;
  out.overdue.sort(byDue);
  out.week.sort(byDue);
  for (const k of ['today', 'important']) out[k].sort((a, b) => b.card.importance - a.card.importance);
  return out;
}

// Reorder a list's cards once. 'importance' (high first, then due), 'due' (soonest first, no date last), 'title'.
function sortCards(col, key) {
  const dueCmp = (a, b) => (a.due ? (b.due ? a.due.localeCompare(b.due) : -1) : (b.due ? 1 : 0));
  const cmp = {
    importance: (a, b) => b.importance - a.importance || dueCmp(a, b),
    due: (a, b) => dueCmp(a, b) || b.importance - a.importance,
    title: (a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' }),
  }[key];
  col.cards.sort(cmp);
}

const openCount = (col) => col.cards.filter((c) => !c.archived).length;

// '' under the limit (or no limit), 'full' at it, 'over' past it.
function wipState(col) {
  if (!col.wipLimit) return '';
  const n = openCount(col);
  return n > col.wipLimit ? 'over' : n === col.wipLimit ? 'full' : '';
}

function copyCard(card) {
  return { ...card, id: uid(), labels: [...card.labels], checklist: card.checklist.map((i) => ({ ...i })), archived: false,
    timeSpent: 0, doneAt: '' };
}

function templateFromCard(card, name) {
  return {
    id: uid(),
    name,
    title: card.title,
    desc: card.desc,
    labels: [...card.labels],
    importance: card.importance,
    size: card.size,
    checklist: card.checklist.map((i) => ({ text: i.text, done: false })),
  };
}

function cardFromTemplate(t) {
  return { ...newCard(t.title), desc: t.desc, labels: [...t.labels], importance: t.importance, size: t.size || '',
    checklist: t.checklist.map((i) => ({ text: i.text, done: false })) };
}

// Deep copy with fresh ids everywhere, so the copy never collides with the original.
function cloneBoard(board, name = board.name) {
  const b = JSON.parse(JSON.stringify(board));
  const labelIds = {};
  for (const l of b.labels) { labelIds[l.id] = uid(); l.id = labelIds[l.id]; }
  const remap = (ids) => ids.map((id) => labelIds[id]).filter(Boolean);
  b.id = uid();
  b.name = name;
  for (const col of b.columns) {
    col.id = uid();
    for (const c of col.cards) { c.id = uid(); c.labels = remap(c.labels); }
  }
  for (const t of b.templates) { t.id = uid(); t.labels = remap(t.labels); }
  return b;
}

/* ---------- Import and export ---------- */

const exportBoards = (boards) =>
  JSON.stringify({ kanbanExport: 1, exportedAt: new Date().toISOString(), boards }, null, 2);

const str = (v, max = 10000) => (typeof v === 'string' ? v.slice(0, max) : '');
const hexColor = (v) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : '');
const isoDate = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '');
const int = (v, min, max) => (Number.isInteger(v) ? Math.min(max, Math.max(min, v)) : min);
const arr = (v) => (Array.isArray(v) ? v : []);
const size = (v) => (Object.hasOwn(SIZES, v) ? v : '');
const checklist = (v) => arr(v).filter((i) => i && typeof i.text === 'string').map((i) => ({ text: str(i.text, 500), done: i.done === true }));

/* ---------- Focus helpers ---------- */

// The first unchecked checklist item: the card's next physical action.
const nextStep = (card) => card.checklist.find((i) => !i.done && i.text.trim())?.text ?? '';

// Score for "What now?": urgent first, then important, then things already started, then quick ones.
function focusScore({ col, card }, today, cols) {
  let s = card.importance * 15;
  if (isOverdue(card.due, today)) s += 100;
  else if (card.due === today) s += 80;
  else if (card.due && card.due <= addDays(today, 2)) s += 50;
  else if (card.due && card.due <= addDays(today, 7)) s += 20;
  if (cols.indexOf(col) > 0) s += 10; // past the first list: already in progress
  if (card.size === '5m') s += 6;
  else if (card.size === '30m') s += 3;
  return s;
}

// Best open card to work on now, skipping ids already offered. Plan cards win when there is a plan.
function pickNext(boards, today, skip = [], planIds = []) {
  let best = null;
  let bestScore = -Infinity;
  for (const item of openCards(boards)) {
    if (skip.includes(item.card.id)) continue;
    const score = focusScore(item, today, item.board.columns) + (planIds.includes(item.card.id) ? 1000 : 0);
    if (score > bestScore) { best = item; bestScore = score; }
  }
  return best;
}

// Keep card.doneAt in step with done lists. Returns how many cards were newly finished.
function stampDone(boards, today) {
  let finished = 0;
  for (const board of boards) {
    for (const col of board.columns) {
      for (const card of col.cards) {
        if (col.done && !card.doneAt) { card.doneAt = today; finished++; }
        else if (!col.done && card.doneAt) card.doneAt = '';
      }
    }
  }
  return finished;
}

const doneToday = (boards, today) => boards.reduce((n, b) => n + b.columns.filter((c) => c.done)
  .reduce((m, c) => m + c.cards.filter((k) => !k.archived && k.doneAt === today).length, 0), 0);

// Today's plan, resolved to cards that still exist. Stale plans (another day) resolve to nothing.
function planItems(boards, plan, today) {
  if (!plan || plan.date !== today) return [];
  return plan.ids.map(({ boardId, cardId }) => {
    const board = boards.find((b) => b.id === boardId);
    const found = board && findCard(board, cardId);
    return found && !found.card.archived ? { board, col: found.col, card: found.card } : null;
  }).filter(Boolean);
}

// Add or remove a card from today's plan. Returns false when the plan is already full.
function togglePlan(settings, today, boardId, cardId) {
  if (settings.plan.date !== today) settings.plan = { date: today, ids: [] };
  const ids = settings.plan.ids;
  const i = ids.findIndex((x) => x.cardId === cardId);
  if (i >= 0) { ids.splice(i, 1); return true; }
  if (ids.length >= PLAN_MAX) return false;
  ids.push({ boardId, cardId });
  return true;
}

// Rebuild one imported board from untrusted JSON: keep only known fields with the right types.
function sanitizeBoard(raw) {
  const labels = arr(raw.labels).filter((l) => l && typeof l.id === 'string')
    .map((l) => ({ id: l.id, name: str(l.name, 100), color: hexColor(l.color) || PALETTE[7] }));
  const labelIds = new Set(labels.map((l) => l.id));
  // Exports from v0.1/v0.2 hold colors on cards instead of label ids; migrate() converts those.
  const legacy = !Array.isArray(raw.labels);
  const cardLabels = (v) => arr(v).filter((x) => typeof x === 'string' && (legacy || labelIds.has(x)));
  const board = {
    id: uid(),
    name: str(raw.name, 200) || 'Imported board',
    desc: str(raw.desc),
    createdAt: isoDate(raw.createdAt),
    templates: arr(raw.templates).filter((t) => t && typeof t.title === 'string').map((t) => ({
      id: uid(), name: str(t.name, 200) || str(t.title, 200), title: str(t.title, 500), desc: str(t.desc),
      labels: cardLabels(t.labels), importance: int(t.importance, 0, 4), checklist: checklist(t.checklist), size: size(t.size),
    })),
    columns: arr(raw.columns).filter((c) => c && typeof c.name === 'string').map((c) => {
      const done = typeof c.done === 'boolean' ? c.done : /^done$/i.test(c.name.trim());
      return {
      id: uid(),
      name: str(c.name, 200),
      color: hexColor(c.color),
      row: int(c.row, 0, 1000),
      wipLimit: int(c.wipLimit, 0, 999),
      done,
      cards: arr(c.cards).filter((k) => k && typeof k.title === 'string').map((k) => ({
        id: uid(), title: str(k.title, 500), desc: str(k.desc), labels: cardLabels(k.labels),
        importance: int(k.importance, 0, 4), due: isoDate(k.due), checklist: checklist(k.checklist), archived: k.archived === true,
        size: size(k.size), timeSpent: int(k.timeSpent, 0, 1e8), doneAt: isoDate(k.doneAt) || (done ? 'before' : ''),
      })),
      };
    }),
  };
  if (!legacy) board.labels = labels;
  return board;
}

// Returns boards ready to add (fresh ids), or throws an Error with a message for the user.
function parseImport(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('This file is not a Kanban export: it is not valid JSON.');
  }
  // Accepts an export file, a copy of data.json, or a single board.
  const raw = Array.isArray(data?.boards) ? data.boards : data && Array.isArray(data.columns) ? [data] : null;
  if (!raw || !raw.length || !raw.every((b) => b && Array.isArray(b.columns))) {
    throw new Error('This file does not contain any Kanban boards.');
  }
  const boards = raw.map(sanitizeBoard);
  migrate({ boards, settings: { doingLimitApplied: true } }); // keep imported limits as they are
  for (const b of boards) compactRows(b);
  return boards.map((b) => cloneBoard(b));
}

if (typeof module !== 'undefined') {
  module.exports = {
    PALETTE, IMPORTANCE, SIZES, PLAN_MAX, nextStep, pickNext, stampDone, doneToday, planItems, togglePlan, newBoard, newColumn, newCard, newLabel, migrate, findCard, moveCard,
    rowsOf, moveColumn, compactRows, toggleLabelOnCards, moveItem, isOverdue, addDays, dueStatus,
    emptyFilter, filterCount, matchesFilter, createHistory, dueSummary, todayItems, sortCards, openCount,
    wipState, copyCard, templateFromCard, cardFromTemplate, cloneBoard, exportBoards, parseImport,
  };
}
