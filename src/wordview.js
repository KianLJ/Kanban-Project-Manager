/* Word page view: draws a .docx as Word shows it, from the original file kept on this device.
   Styles (with their basedOn chain and the document defaults), theme fonts and colours, paragraph alignment,
   spacing, indents, borders and shading, run fonts, sizes and colours, numbered and bulleted lists (multi-level,
   with their own numbering formats), tables (column widths, merged cells, borders, shading, table styles),
   pictures (inline, floating, cropped), links and page breaks. The page is laid out at its real width in CSS
   pixels (1 px = 15 twips) and scaled to fit the reader. Long sections flow on one sheet: there is no exact
   pagination, and headers, footers and footnotes are not drawn. Uses the zip and XML helpers in docs.js. */
/* global readZip, all, first, kids, attr, rid, docStore, el, IMG_TYPES */

const WordView = (() => {
  const TW = (v) => Number(v || 0) / 15; // twips to px
  const EMU = (v) => Number(v || 0) / 9525;
  const val = (n) => attr(n, 'w:val') ?? attr(n, 'val');
  const wa = (n, name) => attr(n, 'w:' + name) ?? attr(n, name);
  const isOn = (n) => n != null && !['0', 'false', 'off', 'none'].includes(val(n) ?? '1');

  /* ---------- Colours and fonts ---------- */

  const THEME_COLOR = { text1: 'dk1', background1: 'lt1', text2: 'dk2', background2: 'lt2', dark1: 'dk1', light1: 'lt1', dark2: 'dk2', light2: 'lt2' };
  const HIGHLIGHT = { yellow: '#ffff00', green: '#00ff00', cyan: '#00ffff', magenta: '#ff00ff', blue: '#0000ff', red: '#ff0000', darkBlue: '#000080', darkCyan: '#008080', darkGreen: '#008000', darkMagenta: '#800080', darkRed: '#800000', darkYellow: '#808000', darkGray: '#808080', lightGray: '#c0c0c0', black: '#000000', white: '#ffffff' };
  const SERIF = /times|cambria|georgia|garamond|book antiqua|palatino|century|constantia|baskerville/i;
  const MONO = /courier|consolas|mono/i;
  const fontStack = (f) => `${f ? `"${f}", ` : ''}${MONO.test(f) ? 'Consolas, "Courier New", monospace' : SERIF.test(f) ? '"Times New Roman", Cambria, Georgia, serif' : 'Calibri, Carlito, "Segoe UI", Helvetica, Arial, sans-serif'}`;

  function hexColor(node, doc) {
    if (!node) return null;
    const themeName = wa(node, 'themeColor') || wa(node, 'color');
    let hex = val(node) || wa(node, 'fill');
    if (wa(node, 'themeColor')) hex = doc.scheme[THEME_COLOR[themeName] || themeName] || hex;
    if (!hex || hex === 'auto' || !/^[0-9a-f]{6}$/i.test(hex)) return null;
    let rgb = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const tint = wa(node, 'themeTint'), shade = wa(node, 'themeShade');
    if (tint) rgb = rgb.map((x) => x + (255 - x) * (1 - parseInt(tint, 16) / 255));
    if (shade) rgb = rgb.map((x) => x * (parseInt(shade, 16) / 255));
    return `rgb(${rgb.map((x) => Math.round(x)).join(',')})`;
  }
  const fillOf = (shd, doc) => {
    if (!shd) return null;
    const f = wa(shd, 'fill');
    if (wa(shd, 'themeFill')) return hexFromTheme(wa(shd, 'themeFill'), doc);
    return f && f !== 'auto' && /^[0-9a-f]{6}$/i.test(f) ? '#' + f : null;
  };
  const hexFromTheme = (name, doc) => { const h = doc.scheme[THEME_COLOR[name] || name]; return h ? '#' + h : null; };

  /* ---------- Properties: run (character) and paragraph ---------- */

  // Each apply* folds one XML property element into a plain object; later calls override earlier ones.
  function applyR(o, rPr, doc) {
    if (!rPr) return o;
    for (const c of rPr.children) {
      const n = c.localName;
      if (n === 'rFonts') {
        const t = wa(c, 'asciiTheme') || wa(c, 'hAnsiTheme');
        const f = t ? doc.fonts[/^major/.test(t) ? 'major' : 'minor'] : wa(c, 'ascii') || wa(c, 'hAnsi');
        if (f) o.font = f;
      } else if (n === 'b') o.bold = isOn(c);
      else if (n === 'i') o.italic = isOn(c);
      else if (n === 'u') o.underline = val(c) !== 'none';
      else if (n === 'strike' || n === 'dstrike') o.strike = isOn(c);
      else if (n === 'caps') o.caps = isOn(c);
      else if (n === 'smallCaps') o.smallCaps = isOn(c);
      else if (n === 'vanish') o.hidden = isOn(c);
      else if (n === 'color') o.color = hexColor(c, doc) || (val(c) === 'auto' ? null : o.color);
      else if (n === 'sz') o.size = Number(val(c)) / 2;
      else if (n === 'highlight') o.bg = HIGHLIGHT[val(c)] || o.bg;
      else if (n === 'shd') o.bg = fillOf(c, doc) || o.bg;
      else if (n === 'vertAlign') o.va = val(c);
      else if (n === 'spacing') o.letter = TW(val(c));
    }
    return o;
  }

  function applyP(o, pPr) {
    if (!pPr) return o;
    for (const c of pPr.children) {
      const n = c.localName;
      if (n === 'jc') o.align = { both: 'justify', distribute: 'justify', center: 'center', right: 'right', end: 'right' }[val(c)] || 'left';
      else if (n === 'spacing') {
        if (wa(c, 'before') != null) o.before = TW(wa(c, 'before'));
        if (wa(c, 'after') != null) o.after = TW(wa(c, 'after'));
        if (wa(c, 'line') != null) { o.line = Number(wa(c, 'line')); o.lineRule = wa(c, 'lineRule') || 'auto'; }
      } else if (n === 'ind') {
        const l = wa(c, 'left') ?? wa(c, 'start'), r = wa(c, 'right') ?? wa(c, 'end');
        if (l != null) o.left = TW(l);
        if (r != null) o.right = TW(r);
        if (wa(c, 'hanging') != null) { o.hanging = TW(wa(c, 'hanging')); o.firstLine = 0; }
        if (wa(c, 'firstLine') != null) { o.firstLine = TW(wa(c, 'firstLine')); o.hanging = 0; }
      } else if (n === 'pBdr') o.borders = { ...o.borders, ...Object.fromEntries([...c.children].map((b) => [b.localName, b])) };
      else if (n === 'shd') o.shd = c;
      else if (n === 'numPr') { o.numId = val(first(c, 'numId')) ?? o.numId; o.ilvl = Number(val(first(c, 'ilvl')) || 0); }
      else if (n === 'contextualSpacing') o.contextual = isOn(c);
      else if (n === 'pageBreakBefore') o.pageBreak = isOn(c);
      else if (n === 'keepNext') o.keepNext = isOn(c);
    }
    return o;
  }

  const borderCss = (b, doc) => {
    if (!b || ['nil', 'none'].includes(val(b))) return 'none';
    const w = Math.max(0.75, Number(wa(b, 'sz') || 4) / 8) * (96 / 72);
    const style = { double: 'double', dotted: 'dotted', dashed: 'dashed', dashSmallGap: 'dashed' }[val(b)] || 'solid';
    return `${Math.max(style === 'double' ? 3 : 1, Math.round(w))}px ${style} ${hexColor(b, doc) || '#000'}`;
  };

  /* ---------- Styles ---------- */

  function readStyles(stylesDoc) {
    const map = new Map();
    for (const s of all(stylesDoc, 'style')) {
      map.set(wa(s, 'styleId'), {
        type: wa(s, 'type'), basedOn: val(first(s, 'basedOn')), def: wa(s, 'default') === '1',
        pPr: kids(s, 'pPr')[0], rPr: kids(s, 'rPr')[0], tblPr: kids(s, 'tblPr')[0], tcPr: kids(s, 'tcPr')[0],
        cond: Object.fromEntries(kids(s, 'tblStylePr').map((c) => [wa(c, 'type'), { pPr: kids(c, 'pPr')[0], rPr: kids(c, 'rPr')[0], tcPr: kids(c, 'tcPr')[0] }])),
      });
    }
    return map;
  }
  // A style and the styles it is based on, oldest first
  function chain(doc, id) {
    const out = [];
    const seen = new Set();
    while (id && doc.styles.has(id) && !seen.has(id)) { seen.add(id); out.unshift(doc.styles.get(id)); id = doc.styles.get(id).basedOn; }
    return out;
  }
  const defaultStyle = (doc, type) => [...doc.styles.entries()].find(([, s]) => s.type === type && s.def)?.[0];

  /* ---------- Numbering ---------- */

  function readNumbering(numDoc) {
    const abstract = new Map(all(numDoc, 'abstractNum').map((a) => [wa(a, 'abstractNumId'), new Map(kids(a, 'lvl').map((l) => [Number(wa(l, 'ilvl')), {
      start: Number(val(kids(l, 'start')[0]) ?? 1), fmt: val(kids(l, 'numFmt')[0]) || 'decimal', text: val(kids(l, 'lvlText')[0]) ?? '',
      pPr: kids(l, 'pPr')[0], rPr: kids(l, 'rPr')[0], suff: val(kids(l, 'suff')[0]) || 'tab',
    }]))]));
    const nums = new Map();
    for (const n of kids(numDoc?.documentElement, 'num')) {
      const levels = new Map(abstract.get(val(kids(n, 'abstractNumId')[0])) || []);
      for (const o of kids(n, 'lvlOverride')) {
        const i = Number(wa(o, 'ilvl'));
        const lvl = kids(o, 'lvl')[0];
        const start = kids(o, 'startOverride')[0];
        if (levels.has(i) && start) levels.set(i, { ...levels.get(i), start: Number(val(start)) });
        if (lvl) levels.set(i, { ...levels.get(i), fmt: val(kids(lvl, 'numFmt')[0]) || levels.get(i)?.fmt, text: val(kids(lvl, 'lvlText')[0]) ?? levels.get(i)?.text, pPr: kids(lvl, 'pPr')[0] || levels.get(i)?.pPr });
      }
      nums.set(wa(n, 'numId'), levels);
    }
    return nums;
  }
  const roman = (n) => { let s = ''; for (const [v, r] of [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]) while (n >= v) { s += r; n -= v; } return s; };
  const letters = (n) => { let s = ''; while (n > 0) { n--; s = String.fromCharCode(97 + (n % 26)) + s; n = Math.floor(n / 26); } return s; };
  const FORMAT = {
    decimal: String, decimalZero: (n) => String(n).padStart(2, '0'), lowerLetter: letters, upperLetter: (n) => letters(n).toUpperCase(),
    lowerRoman: roman, upperRoman: (n) => roman(n).toUpperCase(), ordinal: (n) => n + (['th', 'st', 'nd', 'rd'][n % 10 > 3 || [11, 12, 13].includes(n % 100) ? 0 : n % 10]),
  };
  // Private-use bullet characters from Symbol and Wingdings
  const BULLET = { '': '•', '': '▪', '': '➢', '': '✓', '': '❖', '': '◻', '': '■', '': '➔', '': '○', '': '•', '': '–', o: '◦' };

  function marker(doc, p) {
    const levels = doc.numbering.get(p.numId);
    const lvl = levels?.get(p.ilvl);
    if (!lvl || p.numId === '0') return null;
    const counters = doc.counters.get(p.numId) || [];
    counters[p.ilvl] = (counters[p.ilvl] ?? (lvl.start - 1)) + 1;
    counters.length = p.ilvl + 1; // deeper levels start again
    doc.counters.set(p.numId, counters);
    if (lvl.fmt === 'none') return { text: '', lvl };
    if (lvl.fmt === 'bullet') return { text: [...lvl.text].map((ch) => BULLET[ch] || ch).join('') || '•', lvl };
    const text = lvl.text.replace(/%(\d)/g, (_, k) => {
      const i = Number(k) - 1;
      const L = levels.get(i);
      const n = counters[i] ?? L?.start ?? 1;
      return (FORMAT[L?.fmt] || String)(n);
    });
    return { text, lvl };
  }

  /* ---------- Document ---------- */

  const docs = new Map(); // file id -> Promise<doc | null>

  function open(fileId) {
    if (!docs.has(fileId)) {
      docs.set(fileId, (async () => {
        const blob = await docStore.get(fileId);
        if (!blob) return null;
        const zip = await readZip(await blob.arrayBuffer());
        const main = await zip.xml('word/document.xml');
        if (!main) return null;
        const relDoc = await zip.xml('word/_rels/document.xml.rels');
        const relMap = new Map(all(relDoc, 'Relationship').map((r) => [attr(r, 'Id'), { target: attr(r, 'Target'), external: attr(r, 'TargetMode') === 'External' }]));
        const themeDoc = await zip.xml('word/theme/theme1.xml');
        const scheme = {};
        for (const c of first(themeDoc, 'clrScheme')?.children || []) { const v = c.firstElementChild; scheme[c.localName] = attr(v, 'val') || attr(v, 'lastClr'); }
        const urls = new Map();
        const stylesDoc = await zip.xml('word/styles.xml');
        const doc = {
          zip, main, relMap, scheme,
          fonts: { major: attr(first(first(themeDoc, 'majorFont'), 'latin'), 'typeface') || 'Calibri Light', minor: attr(first(first(themeDoc, 'minorFont'), 'latin'), 'typeface') || 'Calibri' },
          styles: readStyles(stylesDoc),
          numbering: readNumbering(await zip.xml('word/numbering.xml')),
          rDefault: first(first(stylesDoc, 'rPrDefault'), 'rPr'), pDefault: first(first(stylesDoc, 'pPrDefault'), 'pPr'),
          counters: new Map(),
          url: (rId) => {
            const r = relMap.get(rId);
            if (!r || r.external) return Promise.resolve(null);
            // Targets are relative to word/ ("media/image1.png", "../customXml/x") or absolute ("/word/media/...")
            const parts = (r.target.startsWith('/') ? r.target.slice(1) : 'word/' + r.target).split('/');
            const out = [];
            for (const x of parts) { if (x === '..') out.pop(); else if (x !== '.') out.push(x); }
            const full = out.join('/');
            if (!urls.has(full)) urls.set(full, zip.bytes(full).then((b) => b && URL.createObjectURL(new Blob([b], { type: IMG_TYPES[full.split('.').pop().toLowerCase()] || 'application/octet-stream' }))));
            return urls.get(full);
          },
        };
        return doc;
      })().catch(() => null));
    }
    return docs.get(fileId);
  }

  /* ---------- Drawing ---------- */

  // Text and run properties for a paragraph's runs: defaults, then table, paragraph and character styles, then the run
  function runProps(doc, ctx, pStyleChain, r) {
    const o = applyR({ size: 10, font: doc.fonts.minor }, doc.rDefault, doc);
    for (const s of ctx.tableR || []) applyR(o, s, doc);
    for (const s of pStyleChain) applyR(o, s.rPr, doc);
    const rPr = kids(r, 'rPr')[0];
    for (const s of chain(doc, val(first(rPr, 'rStyle')))) applyR(o, s.rPr, doc);
    return applyR(o, rPr, doc);
  }

  function styleRun(span, R) {
    const s = span.style;
    s.fontFamily = fontStack(R.font);
    s.fontSize = (R.va && R.va !== 'baseline' ? R.size * 0.65 : R.size) + 'pt';
    if (R.bold) s.fontWeight = '700';
    if (R.italic) s.fontStyle = 'italic';
    const deco = [R.underline && 'underline', R.strike && 'line-through'].filter(Boolean).join(' ');
    if (deco) s.textDecoration = deco;
    if (R.color) s.color = R.color;
    if (R.bg) s.backgroundColor = R.bg;
    if (R.caps) s.textTransform = 'uppercase';
    if (R.smallCaps) s.fontVariant = 'small-caps';
    if (R.va === 'superscript') s.verticalAlign = 'super';
    if (R.va === 'subscript') s.verticalAlign = 'sub';
    if (R.letter) s.letterSpacing = R.letter + 'px';
  }

  function picture(doc, d) {
    const anchor = kids(d, 'anchor')[0];
    const host = anchor || kids(d, 'inline')[0];
    const ext = kids(host, 'extent')[0];
    const w = EMU(attr(ext, 'cx')), h = EMU(attr(ext, 'cy'));
    const blip = first(d, 'blip');
    const box = el('span', { className: 'wv-pic' });
    Object.assign(box.style, { width: w + 'px', height: h + 'px' });
    if (anchor) {
      const align = first(first(anchor, 'positionH'), 'align')?.textContent;
      const off = Number(first(first(anchor, 'positionH'), 'posOffset')?.textContent || 0);
      const wraps = !kids(anchor, 'wrapNone').length && !kids(anchor, 'wrapTopAndBottom').length;
      if (wraps) { box.style.float = align === 'right' || (!align && EMU(off) > 300) ? 'right' : 'left'; box.style.margin = '4px 10px'; }
      else box.style.display = 'block';
      if (kids(anchor, 'wrapTopAndBottom').length) box.style.margin = '6px auto';
    }
    const txbx = first(d, 'txbxContent');
    if (txbx) {
      // A text box: its paragraphs inside a box of the shape's size
      box.classList.add('wv-textbox');
      box.style.height = 'auto';
      box.style.minHeight = h + 'px';
      const ln = first(first(d, 'spPr'), 'ln');
      if (ln && !kids(ln, 'noFill').length) box.style.border = '1px solid #000';
      blocks(doc, txbx.children, box, {});
      return box;
    }
    if (!blip) return null;
    const img = el('img', { alt: first(host, 'docPr') ? attr(first(host, 'docPr'), 'descr') || '' : '' });
    const crop = first(d, 'srcRect');
    if (crop) {
      // Crop: the picture is larger than its box and shifted, so the box shows only the kept part
      const [l, t, r, b] = ['l', 't', 'r', 'b'].map((k) => Number(attr(crop, k) || 0) / 100000);
      const fw = w / Math.max(0.01, 1 - l - r), fh = h / Math.max(0.01, 1 - t - b);
      Object.assign(img.style, { width: fw + 'px', height: fh + 'px', marginLeft: -l * fw + 'px', marginTop: -t * fh + 'px', maxWidth: 'none' });
    } else Object.assign(img.style, { width: '100%', height: '100%' });
    doc.url(rid(blip)).then((u) => { if (u) { img.src = u; box.append(img); } });
    return box;
  }

  // Runs, links, fields and pictures inside a paragraph (or a link or field inside one)
  function inlines(doc, ctx, pChain, nodes, out, state) {
    for (const n of nodes) {
      const name = n.localName;
      if (name === 'r') {
        const R = runProps(doc, ctx, pChain, n);
        if (R.hidden) continue;
        let span = null;
        const text = (t) => { if (!span) { span = el('span'); styleRun(span, R); out.append(span); } span.append(t); };
        for (const c of n.children) {
          const k = c.localName;
          if (k === 'fldChar') { const t = wa(c, 'fldCharType'); state.field = t === 'begin' ? 'code' : t === 'separate' ? 'result' : null; }
          else if (state.field === 'code') continue;
          else if (k === 't') text(c.textContent);
          else if (k === 'tab' || k === 'ptab') text('\t');
          else if (k === 'br') {
            if (wa(c, 'type') === 'page') state.pageBreak = true;
            text(el('br'));
          } else if (k === 'cr') text(el('br'));
          else if (k === 'noBreakHyphen') text('‑');
          else if (k === 'sym') text(BULLET[String.fromCharCode(parseInt(wa(c, 'char'), 16))] || String.fromCharCode(parseInt(wa(c, 'char'), 16) & 0xff));
          else if (k === 'drawing' || k === 'pict') {
            let pic = null;
            if (k === 'drawing') pic = picture(doc, c);
            else {
              const im = first(c, 'imagedata');
              const shape = first(c, 'shape');
              if (im) {
                pic = el('span', { className: 'wv-pic' });
                const st = Object.fromEntries((attr(shape, 'style') || '').split(';').map((x) => x.split(':').map((y) => y.trim())));
                const size = (v) => (/pt$/.test(v || '') ? parseFloat(v) * (96 / 72) : parseFloat(v) || 0);
                Object.assign(pic.style, { width: size(st.width) + 'px', height: size(st.height) + 'px' });
                const img = el('img', { alt: '' });
                Object.assign(img.style, { width: '100%', height: '100%' });
                doc.url(attr(im, 'r:id') || attr(im, 'id')).then((u) => { if (u) { img.src = u; pic.append(img); } });
              }
            }
            if (pic) { out.append(pic); span = null; }
          }
        }
      } else if (name === 'hyperlink') {
        const rel = doc.relMap.get(attr(n, 'r:id') || attr(n, 'id'));
        const a = el('a', { className: 'wv-link' });
        if (rel?.external && /^(https?:|mailto:)/i.test(rel.target)) { a.href = rel.target; a.target = '_blank'; a.rel = 'noopener noreferrer'; }
        inlines(doc, ctx, pChain, n.children, a, state);
        out.append(a);
      } else if (['fldSimple', 'smartTag', 'ins', 'customXml', 'sdtContent', 'bdo', 'dir'].includes(name)) inlines(doc, ctx, pChain, n.children, out, state);
      else if (name === 'sdt') inlines(doc, ctx, pChain, kids(n, 'sdtContent')[0]?.children || [], out, state);
    }
  }

  function paragraph(doc, p, ctx, prev) {
    const pPr = kids(p, 'pPr')[0];
    const styleId = val(first(pPr, 'pStyle')) || defaultStyle(doc, 'paragraph');
    const pChain = chain(doc, styleId);
    const P = applyP({ before: 0, after: 0, line: 240, lineRule: 'auto', left: 0, right: 0, firstLine: 0, hanging: 0 }, doc.pDefault);
    for (const s of ctx.tableP || []) applyP(P, s);
    for (const s of pChain) applyP(P, s.pPr);
    applyP(P, pPr);
    // Numbering adds its own indent, under the paragraph's own direct indent
    const num = P.numId ? marker(doc, P) : null;
    if (num?.lvl.pPr) { applyP(P, num.lvl.pPr); const ind = first(pPr, 'ind'); if (ind) applyP(P, { children: [ind] }); }
    const node = el('p', { className: 'wv-p' });
    const s = node.style;
    const markR = applyR(runProps(doc, ctx, pChain, el('span')), num?.lvl.rPr, doc);
    s.fontFamily = fontStack(markR.font);
    s.fontSize = markR.size + 'pt';
    if (P.align && P.align !== 'left') s.textAlign = P.align;
    const sameStyle = prev && prev.styleId === styleId && P.contextual;
    s.marginTop = (sameStyle ? 0 : P.before) + 'px';
    s.marginBottom = (P.contextual ? 0 : P.after) + 'px';
    if (sameStyle && prev?.node) prev.node.style.marginBottom = '0px';
    s.lineHeight = P.lineRule === 'auto' ? String((P.line / 240) * 1.17) : P.lineRule === 'exact' ? TW(P.line) + 'px' : `max(1.17em, ${TW(P.line)}px)`;
    s.paddingLeft = P.left + 'px';
    s.paddingRight = P.right + 'px';
    s.textIndent = (P.firstLine - P.hanging) + 'px';
    const bg = fillOf(P.shd, doc);
    if (bg) s.backgroundColor = bg;
    for (const [side, css] of [['top', 'borderTop'], ['bottom', 'borderBottom'], ['left', 'borderLeft'], ['right', 'borderRight']]) {
      const b = P.borders?.[side] || (side === 'left' ? P.borders?.start : side === 'right' ? P.borders?.end : null);
      if (b && borderCss(b, doc) !== 'none') { s[css] = borderCss(b, doc); s[css.replace('border', 'padding')] = TW(Number(wa(b, 'space') || 1) * 20) + 'px'; }
    }
    if (num && num.text !== undefined) {
      const m = el('span', { className: 'wv-num', textContent: num.text });
      styleRun(m, markR);
      // The marker hangs in the indent; a tab after it reaches the text's indent
      m.style.minWidth = num.lvl.suff === 'tab' ? Math.max(P.hanging, 12) + 'px' : '';
      if (num.lvl.suff === 'space') m.textContent += ' ';
      node.append(m);
    }
    const state = { field: null, pageBreak: false };
    inlines(doc, ctx, pChain, [...p.children].filter((c) => c.localName !== 'pPr'), node, state);
    if (!node.textContent && !node.querySelector('img, .wv-pic')) node.append(el('br'));
    return { node, styleId, pageBreakBefore: P.pageBreak, pageBreakAfter: state.pageBreak, sect: first(pPr, 'sectPr') };
  }

  function table(doc, tbl, ctx) {
    const tblPr = kids(tbl, 'tblPr')[0];
    const tChain = chain(doc, val(first(tblPr, 'tblStyle')) || defaultStyle(doc, 'table'));
    const grid = kids(kids(tbl, 'tblGrid')[0], 'gridCol').map((g) => TW(wa(g, 'w')));
    // Borders: table style, then the table's own, then each cell's
    const borders = {};
    const take = (pr) => { for (const b of first(pr, 'tblBorders')?.children || []) borders[b.localName] = b; };
    for (const s of tChain) take(s.tblPr);
    take(tblPr);
    const look = kids(tblPr, 'tblLook')[0];
    const lookVal = parseInt(val(look) || '0', 16);
    const flag = (name, bit) => (wa(look, name) != null ? wa(look, name) === '1' : Boolean(lookVal & bit));
    const firstRow = flag('firstRow', 0x20), lastRow = flag('lastRow', 0x40), firstCol = flag('firstColumn', 0x80), noBand = flag('noHBand', 0x200);
    const cond = Object.assign({}, ...tChain.map((s) => s.cond));
    const cellMar = { left: 7.2, right: 7.2, top: 0, bottom: 0 };
    for (const pr of [...tChain.map((s) => s.tblPr), tblPr]) for (const m of first(pr, 'tblCellMar')?.children || []) cellMar[{ start: 'left', end: 'right' }[m.localName] || m.localName] = TW(wa(m, 'w'));

    const t = el('table', { className: 'wv-table' });
    const jc = val(first(tblPr, 'jc'));
    if (jc === 'center') t.style.margin = '0 auto';
    if (jc === 'right' || jc === 'end') t.style.marginLeft = 'auto';
    const ind = first(tblPr, 'tblInd');
    if (ind && !jc) t.style.marginLeft = TW(wa(ind, 'w')) + 'px';
    if (grid.length) { t.append(el('colgroup', {}, ...grid.map((w) => { const c = el('col'); c.style.width = w + 'px'; return c; }))); t.style.width = grid.reduce((a, b) => a + b, 0) + 'px'; }
    const rows = kids(tbl, 'tr');
    // Grid position of every cell, for vertical merges
    const layout = rows.map((tr) => {
      let col = Number(wa(first(kids(tr, 'trPr')[0], 'gridBefore'), 'val') || 0);
      return kids(tr, 'tc').map((tc) => { const span = Number(val(first(kids(tc, 'tcPr')[0], 'gridSpan')) || 1); const at = col; col += span; return { tc, at, span }; });
    });
    const vm = (c) => { const v = first(kids(c.tc, 'tcPr')[0], 'vMerge'); return v ? (val(v) === 'restart' ? 'restart' : 'continue') : null; };
    const tbody = el('tbody');
    layout.forEach((cells, ri) => {
      const tr = el('tr');
      const trPr = kids(rows[ri], 'trPr')[0];
      const hgt = first(trPr, 'trHeight');
      if (hgt) tr.style.height = TW(wa(hgt, 'val')) + 'px';
      const rowCond = [ri === 0 && firstRow && cond.firstRow, ri === rows.length - 1 && lastRow && cond.lastRow, !noBand && !(ri === 0 && firstRow) && cond[((ri - (firstRow ? 1 : 0)) % 2 === 0) ? 'band1Horz' : 'band2Horz']].filter(Boolean);
      cells.forEach((c, ci) => {
        if (vm(c) === 'continue') return;
        const td = el('td');
        if (c.span > 1) td.colSpan = c.span;
        if (vm(c) === 'restart') {
          let n = 1;
          while (layout[ri + n]?.some((x) => x.at === c.at && vm(x) === 'continue')) n++;
          if (n > 1) td.rowSpan = n;
        }
        const tcPr = kids(c.tc, 'tcPr')[0];
        const conds = [...rowCond, ci === 0 && firstCol && cond.firstCol].filter(Boolean);
        const bg = [...tChain.map((s) => fillOf(first(s.tcPr, 'shd'), doc)), ...conds.map((x) => fillOf(first(x.tcPr, 'shd'), doc)), fillOf(first(tcPr, 'shd'), doc)].filter(Boolean).pop();
        if (bg) td.style.backgroundColor = bg;
        const va = val(first(tcPr, 'vAlign'));
        td.style.verticalAlign = va === 'center' ? 'middle' : va === 'bottom' ? 'bottom' : 'top';
        td.style.padding = `${cellMar.top}px ${cellMar.right}px ${cellMar.bottom}px ${cellMar.left}px`;
        const own = Object.fromEntries([...(first(tcPr, 'tcBorders')?.children || [])].map((b) => [b.localName, b]));
        const condB = Object.assign({}, ...conds.map((x) => Object.fromEntries([...(first(x.tcPr, 'tcBorders')?.children || [])].map((b) => [b.localName, b]))));
        const lastC = c.at + c.span >= Math.max(grid.length, ...cells.map((x) => x.at + x.span));
        const edge = {
          top: own.top || condB.top || (ri === 0 ? borders.top : borders.insideH),
          bottom: own.bottom || condB.bottom || (ri + (td.rowSpan || 1) >= rows.length ? borders.bottom : borders.insideH),
          left: own.left || own.start || condB.left || (c.at === 0 ? borders.left || borders.start : borders.insideV),
          right: own.right || own.end || condB.right || (lastC ? borders.right || borders.end : borders.insideV),
        };
        for (const [side, b] of Object.entries(edge)) td.style['border' + side[0].toUpperCase() + side.slice(1)] = borderCss(b, doc);
        const cctx = { tableP: [...tChain.map((s) => s.pPr), ...conds.map((x) => x.pPr)].filter(Boolean), tableR: [...tChain.map((s) => s.rPr), ...conds.map((x) => x.rPr)].filter(Boolean) };
        blocks(doc, c.tc.children, td, cctx);
        tr.append(td);
      });
      tbody.append(tr);
    });
    t.append(tbody);
    return t;
  }

  // Paragraphs and tables, in order. Returns page breaks as markers so the caller can start a new sheet.
  function blocks(doc, nodes, out, ctx, onBreak) {
    let prev = null;
    for (const n of nodes) {
      const name = n.localName;
      if (name === 'p') {
        const p = paragraph(doc, n, ctx, prev);
        if (p.pageBreakBefore && onBreak) out = onBreak();
        out.append(p.node);
        prev = p;
        if ((p.pageBreakAfter || p.sect) && onBreak) out = onBreak(p.sect);
      } else if (name === 'tbl') { out.append(table(doc, n, ctx)); prev = null; }
      else if (name === 'sdt') out = blocks(doc, kids(n, 'sdtContent')[0]?.children || [], out, ctx, onBreak) || out;
      else if (name === 'customXml') out = blocks(doc, n.children, out, ctx, onBreak) || out;
    }
    return out;
  }

  // A sheet of paper with a section's page size and margins
  function sheet(sect) {
    const pg = first(sect, 'pgSz'), mar = first(sect, 'pgMar');
    const W = TW(wa(pg, 'w') || 11906), H = TW(wa(pg, 'h') || 16838);
    const page = el('div', { className: 'wv-page' });
    Object.assign(page.style, {
      width: W + 'px', minHeight: H + 'px',
      padding: `${TW(wa(mar, 'top') ?? 1440)}px ${TW(wa(mar, 'right') ?? 1440)}px ${TW(wa(mar, 'bottom') ?? 1440)}px ${TW(wa(mar, 'left') ?? 1440)}px`,
    });
    const cols = Number(wa(first(sect, 'cols'), 'num') || 1);
    if (cols > 1) { page.style.columnCount = cols; page.style.columnGap = TW(wa(first(sect, 'cols'), 'space') || 720) + 'px'; }
    return { page, W };
  }

  async function build(doc) {
    doc.counters = new Map();
    const body = first(doc.main, 'body');
    const finalSect = kids(body, 'sectPr')[0];
    const pages = el('div', { className: 'wv-pages' });
    // Sections are described at their end; find each paragraph's section by looking ahead
    const sects = [];
    for (const p of kids(body, 'p')) { const sp = first(kids(p, 'pPr')[0], 'sectPr'); if (sp) sects.push(sp); }
    let si = 0;
    const next = () => { const { page, W } = sheet(sects[si] || finalSect); pages.append(page); doc.W = Math.max(doc.W || 0, W); return page; };
    const firstPage = next();
    blocks(doc, [...body.children].filter((c) => c.localName !== 'sectPr'), firstPage, {}, (sect) => {
      if (sect) {
        si++;
        // A continuous section break carries on down the same sheet
        if (val(first(sects[si] || finalSect, 'type')) === 'continuous') return pages.lastElementChild;
      }
      return next();
    });
    // A trailing empty sheet left by a final page break
    const last = pages.lastElementChild;
    if (pages.children.length > 1 && !last.textContent.trim() && !last.querySelector('img, table')) last.remove();
    return pages;
  }

  // Draw the document into frame, scaled to its width. onMissing runs when the original is not on this device.
  async function mount(fileId, frame, onMissing) {
    const doc = await open(fileId);
    if (!doc) { onMissing(); return; }
    let pages;
    try { pages = await build(doc); } catch { onMissing(); return; }
    frame.replaceChildren(pages);
    // zoom (not a transform) so the scaled sheets take up their real space: nothing is clipped, and touch scrolling
    // on iOS passes through to the reader
    const fit = () => { pages.style.zoom = String(Math.min(1, frame.clientWidth / (doc.W + 32))); };
    fit();
    new ResizeObserver(() => requestAnimationFrame(fit)).observe(frame);
  }

  return { mount };
})();
