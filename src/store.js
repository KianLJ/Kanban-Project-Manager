// Pure data functions. Loaded by the page as a script and by Node tests via require.
const uid = () => Math.random().toString(36).slice(2, 10);

const LABEL_COLORS = ['#e5534b', '#d4a72c', '#57ab5a', '#4d9de0', '#986ee2', '#e275ad'];

function newBoard(name) {
  return {
    id: uid(),
    name,
    columns: ['To Do', 'Doing', 'Done'].map((n) => ({ id: uid(), name: n, cards: [] })),
  };
}

function newCard(title) {
  return { id: uid(), title, desc: '', labels: [], due: '', checklist: [] };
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

// today is 'YYYY-MM-DD'; string compare works for ISO dates.
const isOverdue = (due, today) => Boolean(due) && due < today;

if (typeof module !== 'undefined') {
  module.exports = { newBoard, newCard, findCard, moveCard, isOverdue, LABEL_COLORS };
}
