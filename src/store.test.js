const test = require('node:test');
const assert = require('node:assert');
const { newBoard, newCard, moveCard, isOverdue } = require('./store.js');

test('moveCard across columns and within a column', () => {
  const b = newBoard('t');
  const [todo, doing] = b.columns;
  const [a, c, d] = ['a', 'c', 'd'].map(newCard);
  todo.cards.push(a, c, d);

  moveCard(b, a.id, todo.id, 3); // drop a at the end of its own column
  assert.deepStrictEqual(todo.cards.map((x) => x.title), ['c', 'd', 'a']);

  moveCard(b, d.id, doing.id, 0);
  assert.deepStrictEqual(todo.cards.map((x) => x.title), ['c', 'a']);
  assert.deepStrictEqual(doing.cards.map((x) => x.title), ['d']);
});

test('isOverdue', () => {
  assert.strictEqual(isOverdue('2026-01-01', '2026-01-02'), true);
  assert.strictEqual(isOverdue('2026-01-02', '2026-01-02'), false);
  assert.strictEqual(isOverdue('', '2026-01-02'), false);
});
