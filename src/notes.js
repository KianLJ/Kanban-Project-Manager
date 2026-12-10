/* Notes: one note per lecture or session, kept on the board for that module. Typed with light markdown
   (# heading, - bullet, - [ ] checkbox, **bold**), with Apple Pencil drawings below the text. Any line can
   become a card that remembers the note it came from. Loaded after views.js. */
/* global DOC_ACCEPT, readOfficeFile, renderDocReader, docText, cleanDocStore, citeInNote, renderNoteSources, openAiDialog */
/* global state, board, $, el, icon, toast, render, commit, today, newNote, newCard, newColumn, findCard, openCard, plural,
   confirmDialog, undoAction, formatDue, keepFocus, isDone, view: writable */

let openNoteId = null; // the note shown in the Notes tab
let notePreview = false; // false: writing; true: reading, with checkboxes and card buttons
let noteQuery = '';
let openDocId = null; // an attached file shown beside the note

const boardNotes = (b = board()) => [...(b.notes ||= [])].sort((x, y) => (y.date || '').localeCompare(x.date || '') || x.title.localeCompare(y.title));
const noteCards = (b, noteId) => b.columns.flatMap((c) => c.cards.filter((k) => k.noteId === noteId && !k.archived).map((card) => ({ col: c, card })));
const currentNote = () => board().notes?.find((n) => n.id === openNoteId) || null;

function findNote(noteId) {
  for (const b of state.boards) {
    const note = (b.notes || []).find((n) => n.id === noteId);
    if (note) return { board: b, note };
  }
  return null;
}

function openNote(boardId, noteId) {
  state.activeId = boardId;
  openNoteId = noteId;
  view = 'notes';
  render();
}

function addNote(topic = '') {
  const d = new Date();
  const note = newNote(`Session, ${d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}`, today());
  note.topic = topic;
  board().notes.push(note);
  openNoteId = note.id;
  openDocId = null;
  notePreview = false;
  noteQuery = '';
  commit();
  render();
  const title = $('note-title');
  title?.focus();
  title?.select();
}

const showAllNotes = () => { openNoteId = null; openDocId = null; render(); };
const noteTopics = (b = board()) => [...new Set(b.notes.map((n) => n.topic?.trim()).filter(Boolean))].sort((x, y) => x.localeCompare(y));

/* ---------- Grouping ---------- */

const parseDay = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d); };
const isoDay = (d) => d.toLocaleDateString('en-CA');
// Monday of the week a date falls in
const weekOf = (iso) => { const d = parseDay(iso); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return isoDay(d); };

function weekLabel(monday) {
  const thisWeek = weekOf(today());
  const last = parseDay(thisWeek); last.setDate(last.getDate() - 7);
  if (monday === thisWeek) return 'This week';
  if (monday === isoDay(last)) return 'Last week';
  if (monday > thisWeek) return 'Coming up';
  const d = parseDay(monday);
  return `Week of ${d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) })}`;
}

// [[heading, notes, topic?]] newest first; by week, or by topic A to Z with untopicked notes last
function groupNotes(notes, by) {
  const groups = new Map();
  for (const n of notes) {
    const key = by === 'topic' ? n.topic?.trim() || '' : n.date ? weekOf(n.date) : '';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(n);
  }
  const keys = [...groups.keys()].sort((a, b) => (!a) - (!b) || (by === 'topic' ? a.localeCompare(b) : b.localeCompare(a)));
  return keys.map((k) => [by === 'topic' ? k || 'No topic' : k ? weekLabel(k) : 'No date', groups.get(k), k]);
}

// The first few lines of a note as plain text, for its card
const noteSnippet = (n) => n.body.split('\n').map(plainLine).filter(Boolean).slice(0, 4).join('\n');

/* ---------- Page ---------- */

function renderNotes() {
  const b = board();
  const note = currentNote();
  if (!note) openDocId = null;
  keepFocus(() => $('rows').replaceChildren(note ? renderNotePage(b, note) : renderNotesHome(b)));
  if (note && pendingScroll) { document.querySelector('.doc-scroll').scrollTop = pendingScroll; }
  pendingScroll = 0;
}
let pendingScroll = 0;

