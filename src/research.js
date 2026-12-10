/* Research: the sources for a board (articles, books, web pages) with quotes, notes, status and tags,
   formatted as Harvard references. Sources can be cited in notes and attached to cards.
   Look-up fills a source from a DOI (Crossref), an ISBN (Open Library) or a web link. Loaded after notes.js. */
/* global state, board, $, el, icon, toast, render, commit, today, plural, confirmDialog, undoAction, formatDue, keepFocus,
   closePopover, openPopover, findCard, openCard, openNote, findNote, currentCard, cardBoard,
   SOURCE_TYPES, SOURCE_STATUS, newSource, harvardCite, harvardRef, referenceList, refPlain, yearLabels, view: writable */

let openSourceId = null;
let sourceQuery = '';
let sourceStatus = ''; // '' shows all
let sourceTag = '';
let showRefList = false;

const boardSources = (b = board()) => (b.sources ||= []);
const currentSource = () => boardSources().find((s) => s.id === openSourceId) || null;
// Citation for a source in the context of its board, so 2023a/2023b match the reference list
const citeOf = (b, s, page = '') => harvardCite(s, yearLabels(boardSources(b)).get(s.id), page);
const sourceLabel = (s) => s.title.trim() || 'Untitled source';

function findSource(id) {
  for (const b of state.boards) {
    const source = (b.sources || []).find((s) => s.id === id);
    if (source) return { board: b, source };
  }
  return null;
}

function openSource(boardId, id) {
  state.activeId = boardId;
  openSourceId = id;
  showRefList = false;
  view = 'research';
  render();
}

function sourceUses(b, id) {
  return {
    notes: (b.notes || []).filter((n) => (n.sources || []).includes(id)),
    cards: b.columns.flatMap((col) => col.cards.filter((c) => !c.archived && (c.sources || []).includes(id)).map((card) => ({ col, card }))),
  };
}

// A reference as text with its italic parts
const refNode = (parts, cls = 'ref') => el('span', { className: cls }, ...parts.map(([t, i]) => (i ? el('i', { textContent: t }) : t)));
const escapeHtml = (t) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// Copies with italics kept when pasted into Word or Google Docs; plain text everywhere else
async function copyRefs(list, message) {
  const plain = list.map(refPlain).join('\n');
  const html = list.map((parts) => `<p>${parts.map(([t, i]) => (i ? `<i>${escapeHtml(t)}</i>` : escapeHtml(t))).join('')}</p>`).join('');
  try {
    if (window.ClipboardItem) {
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': new Blob([plain], { type: 'text/plain' }), 'text/html': new Blob([html], { type: 'text/html' }) })]);
    } else await navigator.clipboard.writeText(plain);
    toast(message);
  } catch {
    toast('Could not copy. Select the text and copy it instead.', { error: true });
  }
}

async function copyText(text, message) {
  try { await navigator.clipboard.writeText(text); toast(message); } catch { toast('Could not copy.', { error: true }); }
}

/* ---------- Look-up: DOI, ISBN or web link ---------- */

