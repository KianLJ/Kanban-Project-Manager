const test = require('node:test');
const assert = require('node:assert');
const {
  newBoard, newCard, newColumn, moveCard, isOverdue, migrate, rowsOf, moveColumn, toggleLabelOnCards, moveItem,
} = require('./store.js');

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