function renderNotesHome(b) {
  const all = boardNotes(b);
  const by = state.settings.notesGroup === 'topic' ? 'topic' : 'week';
  const q = noteQuery.trim().toLowerCase();
  const shown = q ? all.filter((n) => [n.title, n.topic, n.body, ...(n.files || []).map(docText)].join('\n').toLowerCase().includes(q)) : all;

  const search = el('input', {
    type: 'search', placeholder: 'Search notes and slides', ariaLabel: 'Search notes', value: noteQuery, className: 'notes-search',
    oninput: (e) => { noteQuery = e.target.value; keepFocus(renderNotes); },
  });
  search.dataset.key = 'note-search';
  const groupSwitch = el('div', { className: 'seg', role: 'group', ariaLabel: 'Group notes by' },
    ...[['week', 'By week'], ['topic', 'By topic']].map(([k, label]) => el('button', {
      type: 'button', textContent: label, ariaPressed: String(by === k),
      onclick: () => { state.settings.notesGroup = k; commit(); render(); },
    })));
  const bar = el('div', { className: 'notes-bar' },
    el('h2', { className: 'notes-heading' }, 'Notes', el('span', { className: 'muted', textContent: all.length ? ` ${all.length}` : '' })),
    all.length ? search : '', all.length ? groupSwitch : '',
    el('button', { type: 'button', className: 'btn-primary notes-new', onclick: () => addNote() }, icon('plus'), 'New note'));

  if (!all.length) {
    return el('div', { className: 'notes-home' }, bar, el('div', { className: 'state-msg' },
      el('p', { textContent: 'Notes for this board live here: one per lecture or session.' }),
      el('p', { className: 'muted small', textContent: 'Write as you listen, attach the slides, and turn any line into a card on the board.' }),
      el('button', { type: 'button', className: 'btn-primary', onclick: () => addNote() }, icon('plus'), 'Start a note')));
  }
  const sections = groupNotes(shown, by).map(([heading, notes, key]) => el('section', { className: 'notes-group', ariaLabel: heading },
    el('div', { className: 'notes-group-head' },
      el('h3', { textContent: heading }), el('span', { className: 'muted small', textContent: plural(notes.length, 'note') }),
      by === 'topic' && key ? el('button', { type: 'button', className: 'btn-quiet notes-add-here', title: `New note in ${key}`, onclick: () => addNote(key) }, icon('plus'), 'Add') : ''),
    el('ul', { className: 'note-grid' }, ...notes.map((n) => el('li', {}, renderNoteCard(b, n, by))))));
  return el('div', { className: 'notes-home' }, bar,
    q && !shown.length ? el('p', { className: 'muted', textContent: 'No notes match.' }) : '',
    ...sections);
}

function renderNoteCard(b, n, by) {
  const cards = noteCards(b, n.id);
  const done = cards.filter(({ col, card }) => isDone(col, card)).length;
  const slides = n.files.filter((f) => f.kind === 'pptx').length, docs = n.files.length - slides;
  const drawings = n.sketches.filter((s) => s.strokes.length).length;
  const badge = (ic, text, label) => el('span', { className: 'note-badge', title: label }, icon(ic), text);
  const snippet = noteSnippet(n);
  return el('button', { type: 'button', className: 'note-card', onclick: () => { openNoteId = n.id; openDocId = null; notePreview = false; render(); } },
    el('span', { className: 'note-card-top' },
      el('span', { className: 'note-card-date', textContent: n.date ? parseDay(n.date).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) : 'No date' }),
      by === 'week' && n.topic ? el('span', { className: 'note-topic', textContent: n.topic }) : ''),
    el('span', { className: 'note-card-title', textContent: n.title || 'Untitled note' }),
    snippet ? el('span', { className: 'note-card-snippet', textContent: snippet }) : el('span', { className: 'note-card-snippet muted', textContent: 'Nothing written yet' }),
    el('span', { className: 'note-card-foot' },
      slides ? badge('slides', slides, plural(slides, 'slide deck')) : '',
      docs ? badge('doc', docs, plural(docs, 'document')) : '',
      drawings ? badge('pen', drawings, plural(drawings, 'drawing')) : '',
      cards.length ? badge('check', `${done}/${cards.length}`, `${done} of ${plural(cards.length, 'card')} done`) : ''));
}