const stripTags = (t) => (t || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
// "Jane Smith" -> "Smith, Jane"; names with a comma, or long names (organisations), stay as they are
const personName = (n) => {
  const t = n.trim();
  if (t.includes(',') || t.split(/\s+/).length > 4) return t;
  const words = t.split(/\s+/);
  return words.length < 2 ? t : `${words[words.length - 1]}, ${words.slice(0, -1).join(' ')}`;
};
const findDoi = (t) => t.match(/\b(10\.\d{4,9}\/[^\s"<>]+)/)?.[1].replace(/[.,;)\]]+$/, '') || '';

async function getJson(url) {
  let res;
  try { res = await fetch(url); } catch { throw new Error('Could not reach the look-up service. Are you online?'); }
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('The look-up service did not answer. Try again in a minute.');
  return res.json();
}

const CROSSREF_TYPES = {
  'journal-article': 'article', 'proceedings-article': 'article', book: 'book', monograph: 'book', 'edited-book': 'book', 'reference-book': 'book',
  'book-chapter': 'chapter', 'book-section': 'chapter', 'book-part': 'chapter', 'reference-entry': 'chapter', report: 'report', 'report-component': 'report',
};

async function fromDoi(doi) {
  const data = await getJson(`https://api.crossref.org/works/${encodeURIComponent(doi)}`);
  if (!data?.message) throw new Error(`No record found for the DOI ${doi}.`);
  const m = data.message;
  const date = (m.issued || m['published-print'] || m['published-online'] || m.published)?.['date-parts']?.[0]?.[0];
  return {
    type: CROSSREF_TYPES[m.type] || 'other',
    authors: (m.author || m.editor || []).map((a) => (a.family ? `${a.family}, ${a.given || ''}`.replace(/, $/, '') : a.name || '')).filter(Boolean),
    year: date ? String(date) : '',
    title: stripTags([m.title?.[0], m.subtitle?.[0]].filter(Boolean).join(': ')),
    container: stripTags(m['container-title']?.[0]),
    publisher: m.type === 'journal-article' ? '' : stripTags(m.publisher),
    place: m['publisher-location'] || '',
    volume: m.volume || '', issue: m.issue || '', pages: m.page || '',
    edition: m['edition-number'] || '', isbn: m.ISBN?.[0] || '', doi: m.DOI || doi,
  };
}

async function fromIsbn(isbn) {
  const data = await getJson(`https://openlibrary.org/api/books?bibkeys=ISBN:${isbn}&format=json&jscmd=data`);
  const b = data?.[`ISBN:${isbn}`];
  if (!b) throw new Error(`No book found for the ISBN ${isbn}. Fill it in by hand.`);
  return {
    type: 'book',
    authors: (b.authors || []).map((a) => personName(a.name || '')).filter(Boolean),
    year: b.publish_date?.match(/\d{4}/)?.[0] || '',
    title: [b.title, b.subtitle].filter(Boolean).join(': '),
    publisher: b.publishers?.[0]?.name || '', place: b.publish_places?.[0]?.name || '', isbn,
  };
}

async function fromPage(url) {
  const base = { type: 'web', url, accessed: today() };
  let html;
  try {
    // The desktop app reads the page itself; a browser may only read sites that allow it
    html = window.storage.fetchPage ? await window.storage.fetchPage(url) : await (await fetch(url)).text();
  } catch {
    return { ...base, partial: true };
  }
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const meta = (n) => [...doc.querySelectorAll('meta')].filter((m) => [m.name, m.getAttribute('property')].some((x) => x?.toLowerCase() === n)).map((m) => (m.content || '').trim()).filter(Boolean);
  const doi = findDoi(meta('citation_doi')[0] || meta('dc.identifier').join(' ') || '');
  if (doi) { try { return { ...(await fromDoi(doi)), url }; } catch { /* fall back to the page */ } }
  const journal = meta('citation_journal_title')[0];
  const authors = (meta('citation_author').length ? meta('citation_author') : meta('author').filter((a) => !/^https?:/.test(a))).map(personName);
  const site = meta('og:site_name')[0] || new URL(url).hostname.replace(/^www\./, '');
  // Page titles often end "| Site name"; with no author, Harvard names the organisation behind the site
  const title = stripTags(meta('citation_title')[0] || (meta('og:title')[0] || doc.title).split(/\s+[|–—]\s+/)[0]);
  const date = meta('citation_publication_date')[0] || meta('citation_date')[0] || meta('article:published_time')[0] || meta('dc.date')[0] || meta('date')[0] || '';
  return {
    ...base,
    type: journal ? 'article' : 'web',
    authors: authors.length ? [...new Set(authors)] : journal ? [] : [site],
    year: date.match(/\d{4}/)?.[0] || '',
    title,
    container: journal || (authors.length ? site : ''),
    volume: meta('citation_volume')[0] || '', issue: meta('citation_issue')[0] || '',
    pages: [meta('citation_firstpage')[0], meta('citation_lastpage')[0]].filter(Boolean).join('-'),
  };
}

// Text the user pasted -> fields for a new source
async function lookupSource(text) {
  const t = text.trim();
  const doi = findDoi(t);
  if (doi) return fromDoi(doi);
  const isbn = t.replace(/^isbn[:\s]*/i, '').replace(/[\s-]/g, '');
  if (/^(97[89])?\d{9}[\dX]$/i.test(isbn)) return fromIsbn(isbn.toUpperCase());
  if (/^https?:\/\/\S+$/i.test(t)) return fromPage(t);
  if (/^[\w.-]+\.[a-z]{2,}(\/\S*)?$/i.test(t)) return fromPage('https://' + t);
  throw new Error('Paste a DOI (10.xxxx/…), an ISBN or a web link.');
}

function addSource(fields = {}) {
  const b = board();
  const s = { ...newSource(fields.type || 'article'), ...fields, added: today() };
  delete s.partial;
  b.sources.push(s);
  openSourceId = s.id;
  showRefList = false;
  sourceQuery = '';
  commit();
  render();
  return s;
}

async function lookUpAndAdd(input, button) {
  const text = input.value.trim();
  if (!text) { input.focus(); return; }
  button.disabled = true;
  button.textContent = 'Looking up…';
  try {
    const fields = await lookupSource(text);
    const same = boardSources().find((s) => (fields.doi && s.doi.toLowerCase() === fields.doi.toLowerCase()) || (fields.isbn && s.isbn === fields.isbn) || (fields.url && !fields.doi && s.url === fields.url));
    if (same) { openSourceId = same.id; render(); toast('That source is already here'); return; }
    addSource(fields);
    toast(fields.partial ? 'Added the link. This site could not be read, so fill in the title and author.' : 'Source added. Check the details.');
  } catch (err) {
    toast(err.message, { error: true });
    button.disabled = false;
    button.textContent = 'Look up';
  }
}

/* ---------- Page ---------- */

function renderResearch() {
  const b = board();
  boardSources(b);
  const s = currentSource();
  keepFocus(() => $('rows').replaceChildren(s ? renderSourcePage(b, s) : showRefList ? renderRefList(b) : renderResearchHome(b)));
}

const allTags = (b) => [...new Set(boardSources(b).flatMap((s) => s.tags))].sort((x, y) => x.localeCompare(y));

function filteredSources(b) {
  const q = sourceQuery.trim().toLowerCase();
  return boardSources(b).filter((s) => (!sourceStatus || s.status === sourceStatus) && (!sourceTag || s.tags.includes(sourceTag))
    && (!q || [s.title, s.container, s.publisher, s.year, s.notes, ...s.authors, ...s.tags, ...s.quotes.map((x) => x.text)].join('\n').toLowerCase().includes(q)));
}

function renderResearchHome(b) {
  const all = boardSources(b);
  if (sourceTag && !allTags(b).includes(sourceTag)) sourceTag = '';

  const lookup = el('input', {
    type: 'text', className: 'lookup-input', placeholder: 'Paste a DOI, ISBN or web link', ariaLabel: 'DOI, ISBN or web link',
    onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); lookUpAndAdd(lookup, go); } },
  });
  lookup.dataset.key = 'source-lookup';
  const go = el('button', { type: 'button', className: 'btn-primary', textContent: 'Look up', onclick: () => lookUpAndAdd(lookup, go) });
  const add = el('div', { className: 'source-add' },
    el('label', { className: 'field-label', textContent: 'Add a source' }),
    el('div', { className: 'source-add-row' }, lookup, go,
      el('button', { type: 'button', className: 'btn-quiet', onclick: () => addSource({ type: 'book' }) }, icon('plus'), 'Fill in by hand')),
    el('p', { className: 'muted small', textContent: 'A DOI fills in an article, an ISBN a book, and a link a web page. Look-up sends only what you paste, to Crossref or Open Library.' }));

  const search = el('input', {
    type: 'search', placeholder: 'Search sources, quotes and notes', ariaLabel: 'Search sources', value: sourceQuery, className: 'notes-search',
    oninput: (e) => { sourceQuery = e.target.value; keepFocus(renderResearch); },
  });
  search.dataset.key = 'source-search';
  const count = (st) => all.filter((s) => s.status === st).length;
  const statusSwitch = el('div', { className: 'seg', role: 'group', ariaLabel: 'Show' },
    ...[['', 'All', all.length], ...Object.entries(SOURCE_STATUS).map(([k, l]) => [k, l, count(k)])].map(([k, label, n]) => el('button', {
      type: 'button', textContent: `${label} ${n}`, ariaPressed: String(sourceStatus === k), onclick: () => { sourceStatus = k; render(); },
    })));
  const tags = allTags(b);
  const tagRow = tags.length ? el('div', { className: 'tag-filter', role: 'group', ariaLabel: 'Filter by tag' },
    ...tags.map((t) => el('button', { type: 'button', className: 'tag', textContent: t, ariaPressed: String(sourceTag === t), onclick: () => { sourceTag = sourceTag === t ? '' : t; render(); } }))) : '';

  const shown = filteredSources(b);
  const years = yearLabels(all);
  const list = referenceList(shown).map(({ id, parts }) => {
    const s = all.find((x) => x.id === id);
    const uses = sourceUses(b, id);
    const used = uses.notes.length + uses.cards.length;
    return el('li', {}, el('button', { type: 'button', className: 'source-row', onclick: () => { openSourceId = id; render(); } },
      el('span', { className: 'source-row-top' },
        el('span', { className: 'source-cite', textContent: harvardCite(s, years.get(id)) }),
        el('span', { className: 'muted small', textContent: SOURCE_TYPES[s.type] }),
        el('span', { className: `status-pill status-${s.status}`, textContent: SOURCE_STATUS[s.status] })),
      refNode(parts),
      el('span', { className: 'source-row-foot' },
        ...s.tags.map((t) => el('span', { className: 'tag', textContent: t })),
        s.quotes.length ? el('span', { className: 'muted small', textContent: plural(s.quotes.length, 'quote') }) : '',
        used ? el('span', { className: 'muted small', textContent: `Used in ${plural(used, uses.notes.length && !uses.cards.length ? 'note' : !uses.notes.length ? 'card' : 'place')}` }) : '')));
  });

  const filtered = sourceStatus || sourceTag || sourceQuery.trim();
  const bar = el('div', { className: 'notes-bar' },
    el('h2', { className: 'notes-heading' }, 'Research', el('span', { className: 'muted', textContent: all.length ? ` ${all.length}` : '' })),
    all.length ? search : '',
    all.length ? el('button', { type: 'button', className: 'btn-quiet notes-new', onclick: () => { showRefList = true; render(); } }, icon('doc'), `Reference list${filtered ? ` (${shown.length})` : ''}`) : '');
  return el('div', { className: 'notes-home research-home' }, bar, add,
    all.length ? el('div', { className: 'research-filters' }, statusSwitch, tagRow) : '',
    !all.length ? el('div', { className: 'state-msg' },
      el('p', { textContent: 'Keep the articles, books and web pages for this module here.' }),
      el('p', { className: 'muted small', textContent: 'Save quotes with page numbers, cite them in your notes, and copy a Harvard reference list when you hand in.' })) : '',
    all.length && !shown.length ? el('p', { className: 'muted', textContent: 'No sources match.' }) : '',
    shown.length ? el('ul', { className: 'source-list' }, ...list) : '');
}

function renderRefList(b) {
  const shown = filteredSources(b);
  // Year letters come from all the board's sources, so they match the citations in your notes
  const years = yearLabels(boardSources(b));
  const list = referenceList(shown).map(({ id }) => harvardRef(shown.find((s) => s.id === id), years.get(id)));
  const what = [sourceTag && `tagged “${sourceTag}”`, sourceStatus && SOURCE_STATUS[sourceStatus].toLowerCase(), sourceQuery.trim() && `matching “${sourceQuery.trim()}”`].filter(Boolean).join(', ');
  return el('div', { className: 'notes-page-wrap' },
    el('div', { className: 'notes-bar' },
      el('button', { type: 'button', className: 'btn-quiet notes-back', onclick: () => { showRefList = false; render(); } }, icon('back'), 'All sources'),
      el('span', { className: 'notes-bar-gap' }),
      list.length ? el('button', { type: 'button', className: 'btn-primary', onclick: () => copyRefs(list, `Copied ${plural(list.length, 'reference')}`) }, icon('copy'), 'Copy all') : ''),
    el('article', { className: 'ref-list-page' },
      el('h2', { textContent: 'Reference list' }),
      el('p', { className: 'muted small', textContent: `Harvard style, A to Z. ${what ? `Showing sources ${what}. ` : ''}Copying keeps the italics when you paste into Word or Google Docs.` }),
      list.length ? el('ol', { className: 'ref-list' }, ...list.map((parts) => el('li', {}, refNode(parts)))) : el('p', { className: 'muted', textContent: 'No sources to list.' })));
}

/* ---------- One source ---------- */

// Which fields each kind of source uses, and what the "container" is called
const SOURCE_FIELDS = {
  article: { container: 'Journal', fields: ['volume', 'issue', 'pages', 'doi', 'url'] },
  book: { fields: ['edition', 'place', 'publisher', 'isbn', 'doi', 'url'] },
  chapter: { container: 'Book title', fields: ['edition', 'place', 'publisher', 'pages', 'isbn', 'doi'] },
  web: { container: 'Website name', fields: ['url', 'accessed'] },
  report: { fields: ['place', 'publisher', 'url', 'accessed'] },
  other: { container: 'Published in', fields: ['edition', 'place', 'publisher', 'pages', 'doi', 'url', 'accessed'] },
};
const FIELD_LABELS = { volume: 'Volume', issue: 'Issue', pages: 'Pages', doi: 'DOI', url: 'Web link', edition: 'Edition', place: 'Place', publisher: 'Publisher', isbn: 'ISBN', accessed: 'Accessed' };

function renderSourcePage(b, s) {
  const years = () => yearLabels(boardSources(b));
  const preview = el('div', { className: 'ref-preview' });
  const citeText = el('code', { className: 'cite-preview' });
  const refresh = () => {
    preview.replaceChildren(refNode(harvardRef(s, years().get(s.id))));
    citeText.textContent = citeOf(b, s);
  };
  const change = (key, value) => { s[key] = value; commit({ coalesce: true }); refresh(); };
  const field = (key, label, extra = {}) => {
    const input = el('input', { value: s[key] || '', oninput: (e) => change(key, e.target.value), ...extra });
    input.dataset.key = 'src-' + key;
    return el('label', { className: 'field src-' + key }, el('span', { className: 'field-label', textContent: label }), input);
  };
  const spec = SOURCE_FIELDS[s.type] || SOURCE_FIELDS.other;

  const authors = el('textarea', {
    rows: Math.max(2, s.authors.length + 1), value: s.authors.join('\n'), placeholder: 'Smith, Jane\nJones, A.',
    oninput: (e) => change('authors', e.target.value.split('\n').map((a) => a.trim()).filter(Boolean)),
  });
  authors.dataset.key = 'src-authors';
  const type = el('select', { ariaLabel: 'Kind of source', onchange: (e) => { s.type = e.target.value; commit(); render(); } },
    ...Object.entries(SOURCE_TYPES).map(([k, l]) => el('option', { value: k, textContent: l, selected: s.type === k })));
  const status = el('div', { className: 'seg', role: 'group', ariaLabel: 'Reading status' },
    ...Object.entries(SOURCE_STATUS).map(([k, l]) => el('button', { type: 'button', textContent: l, ariaPressed: String(s.status === k), onclick: () => { s.status = k; commit(); render(); } })));
  const tags = el('input', {
    value: s.tags.join(', '), placeholder: 'essay 1, methods', ariaLabel: 'Tags, separated by commas',
    onchange: (e) => { s.tags = [...new Set(e.target.value.split(',').map((t) => t.trim().slice(0, 60)).filter(Boolean))]; commit(); render(); },
  });
  tags.setAttribute('list', 'source-tags');
  tags.dataset.key = 'src-tags';

  const details = el('section', { className: 'source-details', ariaLabel: 'Details' },
    el('div', { className: 'src-grid' },
      el('label', { className: 'field src-type' }, el('span', { className: 'field-label', textContent: 'Kind' }), type),
      field('year', 'Year', { placeholder: '2024', inputMode: 'numeric' }),
      el('label', { className: 'field src-authors' }, el('span', { className: 'field-label', textContent: 'Authors, one per line' }), authors,
        el('span', { className: 'muted small', textContent: 'Family name, then given names. For an organisation, write its name.' })),
      field('title', 'Title'),
      spec.container ? field('container', spec.container) : '',
      ...spec.fields.map((k) => field(k, FIELD_LABELS[k], k === 'accessed' ? { type: 'date' } : k === 'url' ? { type: 'url', placeholder: 'https://' } : {}))));

  const quotes = el('section', { className: 'source-quotes' },
    el('div', { className: 'field-label-row' }, el('h3', { className: 'field-label', textContent: `Quotes${s.quotes.length ? ` (${s.quotes.length})` : ''}` }),
      el('button', { type: 'button', className: 'btn-quiet', onclick: () => { s.quotes.push({ id: crypto.randomUUID(), text: '', page: '' }); commit(); render(); document.querySelector('.quote:last-child textarea')?.focus(); } }, icon('plus'), 'Add quote')),
    s.quotes.length ? el('ul', { className: 'quote-list' }, ...s.quotes.map((q) => {
      const text = el('textarea', { rows: 2, value: q.text, placeholder: 'The words, exactly as written', ariaLabel: 'Quote', oninput: (e) => { q.text = e.target.value; grow(e.target); commit({ coalesce: true }); } });
      text.dataset.key = 'quote-' + q.id;
      const page = el('input', { value: q.page, placeholder: 'Page', ariaLabel: 'Page', className: 'quote-page', oninput: (e) => { q.page = e.target.value; commit({ coalesce: true }); } });
      requestAnimationFrame(() => grow(text));
      return el('li', { className: 'quote' }, text, el('div', { className: 'quote-tools' }, page,
        el('button', { type: 'button', className: 'btn-quiet', title: 'Copy the quote with its citation', onclick: () => copyText(`“${q.text.trim()}” ${citeOf(b, s, q.page)}`, 'Quote copied with its citation') }, icon('copy'), 'Copy with citation'),
        el('button', { type: 'button', className: 'btn-icon', title: 'Delete quote', ariaLabel: 'Delete quote', onclick: () => { s.quotes = s.quotes.filter((x) => x !== q); commit(); render(); toast('Quote deleted', { action: undoAction }); } }, icon('trash'))));
    })) : el('p', { className: 'muted small', textContent: 'Save the lines you may quote, with their page, so the citation is ready.' }));

  const notes = el('textarea', { rows: 5, value: s.notes, placeholder: 'What is it about? How will you use it?', oninput: (e) => { s.notes = e.target.value; grow(e.target); commit({ coalesce: true }); } });
  notes.dataset.key = 'src-notes';
  requestAnimationFrame(() => grow(notes));

  const uses = sourceUses(b, s.id);
  const usedIn = el('section', { className: 'field' }, el('h3', { className: 'field-label', textContent: 'Used in' }),
    uses.notes.length || uses.cards.length ? el('ul', { className: 'used-in' },
      ...uses.notes.map((n) => el('li', {}, el('button', { type: 'button', className: 'link-btn', onclick: () => openNote(b.id, n.id) }, icon('notes'), n.title || 'Untitled note'), n.date ? el('span', { className: 'muted small', textContent: ' ' + formatDue(n.date) }) : '')),
      ...uses.cards.map(({ card }) => el('li', {}, el('button', { type: 'button', className: 'link-btn', onclick: () => openCard(card.id) }, icon('check'), card.title))))
      : el('p', { className: 'muted small', textContent: 'Cite it from a note with the Cite button, or add it to a card.' }));

  const link = s.doi.trim() ? `https://doi.org/${s.doi.trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, '')}` : /^https?:\/\//i.test(s.url.trim()) ? s.url.trim() : '';
  const side = el('aside', { className: 'source-side' },
    el('section', { className: 'field' }, el('h3', { className: 'field-label', textContent: 'Harvard reference' }), preview,
      el('div', { className: 'src-actions' },
        el('button', { type: 'button', className: 'btn-quiet', onclick: () => copyRefs([harvardRef(s, years().get(s.id))], 'Reference copied') }, icon('copy'), 'Copy reference'),
        el('button', { type: 'button', className: 'btn-quiet', onclick: () => copyText(citeOf(b, s), 'Citation copied') }, icon('copy'), 'Copy citation ', citeText),
        link ? el('a', { className: 'btn-quiet', href: link, target: '_blank', rel: 'noopener noreferrer' }, icon('next'), 'Open source') : '')),
    el('section', { className: 'field' }, el('h3', { className: 'field-label', textContent: 'Status' }), status),
    el('label', { className: 'field' }, el('span', { className: 'field-label', textContent: 'Tags' }), tags,
      el('datalist', { id: 'source-tags' }, ...allTags(b).map((t) => el('option', { value: t })))),
    usedIn,
    el('button', { type: 'button', className: 'btn-quiet side-action danger', onclick: () => deleteSource(b, s) }, icon('trash'), 'Delete source'));
  refresh();

  const all = referenceList(boardSources(b)).map((r) => r.id);
  const i = all.indexOf(s.id);
  const step = (id, label, ic, after) => id && el('button', { type: 'button', className: 'btn-quiet', onclick: () => { openSourceId = id; render(); } }, ...(after ? [label, icon(ic)] : [icon(ic), label]));
  return el('div', { className: 'notes-page-wrap' },
    el('div', { className: 'notes-bar' },
      el('button', { type: 'button', className: 'btn-quiet notes-back', onclick: () => { openSourceId = null; render(); } }, icon('back'), 'All sources'),
      el('span', { className: 'notes-bar-gap' }),
      step(all[i - 1], 'Previous', 'back') || '', step(all[i + 1], 'Next', 'next', true) || ''),
    el('div', { className: 'source-page' },
      el('article', { className: 'source-main' }, details, quotes,
        el('label', { className: 'field' }, el('span', { className: 'field-label', textContent: 'Your notes' }), notes)),
      side));
}

const grow = (t) => { t.style.height = 'auto'; t.style.height = t.scrollHeight + 2 + 'px'; };

async function deleteSource(b, s) {
  const uses = sourceUses(b, s.id);
  const n = uses.notes.length + uses.cards.length;
  if (n && !(await confirmDialog({
    title: 'Delete this source?',
    body: `It is used in ${n === 1 ? 'one note or card' : `${n} notes or cards`}. Citations already typed in your notes stay.`,
    confirmText: 'Delete source',
  }))) return;
  b.sources = b.sources.filter((x) => x !== s);
  for (const note of b.notes || []) note.sources = (note.sources || []).filter((id) => id !== s.id);
  for (const col of b.columns) for (const c of col.cards) c.sources = (c.sources || []).filter((id) => id !== s.id);
  openSourceId = null;
  commit();
  render();
  toast(`Deleted “${sourceLabel(s)}”`, { action: undoAction });
}

/* ---------- Picking a source: Cite in a note, add to a card ---------- */

function pickSource(anchor, b, { title, exclude = [], withPage = false, onPick }) {
  let q = '';
  const page = withPage && el('input', { placeholder: 'Page (optional)', ariaLabel: 'Page, optional', className: 'pick-page' });
  const list = el('ul', { className: 'pick-list', role: 'listbox' });
  const fill = () => {
    const ql = q.toLowerCase();
    const years = yearLabels(boardSources(b));
    const items = referenceList(boardSources(b)).map((r) => boardSources(b).find((s) => s.id === r.id))
      .filter((s) => !exclude.includes(s.id) && (!ql || [s.title, s.year, ...s.authors, ...s.tags].join(' ').toLowerCase().includes(ql)));
    list.replaceChildren(...items.map((s) => el('li', {}, el('button', {
      type: 'button', className: 'pick-item', onclick: () => { closePopover(); onPick(s, page?.value || ''); },
    }, el('span', { className: 'source-cite', textContent: harvardCite(s, years.get(s.id)) }), el('span', { className: 'muted small pick-title', textContent: sourceLabel(s) })))),
    ...(items.length ? [] : [el('li', { className: 'muted small pick-empty', textContent: boardSources(b).length ? 'No sources match.' : 'No sources on this board yet.' })]));
  };
  const search = el('input', { type: 'search', placeholder: 'Search sources', ariaLabel: 'Search sources', oninput: (e) => { q = e.target.value; fill(); } });
  fill();
  openPopover(anchor, el('div', { className: 'pick-source' },
    el('div', { className: 'pick-head', textContent: title }), search, page || '', list,
    el('button', { type: 'button', className: 'btn-quiet pick-new', onclick: () => { closePopover(); if ($('card-dialog').open) $('card-dialog').close(); openSource(b.id, null); } }, icon('plus'), 'Add a source in Research')), 'pick-pop');
  search.focus();
}

// Note toolbar: insert "(Smith, 2023, p. 4)" where the cursor is, and remember the note cites it
function citeInNote(b, note, body, anchor) {
  const start = body.selectionStart, end = body.selectionEnd;
  pickSource(anchor, b, {
    title: 'Cite a source', withPage: true,
    onPick: (s, page) => {
      const before = note.body.slice(0, start);
      const text = (before && !/\s$/.test(before) ? ' ' : '') + citeOf(b, s, page);
      note.body = before + text + note.body.slice(end);
      if (!note.sources.includes(s.id)) note.sources.push(s.id);
      commit();
      render();
      const t = $('note-body');
      if (t) { t.focus(); t.setSelectionRange(start + text.length, start + text.length); }
    },
  });
}

// "Sources" list under a note
function renderNoteSources(b, note) {
  const list = (note.sources || []).map((id) => boardSources(b).find((s) => s.id === id)).filter(Boolean);
  if (!list.length) return '';
  const years = yearLabels(boardSources(b));
  return el('section', { className: 'note-cards note-sources' },
    el('h2', { textContent: `Sources cited (${list.length})` }),
    el('ul', {}, ...list.map((s) => el('li', {},
      el('button', { type: 'button', className: 'link-btn', onclick: () => openSource(b.id, s.id) }, refNode(harvardRef(s, years.get(s.id)))),
      el('button', { type: 'button', className: 'btn-icon', title: 'Remove from this note', ariaLabel: `Remove ${sourceLabel(s)} from this note`, onclick: () => { note.sources = note.sources.filter((x) => x !== s.id); commit(); render(); } }, icon('x'))))));
}

// Card dialog: the sources a card (an essay, an assignment) uses
function renderCardSources(card) {
  const b = cardBoard();
  card.sources ||= [];
  const years = yearLabels(boardSources(b));
  const list = card.sources.map((id) => boardSources(b).find((s) => s.id === id)).filter(Boolean);
  const add = el('button', { type: 'button', className: 'btn-quiet side-action', onclick: (e) => pickSource(e.currentTarget, b, {
    title: 'Add a source to this card', exclude: card.sources,
    onPick: (s) => { card.sources.push(s.id); commit(); renderCardSources(card); render(); },
  }) }, icon('plus'), 'Add source');
  $('card-sources').replaceChildren(
    list.length ? el('ul', { className: 'card-source-list' }, ...list.map((s) => el('li', {},
      el('button', { type: 'button', className: 'link-btn', title: sourceLabel(s), onclick: () => { $('card-dialog').close(); openSource(b.id, s.id); } },
        el('span', { className: 'source-cite', textContent: harvardCite(s, years.get(s.id)) }), ' ', el('span', { className: 'muted', textContent: sourceLabel(s) })),
      el('button', { type: 'button', className: 'btn-icon', title: 'Remove', ariaLabel: `Remove ${sourceLabel(s)}`, onclick: () => { card.sources = card.sources.filter((x) => x !== s.id); commit(); renderCardSources(card); render(); } }, icon('x'))))) : '',
    add,
    list.length ? el('button', { type: 'button', className: 'btn-quiet side-action', onclick: () => copyRefs(referenceList(list).map((r) => harvardRef(list.find((s) => s.id === r.id), years.get(r.id))), 'Reference list copied') }, icon('copy'), 'Copy reference list') : '');
}
