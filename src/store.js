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
    sources: [],
    notes: [],
    columns,
  };
}

// wipLimit: 0 = no limit. done: cards here count as finished (not overdue, not in Today).
function newColumn(name, row = 0) {
  return { id: uid(), name, color: '', row, wipLimit: 0, done: false, sortBy: '', cards: [] };
}

function newCard(title) {
  return { id: uid(), title, desc: '', labels: [], importance: 0, due: '', checklist: [], archived: false,
    size: '', timeSpent: 0, doneAt: '', done: false, dueTime: '', noteId: '', sources: [] };
}

// A lecture or session note. body is plain text with light markdown; sketches are Pencil drawings.
function newNote(title, date) {
  return { id: uid(), title, date, topic: '', body: '', sketches: [], files: [], sources: [] };
}

/* ---------- Research: sources and Harvard references ---------- */

const SOURCE_TYPES = { article: 'Journal article', book: 'Book', chapter: 'Book chapter', web: 'Web page', report: 'Report', other: 'Other' };
const SOURCE_STATUS = { toread: 'To read', reading: 'Reading', read: 'Read' };

function newSource(type = 'article') {
  return { id: uid(), type, authors: [], year: '', title: '', container: '', publisher: '', place: '', volume: '', issue: '',
    pages: '', edition: '', doi: '', isbn: '', url: '', accessed: '', status: 'toread', tags: [], quotes: [], notes: '', added: '' };
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const longDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };
const family = (a) => (a.includes(',') ? a.split(',')[0].trim() : a.trim());
// "Smith, John Adam" -> "Smith, J.A."; a name with no comma is an organisation and stays whole
function refName(a) {
  if (!a.includes(',')) return a.trim();
  const [fam, given] = [a.slice(0, a.indexOf(',')).trim(), a.slice(a.indexOf(',') + 1).trim()];
  const initials = given.split(/[\s.]+/).filter(Boolean).map((g) => g.split('-').map((p) => p[0].toUpperCase() + '.').join('-')).join('');
  return initials ? `${fam}, ${initials}` : fam;
}
const andList = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const cleanAuthors = (s) => s.authors.map((a) => a.trim()).filter(Boolean);
const ordinal = (n) => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
const pagesText = (p) => { const t = p.trim().replace(/\s*[-–]\s*/g, '–'); return t ? `${/[–,]/.test(t) ? 'pp.' : 'p.'} ${t}` : ''; };
const doiUrl = (doi) => `https://doi.org/${doi.trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, '')}`;