function renderNotePage(b, note) {
  const doc = note.files.find((f) => f.id === openDocId);
  const reader = doc && renderDocReader(doc, {
    onClose: () => { openDocId = null; render(); },
    onTake: (lines) => {
      note.body = note.body.replace(/\n*$/, note.body.trim() ? '\n\n' : '') + lines.join('\n');
      commit();
      render();
      toast('Added to your note');
    },
  });
  const was = document.querySelector('.doc-reader');
  pendingScroll = was && reader && was.dataset.view === reader.dataset.view ? was.querySelector('.doc-scroll').scrollTop : 0; // adding a slide keeps your place

  const all = boardNotes(b);
  const i = all.indexOf(note);
  const step = (n) => n && el('button', { type: 'button', className: 'btn-quiet', title: n.title, onclick: () => { openNoteId = n.id; openDocId = null; render(); } });
  const newer = step(all[i - 1]), older = step(all[i + 1]);
  newer?.append(icon('back'), 'Newer');
  older?.append('Older', icon('next'));
  const bar = el('div', { className: 'notes-bar' },
    el('button', { type: 'button', className: 'btn-quiet notes-back', onclick: showAllNotes }, icon('back'), 'All notes'),
    el('span', { className: 'notes-bar-gap' }),
    newer || '', older || '',
    el('button', { type: 'button', className: 'btn-primary notes-new', onclick: () => addNote(note.topic || '') }, icon('plus'), 'New note'));
  return el('div', { className: 'notes-page-wrap' }, bar,
    el('div', { className: 'notes-page' + (doc ? ' with-doc' : '') }, doc ? reader : '', renderNoteEditor(b, note)));
}

