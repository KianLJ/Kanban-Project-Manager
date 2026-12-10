const test = require('node:test');
const assert = require('node:assert');
const {
  newBoard, newCard, newColumn, moveCard, isOverdue, migrate, rowsOf, moveColumn, toggleLabelOnCards, moveItem,
  dueStatus, emptyFilter, filterCount, matchesFilter, createHistory, dueSummary,
  todayItems, sortCards, wipState, copyCard, templateFromCard, cardFromTemplate, cloneBoard, exportBoards, parseImport,
  nextStep, pickNext, stampDone, doneToday, planItems, togglePlan, stampChanges, mergeSync, pruneTombs,
} = require('./store.js');

const card = (title, extra = {}) => ({ ...newCard(title), ...extra });

test('new boards mark Done as a done list; migrate guesses it for old boards', () => {
  assert.deepStrictEqual(newBoard('t').columns.map((c) => c.done), [false, false, true]);
  const s = migrate({ boards: [{ id: 'b', name: 'B', labels: [], columns: [{ id: 'c', name: ' done ', cards: [] }, { id: 'd', name: 'Doing', cards: [] }] }] });
  assert.deepStrictEqual(s.boards[0].columns.map((c) => [c.done, c.wipLimit]), [[true, 0], [false, 3]]);
  assert.deepStrictEqual(s.boards[0].templates, []);
});

test('dueSummary and todayItems skip done lists and archived cards', () => {
  const t = '2026-03-02';
  const b = newBoard('t');
  const [todo, , done] = b.columns;
  todo.cards.push(
    card('late', { due: '2026-03-01' }), card('now', { due: t, importance: 1 }), card('now hi', { due: t, importance: 4 }),
    card('soon', { due: '2026-03-06' }), card('later hi', { due: '2026-04-01', importance: 3 }), card('meh', { importance: 2 }),
    card('gone', { due: '2026-03-01', archived: true })
  );
  done.cards.push(card('finished late', { due: '2026-02-01' }));
  assert.deepStrictEqual(dueSummary([b], t), { overdue: 1, dueToday: 2 });
  const titles = (list) => list.map((i) => i.card.title);
  const out = todayItems([b], t);
  assert.deepStrictEqual(titles(out.overdue), ['late']);
  assert.deepStrictEqual(titles(out.today), ['now hi', 'now']);
  assert.deepStrictEqual(titles(out.week), ['soon']);
  assert.deepStrictEqual(titles(out.important), ['later hi']);
});

test('sortCards by importance, due and title', () => {
  const col = { cards: [card('b', { importance: 1, due: '2026-05-01' }), card('a10', { importance: 3 }), card('a9', { due: '2026-01-01' }), card('C', { importance: 3, due: '2026-02-01' })] };
  sortCards(col, 'importance');
  assert.deepStrictEqual(col.cards.map((c) => c.title), ['C', 'a10', 'b', 'a9']);
  sortCards(col, 'due');
  assert.deepStrictEqual(col.cards.map((c) => c.title), ['a9', 'C', 'b', 'a10']);
  sortCards(col, 'title');
  assert.deepStrictEqual(col.cards.map((c) => c.title), ['a9', 'a10', 'b', 'C']);
});

test('wipState counts only open cards', () => {
  const col = { wipLimit: 2, cards: [card('a'), card('b', { archived: true })] };
  assert.strictEqual(wipState(col), '');
  col.cards.push(card('c'));
  assert.strictEqual(wipState(col), 'full');
  col.cards.push(card('d'));
  assert.strictEqual(wipState(col), 'over');
  assert.strictEqual(wipState({ wipLimit: 0, cards: col.cards }), '');
});

test('copyCard and templates do not share arrays', () => {
  const c = card('x', { labels: ['L'], importance: 2, checklist: [{ text: 'a', done: true }] });
  const copy = copyCard(c);
  copy.checklist[0].done = false;
  copy.labels.push('M');
  assert.notStrictEqual(copy.id, c.id);
  assert.deepStrictEqual([c.checklist[0].done, c.labels], [true, ['L']]);
  const t = templateFromCard(c, 'Tpl');
  const made = cardFromTemplate(t);
  assert.deepStrictEqual([made.title, made.importance, made.labels, made.checklist], ['x', 2, ['L'], [{ text: 'a', done: false }]]);
});

