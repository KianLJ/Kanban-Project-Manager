/* Right-click menus for cards and boards, and the quick due date picker. Loaded after app.js. */
/* global state, board, selected, selectedCards, findCard, moveCard, IMPORTANCE, impGlyph, el, icon, plural,
   openPopover, closePopover, commit, render, toast, undoAction, openCard, toggleSelect, duplicateCard,
   saveAsTemplate, archiveCards, labelPickerFor, toggleLabelOnCards, switchBoard, confirmDialog, newBoard,
   cloneBoard, exportBoards, addDays, today, view, $, SIZES, openFocus, planCardIds, toggleTodayPlan */

const menuItem = (text, onclick, cls = '') =>
  el('button', { type: 'button', className: 'menu-item ' + cls, textContent: text, onclick });
const menuSep = () => el('div', { className: 'menu-sep' });
const menuHeading = (text) => el('div', { className: 'menu-heading', textContent: text });

// Today / Tomorrow / Next week / pick a date / clear. onPick gets 'YYYY-MM-DD' or ''.
function dueQuickPicker(onPick) {
  const t = today();
  const input = el('input', { type: 'date', ariaLabel: 'Pick a date', onchange: (e) => e.target.value && onPick(e.target.value) });
  return el('div', { className: 'due-picker' },
    menuHeading('Due date'),
    menuItem('Today', () => onPick(t)),
    menuItem('Tomorrow', () => onPick(addDays(t, 1))),
    menuItem('Next week', () => onPick(addDays(t, 7))),
    el('label', { className: 'menu-field' }, 'On', input),
    menuSep(),
    menuItem('Remove due date', () => onPick(''))
  );
}

// Right-click on a card. If the card is part of a multi-selection, actions apply to every selected card.
function openCardMenu(point, cardId, boardId) {
  const b = state.boards.find((x) => x.id === boardId);
  const found = b && findCard(b, cardId);
  if (!found) return;
  const { card } = found;
  const many = selected.has(cardId) && selected.size > 1;
  const targets = () => (many ? selectedCards() : [card]);
  const done = (message) => { closePopover(); commit(); render(); if (message) toast(message, { action: undoAction }); };
  const who = many ? plural(selected.size, 'card') : `“${card.title}”`;

  const importance = el('div', { className: 'menu-row imp-row', role: 'group', ariaLabel: 'Importance' },
    ...IMPORTANCE.map((name, i) => el('button', {
      type: 'button',
      className: 'menu-item imp-pick',
      title: name,
      ariaLabel: `Importance: ${name}`,
      ariaPressed: String(!many && card.importance === i),
      onclick: () => { for (const c of targets()) c.importance = i; done(); },
    }, el('span', { className: `imp imp-${i}` }, impGlyph(i)))));

  const sizes = el('div', { className: 'menu-row', role: 'group', ariaLabel: 'Size' },
    ...[['', 'No size'], ...Object.entries(SIZES)].map(([v, name]) => el('button', {
      type: 'button',
      className: 'menu-item',
      textContent: name,
      ariaPressed: String(!many && card.size === v),
      onclick: () => { for (const c of targets()) c.size = v; done(); },
    })));
  const inPlan = planCardIds().includes(card.id);

  openPopover(point, el('div', { className: 'card-menu' },
    menuHeading(many ? `${selected.size} selected cards` : card.title),
    !many && menuItem('Open', () => openCard(card.id, b.id)),
    !many && menuItem('Focus on this card', () => { closePopover(); openFocus(b.id, card.id); }),
    !many && menuItem(inPlan ? 'Remove from Today’s 3' : 'Add to Today’s 3', () => { closePopover(); toggleTodayPlan(b.id, card.id); }),
    importance,
    sizes,
    menuItem('Labels…', () => openPopover(point, labelPickerFor(targets, (id) => {
      toggleLabelOnCards(targets(), id);
      commit();
      render();
    }, b), 'filter-pop')),
    menuItem('Due date…', () => openPopover(point, dueQuickPicker((due) => {
      for (const c of targets()) c.due = due;
      done(due ? '' : `Removed due date from ${who}`);
    }))),
    menuItem('Move to…', () => openPopover(point, el('div', {},
      menuHeading('Move to list'),
      ...b.columns.map((col) => menuItem(col.name, () => {
        for (const c of targets()) moveCard(b, c.id, col.id, col.cards.length);
        done(`Moved ${who} to “${col.name}”`);
      }))))),
    menuSep(),
    view === 'board' && menuItem(selected.has(cardId) ? 'Deselect' : 'Select', () => { closePopover(); toggleSelect(cardId); }),
    !many && menuItem('Duplicate', () => { closePopover(); duplicateCard(b, card.id); toast(`Duplicated “${card.title}”`, { action: undoAction }); }),
    !many && menuItem('Save as template', () => { closePopover(); saveAsTemplate(b, card); }),
    menuSep(),
    menuItem(many ? `Archive ${plural(selected.size, 'card')}` : 'Archive', () => { closePopover(); archiveCards(targets()); }, 'danger')
  ));
}

// Writes boards to a JSON file the user picks. Returns true when saved.
async function exportToFile(boards, name) {
  const safe = name.replace(/[\\/:*?"<>|]+/g, '').trim() || 'kanban';
  try {
    const saved = await window.storage.exportFile(exportBoards(boards), `${safe}.json`);
    if (saved) toast(`Exported to ${saved}`);
    return Boolean(saved);
  } catch (err) {
    toast(`Export failed: ${err.message}`, { error: true });
    return false;
  }
}

async function deleteBoard(b) {
  const cards = b.columns.flatMap((c) => c.cards).length;
  if (!(await confirmDialog({
    title: `Delete “${b.name}”?`,
    body: `All ${plural(b.columns.length, 'list')} and ${plural(cards, 'card')} on it will be deleted. You can undo this with Ctrl+Z.`,
    confirmText: 'Delete board',
  }))) return;
  state.boards = state.boards.filter((x) => x !== b);
  if (!state.boards.length) state.boards.push(newBoard('My board'));
  if (state.activeId === b.id) switchBoard(state.boards[0].id);
  else { commit(); render(); }
  toast(`Deleted board “${b.name}”`, { action: undoAction });
}

// The board "..." button and right-click on a board in the sidebar.
function openBoardMenu(anchor, boardId) {
  const b = state.boards.find((x) => x.id === boardId);
  if (!b) return;
  openPopover(anchor, el('div', {},
    menuItem('Rename', () => {
      closePopover();
      if (state.activeId !== b.id || view !== 'board') switchBoard(b.id);
      $('board-name').select();
    }),
    menuItem('Board settings', () => { closePopover(); switchBoard(b.id, 'settings'); }),
    menuItem('Duplicate board', () => {
      closePopover();
      const copy = cloneBoard(b, `${b.name} (copy)`);
      state.boards.splice(state.boards.indexOf(b) + 1, 0, copy);
      switchBoard(copy.id);
      toast(`Created “${copy.name}”`, { action: undoAction });
    }),
    menuItem('Export board…', () => { closePopover(); exportToFile([b], b.name); }),
    menuSep(),
    menuItem('Delete board', () => { closePopover(); deleteBoard(b); }, 'danger')
  ));
}