function renderNoteEditor(b, note) {
  const title = el('input', {
    id: 'note-title', className: 'note-title', value: note.title, ariaLabel: 'Note title', placeholder: 'Untitled note',
    oninput: (e) => {
      note.title = e.target.value;
      commit({ coalesce: true });
    },
  });
  title.dataset.key = 'note-title';
  const date = el('input', { type: 'date', value: note.date, ariaLabel: 'Date of the session', onchange: (e) => { note.date = e.target.value; commit(); render(); } });
  // Topic groups notes on the Notes page, e.g. "Lectures", "Seminars" or a module name
  const topic = el('input', {
    className: 'note-topic-input', value: note.topic || '', placeholder: 'Topic', ariaLabel: 'Topic, for grouping notes', title: 'Topic, for grouping notes (e.g. Lectures)',
    oninput: (e) => { note.topic = e.target.value.slice(0, 100); commit({ coalesce: true }); },
  });
  topic.setAttribute('list', 'note-topics');
  topic.dataset.key = 'note-topic';
  const topicList = el('datalist', { id: 'note-topics' }, ...noteTopics(b).map((t) => el('option', { value: t })));

  const body = el('textarea', {
    id: 'note-body', className: 'note-body', value: note.body, spellcheck: true,
    placeholder: 'Start typing.\n# Heading\n- point\n- [ ] something to do (turn it into a card with the card button)',
    ariaLabel: 'Note text',
    oninput: () => { note.body = body.value; grow(body); commit({ coalesce: true }); },
    onkeydown: (e) => noteKeydown(e, body, note),
  });
  body.dataset.key = 'note-body';
  const grow = (t) => { t.style.height = 'auto'; t.style.height = Math.max(240, t.scrollHeight) + 'px'; };
  requestAnimationFrame(() => grow(body));

  const tool = (label, ic, onclick, extra = {}) => el('button', { type: 'button', className: 'btn-quiet note-tool', title: label, ariaLabel: label, onclick, ...extra }, icon(ic), el('span', { className: 'tool-name', textContent: label }));
  const wrap = (fn) => () => { fn(body); note.body = body.value; commit(); body.focus(); };
  const tools = el('div', { className: 'note-tools', role: 'toolbar', ariaLabel: 'Formatting' },
    !notePreview && tool('Heading', 'heading', wrap((t) => setLinePrefix(t, '# '))),
    !notePreview && tool('Bullet', 'bullet', wrap((t) => setLinePrefix(t, '- '))),
    !notePreview && tool('To-do', 'select', wrap((t) => setLinePrefix(t, '- [ ] '))),
    !notePreview && tool('Bold', 'bold', wrap((t) => wrapSelection(t, '**'))),
    !notePreview && tool('Line to card', 'card-add', () => cardFromLine(b, note, body)),
    !notePreview && tool('Cite', 'quote', (e) => citeInNote(b, note, body, e.currentTarget), { title: 'Cite a source from Research' }),
    tool('Add drawing', 'pen', () => { note.sketches.push({ id: crypto.randomUUID(), h: 500, strokes: [] }); commit(); render(); }),
    tool('Attach slides', 'attach', () => pickFiles(note), { title: 'Attach PowerPoint or Word files' }),
    !notePreview && tool('Claude notes', 'notes', () => openAiDialog(b, note), { title: 'Write notes from the attached files and board with Claude' }),
    el('span', { className: 'tool-gap' }),
    tool(notePreview ? 'Write' : 'Read', notePreview ? 'pen' : 'eye', () => { notePreview = !notePreview; render(); }, { ariaPressed: String(notePreview) }));

  const cards = noteCards(b, note.id);
  const files = note.files.length ? el('ul', { className: 'note-files', ariaLabel: 'Attached files' }, ...note.files.map((f) => el('li', { className: 'note-file' + (f.id === openDocId ? ' open' : '') },
    el('button', { type: 'button', className: 'note-file-open', ariaPressed: String(f.id === openDocId), onclick: () => { openDocId = f.id === openDocId ? null : f.id; render(); } },
      icon(f.kind === 'pptx' ? 'slides' : 'doc'),
      el('span', { className: 'note-file-name', textContent: f.name }),
      el('span', { className: 'muted small', textContent: f.kind === 'pptx' ? plural(f.doc.slides.length, 'slide') : 'Word' })),
    el('button', { type: 'button', className: 'btn-quiet note-file-x', title: 'Remove file', ariaLabel: `Remove ${f.name}`, onclick: () => removeFile(note, f) }, icon('x'))))) : '';
  const editor = el('article', { className: 'note-editor' },
    el('div', { className: 'note-head' }, title, topic, topicList, date),
    files,
    tools,
    notePreview ? renderNotePreview(b, note) : body,
    ...note.sketches.map((s) => renderSketch(note, s)),
    el('section', { className: 'note-cards' },
      el('h2', { textContent: cards.length ? `Cards from this note (${cards.length})` : 'Cards from this note' }),
      cards.length
        ? el('ul', {}, ...cards.map(({ col, card }) => el('li', { className: isDone(col, card) ? 'is-done' : '' },
          el('button', { type: 'button', className: 'link-btn', textContent: card.title, onclick: () => openCard(card.id) }),
          el('span', { className: 'muted small', textContent: ` in ${col.name}` }))))
        : el('p', { className: 'muted small', textContent: 'Put the cursor on a line and press Line to card, or use the + buttons in Read view.' })),
    renderNoteSources(b, note),
    el('div', { className: 'note-foot' },
      el('button', { type: 'button', className: 'btn-quiet danger-text', onclick: () => deleteNote(b, note) }, 'Delete note')));
  // Drop files from the desktop onto a note to attach them
  editor.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); editor.classList.add('drop-files'); } });
  editor.addEventListener('dragleave', (e) => { if (!editor.contains(e.relatedTarget)) editor.classList.remove('drop-files'); });
  editor.addEventListener('drop', (e) => {
    if (!e.dataTransfer?.files.length) return;
    e.preventDefault();
    editor.classList.remove('drop-files');
    attachFiles(note, [...e.dataTransfer.files]);
  });
  return editor;
}

/* ---------- Attached files ---------- */

function pickFiles(note) {
  const input = el('input', { type: 'file', accept: DOC_ACCEPT, multiple: true });
  input.onchange = () => attachFiles(note, [...input.files]);
  input.click();
}

async function attachFiles(note, list) {
  for (const file of list) {
    toast(`Reading ${file.name}…`);
    try {
      const f = await readOfficeFile(file);
      note.files.push(f);
      openDocId = f.id;
      commit();
      render();
      toast(`Attached ${f.name}`);
    } catch (err) {
      toast(err.message, { error: true });
    }
  }
}