// Same first authors and year get 2023a, 2023b, by title (Harvard). Returns id -> year label.
function yearLabels(sources) {
  const groups = new Map();
  for (const s of sources) {
    const key = JSON.stringify([cleanAuthors(s).map(family).map((f) => f.toLowerCase()), s.year.trim()]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  }
  const out = new Map();
  for (const list of groups.values()) {
    list.sort((a, b) => a.title.localeCompare(b.title));
    list.forEach((s, i) => out.set(s.id, (s.year.trim() || 'no date') + (list.length > 1 ? (s.year.trim() ? '' : ' ') + 'abcdefghijklmnopqrstuvwxyz'[i % 26] : '')));
  }
  return out;
}

// In-text citation: (Smith, 2023), (Smith and Jones, 2023, p. 4), (Smith et al., 2023)
function harvardCite(s, year = s.year.trim() || 'no date', page = '') {
  const fams = cleanAuthors(s).map(family);
  const who = !fams.length ? s.title.trim() || 'Untitled' : fams.length > 3 ? `${fams[0]} et al.` : andList(fams);
  return `(${who}, ${year}${page.trim() ? ', ' + pagesText(page) : ''})`;
}

// Full reference as [text, italic] parts, Cite Them Right style
function harvardRef(s, year = s.year.trim() || 'no date') {
  const parts = [];
  const add = (text, italic = false) => text && parts.push([text, italic]);
  const names = cleanAuthors(s).map(refName);
  const title = s.title.trim() || 'Untitled';
  const quoted = ['article', 'chapter'].includes(s.type); // the work sits inside a journal or book
  const titleOf = () => (quoted ? add(`'${title}'`) : add(title, true));
  if (names.length) { add(`${names.length > 4 ? names[0] + ' et al.' : andList(names)} (${year}) `); titleOf(); }
  else { titleOf(); add(` (${year})`); }
  const container = s.container.trim(), pages = pagesText(s.pages);
  const edn = parseInt(s.edition, 10) > 1 ? `${ordinal(parseInt(s.edition, 10))} edn. ` : s.edition.trim() && !/^1(st)?$/i.test(s.edition.trim()) ? `${s.edition.trim()}. ` : '';
  const pub = [s.place.trim(), s.publisher.trim()].filter(Boolean).join(': ');
  if (s.type === 'article') {
    add(container ? ', ' : '.'); add(container, true);
    const vol = s.volume.trim() + (s.issue.trim() ? `(${s.issue.trim()})` : '');
    add([vol, pages].filter(Boolean).map((x) => ', ' + x).join('') + (container || vol || pages ? '.' : ''));
  } else if (s.type === 'chapter') {
    if (container) { add(', in '); add(container, true); }
    add('. ' + edn + (pub ? pub : '') + (pub && pages ? ', ' : '') + pages + (pub || pages ? '.' : ''));
  } else if (s.type === 'web') {
    add('.' + (container ? ' ' + container + '.' : ''));
  } else {
    add('. ' + edn + (pub ? pub + '.' : ''));
  }
  const at = s.doi.trim() ? doiUrl(s.doi) : s.url.trim();
  if (at) add(` Available at: ${at}` + (!s.doi.trim() && s.accessed ? ` (Accessed: ${longDate(s.accessed)}).` : '.'));
  return parts.map(([t, i]) => [t.replace(/\s+\./g, '.').replace(/\.\./g, '.').replace(/\s{2,}/g, ' '), i]).filter(([t]) => t);
}

const refPlain = (parts) => parts.map(([t]) => t).join('').trim();
// Reference list: A to Z by first author (or title), then year
function referenceList(sources) {
  const years = yearLabels(sources);
  const sortKey = (s) => (cleanAuthors(s)[0] ? family(cleanAuthors(s)[0]) : s.title).toLowerCase();
  return [...sources].sort((a, b) => sortKey(a).localeCompare(sortKey(b)) || years.get(a.id).localeCompare(years.get(b.id)))
    .map((s) => ({ id: s.id, parts: harvardRef(s, years.get(s.id)) }));
}

// Upgrade data saved by older versions. Safe to run on already-current data.
function migrate(state) {
  state.settings = {
    theme: 'system', lastReminder: '', focusMinutes: 15, lastFocus: null, sidebarCollapsed: false,
    plan: { date: '', ids: [] }, ...state.settings,
  };
  state.tombs ??= {};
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
    board.notes ??= [];
    board.sources ??= [];
    for (const n of board.notes) { n.sketches ??= []; n.files ??= []; n.topic ??= ''; n.sources ??= []; }
    for (const col of board.columns) {
      col.color ??= '';
      col.row ??= 0;
      col.wipLimit ??= 0;
      if (applyDoingLimit && !col.wipLimit && /^doing$/i.test(col.name.trim())) col.wipLimit = 3;
      col.done ??= /^done$/i.test(col.name.trim());
      col.sortBy ??= '';
      for (const card of col.cards) {
        card.done ??= false;
        card.dueTime ??= '';
        card.noteId ??= '';
        card.sources ??= [];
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
    clear() { undo.length = 0; redo.length = 0; },
  };
}

// Open (not archived) cards in lists that are not marked done, with their board and list.
function* openCards(boards) {
  for (const board of boards) {
    for (const col of board.columns) {
      if (col.done) continue;
      for (const card of col.cards) if (!card.archived && !card.done) yield { board, col, card };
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

const SORTS = { importance: 'Importance', due: 'Due date', title: 'Title' };

// Reorder a list's cards. 'importance' (high first, then due), 'due' (soonest first, no date last), 'title'.
// Ticked-off cards always sink to the bottom.
function sortCards(col, key) {
  const dueCmp = (a, b) => (a.due ? (b.due ? a.due.localeCompare(b.due) : -1) : (b.due ? 1 : 0));
  const cmp = {
    importance: (a, b) => b.importance - a.importance || dueCmp(a, b),
    due: (a, b) => dueCmp(a, b) || b.importance - a.importance,
    title: (a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' }),
  }[key];
  col.cards.sort((a, b) => a.done - b.done || cmp(a, b));
}

// Lists with a sort chosen stay sorted after every change. Returns true when any card moved.
function applySorts(boards) {
  let moved = false;
  for (const b of boards) {
    for (const col of b.columns) {
      if (!col.sortBy) continue;
      const before = col.cards.map((c) => c.id).join();
      sortCards(col, col.sortBy);
      if (col.cards.map((c) => c.id).join() !== before) moved = true;
    }
  }
  return moved;
}

// A card is finished when it sits in a done list, or when its own tick is on (boards with no done list).
const isDone = (col, card) => col.done || Boolean(card?.done);

const openCount = (col) => col.cards.filter((c) => !c.archived).length;

// '' under the limit (or no limit), 'full' at it, 'over' past it.
function wipState(col) {
  if (!col.wipLimit) return '';
  const n = openCount(col);
  return n > col.wipLimit ? 'over' : n === col.wipLimit ? 'full' : '';
}

function copyCard(card) {
  return { ...card, id: uid(), labels: [...card.labels], sources: [...(card.sources || [])], checklist: card.checklist.map((i) => ({ ...i })), archived: false,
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
  // Notes and sources need their own ids too: sync tells items apart by id
  const ids = {};
  for (const x of [...(b.notes || []), ...(b.sources || [])]) { ids[x.id] = uid(); x.id = ids[x.id]; }
  const remapIds = (list) => (list || []).map((id) => ids[id]).filter(Boolean);
  for (const n of b.notes || []) n.sources = remapIds(n.sources);
  for (const col of b.columns) for (const c of col.cards) { c.noteId = ids[c.noteId] || ''; c.sources = remapIds(c.sources); }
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
        if (isDone(col, card) && !card.doneAt) { card.doneAt = today; finished++; }
        else if (!isDone(col, card) && card.doneAt) card.doneAt = '';
      }
    }
  }
  return finished;
}

const doneToday = (boards, today) => boards.reduce((n, b) => n + b.columns
  .reduce((m, c) => m + c.cards.filter((k) => !k.archived && isDone(c, k) && k.doneAt === today).length, 0), 0);

// Today's plan, resolved to cards that still exist. Stale plans (another day) resolve to nothing.
function planItems(boards, plan, today) {
  if (!plan || plan.date !== today) return [];
  return plan.ids.map(({ boardId, cardId }) => {
    const board = boards.find((b) => b.id === boardId);
    const found = board && findCard(board, cardId);
    return found && !found.card.archived ? { board, col: found.col, card: found.card } : null;
  }).filter(Boolean);
}

/* ---------- Notifications ---------- */

// Notification preferences for one device. Times are 'HH:MM' in that device's own clock; '' turns one off.
const defaultNotify = () => ({ on: false, morning: '08:30', nudge: '15:00', dueTimes: true, focus: true });

// What should be shown at `date` `time` (the device's local day and clock). Each item has a stable key, so the
// caller sends it once and skips keys it has already sent. Shared by the app and the GitHub push sender.
function notificationsDue(boards, plan, prefs, date, time) {
  const out = [];
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  if (prefs.morning && time >= prefs.morning) {
    const { overdue, dueToday } = dueSummary(boards, date);
    if (overdue || dueToday) {
      out.push({ key: `morning:${date}`, title: 'Good morning', tag: 'morning',
        body: [dueToday && `${plural(dueToday, 'card')} due today`, overdue && `${plural(overdue, 'card')} from earlier still open`]
          .filter(Boolean).join(', ') + '.' });
    }
  }
  if (prefs.dueTimes) {
    for (const { board, col, card } of openCards(boards)) {
      if (card.due !== date || !card.dueTime || card.dueTime > time) continue;
      out.push({ key: `due:${card.id}:${date}T${card.dueTime}`, title: card.title, tag: card.id, card: card.id, board: board.id,
        body: `Due now. ${board.name}, ${col.name}.` });
    }
  }
  if (prefs.nudge && time >= prefs.nudge) {
    const open = planItems(boards, plan, date).filter((i) => !isDone(i.col, i.card));
    if (open.length) {
      out.push({ key: `nudge:${date}`, title: 'Today’s 3', tag: 'nudge',
        body: `${open.length === 1 ? 'One is' : `${open.length} are`} still open. Next: ${open[0].card.title}` });
    }
  }
  return out;
}

// Add or remove a card from today's plan. Returns false when the plan is already full.
function togglePlan(settings, today, boardId, cardId, now = Date.now()) {
  if (settings.plan.date !== today) settings.plan = { date: today, ids: [] };
  settings.plan.mt = now; // the plan syncs between devices, newest wins
  const ids = settings.plan.ids;
  const i = ids.findIndex((x) => x.cardId === cardId);
  if (i >= 0) { ids.splice(i, 1); return true; }
  if (ids.length >= PLAN_MAX) return false;
  ids.push({ boardId, cardId });
  return true;
}

/* ---------- Sync: change stamps and merging ----------
   Every board, list, card, label and template carries two times:
     mt  when its content last changed
     pt  when its place last changed (which parent, which position)
   Keeping them apart means moving a card on one device never undoes an edit made to it on another.
   Deleted ids go in `tombs` (id -> time). Merging takes, per item, the newest content and the newest place. */

const without = (o, ...keys) => { const c = { ...o }; for (const k of keys) delete c[k]; return c; };

// Flat view of all synced items: id -> { kind, item (no children), parent, board, index }.
function flatten(boards) {
  const out = new Map();
  const add = (kind, item, children, parent, board, index) => out.set(item.id, {
    kind, parent, board, index, mt: item.mt || 0, pt: item.pt || 0,
    content: without(item, 'mt', 'pt', ...children),
  });
  boards.forEach((b, bi) => {
    add('board', b, ['columns', 'labels', 'templates', 'notes', 'sources'], null, b.id, bi);
    (b.sources || []).forEach((r, i) => add('source', r, [], b.id, b.id, i));
    b.labels.forEach((l, i) => add('label', l, [], b.id, b.id, i));
    (b.notes || []).forEach((n, i) => add('note', n, [], b.id, b.id, i));
    b.templates.forEach((t, i) => add('template', t, [], b.id, b.id, i));
    b.columns.forEach((c, ci) => {
      add('column', c, ['cards'], b.id, b.id, ci);
      c.cards.forEach((k, i) => add('card', k, [], c.id, b.id, i));
    });
  });
  return out;
}

const contentKey = (e) => JSON.stringify(e.content);
const placeKey = (e) => JSON.stringify([e.parent, e.index]);

// After a local change: stamp what changed since `prev`, tombstone what disappeared. Returns true if anything changed.
function stampChanges(prevBoards, boards, now, tombs) {
  const before = flatten(prevBoards);
  const after = flatten(boards);
  let changed = false;
  const items = new Map();
  boards.forEach((b) => {
    items.set(b.id, b);
    for (const l of b.labels) items.set(l.id, l);
    for (const t of b.templates) items.set(t.id, t);
    for (const n of b.notes || []) items.set(n.id, n);
    for (const r of b.sources || []) items.set(r.id, r);
    for (const c of b.columns) { items.set(c.id, c); for (const k of c.cards) items.set(k.id, k); }
  });
  for (const [id, e] of after) {
    const old = before.get(id);
    const item = items.get(id);
    if (!old || contentKey(old) !== contentKey(e)) { item.mt = now; changed = true; }
    if (!old || placeKey(old) !== placeKey(e)) { item.pt = now; changed = true; }
  }
  for (const id of before.keys()) if (!after.has(id)) { tombs[id] = now; changed = true; }
  return changed;
}

// Merge two copies ({ boards, tombs, plan }) into a new one. Pure: inputs are not changed.
function mergeSync(a, b) {
  const tombs = { ...a.tombs };
  for (const [id, t] of Object.entries(b.tombs || {})) tombs[id] = Math.max(tombs[id] || 0, t);
  const fa = flatten(a.boards);
  const fb = flatten(b.boards);
  const merged = new Map();
  for (const id of new Set([...fa.keys(), ...fb.keys()])) {
    const x = fa.get(id);
    const y = fb.get(id);
    // Newest wins. On a tie, the larger key wins, so every device picks the same copy: a device that
    // preferred its own copy would overwrite the other's on every sync, forever.
    const pick = (time, key) => (!y ? x : !x ? y : x[time] !== y[time] ? (x[time] > y[time] ? x : y) : key(x) >= key(y) ? x : y);
    const content = pick('mt', contentKey);
    const place = pick('pt', placeKey);
    // Deleted on either side after its last change: stays deleted. A later edit brings it back.
    if ((tombs[id] || 0) > Math.max(content.mt, place.pt)) continue;
    merged.set(id, { ...place, content: content.content, mt: content.mt, kind: content.kind });
  }
  const order = (list) => list.sort((p, q) => p.index - q.index || q.pt - p.pt || (p.content.id < q.content.id ? -1 : 1));
  const of = (kind, parent) => order([...merged.values()].filter((e) => e.kind === kind && e.parent === parent));
  const build = (e, extra = {}) => ({ ...JSON.parse(JSON.stringify(e.content)), mt: e.mt, pt: e.pt, ...extra });

  const boards = order([...merged.values()].filter((e) => e.kind === 'board')).map((be) => {
    const columns = of('column', be.content.id).map((ce) => build(ce, { cards: of('card', ce.content.id).map((k) => build(k)) }));
    // A card whose list was deleted elsewhere lands in the board's first list instead of vanishing.
    const colIds = new Set(columns.map((c) => c.id));
    const orphans = order([...merged.values()].filter((e) => e.kind === 'card' && e.board === be.content.id && !colIds.has(e.parent)));
    if (orphans.length && columns.length) columns[0].cards.push(...orphans.map((k) => build(k)));
    return build(be, {
      columns,
      labels: of('label', be.content.id).map((l) => build(l)),
      templates: of('template', be.content.id).map((t) => build(t)),
      notes: of('note', be.content.id).map((n) => build(n)),
      sources: of('source', be.content.id).map((r) => build(r)),
    });
  });

  const pm = (p) => p?.mt || 0;
  const plan = pm(a.plan) !== pm(b.plan) ? (pm(b.plan) > pm(a.plan) ? b.plan : a.plan)
    : JSON.stringify(b.plan ?? null) > JSON.stringify(a.plan ?? null) ? b.plan : a.plan;
  return { boards, tombs, plan: plan ? JSON.parse(JSON.stringify(plan)) : undefined };
}

// Drop tombstones older than `days`, so the synced document does not grow forever.
function pruneTombs(tombs, now, days = 90) {
  const cutoff = now - days * 86400000;
  for (const [id, t] of Object.entries(tombs)) if (t < cutoff) delete tombs[id];
  return tombs;
}

// Pencil drawings from untrusted JSON: strokes of a color, a width and a flat list of x, y numbers.
const sketches = (v) => arr(v).filter((d) => d && typeof d.id === 'string').slice(0, 200).map((d) => ({
  id: uid(), h: Number.isInteger(d.h) ? int(d.h, 100, 4000) : 500,
  strokes: arr(d.strokes).slice(0, 20000).map((st) => ({
    c: hexColor(st?.c) || '#1f2328', w: Number.isInteger(st?.w) ? int(st.w, 1, 60) : 3, e: st?.e === true,
    p: arr(st?.p).filter((x) => Number.isFinite(x)).slice(0, 20000).map(Math.round),
  })).filter((st) => st.p.length >= 2),
}));

// Readable text of attached PowerPoint and Word files, from untrusted JSON (see docs.js for the shape).
const runs = (v) => arr(v).filter((r) => Array.isArray(r) && typeof r[0] === 'string').slice(0, 2000).map((r) => [str(r[0], 20000), int(r[1], 0, 3)]);
const docBlocks = (v) => arr(v).slice(0, 20000).map((b) => {
  if (b?.k === 'h') return { k: 'h', l: int(b.l, 1, 4), r: runs(b.r) };
  if (b?.k === 'p') return { k: 'p', r: runs(b.r) };
  if (b?.k === 'li') return { k: 'li', l: int(b.l, 0, 4), ...(b.n === true ? { n: true } : {}), r: runs(b.r) };
  if (b?.k === 'tbl') return { k: 'tbl', rows: arr(b.rows).slice(0, 500).map((row) => arr(row).slice(0, 50).map((c) => str(c, 5000))) };
  if (b?.k === 'img' && typeof b.src === 'string') return { k: 'img', src: str(b.src, 300) };
  return null;
}).filter(Boolean);
const docFiles = (v) => arr(v).filter((f) => f && typeof f.id === 'string' && (f.kind === 'pptx' || f.kind === 'docx') && f.doc).slice(0, 100).map((f) => ({
  id: str(f.id, 100), name: str(f.name, 300) || 'Document', kind: f.kind, size: int(f.size, 0, 1e10), added: isoDate(f.added),
  doc: f.kind === 'pptx'
    ? { slides: arr(f.doc.slides).slice(0, 1000).map((sl) => ({ title: str(sl?.title, 2000), blocks: docBlocks(sl?.blocks), notes: str(sl?.notes, 50000) })), ...(f.doc.cut === true ? { cut: true } : {}) }
    : { blocks: docBlocks(f.doc.blocks), ...(f.doc.cut === true ? { cut: true } : {}) },
}));

// Rebuild one imported board from untrusted JSON: keep only known fields with the right types.
function sanitizeBoard(raw) {
  const labels = arr(raw.labels).filter((l) => l && typeof l.id === 'string')
    .map((l) => ({ id: l.id, name: str(l.name, 100), color: hexColor(l.color) || PALETTE[7] }));
  const labelIds = new Set(labels.map((l) => l.id));
  // Exports from v0.1/v0.2 hold colors on cards instead of label ids; migrate() converts those.
  const legacy = !Array.isArray(raw.labels);
  const cardLabels = (v) => arr(v).filter((x) => typeof x === 'string' && (legacy || labelIds.has(x)));
  // Notes get new ids like everything imported; cards keep pointing at the note they came from.
  const noteIds = new Map(arr(raw.notes).filter((n) => n && typeof n.id === 'string').map((n) => [n.id, uid()]));
  const sourceIds = new Map(arr(raw.sources).filter((r) => r && typeof r.id === 'string').map((r) => [r.id, uid()]));
  const srcRefs = (v) => [...new Set(arr(v).map((id) => sourceIds.get(id)).filter(Boolean))];
  const board = {
    id: uid(),
    name: str(raw.name, 200) || 'Imported board',
    notes: arr(raw.notes).filter((n) => n && noteIds.has(n.id)).map((n) => ({
      id: noteIds.get(n.id), title: str(n.title, 300), date: isoDate(n.date), topic: str(n.topic, 100), body: str(n.body, 500000), sketches: sketches(n.sketches),
      files: docFiles(n.files), sources: srcRefs(n.sources),
    })),
    sources: arr(raw.sources).filter((r) => r && sourceIds.has(r.id)).map((r) => ({
      id: sourceIds.get(r.id), type: Object.hasOwn(SOURCE_TYPES, r.type) ? r.type : 'other',
      authors: arr(r.authors).filter((a) => typeof a === 'string').slice(0, 100).map((a) => str(a, 200)),
      ...Object.fromEntries(['year', 'title', 'container', 'publisher', 'place', 'volume', 'issue', 'pages', 'edition', 'doi', 'isbn', 'url']
        .map((k) => [k, str(r[k], k === 'title' || k === 'url' ? 2000 : 300)])),
      accessed: isoDate(r.accessed), added: isoDate(r.added),
      status: Object.hasOwn(SOURCE_STATUS, r.status) ? r.status : 'toread',
      tags: arr(r.tags).filter((t) => typeof t === 'string').slice(0, 50).map((t) => str(t, 60)),
      quotes: arr(r.quotes).filter((q) => q && typeof q.text === 'string').slice(0, 1000).map((q) => ({ id: uid(), text: str(q.text, 20000), page: str(q.page, 50) })),
      notes: str(r.notes, 200000),
    })),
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
      sortBy: SORTS[c.sortBy] ? c.sortBy : '',
      cards: arr(c.cards).filter((k) => k && typeof k.title === 'string').map((k) => ({
        id: uid(), title: str(k.title, 500), desc: str(k.desc), labels: cardLabels(k.labels),
        importance: int(k.importance, 0, 4), due: isoDate(k.due), checklist: checklist(k.checklist), archived: k.archived === true,
        size: size(k.size), timeSpent: int(k.timeSpent, 0, 1e8), doneAt: isoDate(k.doneAt) || (done || k.done === true ? 'before' : ''),
        done: k.done === true,
        dueTime: /^\d{2}:\d{2}$/.test(k.dueTime) && k.due ? k.dueTime : '',
        noteId: noteIds.get(k.noteId) || '',
        sources: srcRefs(k.sources),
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
    stampChanges, mergeSync, pruneTombs, flatten,
    PALETTE, IMPORTANCE, SIZES, PLAN_MAX, nextStep, pickNext, stampDone, doneToday, planItems, togglePlan, newBoard, newColumn, newCard, newLabel, migrate, findCard, moveCard,
    rowsOf, moveColumn, compactRows, toggleLabelOnCards, moveItem, isOverdue, addDays, dueStatus,
    emptyFilter, filterCount, matchesFilter, createHistory, dueSummary, todayItems, sortCards, openCount,
    SORTS, applySorts, isDone, defaultNotify, notificationsDue, newNote,
    SOURCE_TYPES, SOURCE_STATUS, newSource, harvardCite, harvardRef, referenceList, refPlain, yearLabels,
    wipState, copyCard, templateFromCard, cardFromTemplate, cloneBoard, exportBoards, parseImport,
  };
}
