/* Lecture documents: PowerPoint (.pptx) and Word (.docx) files attached to a note, shown as a clean reading view.
   The readable text (slides, headings, bullets, tables, speaker notes) is stored on the note and syncs. The original
   file and its pictures are kept in this device's IndexedDB: they are too big for the sync gist.
   No libraries: .pptx and .docx are zip files of XML, read with DecompressionStream and DOMParser. */
/* global el, icon, toast, render, SlideView, WordView */

const DOC_TYPES = {
  pptx: { label: 'Slides', mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' },
  docx: { label: 'Document', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
};
const DOC_ACCEPT = Object.keys(DOC_TYPES).map((k) => '.' + k).join(',') + ',' + Object.values(DOC_TYPES).map((t) => t.mime).join(',');
const DOC_MAX_TEXT = 400000; // characters of readable text kept per file, so the sync file stays small
const IMG_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', svg: 'image/svg+xml' };

/* ---------- Zip ---------- */

// shortcut: no Zip64 (files over 4 GB or 65k entries); Office never writes those for lecture files.
async function readZip(buf) {
  const v = new DataView(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) {
    if (v.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('not a zip');
  const count = v.getUint16(eocd + 10, true);
  let p = v.getUint32(eocd + 16, true);
  const entries = new Map();
  const dec = new TextDecoder();
  for (let n = 0; n < count && v.getUint32(p, true) === 0x02014b50; n++) {
    const method = v.getUint16(p + 10, true);
    const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    const local = v.getUint32(p + 42, true);
    const name = dec.decode(new Uint8Array(buf, p + 46, nameLen));
    entries.set(name, { method, size, local });
    p += 46 + nameLen + extraLen + commentLen;
  }
  const bytes = async (name) => {
    const e = entries.get(name);
    if (!e) return null;
    const start = e.local + 30 + v.getUint16(e.local + 26, true) + v.getUint16(e.local + 28, true);
    const raw = new Uint8Array(buf, start, e.size);
    if (e.method === 0) return raw.slice();
    if (e.method !== 8) return null;
    return new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
  };
  const xml = async (name) => {
    const b = await bytes(name);
    return b && new DOMParser().parseFromString(dec.decode(b), 'application/xml');
  };
  return { names: [...entries.keys()], bytes, xml };
}

/* ---------- XML helpers ---------- */

const all = (node, name) => (node ? [...node.getElementsByTagNameNS('*', name)] : []);
const first = (node, name) => all(node, name)[0] || null;
const kids = (node, name) => (node ? [...node.children].filter((c) => c.localName === name) : []);
// By full name (w:val) or by local name (val), whatever the namespace prefix
const attr = (node, name) => (node ? [...node.attributes].find((a) => a.name === name || a.localName === name)?.value ?? null : null);
const rid = (node) => node && ([...node.attributes].find((a) => a.localName === 'embed' || a.localName === 'id' && a.prefix === 'r')?.value || null);

// Relationship id -> full path inside the zip, for a part such as ppt/slides/slide1.xml
async function rels(zip, part) {
  const dir = part.slice(0, part.lastIndexOf('/') + 1);
  const doc = await zip.xml(dir + '_rels/' + part.slice(dir.length) + '.rels');
  const map = new Map();
  for (const r of all(doc, 'Relationship')) {
    if (attr(r, 'TargetMode') === 'External') continue;
    const target = attr(r, 'Target');
    const parts = (target.startsWith('/') ? target.slice(1) : dir + target).split('/');
    const out = [];
    for (const s of parts) { if (s === '..') out.pop(); else if (s !== '.') out.push(s); }
    map.set(attr(r, 'Id'), { path: out.join('/'), type: attr(r, 'Type').split('/').pop() });
  }
  return map;
}

// Runs as [text, flags]: 1 bold, 2 italic. Neighbours with the same flags join up.
function pushRun(runs, text, flags) {
  if (!text) return;
  const last = runs.at(-1);
  if (last && last[1] === flags) last[0] += text;
  else runs.push([text, flags]);
}
const on = (prop) => prop && !['0', 'false', 'off'].includes(attr(prop, 'val') ?? attr(prop, 'b') ?? '1');
const runsText = (runs) => runs.map((r) => r[0]).join('');

/* ---------- PowerPoint ---------- */

function drawingRuns(p) {
  const runs = [];
  for (const node of p.children) {
    if (node.localName === 'r' || node.localName === 'fld') {
      const pr = first(node, 'rPr');
      const flags = (attr(pr, 'b') === '1' ? 1 : 0) | (attr(pr, 'i') === '1' ? 2 : 0);
      pushRun(runs, first(node, 't')?.textContent || '', flags);
    } else if (node.localName === 'br') pushRun(runs, '\n', 0);
  }
  return runs;
}

function shapeBlocks(sp, relMap, out) {
  const ph = first(first(sp, 'nvPr'), 'ph');
  const phType = attr(ph, 'type');
  const isTitle = phType === 'title' || phType === 'ctrTitle';
  const bodyPh = ph && !isTitle && !['sldNum', 'dt', 'ftr', 'hdr'].includes(phType);
  if (ph && !isTitle && !bodyPh) return null; // slide number, date, footer
  const lines = [];
  for (const p of kids(first(sp, 'txBody'), 'p')) {
    const runs = drawingRuns(p);
    if (!runsText(runs).trim()) continue;
    const pr = first(p, 'pPr');
    const lvl = Number(attr(pr, 'lvl') || 0);
    const bullet = pr && (first(pr, 'buChar') || first(pr, 'buAutoNum')) ? true : pr && first(pr, 'buNone') ? false : bodyPh && phType !== 'subTitle';
    lines.push(bullet ? { k: 'li', l: Math.min(lvl, 4), r: runs } : { k: 'p', r: runs });
  }
  if (isTitle) return lines.map((b) => runsText(b.r)).join(' ').trim();
  out.push(...lines);
  return null;
}

function tableBlock(tbl) {
  const rows = kids(tbl, 'tr').map((tr) => kids(tr, 'tc').map((tc) => all(tc, 'p').map((p) => runsText(drawingRuns(p))).join('\n').trim()));
  return rows.length ? { k: 'tbl', rows } : null;
}

async function walkShapes(tree, relMap, slide) {
  for (const node of tree.children) {
    const n = node.localName;
    if (n === 'sp') {
      const title = shapeBlocks(node, relMap, slide.blocks);
      if (title && !slide.title) slide.title = title;
      else if (title) slide.blocks.push({ k: 'h', l: 3, r: [[title, 0]] });
    } else if (n === 'pic') {
      const target = relMap.get(rid(first(node, 'blip')));
      if (target && IMG_TYPES[target.path.split('.').pop().toLowerCase()]) slide.blocks.push({ k: 'img', src: target.path });
    } else if (n === 'graphicFrame') {
      const t = first(node, 'tbl');
      const block = t && tableBlock(t);
      if (block) slide.blocks.push(block);
    } else if (n === 'grpSp') await walkShapes(node, relMap, slide);
  }
}

async function readPptx(zip) {
  const pres = await zip.xml('ppt/presentation.xml');
  const presRels = await rels(zip, 'ppt/presentation.xml');
  const slides = [];
  const media = new Set();
  for (const id of all(first(pres, 'sldIdLst'), 'sldId')) {
    const part = presRels.get(rid(id))?.path;
    if (!part) continue;
    const doc = await zip.xml(part);
    const relMap = await rels(zip, part);
    const slide = { title: '', blocks: [], notes: '' };
    await walkShapes(first(doc, 'spTree'), relMap, slide);
    const notesPart = [...relMap.values()].find((r) => r.type === 'notesSlide')?.path;
    if (notesPart) {
      const nd = await zip.xml(notesPart);
      for (const sp of all(nd, 'sp')) {
        if (attr(first(sp, 'ph'), 'type') !== 'body') continue;
        slide.notes = kids(first(sp, 'txBody'), 'p').map((p) => runsText(drawingRuns(p))).join('\n').trim();
      }
    }
    for (const b of slide.blocks) if (b.k === 'img') media.add(b.src);
    slides.push(slide);
  }
  return { doc: { slides }, media };
}

/* ---------- Word ---------- */

async function readDocx(zip) {
  const doc = await zip.xml('word/document.xml');
  const relMap = await rels(zip, 'word/document.xml');
  // Style ids differ by language (Heading1, berschrift1...); their names are always English.
  const styles = new Map(all(await zip.xml('word/styles.xml'), 'style').map((s) => [attr(s, 'w:styleId') || attr(s, 'styleId'), (attr(first(s, 'name'), 'w:val') || attr(first(s, 'name'), 'val') || '').toLowerCase()]));
  const val = (node) => attr(node, 'w:val') ?? attr(node, 'val');
  const media = new Set();
  const blocks = [];

  const para = (p, into) => {
    const pr = first(p, 'pPr');
    const style = styles.get(val(first(pr, 'pStyle'))) || '';
    const runs = [];
    const pics = [];
    for (const r of all(p, 'r')) {
      if (r.parentNode.localName === 'r') continue;
      const rp = first(r, 'rPr');
      const flags = (on(first(rp, 'b')) ? 1 : 0) | (on(first(rp, 'i')) ? 2 : 0);
      for (const c of r.children) {
        if (c.localName === 't') pushRun(runs, c.textContent, flags);
        else if (c.localName === 'tab') pushRun(runs, '\t', flags);
        else if (c.localName === 'br' || c.localName === 'cr') pushRun(runs, '\n', flags);
        else if (c.localName === 'drawing' || c.localName === 'pict') {
          const target = relMap.get(rid(first(c, 'blip')) || attr(first(c, 'imagedata'), 'r:id'));
          if (target && IMG_TYPES[target.path.split('.').pop().toLowerCase()]) pics.push(target.path);
        }
      }
    }
    const text = runsText(runs).trim();
    const heading = style.match(/^heading (\d)/);
    const numPr = first(pr, 'numPr');
    if (text) {
      if (style === 'title') into.push({ k: 'h', l: 1, r: runs });
      else if (style === 'subtitle') into.push({ k: 'h', l: 3, r: runs });
      else if (heading) into.push({ k: 'h', l: Math.min(4, Number(heading[1]) + 1), r: runs });
      else if (numPr || /^list/.test(style)) {
        into.push({ k: 'li', l: Math.min(4, Number(val(first(numPr, 'ilvl')) || style.match(/(\d)$/)?.[1] - 1 || 0)), n: /number/.test(style) || undefined, r: runs });
      } else into.push({ k: 'p', r: runs });
    }
    for (const src of pics) { media.add(src); into.push({ k: 'img', src }); }
  };

  for (const node of first(doc, 'body')?.children || []) {
    if (node.localName === 'p') para(node, blocks);
    else if (node.localName === 'tbl') {
      const rows = kids(node, 'tr').map((tr) => kids(tr, 'tc').map((tc) => kids(tc, 'p').map((p) => {
        const tmp = [];
        para(p, tmp);
        return tmp.filter((b) => b.r).map((b) => runsText(b.r)).join('\n');
      }).filter(Boolean).join('\n')));
      if (rows.length) blocks.push({ k: 'tbl', rows });
    } else if (node.localName === 'sdt') {
      for (const p of all(node, 'p')) para(p, blocks);
    }
  }
  return { doc: { blocks }, media };
}

/* ---------- Reading a file ---------- */

// Cut the readable text down to DOC_MAX_TEXT characters, so one huge file cannot swamp sync.
function capText(doc) {
  let left = DOC_MAX_TEXT;
  const cap = (blocks) => blocks.filter((b) => {
    if (left <= 0) return false;
    left -= b.r ? runsText(b.r).length : b.rows ? b.rows.flat().join('').length : 20;
    return true;
  });
  if (doc.slides) for (const s of doc.slides) { s.blocks = cap(s.blocks); left -= s.notes.length; if (left < 0) s.notes = ''; }
  else doc.blocks = cap(doc.blocks);
  doc.cut = left < 0 || undefined;
  return doc;
}

async function readOfficeFile(file) {
  const kind = file.name.split('.').pop().toLowerCase();
  if (!DOC_TYPES[kind]) throw new Error(`Only PowerPoint (.pptx) and Word (.docx) files can be read here. Save “${file.name}” as one of those first.`);
  let zip;
  try { zip = await readZip(await file.arrayBuffer()); } catch { throw new Error(`“${file.name}” could not be opened. It may be damaged or password-protected.`); }
  const { doc, media } = kind === 'pptx' ? await readPptx(zip) : await readDocx(zip);
  const id = crypto.randomUUID();
  await docStore.put(id, file);
  for (const path of media) {
    const b = await zip.bytes(path);
    if (b) await docStore.put(id + ':' + path, new Blob([b], { type: IMG_TYPES[path.split('.').pop().toLowerCase()] }));
  }
  return { id, name: file.name.slice(0, 300), kind, size: file.size, added: new Date().toLocaleDateString('en-CA'), doc: capText(doc) };
}

/* ---------- This device's file store ---------- */

const docStore = (() => {
  let dbp = null;
  const db = () => (dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open('kanban-docs', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('blobs');
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  const run = async (mode, fn) => {
    const tx = (await db()).transaction('blobs', mode);
    const req = fn(tx.objectStore('blobs'));
    return new Promise((res, rej) => { tx.oncomplete = () => res(req?.result); tx.onerror = () => rej(tx.error); });
  };
  return {
    put: (key, blob) => run('readwrite', (s) => s.put(blob, key)),
    get: (key) => run('readonly', (s) => s.get(key)).catch(() => undefined),
    keys: () => run('readonly', (s) => s.getAllKeys()).catch(() => []),
    del: (key) => run('readwrite', (s) => s.delete(key)),
  };
})();

// Files removed from every note (here or on another device) are cleared out of this device's store at start-up.
// Not straight away, so Undo can still bring a removed file back during this session.
async function cleanDocStore(boards) {
  const live = new Set(boards.flatMap((b) => (b.notes || []).flatMap((n) => (n.files || []).map((f) => f.id))));
  for (const key of await docStore.keys()) if (!live.has(String(key).split(':')[0])) await docStore.del(key);
}

let slideMode = 'slides'; // PowerPoint files: 'slides' (drawn as they look) or 'text' (tidy reading view)
let wordMode = 'page'; // Word files: 'page' (drawn as Word shows it) or 'text'
const blobUrls = new Map();
async function blobUrl(key) {
  if (!blobUrls.has(key)) {
    const b = await docStore.get(key);
    if (!b) return null;
    blobUrls.set(key, URL.createObjectURL(b));
  }
  return blobUrls.get(key);
}

async function saveOriginal(f) {
  const url = await blobUrl(f.id);
  if (!url) { toast('The original file is on the device it was added from.'); return; }
  el('a', { href: url, download: f.name }).click();
}

/* ---------- Reading view ---------- */

function renderRuns(runs) {
  return runs.map(([text, flags]) => {
    if (!flags) return text;
    let node = el(flags & 1 ? 'strong' : 'em', { textContent: text });
    if (flags === 3) node = el('strong', {}, el('em', { textContent: text }));
    return node;
  });
}

function renderBlocks(f, blocks) {
  const out = [];
  let list = null;
  for (const b of blocks) {
    if (b.k !== 'li' || (list && list.tagName === 'OL') !== Boolean(b.n)) list = null; // numbered and bulleted runs get their own lists
    if (b.k === 'h') out.push(el('h' + Math.min(6, b.l + 1), { className: 'doc-h' }, ...renderRuns(b.r)));
    else if (b.k === 'p') out.push(el('p', {}, ...renderRuns(b.r)));
    else if (b.k === 'li') {
      if (!list) { list = el(b.n ? 'ol' : 'ul', { className: 'doc-list' }); out.push(list); }
      list.append(el('li', { className: 'lvl' + b.l }, ...renderRuns(b.r)));
    } else if (b.k === 'tbl') {
      out.push(el('div', { className: 'doc-table' }, el('table', {}, el('tbody', {}, ...b.rows.map((row, i) => el('tr', {}, ...row.map((c) => el(i === 0 ? 'th' : 'td', { textContent: c }))))))));
    } else if (b.k === 'img') {
      const fig = el('figure', { className: 'doc-img' });
      blobUrl(f.id + ':' + b.src).then((url) => {
        fig.append(url ? el('img', { src: url, alt: '', loading: 'lazy' }) : el('figcaption', { className: 'muted small', textContent: 'Picture: open this file on the device it was added from to see it.' }));
      });
      out.push(fig);
    }
  }
  return out;
}

const plainBlocks = (blocks) => blocks.map((b) => (b.r ? runsText(b.r) : b.rows ? b.rows.map((r) => r.join(' | ')).join('\n') : '')).filter(Boolean);

// Plain text of a file, for note search
const docText = (f) => (f.doc.slides
  ? f.doc.slides.map((s) => [s.title, ...plainBlocks(s.blocks), s.notes].join('\n')).join('\n')
  : plainBlocks(f.doc.blocks).join('\n'));

// onTake(lines): copy a slide or a whole document into the note
function renderDocReader(f, { onClose, onTake }) {
  const body = el('div', { className: 'doc-scroll' });
  let jump = null;
  let modeSwitch = null;
  if (f.kind === 'pptx') {
    const slides = f.doc.slides;
    const asText = (s) => [
      s.title ? el('h3', { className: 'doc-slide-title', textContent: s.title }) : '',
      ...renderBlocks(f, s.blocks),
      !s.title && !s.blocks.length ? el('p', { className: 'muted small', textContent: 'No text on this slide.' }) : ''];
    const drawn = slideMode === 'slides';
    const frames = [];
    body.append(...slides.map((s, i) => {
      let content = asText(s);
      if (drawn) {
        const fr = el('div', { className: 'sv-frame' });
        fr.style.aspectRatio = SlideView.ratio(f.id) || '16 / 9';
        frames.push(fr);
        content = [fr];
      }
      const card = el('section', { className: 'doc-slide' + (drawn ? ' drawn' : ''), id: `slide-${f.id}-${i + 1}`, ariaLabel: `Slide ${i + 1}` },
        el('div', { className: 'doc-slide-head' },
          el('span', { className: 'doc-slide-n', textContent: `Slide ${i + 1}` }),
          el('button', {
            type: 'button', className: 'btn-quiet doc-take', title: 'Copy this slide into your note',
            onclick: () => onTake([`# Slide ${i + 1}${s.title ? ': ' + s.title : ''}`, ...plainBlocks(s.blocks.filter((b) => b.k !== 'tbl')).map((t) => '- ' + t.replace(/\n/g, ' ')), '']),
          }, icon('plus'), 'Add to note')),
        ...content,
        s.notes ? el('details', { className: 'doc-notes' }, el('summary', { textContent: 'Speaker notes' }), el('p', { textContent: s.notes })) : '');
      return card;
    }));
    if (slides.length > 3) {
      jump = el('select', {
        ariaLabel: 'Go to slide', className: 'doc-jump',
        onchange: (e) => { body.querySelector('#' + CSS.escape(`slide-${f.id}-${e.target.value}`))?.scrollIntoView({ block: 'start' }); },
      }, ...slides.map((s, i) => el('option', { value: i + 1, textContent: `${i + 1}. ${(s.title || 'Untitled slide').slice(0, 60)}` })));
    }
    if (!slides.length) body.append(el('p', { className: 'muted', textContent: 'No slides found in this file.' }));
    if (drawn && frames.length) {
      SlideView.mount(f.id, frames, () => {
        // The original is on another device: show the text instead
        frames.forEach((fr, i) => fr.replaceWith(...asText(slides[i])));
        body.prepend(el('p', { className: 'muted small doc-missing', textContent: 'Slide pictures need the original file, which is on the device it was added from. Showing the text.' }));
      });
    }
    modeSwitch = el('div', { className: 'seg doc-mode', role: 'group', ariaLabel: 'Show slides as' },
      ...[['slides', 'Slides'], ['text', 'Text']].map(([m, label]) => el('button', {
        type: 'button', textContent: label, ariaPressed: String(slideMode === m),
        onclick: () => { slideMode = m; render(); },
      })));
  } else {
    const asText = () => [el('article', { className: 'doc-page' }, ...renderBlocks(f, f.doc.blocks)),
      !f.doc.blocks.length ? el('p', { className: 'muted', textContent: 'No text found in this document.' }) : ''];
    if (wordMode === 'page') {
      const frame = el('div', { className: 'wv-frame' }, el('p', { className: 'muted small', textContent: 'Opening the page…' }));
      body.append(frame);
      WordView.mount(f.id, frame, () => {
        frame.replaceWith(el('p', { className: 'muted small doc-missing', textContent: 'The page view needs the original file, which is on the device it was added from. Showing the text.' }), ...asText());
      });
    } else body.append(...asText());
    modeSwitch = el('div', { className: 'seg doc-mode', role: 'group', ariaLabel: 'Show document as' },
      ...[['page', 'Page'], ['text', 'Text']].map(([m, label]) => el('button', {
        type: 'button', textContent: label, ariaPressed: String(wordMode === m),
        onclick: () => { wordMode = m; render(); },
      })));
  }
  if (f.doc.cut) body.append(el('p', { className: 'muted small', textContent: 'This file is very long: only the first part is shown. Save the original to read the rest.' }));

  const count = f.kind === 'pptx' ? `${f.doc.slides.length} slides` : DOC_TYPES.docx.label;
  const reader = el('section', { className: 'doc-reader', ariaLabel: f.name },
    el('header', { className: 'doc-reader-head' },
      icon(f.kind === 'pptx' ? 'slides' : 'doc'),
      el('div', { className: 'doc-reader-name' }, el('strong', { textContent: f.name }), el('span', { className: 'muted small', textContent: count })),
      modeSwitch,
      jump,
      el('button', { type: 'button', className: 'btn-quiet note-tool', title: 'Save the original file', ariaLabel: 'Save the original file', onclick: () => saveOriginal(f) }, icon('download')),
      el('button', { type: 'button', className: 'btn-quiet note-tool', title: 'Close', ariaLabel: 'Close document', onclick: onClose }, icon('x'))),
    body);
  reader.dataset.view = f.id + ':' + (f.kind === 'pptx' ? slideMode : wordMode);
  return reader;
}