function removeFile(note, f) {
  note.files = note.files.filter((x) => x !== f);
  if (openDocId === f.id) openDocId = null;
  commit();
  render();
  toast(`Removed ${f.name}`, { action: undoAction });
}

// Clear out originals of files no note uses any more, once the boards have loaded.
setTimeout(() => { if (state.boards.some((b) => b.notes?.length)) cleanDocStore(state.boards).catch(() => {}); }, 15000);

async function deleteNote(b, note) {
  if ((note.body.trim() || note.sketches.length) && !(await confirmDialog({
    title: `Delete “${note.title || 'Untitled note'}”?`,
    body: 'Its text and drawings go. Cards made from it stay on the board. Ctrl+Z brings the note back.',
    confirmText: 'Delete note',
  }))) return;
  b.notes = b.notes.filter((n) => n !== note);
  for (const { card } of noteCards(b, note.id)) card.noteId = '';
  openNoteId = null;
  commit();
  render();
  toast('Note deleted', { action: undoAction });
}

/* ---------- Writing helpers ---------- */

const PREFIX = /^(\s*)(#{1,3} |- \[[ x]\] |- )?/;

function lineAt(t) {
  const start = t.value.lastIndexOf('\n', t.selectionStart - 1) + 1;
  const endAt = t.value.indexOf('\n', t.selectionStart);
  return { start, end: endAt === -1 ? t.value.length : endAt };
}

// Heading, bullet or to-do on the current line; pressing the same one again takes it off.
function setLinePrefix(t, prefix) {
  const { start, end } = lineAt(t);
  const line = t.value.slice(start, end);
  const [, indent, old = ''] = line.match(PREFIX);
  const rest = line.slice(indent.length + old.length);
  const next = indent + (old === prefix ? '' : prefix) + rest;
  t.setRangeText(next, start, end, 'end');
}

function wrapSelection(t, mark) {
  const { selectionStart: a, selectionEnd: z } = t;
  t.setRangeText(mark + t.value.slice(a, z) + mark, a, z, 'select');
  if (a === z) t.setSelectionRange(a + mark.length, a + mark.length);
}

// Enter carries a list on; Enter on an empty item ends it. Tab indents list items.
function noteKeydown(e, t, note) {
  if (e.key === 'Enter' && !e.shiftKey && t.selectionStart === t.selectionEnd) {
    const { start } = lineAt(t);
    const line = t.value.slice(start, t.selectionStart);
    const m = line.match(/^(\s*)(- \[[ x]\] |- )/);
    if (!m) return;
    e.preventDefault();
    if (line.trim() === m[2].trim()) t.setRangeText('', start, t.selectionStart, 'end');
    else t.setRangeText('\n' + m[1] + m[2].replace('[x]', '[ ]'), t.selectionStart, t.selectionStart, 'end');
  } else if (e.key === 'Tab' && /^\s*- /.test(t.value.slice(lineAt(t).start))) {
    e.preventDefault();
    const { start } = lineAt(t);
    if (e.shiftKey) { if (t.value.startsWith('  ', start)) t.setRangeText('', start, start + 2, 'end'); }
    else t.setRangeText('  ', start, start, 'end');
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
    e.preventDefault();
    wrapSelection(t, '**');
  } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
    e.preventDefault();
    cardFromLine(board(), note, t);
    return;
  } else return;
  note.body = t.value;
  commit({ coalesce: true });
}