test('cloneBoard gives fresh ids and remaps labels', () => {
  const b = newBoard('t');
  b.columns[0].cards.push(card('x', { labels: [b.labels[1].id] }));
  const c = cloneBoard(b, 'Copy');
  assert.strictEqual(c.name, 'Copy');
  assert.notStrictEqual(c.id, b.id);
  assert.notStrictEqual(c.columns[0].cards[0].id, b.columns[0].cards[0].id);
  assert.strictEqual(c.columns[0].cards[0].labels[0], c.labels[1].id);
});

test('parseImport round-trips an export and rejects bad files', () => {
  const b = newBoard('Mine');
  b.columns[0].cards.push(card('x', { labels: [b.labels[0].id], due: '2026-03-01', importance: 9 }));
  const [imported] = parseImport(exportBoards([b]));
  assert.strictEqual(imported.name, 'Mine');
  assert.notStrictEqual(imported.id, b.id);
  const k = imported.columns[0].cards[0];
  assert.deepStrictEqual([k.title, k.due, k.importance, k.labels[0] === imported.labels[0].id], ['x', '2026-03-01', 4, true]);

  assert.throws(() => parseImport('not json'), /not valid JSON/);
  assert.throws(() => parseImport('{"hello":1}'), /does not contain/);
  // Hostile values are dropped or coerced.
  const [bad] = parseImport(JSON.stringify({ name: 7, labels: [{ id: 'l', color: 'red;}' }], columns: [
    { name: 'A', color: 'url(x)', cards: [{ title: 'ok', desc: 5, labels: ['nope', 'l'], due: 'tomorrow', checklist: 'x' }, { title: 3 }] },
  ] }));
  const bc = bad.columns[0];
  assert.deepStrictEqual([bad.name, bc.color, bc.cards.length, bc.cards[0].desc, bc.cards[0].due, bc.cards[0].checklist, bc.cards[0].labels.length],
    ['Imported board', '', 1, '', '', [], 1]);
  assert.match(bad.labels[0].color, /^#[0-9a-f]{6}$/i);
});

test('parseImport accepts old v0.2 data with color labels', () => {
  const [b] = parseImport(JSON.stringify({ boards: [{ id: 'b', name: 'Old', columns: [{ id: 'c', name: 'Done', cards: [{ id: 'k', title: 't', labels: ['#e5534b'] }] }] }] }));
  const k = b.columns[0].cards[0];
  assert.strictEqual(b.labels.find((l) => l.id === k.labels[0]).color, '#e5534b');
  assert.strictEqual(b.columns[0].done, true);
});

test('dueStatus', () => {
  assert.strictEqual(dueStatus('2026-03-01', '2026-03-02'), 'overdue');
  assert.strictEqual(dueStatus('2026-03-02', '2026-03-02'), 'today');
  assert.strictEqual(dueStatus('2026-03-04', '2026-03-02'), 'soon');
  assert.strictEqual(dueStatus('2026-03-05', '2026-03-02'), '');
  assert.strictEqual(dueStatus('2026-03-01', '2026-02-28'), 'soon'); // crosses month end
  assert.strictEqual(dueStatus('', '2026-03-02'), '');
});

test('matchesFilter combines text, labels, importance and due', () => {
  const today = '2026-03-02';
  const card = { ...newCard('Fix login bug'), desc: 'Safari only', labels: ['L1'], importance: 3, due: '2026-03-05' };
  const f = emptyFilter();
  assert.ok(matchesFilter(card, f, today));
  assert.strictEqual(filterCount(f), 0);

  assert.ok(matchesFilter(card, { ...f, text: 'safari' }, today)); // searches description, any case
  assert.ok(!matchesFilter(card, { ...f, text: 'logout' }, today));
  assert.ok(matchesFilter(card, { ...f, labels: ['L2', 'L1'] }, today));
  assert.ok(!matchesFilter(card, { ...f, labels: ['L2'] }, today));
  assert.ok(matchesFilter(card, { ...f, minImportance: 3 }, today));
  assert.ok(!matchesFilter(card, { ...f, minImportance: 4 }, today));
  assert.ok(matchesFilter(card, { ...f, due: 'week' }, today));
  assert.ok(!matchesFilter(card, { ...f, due: 'today' }, today));
  assert.ok(!matchesFilter(card, { ...f, due: 'none' }, today));
  assert.strictEqual(filterCount({ ...f, text: 'x', due: 'week' }), 2);
});

test('createHistory undo and redo', () => {
  const h = createHistory(2);
  h.record('a');
  h.record('b');
  h.record('c'); // 'a' drops off the limit
  assert.strictEqual(h.undo('d'), 'c');
  assert.strictEqual(h.undo('c'), 'b');
  assert.strictEqual(h.undo('b'), null);
  assert.strictEqual(h.redo('b'), 'c');
  h.record('x'); // new change clears redo
  assert.strictEqual(h.redo('x'), null);
});

test('dueSummary skips archived cards', () => {
  const b = newBoard('t');
  const mk = (due, archived = false) => ({ ...newCard('c'), due, archived });
  b.columns[0].cards.push(mk('2026-03-01'), mk('2026-03-02'), mk('2026-03-02', true), mk(''));
  assert.deepStrictEqual(dueSummary([b], '2026-03-02'), { overdue: 1, dueToday: 1 });
});

const names = (list) => list.map((x) => x.name ?? x.title);

test('moveCard across columns and within a column', () => {
  const b = newBoard('t');
  const [todo, doing] = b.columns;
  const [a, c, d] = ['a', 'c', 'd'].map(newCard);
  todo.cards.push(a, c, d);

  moveCard(b, a.id, todo.id, 3); // drop a at the end of its own column
  assert.deepStrictEqual(names(todo.cards), ['c', 'd', 'a']);

  moveCard(b, d.id, doing.id, 0);
  assert.deepStrictEqual(names(todo.cards), ['c', 'a']);
  assert.deepStrictEqual(names(doing.cards), ['d']);
});

test('isOverdue', () => {
  assert.strictEqual(isOverdue('2026-01-01', '2026-01-02'), true);
  assert.strictEqual(isOverdue('2026-01-02', '2026-01-02'), false);
  assert.strictEqual(isOverdue('', '2026-01-02'), false);
});

test('migrate turns old color labels into board label ids', () => {
  const old = {
    boards: [{ id: 'b', name: 'B', columns: [{ id: 'c', name: 'C', cards: [
      { id: 'x', title: 'x', labels: ['#e5534b', '#123456'], due: '', desc: '', checklist: [] },
    ] }] }],
  };
  const s = migrate(old);
  const board = s.boards[0];
  const card = board.columns[0].cards[0];
  const colorOf = (id) => board.labels.find((l) => l.id === id).color;
  assert.deepStrictEqual(card.labels.map(colorOf), ['#e5534b', '#123456']);
  assert.strictEqual(card.importance, 0);
  assert.strictEqual(board.columns[0].row, 0);
  assert.deepStrictEqual(migrate(s), s); // idempotent
});

test('moveColumn reorders, wraps into new rows, and drops empty rows', () => {
  const b = newBoard('t'); // To Do, Doing, Done in row 0
  const [todo, doing, done] = b.columns;

  moveColumn(b, todo.id, 0, 3); // to end of row 0
  assert.deepStrictEqual(rowsOf(b).map(names), [['Doing', 'Done', 'To Do']]);

  moveColumn(b, done.id, 1, 0); // new row below
  assert.deepStrictEqual(rowsOf(b).map(names), [['Doing', 'To Do'], ['Done']]);

  b.columns.push(newColumn('Extra', 1));
  moveColumn(b, doing.id, 1, 1); // between Done and Extra
  assert.deepStrictEqual(rowsOf(b).map(names), [['To Do'], ['Done', 'Doing', 'Extra']]);

  moveColumn(b, todo.id, 1, 0); // row 0 empties, row 1 becomes row 0
  assert.deepStrictEqual(rowsOf(b).map(names), [['To Do', 'Done', 'Doing', 'Extra']]);
  assert.ok(b.columns.every((c) => c.row === 0));
});

test('toggleLabelOnCards adds to all, then removes from all', () => {
  const cards = ['a', 'b'].map(newCard);
  cards[0].labels = ['L'];
  toggleLabelOnCards(cards, 'L');
  assert.deepStrictEqual(cards.map((c) => c.labels), [['L'], ['L']]);
  toggleLabelOnCards(cards, 'L');
  assert.deepStrictEqual(cards.map((c) => c.labels), [[], []]);
});

test('moveItem uses the drop slot before removal', () => {
  const list = ['a', 'b', 'c', 'd'];
  moveItem(list, 0, 3);
  assert.deepStrictEqual(list, ['b', 'c', 'a', 'd']);
  moveItem(list, 3, 0);
  assert.deepStrictEqual(list, ['d', 'b', 'c', 'a']);
});

test('nextStep is the first unchecked, non-empty checklist item', () => {
  assert.strictEqual(nextStep(card('a')), '');
  const c = card('a', { checklist: [{ text: 'one', done: true }, { text: ' ', done: false }, { text: 'two', done: false }] });
  assert.strictEqual(nextStep(c), 'two');
});

test('pickNext prefers overdue, then importance, skips offered cards, done lists and plan wins', () => {
  const t = '2026-12-10';
  const b = newBoard('b');
  const late = card('late', { due: '2026-12-01' });
  const big = card('big', { importance: 4 });
  const quick = card('quick', { size: '5m' });
  b.columns[0].cards.push(quick, big, late);
  b.columns[2].cards.push(card('finished', { due: '2026-11-01', importance: 4 }));
  assert.strictEqual(pickNext([b], t).card, late);
  assert.strictEqual(pickNext([b], t, [late.id]).card, big);
  assert.strictEqual(pickNext([b], t, [], [quick.id]).card, quick);
  assert.strictEqual(pickNext([b], t, [late.id, big.id, quick.id]), null);
});

test('stampDone marks cards entering done lists and clears ones that leave', () => {
  const t = '2026-12-10';
  const b = newBoard('b');
  const c = card('c');
  b.columns[2].cards.push(c);
  assert.strictEqual(stampDone([b], t), 1);
  assert.strictEqual(c.doneAt, t);
  assert.strictEqual(stampDone([b], t), 0);
  assert.strictEqual(doneToday([b], t), 1);
  moveCard(b, c.id, b.columns[0].id, 0);
  stampDone([b], t);
  assert.strictEqual(c.doneAt, '');
  assert.strictEqual(doneToday([b], t), 0);
});

test("today's plan holds 3 cards, toggles, and expires the next day", () => {
  const t = '2026-12-10';
  const b = newBoard('b');
  const cs = ['a', 'b', 'c', 'd'].map((x) => card(x));
  b.columns[0].cards.push(...cs);
  const settings = { plan: { date: '', ids: [] } };
  for (const c of cs.slice(0, 3)) assert.ok(togglePlan(settings, t, b.id, c.id));
  assert.strictEqual(togglePlan(settings, t, b.id, cs[3].id), false);
  assert.deepStrictEqual(planItems([b], settings.plan, t).map((i) => i.card.title), ['a', 'b', 'c']);
  togglePlan(settings, t, b.id, cs[1].id);
  assert.deepStrictEqual(planItems([b], settings.plan, t).map((i) => i.card.title), ['a', 'c']);
  assert.deepStrictEqual(planItems([b], settings.plan, '2026-12-11'), []);
});

test('Doing gets a limit of 3 once, sizes filter, imports keep their limits', () => {
  const b = newBoard('b');
  b.columns[1].wipLimit = 0;
  const state = migrate({ boards: [b], settings: { theme: 'dark' } });
  assert.strictEqual(b.columns[1].wipLimit, 3);
  b.columns[1].wipLimit = 0;
  migrate(state);
  assert.strictEqual(b.columns[1].wipLimit, 0, 'only applied once');
  const f = { ...emptyFilter(), size: '5m' };
  assert.strictEqual(filterCount(f), 1);
  assert.ok(matchesFilter(card('x', { size: '5m' }), f, '2026-12-10'));
  assert.ok(!matchesFilter(card('x'), f, '2026-12-10'));
  const [imported] = parseImport(exportBoards([b]));
  assert.strictEqual(imported.columns[1].wipLimit, 0);
  assert.strictEqual(parseImport(JSON.stringify({ boards: [{ columns: [{ name: 'L', cards: [{ title: 't', size: 'huge', timeSpent: -5 }] }] }] }))[0].columns[0].cards[0].size, '');
});

test('cards already in done lists before v0.6 do not count as done today', () => {
  const t = '2026-12-10';
  const b = newBoard('b');
  const old = card('old');
  delete old.doneAt;
  b.columns[2].cards.push(old);
  migrate({ boards: [b] });
  assert.strictEqual(stampDone([b], t), 0);
  assert.strictEqual(doneToday([b], t), 0);
  const [imp] = parseImport(JSON.stringify({ boards: [{ columns: [{ name: 'Done', cards: [{ title: 'x' }] }] }] }));
  assert.strictEqual(doneToday([imp], t), 0);
});

/* ---------- Sync ---------- */

const clone = (x) => JSON.parse(JSON.stringify(x));
// One shared starting point, then two devices edit their own copies offline.
function twoDevices() {
  const b = newBoard('Shared');
  b.columns[0].cards.push(card('Alpha'), card('Beta'), card('Gamma'));
  const base = { boards: [b], tombs: {} };
  stampChanges([], base.boards, 1, base.tombs);
  return [clone(base), clone(base)];
}
const edit = (dev, now, fn) => { const prev = clone(dev.boards); fn(dev.boards[0]); stampChanges(prev, dev.boards, now, dev.tombs); };
const titles = (s) => s.boards[0].columns.map((c) => c.cards.map((k) => k.title));

test('sync: edits to different cards on two devices both survive', () => {
  const [pc, pad] = twoDevices();
  edit(pc, 10, (b) => { b.columns[0].cards[0].title = 'Alpha (pc)'; });
  edit(pad, 20, (b) => { b.columns[0].cards[2].title = 'Gamma (ipad)'; });
  const m = mergeSync(pc, pad);
  assert.deepStrictEqual(titles(m)[0], ['Alpha (pc)', 'Beta', 'Gamma (ipad)']);
  assert.deepStrictEqual(titles(mergeSync(pad, pc)), titles(m), 'order of merging does not matter');
});

test('sync: moving a card does not undo an older edit to it from another device', () => {
  const [pc, pad] = twoDevices();
  edit(pad, 10, (b) => { b.columns[0].cards[1].title = 'Beta renamed'; });
  edit(pc, 20, (b) => { moveCard(b, b.columns[0].cards[1].id, b.columns[1].id, 0); });
  const m = mergeSync(pc, pad);
  assert.deepStrictEqual(titles(m), [['Alpha', 'Gamma'], ['Beta renamed'], []]);
});

test('sync: same card edited on both, the newer edit wins', () => {
  const [pc, pad] = twoDevices();
  edit(pc, 10, (b) => { b.columns[0].cards[0].title = 'old'; });
  edit(pad, 20, (b) => { b.columns[0].cards[0].title = 'new'; });
  assert.strictEqual(titles(mergeSync(pc, pad))[0][0], 'new');
});

test('sync: deletes spread, and a card added to a list deleted elsewhere is kept', () => {
  const [pc, pad] = twoDevices();
  edit(pc, 10, (b) => { b.columns[0].cards.splice(1, 1); }); // delete Beta
  edit(pc, 11, (b) => { b.columns.splice(1, 1); }); // delete Doing
  edit(pad, 20, (b) => { b.columns[1].cards.push(card('Added on iPad')); });
  const m = mergeSync(pc, pad);
  assert.deepStrictEqual(m.boards[0].columns.map((c) => c.name), ['To Do', 'Done']);
  assert.deepStrictEqual(titles(m)[0], ['Alpha', 'Gamma', 'Added on iPad']);
});

test('sync: new items from both devices are combined, and nothing changes on a re-merge', () => {
  const [pc, pad] = twoDevices();
  edit(pc, 10, (b) => { b.columns[2].cards.push(card('From PC')); });
  edit(pad, 12, (b) => { b.columns[2].cards.push(card('From iPad')); b.labels[0].name = 'Urgent'; });
  pad.boards.push(newBoard('iPad board'));
  stampChanges(clone(pad.boards.slice(0, 1)), pad.boards, 13, pad.tombs);
  const m = mergeSync(pc, pad);
  assert.deepStrictEqual(titles(m)[2].sort(), ['From PC', 'From iPad'].sort());
  assert.strictEqual(m.boards[0].labels[0].name, 'Urgent');
  assert.deepStrictEqual(m.boards.map((b) => b.name), ['Shared', 'iPad board']);
  assert.deepStrictEqual(mergeSync(m, m), m);
  assert.deepStrictEqual(mergeSync(m, pc).boards, m.boards);
});

test('sync: undoing a delete brings the item back everywhere', () => {
  const [pc, pad] = twoDevices();
  const before = clone(pc.boards);
  edit(pc, 10, (b) => { b.columns[0].cards.splice(0, 1); });
  // Undo restores the old copy; stamping it again marks Alpha as changed now, after its tombstone.
  const prev = clone(pc.boards);
  pc.boards = clone(before);
  stampChanges(prev, pc.boards, 15, pc.tombs);
  assert.deepStrictEqual(titles(mergeSync(pc, pad))[0], ['Alpha', 'Beta', 'Gamma']);
});

test('sync: newer Today plan wins; old tombstones are pruned', () => {
  const a = { boards: [], tombs: { x: 1, y: 100 * 86400000 }, plan: { date: 'd', ids: [], mt: 5 } };
  const b = { boards: [], tombs: {}, plan: { date: 'd', ids: [{ boardId: 'b', cardId: 'c' }], mt: 9 } };
  assert.strictEqual(mergeSync(a, b).plan.ids.length, 1);
  assert.deepStrictEqual(Object.keys(pruneTombs({ ...a.tombs }, 120 * 86400000)), ['y']);
});

test('a sorted list stays sorted and ticked cards sink', () => {
  const s = require('./store.js');
  const col = s.newColumn('To Do');
  const [a, b, c] = ['B task', 'A task', 'C task'].map((t) => s.newCard(t));
  col.cards.push(a, b, c);
  col.sortBy = 'title';
  const boards = [{ columns: [col] }];
  assert.equal(s.applySorts(boards), true);
  assert.deepEqual(col.cards.map((x) => x.title), ['A task', 'B task', 'C task']);
  col.cards.unshift(s.newCard('0 new'));
  b.done = true;
  s.applySorts(boards);
  assert.deepEqual(col.cards.map((x) => x.title), ['0 new', 'B task', 'C task', 'A task']);
  assert.equal(s.applySorts(boards), false);
});

test('a ticked card counts as done without a done list', () => {
  const s = require('./store.js');
  const b = s.newBoard('B');
  b.columns = b.columns.filter((c) => !c.done);
  const card = s.newCard('x');
  b.columns[0].cards.push(card);
  assert.equal(s.isDone(b.columns[0], card), false);
  card.done = true;
  assert.equal(s.stampDone([b], '2026-12-10'), 1);
  assert.equal(s.doneToday([b], '2026-12-10'), 1);
  assert.equal(s.pickNext([b], '2026-12-10'), null);
});

test('merging gives the same result on both devices when edit times tie', () => {
  const s = require('./store.js');
  const b = s.newBoard('B');
  b.columns[0].cards.push(s.newCard('x'));
  const copy = () => ({ boards: JSON.parse(JSON.stringify([b])), tombs: {}, plan: { mt: 5, date: 'd', items: [] } });
  const pc = copy();
  const ipad = copy();
  delete pc.boards[0].columns[0].cards[0].done; // older version: same edit time, one field fewer
  pc.boards[0].columns[0].cards[0].pt = 1;
  ipad.boards[0].columns[0].cards[0].pt = 1;
  ipad.plan.items = ['other'];
  const one = s.mergeSync(pc, ipad);
  const two = s.mergeSync(ipad, pc);
  assert.equal(JSON.stringify(one), JSON.stringify(two));
});

test('notifications: morning summary, due times and the Today plan nudge', () => {
  const s = require('./store.js');
  const b = s.newBoard('Home');
  const [todo] = b.columns;
  const a = s.newCard('Call the dentist');
  a.due = '2026-12-10';
  a.dueTime = '14:00';
  const late = s.newCard('Old task');
  late.due = '2026-12-01';
  todo.cards.push(a, late);
  const plan = { date: '2026-12-10', ids: [{ boardId: b.id, cardId: a.id }] };
  const prefs = s.defaultNotify();
  const keys = (time) => s.notificationsDue([b], plan, prefs, '2026-12-10', time).map((n) => n.key);
  assert.deepEqual(keys('07:00'), []);
  assert.deepEqual(keys('09:00'), ['morning:2026-12-10']);
  assert.deepEqual(keys('14:05'), ['morning:2026-12-10', `due:${a.id}:2026-12-10T14:00`]);
  assert.equal(keys('15:30').length, 3);
  a.done = true;
  assert.deepEqual(keys('15:30'), ['morning:2026-12-10']);
  assert.match(s.notificationsDue([b], plan, prefs, '2026-12-10', '09:00')[0].body, /1 card from earlier still open/);
});

test('notes sync between devices and survive export and import with their card links', () => {
  const s = require('./store.js');
  const b = s.newBoard('Biology');
  const base = { boards: [b], tombs: {} };
  const ipad = JSON.parse(JSON.stringify(base));
  const pc = JSON.parse(JSON.stringify(base));
  const note = s.newNote('Lecture 3: cells', '2026-12-10');
  note.body = '- read chapter 4';
  note.sketches.push({ id: 'd1', h: 400, strokes: [{ c: '#000000', w: 3, p: [1, 2, 3, 4] }] });
  const before = JSON.parse(JSON.stringify(ipad.boards));
  ipad.boards[0].notes.push(note);
  s.stampChanges(before, ipad.boards, 100, ipad.tombs);
  const merged = s.mergeSync(pc, ipad);
  assert.equal(merged.boards[0].notes[0].body, '- read chapter 4');

  const card = s.newCard('Read chapter 4');
  card.noteId = note.id;
  ipad.boards[0].columns[0].cards.push(card);
  const imported = s.parseImport(JSON.stringify({ boards: ipad.boards }));
  const ib = imported[0] || imported.boards?.[0];
  assert.equal(ib.notes.length, 1);
  assert.notEqual(ib.notes[0].id, note.id);
  assert.equal(ib.columns[0].cards[0].noteId, ib.notes[0].id);
  assert.equal(ib.notes[0].sketches[0].strokes[0].p.length, 4);
});

test('attached lecture files keep their readable text through import, and bad data is dropped', () => {
  const s = require('./store.js');
  const b = s.newBoard('Biology');
  const note = s.newNote('Lecture 3', '2026-12-10');
  note.files.push(
    { id: 'f1', name: 'lecture3.pptx', kind: 'pptx', size: 1000, added: '2026-12-10',
      doc: { slides: [{ title: 'Membranes', blocks: [{ k: 'li', l: 1, r: [['Lipid', 1]] }, { k: 'evil', html: '<script>' }, { k: 'img', src: 'ppt/media/image1.png' }], notes: 'Exam' }] } },
    { id: 'f2', name: 'x.exe', kind: 'exe', doc: {} });
  b.notes.push(note);
  const [ib] = s.parseImport(JSON.stringify({ boards: [b] })).boards || s.parseImport(JSON.stringify({ boards: [b] }));
  const f = ib.notes[0].files;
  assert.equal(f.length, 1);
  assert.deepEqual(f[0].doc.slides[0].blocks, [{ k: 'li', l: 1, r: [['Lipid', 1]] }, { k: 'img', src: 'ppt/media/image1.png' }]);
  assert.equal(f[0].id, 'f1'); // the id finds the original file and pictures on the device that added them
});

test('Harvard references and citations for each kind of source', () => {
  const s = require('./store.js');
  const src = (type, f) => ({ ...s.newSource(type), ...f });
  const art = src('article', { authors: ['Kucsko, G.', 'Maurer, Peter Christian'], year: '2013', title: 'Thermometry', container: 'Nature', volume: '500', issue: '7460', pages: '54-58', doi: '10.1038/nature12373' });
  const book = src('book', { authors: ['Dostoyevsky, Fyodor'], year: '2003', title: 'Crime and punishment', publisher: 'Penguin', place: 'London', edition: '2' });
  const web = src('web', { authors: ['Epic Games'], year: '2024', title: 'Blueprints', url: 'https://dev.epicgames.com/x', accessed: '2026-12-10' });
  const many = src('chapter', { authors: ['Smith, Jo', 'Jones, A', 'Lee, B', 'Wu, C', 'Ng, D'], year: '2020', title: 'A chapter', container: 'Big Book', publisher: 'OUP', place: 'Oxford', pages: '1-20' });
  assert.equal(s.refPlain(s.harvardRef(art)), "Kucsko, G. and Maurer, P.C. (2013) 'Thermometry', Nature, 500(7460), pp. 54–58. Available at: https://doi.org/10.1038/nature12373.");
  assert.deepEqual(s.harvardRef(art)[3], ['Nature', true]); // journal name in italics
  assert.equal(s.refPlain(s.harvardRef(book)), 'Dostoyevsky, F. (2003) Crime and punishment. 2nd edn. London: Penguin.');
  assert.equal(s.refPlain(s.harvardRef(web)), 'Epic Games (2024) Blueprints. Available at: https://dev.epicgames.com/x (Accessed: 10 December 2026).');
  assert.equal(s.refPlain(s.harvardRef(many)), "Smith, J. et al. (2020) 'A chapter', in Big Book. Oxford: OUP, pp. 1–20.");
  assert.equal(s.harvardCite(art), '(Kucsko and Maurer, 2013)');
  assert.equal(s.harvardCite(many, undefined, '4'), '(Smith et al., 2020, p. 4)');
  assert.equal(s.harvardCite(src('web', { title: 'Untitled page' })), '(Untitled page, no date)');
  // same author and year: 2003a and 2003b, by title; the list runs A to Z
  const book2 = { ...book, id: 'b2', title: 'Brothers Karamazov' };
  const years = s.yearLabels([book, book2]);
  assert.deepEqual([years.get(book2.id), years.get(book.id)], ['2003a', '2003b']);
  assert.deepEqual(s.referenceList([web, art, book]).map((r) => r.id), [book.id, web.id, art.id]);
});

test('sources sync, survive import with their note and card links, and copies get new ids', () => {
  const s = require('./store.js');
  const b = s.newBoard('Essay');
  const src = { ...s.newSource('book'), title: 'Book', authors: ['A, B'], quotes: [{ id: 'q', text: 'Quote', page: '4' }], tags: ['essay'] };
  b.sources.push(src);
  const note = s.newNote('Lecture', '2026-12-10');
  note.sources.push(src.id);
  b.notes.push(note);
  b.columns[0].cards.push({ ...newCard('Write essay'), sources: [src.id, 'missing'] });
  // another device edits the source while this one adds a quote: both keep the newest copy
  const a = { boards: [b], tombs: {} };
  const other = JSON.parse(JSON.stringify(a));
  stampChanges([], a.boards, 1, a.tombs);
  stampChanges([], other.boards, 1, other.tombs);
  const before = JSON.parse(JSON.stringify(other.boards));
  other.boards[0].sources[0].status = 'read';
  stampChanges(before, other.boards, 2, other.tombs);
  assert.equal(mergeSync(a, other).boards[0].sources[0].status, 'read');

  const [ib] = parseImport(JSON.stringify({ boards: [b] }));
  assert.equal(ib.sources.length, 1);
  assert.notEqual(ib.sources[0].id, src.id);
  assert.deepEqual(ib.notes[0].sources, [ib.sources[0].id]);
  assert.deepEqual(ib.columns[0].cards[0].sources, [ib.sources[0].id]); // the link to a missing source is dropped
  assert.equal(ib.sources[0].quotes[0].page, '4');

  const copy = cloneBoard(ib, 'Copy');
  assert.notEqual(copy.sources[0].id, ib.sources[0].id);
  assert.deepEqual(copy.notes[0].sources, [copy.sources[0].id]);
  assert.equal(copy.columns[0].cards[0].noteId, '');
});