const plainLine = (line) => line.replace(PREFIX, '').replace(/\*\*|__|`/g, '').trim();

// The first list that is not a done list gets new cards from notes.
const inboxList = (b) => b.columns.find((c) => !c.done) || b.columns[0];

function addCardFromNote(b, note, text) {
  if (!text) return;
  if (!b.columns.length) b.columns.push(newColumn('To Do', 0)); // every list was deleted: start one
  const col = inboxList(b);
  const card = newCard(text.slice(0, 500));
  card.noteId = note.id;
  col.cards.push(card);
  commit();
  render();
  toast(`Added “${card.title}” to ${col.name}`, { action: undoAction });
}

function cardFromLine(b, note, t) {
  const { start, end } = lineAt(t);
  const text = plainLine(t.value.slice(start, end));
  if (!text) { toast('Put the cursor on a line with some text first.'); return; }
  addCardFromNote(b, note, text);
}

/* ---------- Read view ---------- */

// Bold and italic inside a line, as elements (never as HTML, so a note can hold any text safely).
function inline(text) {
  const out = [];
  const re = /(\*\*|__)(.+?)\1|(\*|_)(.+?)\3/g;
  let last = 0;
  for (let m; (m = re.exec(text));) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(m[2] != null ? el('strong', { textContent: m[2] }) : el('em', { textContent: m[4] }));
    last = re.lastIndex;
  }
  out.push(text.slice(last));
  return out;
}

function renderNotePreview(b, note) {
  const lines = note.body.split('\n');
  const linked = new Set(noteCards(b, note.id).map(({ card }) => card.title.trim().toLowerCase()));
  const root = el('div', { className: 'note-preview' });
  let list = null;
  if (!note.body.trim()) root.append(el('p', { className: 'muted', textContent: 'Nothing written yet. Switch to Write to start.' }));
  lines.forEach((line, i) => {
    const h = line.match(/^(#{1,3}) (.*)/);
    const item = line.match(/^(\s*)- (\[[ x]\] )?(.*)/);
    if (!item) list = null;
    if (h) { root.append(el('h' + (h[1].length + 1), {}, ...inline(h[2]))); return; }
    if (!item) { root.append(line.trim() ? el('p', {}, ...inline(line)) : el('div', { className: 'gap' })); return; }
    if (!list) { list = el('ul', {}); root.append(list); }
    const [, indent, box, text] = item;
    const plain = plainLine(line);
    const has = linked.has(plain.toLowerCase());
    const li = el('li', { className: box ? 'todo' : '' });
    li.style.marginLeft = indent.length * 9 + 'px';
    if (box) {
      li.append(el('input', {
        type: 'checkbox', checked: box.includes('x'), ariaLabel: plain,
        onchange: (e) => { lines[i] = line.replace(/\[[ x]\]/, e.target.checked ? '[x]' : '[ ]'); note.body = lines.join('\n'); commit(); render(); },
      }));
    }
    li.append(el('span', {}, ...inline(text)),
      plain && el('button', {
        type: 'button', className: 'note-card-btn' + (has ? ' made' : ''), disabled: has,
        title: has ? 'Already a card' : 'Make this a card', ariaLabel: has ? `${plain} is already a card` : `Make “${plain}” a card`,
        onclick: () => addCardFromNote(b, note, plain),
      }, icon(has ? 'check' : 'card-add')));
    list.append(li);
  });
  return root;
}

/* ---------- Drawings (Apple Pencil, finger or mouse) ---------- */

const INKS = ['#1f2328', '#2563eb', '#dc2626', '#15803d'];
const SKETCH_W = 1000; // strokes are stored in a 1000-wide space, so drawings scale with the screen
let pen = { c: INKS[0], w: 3, erase: false };
let sawPencil = false; // once a Pencil is used, fingers on the canvas are a resting palm and are ignored

function renderSketch(note, s) {
  const canvas = el('canvas', { className: 'sketch-canvas', ariaLabel: 'Drawing. Use Apple Pencil, a finger or a mouse.' });
  const ctx = canvas.getContext('2d');
  let current = null;

  const scale = () => canvas.clientWidth / SKETCH_W;
  const size = () => {
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(canvas.clientWidth * dpr);
    canvas.height = Math.round(s.h * scale() * dpr);
    canvas.style.height = s.h * scale() + 'px';
    redraw();
  };
  const strokeOn = (st) => {
    const k = canvas.width / SKETCH_W;
    const p = st.p;
    ctx.strokeStyle = st.c;
    ctx.lineWidth = st.w * k;
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(p[0] * k, p[1] * k);
    if (p.length === 2) ctx.lineTo(p[0] * k + 0.1, p[1] * k);
    // Curves through the midpoints between samples: smooth handwriting without extra points.
    for (let i = 2; i < p.length - 2; i += 2) {
      ctx.quadraticCurveTo(p[i] * k, p[i + 1] * k, ((p[i] + p[i + 2]) / 2) * k, ((p[i + 1] + p[i + 3]) / 2) * k);
    }
    if (p.length > 2) ctx.lineTo(p.at(-2) * k, p.at(-1) * k);
    ctx.stroke();
  };
  function redraw() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const st of s.strokes) strokeOn(st);
    if (current?.p) strokeOn(current);
  }
  const point = (e) => {
    const r = canvas.getBoundingClientRect();
    return [Math.round((e.clientX - r.left) / scale()), Math.round((e.clientY - r.top) / scale())];
  };
  // Eraser: takes away whole strokes that pass near the point.
  const eraseAt = ([x, y]) => {
    const before = s.strokes.length;
    s.strokes = s.strokes.filter((st) => {
      for (let i = 0; i < st.p.length; i += 2) if (Math.hypot(st.p[i] - x, st.p[i + 1] - y) < 14 + st.w) return false;
      return true;
    });
    if (s.strokes.length !== before) redraw();
  };

  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'pen') sawPencil = true;
    if (e.pointerType === 'touch' && sawPencil) return;
    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch { /* the pointer already ended */ }
    document.body.dataset.drawing = '1'; // sync waits, so the canvas is not rebuilt mid-stroke
    if (pen.erase) { current = { erase: true }; eraseAt(point(e)); return; }
    current = { c: pen.c, w: pen.w, p: point(e) };
    redraw();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!current || (e.pointerType === 'touch' && sawPencil)) return;
    const all = e.getCoalescedEvents?.(); // extra Pencil samples between frames, when the browser gives them
    for (const ev of all?.length ? all : [e]) {
      if (current.erase) eraseAt(point(ev)); else current.p.push(...point(ev));
    }
    if (!current.erase) redraw();
  });
  const end = () => {
    if (!current) return;
    if (!current.erase && current.p.length >= 2) s.strokes.push(current);
    current = null;
    delete document.body.dataset.drawing;
    redraw();
    commit();
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);

  const swatches = INKS.map((c) => {
    const b = el('button', { type: 'button', className: 'ink' + (pen.c === c && !pen.erase ? ' on' : ''), ariaLabel: `Ink ${INKS.indexOf(c) + 1}`, ariaPressed: String(pen.c === c && !pen.erase) });
    b.style.setProperty('--ink', c);
    b.onclick = () => { pen = { ...pen, c, erase: false }; render(); };
    return b;
  });
  const tb = (label, ic, onclick, on = false) => el('button', { type: 'button', className: 'btn-quiet note-tool' + (on ? ' on' : ''), title: label, ariaLabel: label, ariaPressed: on ? 'true' : null, onclick }, icon(ic), el('span', { className: 'tool-name', textContent: label }));
  const wrap = el('figure', { className: 'sketch' },
    el('div', { className: 'sketch-tools', role: 'toolbar', ariaLabel: 'Drawing tools' },
      ...swatches,
      tb(pen.w > 3 ? 'Thick' : 'Thin', 'pen', () => { pen = { ...pen, w: pen.w > 3 ? 3 : 7, erase: false }; render(); }),
      tb('Eraser', 'eraser', () => { pen = { ...pen, erase: !pen.erase }; render(); }, pen.erase),
      tb('Undo stroke', 'undo', () => { s.strokes.pop(); commit(); redraw(); }),
      tb('Taller', 'plus', () => { s.h = Math.min(4000, s.h + 300); commit(); size(); }),
      el('span', { className: 'tool-gap' }),
      tb('Delete drawing', 'trash', async () => {
        if (s.strokes.length && !(await confirmDialog({ title: 'Delete this drawing?', body: 'Ctrl+Z brings it back.', confirmText: 'Delete drawing' }))) return;
        note.sketches = note.sketches.filter((x) => x !== s);
        commit();
        render();
      })),
    canvas);
  requestAnimationFrame(size);
  new ResizeObserver(() => { if (canvas.isConnected && canvas.width !== Math.round(canvas.clientWidth * (window.devicePixelRatio || 1))) size(); }).observe(canvas);
  return wrap;
}
