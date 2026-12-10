/* Slide view: draws each PowerPoint slide as it looks, from the original .pptx kept on this device.
   Pictures (with their crop), text boxes, shapes, lines and arrows sit at their real positions and sizes, on the
   slide's background and the template's own pictures and shapes. Theme colours and fonts, tables, charts
   (bar, column, line, area, pie, doughnut, scatter) and SmartArt are drawn too. Each slide is laid out at its
   real size in CSS pixels (1 px = 9525 EMU) and scaled to fit the reader. Slides are drawn as they scroll near.
   Uses the zip and XML helpers in docs.js. */
/* global readZip, all, first, kids, attr, rid, rels, docStore, el, IMG_TYPES */

const SlideView = (() => {
  const EMU = 9525;
  const px = (v) => Number(v || 0) / EMU;
  const pt = (v) => (v * 96) / 72; // points to CSS pixels
  const BASE = { ox: 0, oy: 0, sx: 1 / EMU, sy: 1 / EMU };
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const S = (tag, attrs = {}, ...children) => {
    const n = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v);
    n.append(...children.filter((c) => c != null));
    return n;
  };
  let uid = 0;

  /* ---------- Colours ---------- */

  const OFFICE = { dk1: '000000', lt1: 'FFFFFF', dk2: '44546A', lt2: 'E7E6E6', accent1: '4472C4', accent2: 'ED7D31', accent3: 'A5A5A5', accent4: 'FFC000', accent5: '5B9BD5', accent6: '70AD47', hlink: '0563C1', folHlink: '954F72' };
  const MAP = { bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2' };
  const PRST = { black: '000000', white: 'FFFFFF', red: 'FF0000', green: '008000', blue: '0000FF', yellow: 'FFFF00', gray: '808080', grey: '808080', dkGray: 'A9A9A9', ltGray: 'D3D3D3', orange: 'FFA500' };
  const DEFAULT_CX = { scheme: OFFICE, clrMap: MAP, fonts: { major: 'Calibri Light', minor: 'Calibri' } };

  function toHsl([r, g, b]) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min, s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h / 6, s, l];
  }
  function fromHsl([h, s, l]) {
    if (!s) return [l * 255, l * 255, l * 255];
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    const f = (t) => { t = (t + 1) % 1; return 255 * (t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p); };
    return [f(h + 1 / 3), f(h), f(h - 1 / 3)];
  }
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));

  // A DrawingML colour element (srgbClr, schemeClr...) with its modifiers (lumMod, tint, alpha...) as CSS.
  function colorOf(c, cx) {
    if (!c) return null;
    let hex;
    const n = c.localName;
    if (n === 'srgbClr') hex = attr(c, 'val');
    else if (n === 'schemeClr') { const v = attr(c, 'val'); hex = cx.scheme[cx.clrMap[v] || v] || cx.scheme[v === 'phClr' ? 'accent1' : '']; }
    else if (n === 'sysClr') hex = attr(c, 'lastClr') || (attr(c, 'val') === 'window' ? 'FFFFFF' : '000000');
    else if (n === 'prstClr') hex = PRST[attr(c, 'val')] || '000000';
    else if (n === 'scrgbClr') hex = ['r', 'g', 'b'].map((k) => Math.round(clamp(Number(attr(c, k)) / 100000) * 255).toString(16).padStart(2, '0')).join('');
    if (!hex || !/^[0-9a-f]{6}$/i.test(hex)) return null;
    let rgb = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
    let a = 1;
    for (const m of c.children) {
      const v = Number(attr(m, 'val')) / 100000;
      if (!Number.isFinite(v)) continue;
      if (m.localName === 'alpha') a = v;
      else if (m.localName === 'tint') rgb = rgb.map((x) => x + (255 - x) * (1 - v));
      else if (m.localName === 'shade') rgb = rgb.map((x) => x * v);
      else if (['lumMod', 'lumOff', 'satMod'].includes(m.localName)) {
        const hsl = toHsl(rgb);
        if (m.localName === 'lumMod') hsl[2] = clamp(hsl[2] * v);
        if (m.localName === 'lumOff') hsl[2] = clamp(hsl[2] + v);
        if (m.localName === 'satMod') hsl[1] = clamp(hsl[1] * v);
        rgb = fromHsl(hsl);
      }
    }
    const [r, g, b] = rgb.map((x) => Math.round(clamp(x, 0, 255)));
    return a < 1 ? `rgba(${r},${g},${b},${a.toFixed(3)})` : `rgb(${r},${g},${b})`;
  }
  const theme = (name, cx) => `#${cx.scheme[cx.clrMap[name] || name] || '000000'}`;

  // Fill of an spPr, bgPr or tcPr: { none } | { css, svg, grad? } | { img } | null when it says nothing
  function fillOf(pr, cx, relMap) {
    for (const c of pr?.children || []) {
      const n = c.localName;
      if (n === 'noFill') return { none: true };
      if (n === 'solidFill') { const col = colorOf(c.firstElementChild, cx); return col ? { css: col, svg: col } : null; }
      if (n === 'gradFill') {
        const stops = all(c, 'gs').map((g) => [Number(attr(g, 'pos')) / 1000, colorOf(g.firstElementChild, cx)]).filter((s) => s[1]).sort((x, y) => x[0] - y[0]);
        if (!stops.length) return null;
        const ang = Number(attr(first(c, 'lin'), 'ang') || 0) / 60000;
        const list = stops.map(([p, col]) => `${col} ${p}%`).join(', ');
        return { css: first(c, 'path') ? `radial-gradient(circle, ${list})` : `linear-gradient(${ang + 90}deg, ${list})`, svg: stops[0][1], grad: { ang, stops } };
      }
      if (n === 'blipFill') { const path = relMap?.get(rid(first(c, 'blip')))?.path; return path ? { img: path } : null; }
      if (n === 'pattFill') { const col = colorOf(first(c, 'fgClr')?.firstElementChild, cx); return col ? { css: col, svg: col } : null; }
    }
    return null;
  }
  // A shape's theme style (p:style): fillRef, lnRef and fontRef carry a colour; index 0 means none.
  function styleColor(style, ref, cx) {
    const r = kids(style, ref)[0];
    if (!r || (ref !== 'fontRef' && attr(r, 'idx') === '0')) return null;
    return colorOf(r.firstElementChild, cx);
  }
  function lineOf(spPr, style, cx) {
    const ln = kids(spPr, 'ln')[0];
    let color = null, none = false, dash = null, head = null, tail = null;
    for (const c of ln?.children || []) {
      if (c.localName === 'noFill') none = true;
      else if (c.localName === 'solidFill') color = colorOf(c.firstElementChild, cx);
      else if (c.localName === 'gradFill') color = colorOf(first(c, 'gs')?.firstElementChild, cx);
      else if (c.localName === 'prstDash') dash = attr(c, 'val');
      else if (c.localName === 'headEnd') head = attr(c, 'type');
      else if (c.localName === 'tailEnd') tail = attr(c, 'type');
    }
    if (!none && !color && style) color = styleColor(style, 'lnRef', cx);
    if (none || !color) return null;
    const w = Math.max(0.75, px(attr(ln, 'w') ?? 9525));
    const dashes = { dash: [4, 3], sysDash: [3, 1], sysDot: [1, 1], dot: [1, 2], lgDash: [8, 3], dashDot: [4, 3, 1, 3] }[dash];
    return { color, w, dash: dashes?.map((d) => d * w).join(' '), head: head !== 'none' ? head : null, tail: tail !== 'none' ? tail : null };
  }

  /* ---------- Geometry ---------- */

  function adjust(spPr, name, dflt) {
    const g = all(first(spPr, 'avLst'), 'gd').find((x) => attr(x, 'name') === name);
    const m = attr(g, 'fmla')?.match(/^val (-?\d+)/);
    return m ? Number(m[1]) : dflt;
  }
  const poly = (pts) => 'M' + pts.map((p) => p.map((v) => +v.toFixed(2)).join(' ')).join('L') + 'Z';

  // SVG path for a preset shape in a w x h box. Unknown presets are drawn as rectangles.
  function presetPath(prst, w, h, spPr) {
    const ss = Math.min(w, h);
    const ell = `M0 ${h / 2}A${w / 2} ${h / 2} 0 1 0 ${w} ${h / 2}A${w / 2} ${h / 2} 0 1 0 0 ${h / 2}Z`;
    const rr = (r) => `M${r} 0H${w - r}A${r} ${r} 0 0 1 ${w} ${r}V${h - r}A${r} ${r} 0 0 1 ${w - r} ${h}H${r}A${r} ${r} 0 0 1 0 ${h - r}V${r}A${r} ${r} 0 0 1 ${r} 0Z`;
    const arrowH = (dir) => { // horizontal arrow pointing right (1) or left (-1)
      const a1 = adjust(spPr, 'adj1', 50000) / 100000, a2 = adjust(spPr, 'adj2', 50000) / 100000;
      const y1 = h / 2 - (h * a1) / 2, y2 = h / 2 + (h * a1) / 2, x1 = w - ss * a2;
      const pts = [[0, y1], [x1, y1], [x1, 0], [w, h / 2], [x1, h], [x1, y2], [0, y2]];
      return poly(dir > 0 ? pts : pts.map(([x, y]) => [w - x, y]));
    };
    const arrowV = (dir) => {
      const a1 = adjust(spPr, 'adj1', 50000) / 100000, a2 = adjust(spPr, 'adj2', 50000) / 100000;
      const x1 = w / 2 - (w * a1) / 2, x2 = w / 2 + (w * a1) / 2, y1 = h - ss * a2;
      const pts = [[x1, 0], [x2, 0], [x2, y1], [w, y1], [w / 2, h], [0, y1], [x1, y1]];
      return poly(dir > 0 ? pts : pts.map(([x, y]) => [x, h - y]));
    };
    const star = (n, inner) => poly(Array.from({ length: n * 2 }, (_, i) => {
      const r = i % 2 ? inner : 1, a = (Math.PI * i) / n - Math.PI / 2;
      return [w / 2 + (w / 2) * r * Math.cos(a), h / 2 + (h / 2) * r * Math.sin(a)];
    }));
    switch (prst) {
      case 'ellipse': case 'flowChartConnector': case 'wedgeEllipseCallout': case 'donut': case 'pie': case 'chord': return ell;
      case 'cloud': case 'cloudCallout': { // scalloped edge: bumps along an ellipse
        const n = 11, pts = Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2; return [w / 2 + w * 0.42 * Math.cos(a), h / 2 + h * 0.4 * Math.sin(a)]; });
        return 'M' + pts[0].join(' ') + pts.map((_, i) => { const q = pts[(i + 1) % n]; const r = Math.hypot(q[0] - pts[i][0], q[1] - pts[i][1]) * 0.62; return `A${r} ${r} 0 0 1 ${q.join(' ')}`; }).join('') + 'Z';
      }
      case 'roundRect': case 'flowChartAlternateProcess': case 'wedgeRoundRectCallout': case 'round1Rect': case 'round2SameRect': case 'round2DiagRect': case 'snipRoundRect':
        return rr(Math.min(ss / 2, (ss * adjust(spPr, 'adj', 16667)) / 100000));
      case 'flowChartTerminator': return rr(Math.min(h / 2, w / 2));
      case 'triangle': case 'flowChartExtract': { const a = (w * adjust(spPr, 'adj', 50000)) / 100000; return poly([[a, 0], [w, h], [0, h]]); }
      case 'flowChartMerge': return poly([[0, 0], [w, 0], [w / 2, h]]);
      case 'rtTriangle': return poly([[0, 0], [w, h], [0, h]]);
      case 'diamond': case 'flowChartDecision': return poly([[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]]);
      case 'parallelogram': case 'flowChartInputOutput': { const a = Math.min(w, (ss * adjust(spPr, 'adj', 25000)) / 100000); return poly([[a, 0], [w, 0], [w - a, h], [0, h]]); }
      case 'trapezoid': case 'flowChartManualOperation': { const a = Math.min(w / 2, (ss * adjust(spPr, 'adj', 25000)) / 100000); return poly([[a, 0], [w - a, 0], [w, h], [0, h]]); }
      case 'pentagon': return poly([[w / 2, 0], [w, h * 0.38], [w * 0.81, h], [w * 0.19, h], [0, h * 0.38]]);
      case 'hexagon': case 'flowChartPreparation': { const a = Math.min(w / 2, (ss * adjust(spPr, 'adj', 25000)) / 100000); return poly([[a, 0], [w - a, 0], [w, h / 2], [w - a, h], [a, h], [0, h / 2]]); }
      case 'octagon': { const a = (ss * adjust(spPr, 'adj', 29289)) / 100000; return poly([[a, 0], [w - a, 0], [w, a], [w, h - a], [w - a, h], [a, h], [0, h - a], [0, a]]); }
      case 'homePlate': { const a = Math.min(w, (ss * adjust(spPr, 'adj', 50000)) / 100000); return poly([[0, 0], [w - a, 0], [w, h / 2], [w - a, h], [0, h]]); }
      case 'chevron': { const a = Math.min(w, (ss * adjust(spPr, 'adj', 50000)) / 100000); return poly([[0, 0], [w - a, 0], [w, h / 2], [w - a, h], [0, h], [a, h / 2]]); }
      case 'rightArrow': case 'stripedRightArrow': case 'notchedRightArrow': return arrowH(1);
      case 'leftArrow': return arrowH(-1);
      case 'downArrow': return arrowV(1);
      case 'upArrow': return arrowV(-1);
      case 'leftRightArrow': {
        const a1 = adjust(spPr, 'adj1', 50000) / 100000, a2 = Math.min(w / 2, (ss * adjust(spPr, 'adj2', 50000)) / 100000);
        const y1 = h / 2 - (h * a1) / 2, y2 = h / 2 + (h * a1) / 2;
        return poly([[0, h / 2], [a2, 0], [a2, y1], [w - a2, y1], [w - a2, 0], [w, h / 2], [w - a2, h], [w - a2, y2], [a2, y2], [a2, h]]);
      }
      case 'plus': case 'flowChartOr': { const a = (ss * adjust(spPr, 'adj', 25000)) / 100000; return poly([[a, 0], [w - a, 0], [w - a, a], [w, a], [w, h - a], [w - a, h - a], [w - a, h], [a, h], [a, h - a], [0, h - a], [0, a], [a, a]]); }
      case 'corner': { // L-shape
        const dy = (ss * adjust(spPr, 'adj1', 50000)) / 100000, dx = (ss * adjust(spPr, 'adj2', 50000)) / 100000;
        return poly([[0, 0], [dx, 0], [dx, h - dy], [w, h - dy], [w, h], [0, h]]);
      }
      case 'mathPlus': case 'mathMultiply': { // a cross, turned 45 degrees for multiply
        const k = (ss * adjust(spPr, 'adj1', 23520)) / 200000, a = ss * (prst === 'mathMultiply' ? 0.5 : 0.44);
        const turn = prst === 'mathMultiply' ? Math.PI / 4 : 0;
        return poly([[-k, -a], [k, -a], [k, -k], [a, -k], [a, k], [k, k], [k, a], [-k, a], [-k, k], [-a, k], [-a, -k], [-k, -k]].map(([x, y]) => {
          const rx = x * Math.cos(turn) - y * Math.sin(turn), ry = x * Math.sin(turn) + y * Math.cos(turn);
          return [w / 2 + (rx * w) / ss, h / 2 + (ry * h) / ss];
        }));
      }
      case 'mathMinus': { const k = (h * adjust(spPr, 'adj1', 23520)) / 200000; return poly([[w * 0.06, h / 2 - k], [w * 0.94, h / 2 - k], [w * 0.94, h / 2 + k], [w * 0.06, h / 2 + k]]); }
      case 'mathEqual': {
        const k = (h * adjust(spPr, 'adj1', 23520)) / 100000, g = (h * adjust(spPr, 'adj2', 11760)) / 200000;
        return poly([[w * 0.06, h / 2 - g - k], [w * 0.94, h / 2 - g - k], [w * 0.94, h / 2 - g], [w * 0.06, h / 2 - g]]) + poly([[w * 0.06, h / 2 + g], [w * 0.94, h / 2 + g], [w * 0.94, h / 2 + g + k], [w * 0.06, h / 2 + g + k]]);
      }
      case 'star5': return star(5, 0.38);
      case 'star4': return star(4, 0.38);
      case 'star6': return star(6, 0.58);
      case 'snip1Rect': { const a = (ss * adjust(spPr, 'adj', 16667)) / 100000; return poly([[0, 0], [w - a, 0], [w, a], [w, h], [0, h]]); }
      case 'snip2SameRect': { const a = (ss * adjust(spPr, 'adj1', 16667)) / 100000; return poly([[a, 0], [w - a, 0], [w, a], [w, h], [0, h], [0, a]]); }
      case 'flowChartDocument': return `M0 0H${w}V${h * 0.83}C${w * 0.7} ${h * 0.6} ${w * 0.4} ${h * 1.1} 0 ${h * 0.9}Z`;
      case 'flowChartPunchedCard': { const a = w * 0.2; return poly([[a, 0], [w, 0], [w, h], [0, h], [0, a * (h / w)]]); }
      case 'can': case 'flowChartMagneticDisk': { const ry = Math.min(h / 4, (ss * adjust(spPr, 'adj', 25000)) / 200000); return `M0 ${ry}A${w / 2} ${ry} 0 0 1 ${w} ${ry}V${h - ry}A${w / 2} ${ry} 0 0 1 0 ${h - ry}Z M0 ${ry}A${w / 2} ${ry} 0 0 0 ${w} ${ry}`; }
      default: return `M0 0H${w}V${h}H0Z`;
    }
  }

  // Freeform shapes (custGeom): moveTo, lnTo, cubicBezTo, quadBezTo, arcTo and close, scaled to the box.
  function customPath(cust, w, h) {
    let d = '';
    for (const path of all(first(cust, 'pathLst'), 'path')) {
      const pw = Number(attr(path, 'w')) || w * EMU, ph = Number(attr(path, 'h')) || h * EMU;
      const P = (p) => [(Number(attr(p, 'x')) * w) / pw, (Number(attr(p, 'y')) * h) / ph];
      let cur = [0, 0];
      for (const c of path.children) {
        const pts = all(c, 'pt').map(P);
        if (c.localName === 'moveTo' && pts[0]) { d += `M${pts[0].join(' ')}`; cur = pts[0]; }
        else if (c.localName === 'lnTo' && pts[0]) { d += `L${pts[0].join(' ')}`; cur = pts[0]; }
        else if (c.localName === 'cubicBezTo' && pts.length === 3) { d += `C${pts.flat().join(' ')}`; cur = pts[2]; }
        else if (c.localName === 'quadBezTo' && pts.length === 2) { d += `Q${pts.flat().join(' ')}`; cur = pts[1]; }
        else if (c.localName === 'arcTo') {
          const wr = (Number(attr(c, 'wR')) * w) / pw, hr = (Number(attr(c, 'hR')) * h) / ph;
          const st = (Number(attr(c, 'stAng')) / 60000) * (Math.PI / 180), sw = (Number(attr(c, 'swAng')) / 60000) * (Math.PI / 180);
          const cxp = cur[0] - wr * Math.cos(st), cyp = cur[1] - hr * Math.sin(st);
          const end = [cxp + wr * Math.cos(st + sw), cyp + hr * Math.sin(st + sw)];
          d += `A${wr} ${hr} 0 ${Math.abs(sw) > Math.PI ? 1 : 0} ${sw > 0 ? 1 : 0} ${end.join(' ')}`;
          cur = end;
        } else if (c.localName === 'close') d += 'Z';
      }
    }
    return d;
  }

  /* ---------- Text ---------- */

  const WINGDINGS = { '§': '■', 'Ø': '➢', 'ü': '✓', 'q': '❑', 'v': '❖', 'n': '■', 'l': '●', 'Ÿ': '•', 'o': '○', 'w': '◆' };
  const autoNum = (type = 'arabicPeriod', n) => {
    const roman = (k) => [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']].reduce((s, [v, r]) => { while (k >= v) { s += r; k -= v; } return s; }, '');
    let s = type.startsWith('alpha') ? String.fromCharCode(96 + (((n - 1) % 26) + 1)) : type.startsWith('roman') ? roman(n) : String(n);
    if (/Uc/.test(type)) s = s.toUpperCase();
    return /ParenBoth/.test(type) ? `(${s})` : /ParenR/.test(type) ? `${s})` : /Period/.test(type) ? `${s}.` : s;
  };

  function applyRPr(R, n, cx) {
    if (!n) return;
    if (attr(n, 'sz') != null) R.sz = Number(attr(n, 'sz')) / 100;
    if (attr(n, 'b') != null) R.b = ['1', 'true'].includes(attr(n, 'b'));
    if (attr(n, 'i') != null) R.i = ['1', 'true'].includes(attr(n, 'i'));
    if (attr(n, 'u') != null) R.u = attr(n, 'u') !== 'none';
    if (attr(n, 'strike') != null) R.strike = attr(n, 'strike') !== 'noStrike';
    if (attr(n, 'baseline') != null) R.base = Number(attr(n, 'baseline')) / 1000;
    if (attr(n, 'cap') != null) R.caps = attr(n, 'cap') === 'all';
    for (const c of n.children) {
      if (c.localName === 'solidFill') R.color = colorOf(c.firstElementChild, cx) || R.color;
      else if (c.localName === 'gradFill') R.color = colorOf(first(c, 'gs')?.firstElementChild, cx) || R.color;
      else if (c.localName === 'latin') R.font = attr(c, 'typeface');
    }
  }
  function applyPPr(P, n, cx) {
    if (!n) return;
    if (attr(n, 'algn') != null) P.algn = attr(n, 'algn');
    if (attr(n, 'marL') != null) P.marL = Number(attr(n, 'marL'));
    if (attr(n, 'indent') != null) P.indent = Number(attr(n, 'indent'));
    for (const c of n.children) {
      const pct = Number(attr(first(c, 'spcPct'), 'val')) / 100000, pts = Number(attr(first(c, 'spcPts'), 'val')) / 100;
      switch (c.localName) {
        case 'lnSpc': P.ln = first(c, 'spcPts') ? { pts } : { pct }; break;
        case 'spcBef': P.bef = first(c, 'spcPts') ? { pts } : { pct }; break;
        case 'spcAft': P.aft = first(c, 'spcPts') ? { pts } : { pct }; break;
        case 'buNone': P.bu = 'none'; break;
        case 'buChar': P.bu = { char: attr(c, 'char') || '•' }; break;
        case 'buAutoNum': P.bu = { auto: attr(c, 'type'), start: Number(attr(c, 'startAt') || 1) }; break;
        case 'buBlip': P.bu = { char: '•' }; break;
        case 'buClr': P.buClr = colorOf(c.firstElementChild, cx); break;
        case 'buClrTx': P.buClr = null; break;
        case 'buSzPct': P.buSz = Number(attr(c, 'val')) / 100000; break;
        case 'buFont': P.buFont = attr(c, 'typeface'); break;
        case 'defRPr': applyRPr(P.r, c, cx); break;
      }
    }
  }
  const lvlOf = (list, lvl) => list && [kids(list, 'defPPr')[0], kids(list, `lvl${lvl + 1}pPr`)[0]];
  const fontStack = (face, cx) => {
    const f = face?.startsWith('+mj') ? cx.fonts.major : face?.startsWith('+mn') ? cx.fonts.minor : face;
    return `${f ? `"${f}", ` : ''}Calibri, Carlito, "Segoe UI", Helvetica, Arial, sans-serif`;
  };

  // o: { base: master text style (titleStyle, bodyStyle or otherStyle), fontColor: from the shape's theme style,
  //      chain: list styles from master placeholder up to the shape's own, bodyPrs: same order, cell: inside a table }
  function renderText(txBody, o, cx) {
    const bp = {};
    let scale = 1, lnRed = 0;
    for (const b of o.bodyPrs) {
      if (!b) continue;
      for (const a of ['lIns', 'tIns', 'rIns', 'bIns', 'anchor', 'wrap', 'vert']) if (attr(b, a) != null) bp[a] = attr(b, a);
      const fit = kids(b, 'normAutofit')[0];
      if (fit) { scale = Number(attr(fit, 'fontScale') || 100000) / 100000; lnRed = Number(attr(fit, 'lnSpcReduction') || 0) / 100000; }
    }
    const box = el('div', { className: o.cell ? 'sv-text sv-cell-text' : 'sv-text' });
    if (!o.cell) box.style.padding = `${px(bp.tIns ?? 45720)}px ${px(bp.rIns ?? 91440)}px ${px(bp.bIns ?? 45720)}px ${px(bp.lIns ?? 91440)}px`;
    box.style.justifyContent = { ctr: 'center', b: 'flex-end' }[bp.anchor] || 'flex-start';
    if (bp.wrap === 'none') box.style.whiteSpace = 'pre';
    if (bp.vert === 'vert' || bp.vert === 'eaVert') box.style.writingMode = 'vertical-rl';
    if (bp.vert === 'vert270') { box.style.writingMode = 'vertical-rl'; box.style.transform = 'rotate(180deg)'; }

    const counters = [];
    for (const p of kids(txBody, 'p')) {
      const pPr = kids(p, 'pPr')[0];
      const lvl = Number(attr(pPr, 'lvl') || 0);
      const P = { r: {} };
      for (const n of lvlOf(o.base, lvl) || []) applyPPr(P, n, cx);
      if (o.fontColor) P.r.color = o.fontColor;
      for (const list of o.chain) for (const n of lvlOf(list, lvl) || []) applyPPr(P, n, cx);
      applyPPr(P, pPr, cx);

      const pe = el('p', { className: 'sv-p' });
      let firstColor = null, hasText = false;
      for (const c of p.children) {
        if (c.localName === 'r' || c.localName === 'fld') {
          const R = { ...P.r };
          applyRPr(R, kids(c, 'rPr')[0], cx);
          if (first(kids(c, 'rPr')[0], 'hlinkClick')) { R.color = theme('hlink', cx); R.u = true; } // links look like links
          const t = kids(c, 't')[0]?.textContent || '';
          if (!t) continue;
          hasText = true;
          firstColor ??= R.color;
          const span = el('span', { textContent: R.caps ? t.toUpperCase() : t });
          const size = pt((R.sz ?? 18) * scale) * (R.base ? 0.65 : 1);
          span.style.fontSize = size + 'px';
          if (R.b != null) span.style.fontWeight = R.b ? '700' : '400';
          if (R.i) span.style.fontStyle = 'italic';
          if (R.u || R.strike) span.style.textDecoration = [R.u && 'underline', R.strike && 'line-through'].filter(Boolean).join(' ');
          if (R.color) span.style.color = R.color;
          span.style.fontFamily = fontStack(R.font, cx);
          if (R.base) span.style.verticalAlign = R.base > 0 ? 'super' : 'sub';
          pe.append(span);
        } else if (c.localName === 'br') pe.append(el('br'));
      }
      const ER = { ...P.r };
      applyRPr(ER, kids(p, 'endParaRPr')[0], cx);
      const fs = pt((ER.sz ?? P.r.sz ?? 18) * scale);
      pe.style.fontSize = fs + 'px';
      pe.style.fontFamily = fontStack(P.r.font, cx);
      if (!hasText) pe.append('​');

      const bu = P.bu && P.bu !== 'none' && hasText ? P.bu : null;
      if (bu?.auto) {
        counters[lvl] = (counters[lvl] ?? bu.start - 1) + 1;
        counters.length = lvl + 1;
      } else counters.length = lvl;
      if (bu) {
        const symbol = /wingdings|symbol/i.test(P.buFont || '');
        const char = bu.auto ? autoNum(bu.auto, counters[lvl]) : symbol ? WINGDINGS[bu.char] || '•' : bu.char;
        const b = el('span', { className: 'sv-bu', textContent: char });
        b.style.minWidth = Math.max(0, -px(P.indent || 0)) + 'px';
        b.style.color = P.buClr || firstColor || '';
        if (P.buSz) b.style.fontSize = P.buSz * 100 + '%';
        pe.prepend(b);
      }
      const align = { ctr: 'center', r: 'right', just: 'justify', dist: 'justify' }[P.algn];
      if (align) pe.style.textAlign = align;
      if (P.marL) pe.style.paddingLeft = px(P.marL) + 'px';
      if (P.indent) pe.style.textIndent = px(P.indent) + 'px';
      if (P.ln?.pct) pe.style.lineHeight = String(1.2 * P.ln.pct * (1 - lnRed));
      else if (P.ln?.pts) pe.style.lineHeight = pt(P.ln.pts) + 'px';
      else if (lnRed) pe.style.lineHeight = String(1.2 * (1 - lnRed));
      const gap = (s) => (s?.pts ? pt(s.pts) : s?.pct ? s.pct * fs * 1.2 : 0);
      if (gap(P.bef)) pe.style.marginTop = gap(P.bef) + 'px';
      if (gap(P.aft)) pe.style.marginBottom = gap(P.aft) + 'px';
      box.append(pe);
    }
    return box;
  }

  /* ---------- Shapes ---------- */

  const phOf = (node) => {
    const nv = [...node.children].find((c) => c.localName.startsWith('nv'));
    return nv ? first(nv, 'ph') : null;
  };
  const norm = (t) => (t === 'ctrTitle' ? 'title' : !t || t === 'obj' ? 'body' : t);
  function phMatch(inf, type, idx, master) {
    if (!inf) return null;
    if (!master && idx != null) { const hit = inf.phs.find((p) => p.idx === idx); if (hit) return hit.node; }
    let want = norm(type);
    if (master && !['title', 'dt', 'ftr', 'sldNum'].includes(want)) want = 'body';
    return inf.phs.find((p) => norm(p.type) === want)?.node || (want === 'subTitle' ? inf.phs.find((p) => norm(p.type) === 'body')?.node : null) || null;
  }
  const xfrmOf = (node) => {
    const pr = kids(node, 'spPr')[0] || kids(node, 'grpSpPr')[0];
    return (pr && kids(pr, 'xfrm')[0]) || kids(node, 'xfrm')[0] || null;
  };
  function boxOf(x, T) {
    const off = kids(x, 'off')[0], ext = kids(x, 'ext')[0];
    if (!off || !ext) return null;
    return {
      x: T.ox + Number(attr(off, 'x')) * T.sx, y: T.oy + Number(attr(off, 'y')) * T.sy,
      w: Number(attr(ext, 'cx')) * T.sx, h: Number(attr(ext, 'cy')) * T.sy,
      rot: Number(attr(x, 'rot') || 0) / 60000, fh: attr(x, 'flipH') === '1', fv: attr(x, 'flipV') === '1',
    };
  }
  function place(node, b) {
    Object.assign(node.style, { left: b.x + 'px', top: b.y + 'px', width: Math.max(b.w, 0.01) + 'px', height: Math.max(b.h, 0.01) + 'px' });
    if (b.rot) node.style.transform = `rotate(${b.rot}deg)`;
  }
  const flip = (b) => (b.fh || b.fv ? `scale(${b.fh ? -1 : 1}, ${b.fv ? -1 : 1})` : '');

  function setImage(deck, path, apply) {
    deck.url(path).then((u) => { if (u) apply(u); });
  }

  // Inherited placeholders for a slide shape: [layout placeholder, master placeholder]
  function inherited(n, ctx) {
    const ph = phOf(n);
    if (!ph || !ctx.inherit) return [null, null];
    const type = attr(ph, 'type'), idx = attr(ph, 'idx');
    const lay = phMatch(ctx.layout, type, idx, false);
    const mas = phMatch(ctx.master, lay ? attr(phOf(lay), 'type') : type, null, true);
    return [lay, mas];
  }

  function shapeText(n, ctx, ph, lay, mas, style) {
    const tx = kids(n, 'txBody')[0];
    if (!tx || !all(tx, 't').some((t) => t.textContent.trim())) return null;
    const type = norm(attr(ph, 'type'));
    const styles = ctx.master?.txStyles || {};
    const base = !ph ? styles.other : type === 'title' ? styles.title : ['dt', 'ftr', 'sldNum'].includes(type) ? styles.other : styles.body;
    const lstOf = (s) => s && kids(kids(s, 'txBody')[0], 'lstStyle')[0];
    const bodyOf = (s) => s && kids(kids(s, 'txBody')[0], 'bodyPr')[0];
    return renderText(tx, {
      base, fontColor: style && styleColor(style, 'fontRef', ctx.cx),
      chain: [lstOf(mas), lstOf(lay), kids(tx, 'lstStyle')[0]].filter(Boolean),
      bodyPrs: [bodyOf(mas), bodyOf(lay), kids(tx, 'bodyPr')[0]],
    }, ctx.cx);
  }

  const SIMPLE = { rect: 0, flowChartProcess: 0, flowChartPredefinedProcess: 0, flowChartAlternateProcess: 1, roundRect: 1, ellipse: 2, flowChartConnector: 2, flowChartTerminator: 3 };

  function lineSvg(prst, b, line) {
    const { w, h } = b;
    const d = /^bent/.test(prst) ? `M0 0L${w / 2} 0L${w / 2} ${h}L${w} ${h}` : /^curved/.test(prst) ? `M0 0C${w / 2} 0 ${w / 2} ${h} ${w} ${h}` : `M0 0L${w} ${h}`;
    const id = 'sv' + ++uid;
    const marker = (type, end) => type && S('marker', {
      id: `${id}-${end}`, viewBox: '0 0 10 10', refX: type === 'oval' ? 5 : 8, refY: 5, markerWidth: 4, markerHeight: 4, orient: 'auto-start-reverse', markerUnits: 'strokeWidth',
    }, type === 'oval' ? S('circle', { cx: 5, cy: 5, r: 4, fill: line.color }) : S('path', { d: 'M0 0L10 5L0 10Z', fill: line.color }));
    return S('svg', { width: Math.max(w, 1), height: Math.max(h, 1), viewBox: `0 0 ${Math.max(w, 1)} ${Math.max(h, 1)}`, style: `transform:${flip(b)}` },
      S('defs', {}, marker(line.head, 's'), marker(line.tail, 'e')),
      S('path', {
        d, fill: 'none', stroke: line.color, 'stroke-width': line.w, 'stroke-dasharray': line.dash, 'stroke-linecap': 'round',
        'marker-start': line.head ? `url(#${id}-s)` : null, 'marker-end': line.tail ? `url(#${id}-e)` : null,
      }));
  }

  function shapeSvg(d, b, fill, line, deck) {
    const id = 'sv' + ++uid;
    const defs = S('defs');
    let paint = 'none';
    if (fill?.grad) {
      defs.append(S('linearGradient', { id, gradientTransform: `rotate(${fill.grad.ang} .5 .5)` },
        ...fill.grad.stops.map(([p, c]) => S('stop', { offset: p + '%', 'stop-color': c }))));
      paint = `url(#${id})`;
    } else if (fill?.img) {
      const img = S('image', { width: 1, height: 1, preserveAspectRatio: 'none' });
      defs.append(S('pattern', { id, width: 1, height: 1, patternContentUnits: 'objectBoundingBox' }, img));
      setImage(deck, fill.img, (u) => img.setAttribute('href', u));
      paint = `url(#${id})`;
    } else if (fill?.svg) paint = fill.svg;
    return S('svg', { width: Math.max(b.w, 1), height: Math.max(b.h, 1), viewBox: `0 0 ${Math.max(b.w, 1)} ${Math.max(b.h, 1)}`, preserveAspectRatio: 'none', style: `transform:${flip(b)}` }, defs,
      S('path', { d, fill: paint, stroke: line?.color || 'none', 'stroke-width': line?.w, 'stroke-dasharray': line?.dash, 'stroke-linejoin': 'round' }));
  }

  function shape(n, ctx, out, T) {
    const ph = phOf(n);
    const [lay, mas] = inherited(n, ctx);
    const x = xfrmOf(n) || (lay && xfrmOf(lay)) || (mas && xfrmOf(mas));
    const b = x && boxOf(x, T);
    if (!b) return;
    const spPr = kids(n, 'spPr')[0];
    const style = kids(n, 'style')[0];
    const cust = kids(spPr, 'custGeom')[0];
    const prst = attr(kids(spPr, 'prstGeom')[0], 'prst') || (cust ? null : 'rect');
    // A placeholder takes its fill and outline from the layout, then the master, when it sets none itself.
    const styleFill = style && styleColor(style, 'fillRef', ctx.cx);
    const fill = fillOf(spPr, ctx.cx, ctx.relMap) || (styleFill && { css: styleFill, svg: styleFill })
      || (lay && fillOf(kids(lay, 'spPr')[0], ctx.cx, ctx.layout?.relMap)) || (mas && fillOf(kids(mas, 'spPr')[0], ctx.cx, ctx.master?.relMap)) || null;
    const line = lineOf(spPr, style, ctx.cx) || (!kids(spPr, 'ln')[0] && ((lay && lineOf(kids(lay, 'spPr')[0], kids(lay, 'style')[0], ctx.cx)) || (mas && lineOf(kids(mas, 'spPr')[0], kids(mas, 'style')[0], ctx.cx)))) || null;
    const wrap = el('div', { className: 'sv-shape' });
    place(wrap, b);

    const isLine = n.localName === 'cxnSp' || /^(line|straightConnector|bentConnector|curvedConnector)/.test(prst || '');
    if (isLine) { if (line) wrap.append(lineSvg(prst || 'line', b, line)); }
    else if ((fill && !fill.none) || line) {
      if (!cust && prst in SIMPLE && !(fill?.img && SIMPLE[prst] !== 0)) {
        const bg = el('div', { className: 'sv-fill' });
        if (fill?.css) bg.style.background = fill.css;
        if (fill?.img) setImage(ctx.deck, fill.img, (u) => { bg.style.backgroundImage = `url("${u}")`; bg.style.backgroundSize = '100% 100%'; });
        if (line) { bg.style.border = `${line.w}px ${line.dash ? 'dashed' : 'solid'} ${line.color}`; bg.style.margin = `${-line.w / 2}px`; }
        const k = SIMPLE[prst];
        if (k === 1) bg.style.borderRadius = (Math.min(b.w, b.h) * adjust(spPr, 'adj', 16667)) / 100000 + 'px';
        if (k === 2) bg.style.borderRadius = '50%';
        if (k === 3) bg.style.borderRadius = Math.min(b.w, b.h) / 2 + 'px';
        bg.style.transform = flip(b);
        wrap.append(bg);
      } else {
        wrap.append(shapeSvg(cust ? customPath(cust, b.w, b.h) : presetPath(prst, b.w, b.h, spPr), b, fill?.none ? null : fill, line, ctx.deck));
      }
    }
    const text = shapeText(n, ctx, ph, lay, mas, style);
    if (text) {
      const tx = kids(n, 'txXfrm')[0]; // SmartArt keeps its text box apart from the shape
      const tb = tx && boxOf(tx, T);
      if (tb) {
        const holder = el('div', { className: 'sv-shape' });
        place(holder, tb);
        holder.append(text);
        out.append(wrap, holder);
        return;
      }
      wrap.append(text);
    }
    if (wrap.childNodes.length) out.append(wrap);
  }

  function picture(n, ctx, out, T, frameBox) {
    const [lay, mas] = inherited(n, ctx);
    const x = xfrmOf(n) || (lay && xfrmOf(lay)) || (mas && xfrmOf(mas));
    const b = frameBox || (x && boxOf(x, T));
    if (!b) return;
    const bf = kids(n, 'blipFill')[0];
    const path = ctx.relMap.get(rid(first(bf, 'blip')))?.path;
    if (!path || !IMG_TYPES[path.split('.').pop().toLowerCase()]) return; // EMF and WMF cannot be shown in a browser
    const src = kids(bf, 'srcRect')[0];
    const [l, t, r, btm] = ['l', 't', 'r', 'b'].map((k) => Number(attr(src, k) || 0) / 100000);
    const wrap = el('div', { className: 'sv-shape sv-pic' });
    place(wrap, b);
    const img = el('img', { alt: attr(first(n, 'cNvPr'), 'descr') || '', loading: 'lazy', decoding: 'async' });
    const fw = 1 - l - r || 1, fhh = 1 - t - btm || 1;
    Object.assign(img.style, { width: 100 / fw + '%', height: 100 / fhh + '%', left: (-l / fw) * 100 + '%', top: (-t / fhh) * 100 + '%', transform: flip(b) });
    const spPr = kids(n, 'spPr')[0];
    const prst = attr(kids(spPr, 'prstGeom')[0], 'prst');
    if (SIMPLE[prst] === 2) wrap.style.borderRadius = '50%';
    if (SIMPLE[prst] === 1) wrap.style.borderRadius = (Math.min(b.w, b.h) * adjust(spPr, 'adj', 16667)) / 100000 + 'px';
    const line = lineOf(spPr, kids(n, 'style')[0], ctx.cx);
    if (line) wrap.style.outline = `${line.w}px solid ${line.color}`;
    wrap.append(img);
    setImage(ctx.deck, path, (u) => { img.src = u; });
    out.append(wrap);
  }

  /* ---------- Tables ---------- */

  function table(tbl, b, ctx, out) {
    const cx = ctx.cx;
    const cols = all(kids(tbl, 'tblGrid')[0], 'gridCol').map((c) => px(attr(c, 'w')));
    const tblPr = kids(tbl, 'tblPr')[0];
    const styled = Boolean(first(tblPr, 'tableStyleId')) || attr(tblPr, 'firstRow') === '1';
    const firstRow = attr(tblPr, 'firstRow') === '1', band = attr(tblPr, 'bandRow') === '1';
    const accent = theme('accent1', cx);
    const t = el('table', { className: 'sv-table' });
    Object.assign(t.style, { left: b.x + 'px', top: b.y + 'px', width: cols.reduce((a, c) => a + c, 0) + 'px' });
    t.append(el('colgroup', {}, ...cols.map((w) => { const c = el('col'); c.style.width = w + 'px'; return c; })));
    const body = el('tbody');
    kids(tbl, 'tr').forEach((tr, i) => {
      const row = el('tr');
      row.style.height = px(attr(tr, 'h')) + 'px';
      const head = firstRow && i === 0;
      for (const tc of kids(tr, 'tc')) {
        if (attr(tc, 'hMerge') === '1' || attr(tc, 'vMerge') === '1') continue;
        const tcPr = kids(tc, 'tcPr')[0];
        const td = el('td', { colSpan: Number(attr(tc, 'gridSpan') || 1), rowSpan: Number(attr(tc, 'rowSpan') || 1) });
        td.style.padding = `${px(attr(tcPr, 'marT') ?? 45720)}px ${px(attr(tcPr, 'marR') ?? 91440)}px ${px(attr(tcPr, 'marB') ?? 45720)}px ${px(attr(tcPr, 'marL') ?? 91440)}px`;
        td.style.verticalAlign = { ctr: 'middle', b: 'bottom' }[attr(tcPr, 'anchor')] || 'top';
        const fill = fillOf(tcPr, cx, ctx.relMap);
        if (fill?.css) td.style.background = fill.css;
        else if (styled && !fill?.none) td.style.background = head ? accent : band && (i - (firstRow ? 1 : 0)) % 2 === 0 ? `color-mix(in srgb, ${accent} 22%, white)` : `color-mix(in srgb, ${accent} 10%, white)`;
        for (const [side, css] of [['lnL', 'borderLeft'], ['lnR', 'borderRight'], ['lnT', 'borderTop'], ['lnB', 'borderBottom']]) {
          const ln = kids(tcPr, side)[0];
          const col = ln && colorOf(kids(ln, 'solidFill')[0]?.firstElementChild, cx);
          if (col) td.style[css] = `${Math.max(0.75, px(attr(ln, 'w') ?? 12700))}px solid ${col}`;
          else if (styled) td.style[css] = '1px solid #fff';
        }
        const txb = kids(tc, 'txBody')[0];
        if (txb) {
          td.append(renderText(txb, {
            base: ctx.master?.txStyles?.other, fontColor: head ? '#fff' : theme('tx1', cx), cell: true,
            chain: [kids(txb, 'lstStyle')[0]].filter(Boolean), bodyPrs: [kids(txb, 'bodyPr')[0]],
          }, cx));
          if (head) td.style.fontWeight = '700';
        }
        row.append(td);
      }
      body.append(row);
    });
    t.append(body);
    out.append(t);
  }

  /* ---------- Charts ---------- */

  function niceScale(min, max) {
    if (min === max) { max += 1; min = Math.min(0, min); }
    const raw = (max - min) / 5, mag = 10 ** Math.floor(Math.log10(raw)), err = raw / mag;
    const step = mag * (err >= 7.5 ? 10 : err >= 3.5 ? 5 : err >= 1.5 ? 2 : 1);
    return { lo: Math.floor(min / step) * step, hi: Math.ceil(max / step) * step, step };
  }
  const fmt = (v) => (Math.abs(v) >= 1000 ? v.toLocaleString(undefined, { maximumFractionDigits: 0 }) : String(+v.toFixed(2)));

  function chartSvg(doc, w, h, cx) {
    const svg = S('svg', { width: w, height: h, viewBox: `0 0 ${w} ${h}`, class: 'sv-chart' });
    const plot = first(doc, 'plotArea');
    const types = ['barChart', 'bar3DChart', 'lineChart', 'line3DChart', 'areaChart', 'area3DChart', 'pieChart', 'pie3DChart', 'doughnutChart', 'ofPieChart', 'scatterChart', 'radarChart', 'bubbleChart'];
    const chart = types.map((t) => kids(plot, t)[0]).find(Boolean);
    if (!chart) return svg;
    const kind = chart.localName.replace('3D', '').replace('Chart', '');
    const fs = Math.max(10, Math.min(18, h / 24));
    const ink = '#595959', grid = '#d9d9d9';
    const pts = (node) => { const o = []; for (const p of all(node, 'pt')) o[Number(attr(p, 'idx'))] = kids(p, 'v')[0]?.textContent ?? ''; return o; };
    const series = kids(chart, 'ser').map((s, i) => ({
      name: pts(kids(s, 'tx')[0]).join('') || `Series ${i + 1}`,
      cats: pts(kids(s, 'cat')[0] || kids(s, 'xVal')[0]),
      vals: pts(kids(s, 'val')[0] || kids(s, 'yVal')[0]).map(Number),
      color: fillOf(kids(s, 'spPr')[0], cx)?.svg || lineOf(kids(s, 'spPr')[0], null, cx)?.color || theme(`accent${(i % 6) + 1}`, cx),
      dPt: new Map(kids(s, 'dPt').map((d) => [Number(attr(kids(d, 'idx')[0], 'val')), fillOf(kids(d, 'spPr')[0], cx)?.svg])),
    }));
    if (!series.length) return svg;
    const T = (x, y, s, o = {}) => S('text', { x, y, 'font-size': o.size || fs, fill: ink, 'text-anchor': o.anchor || 'middle', 'font-family': 'Calibri, Carlito, "Segoe UI", Arial, sans-serif', 'font-weight': o.bold ? 700 : null }, s);

    const titleNode = first(first(doc, 'chart'), 'title');
    const autoDeleted = attr(first(doc, 'autoTitleDeleted'), 'val') === '1';
    const title = titleNode ? all(titleNode, 't').map((t) => t.textContent).join('') || (series.length === 1 ? series[0].name : '') : !autoDeleted && series.length === 1 && kind === 'pie' ? series[0].name : '';
    let top = fs * 0.8;
    if (title) { svg.append(T(w / 2, fs * 1.4, title, { size: fs * 1.25 })); top = fs * 2.4; }
    const round = ['pie', 'doughnut', 'ofPie'].includes(kind);
    const legendItems = round ? series[0].cats.map((c, i) => [c, series[0].dPt.get(i) || theme(`accent${(i % 6) + 1}`, cx)]) : series.length > 1 ? series.map((s) => [s.name, s.color]) : [];
    const legendH = legendItems.length && first(doc, 'legend') ? fs * 2 : 0;
    if (legendH) {
      const widths = legendItems.map(([n]) => fs * 1.4 + String(n).length * fs * 0.55 + fs);
      let x = Math.max(4, (w - widths.reduce((a, c) => a + c, 0)) / 2);
      legendItems.forEach(([name, color], i) => {
        svg.append(S('rect', { x, y: h - legendH / 2 - fs * 0.4, width: fs * 0.8, height: fs * 0.8, fill: color }), T(x + fs * 1.1, h - legendH / 2 + fs * 0.35, name, { anchor: 'start' }));
        x += widths[i];
      });
    }

    if (round) {
      const s = series[0];
      const vals = s.vals.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
      const total = vals.reduce((a, v) => a + v, 0) || 1;
      const r = (Math.min(w, h - top - legendH) / 2) * 0.9, cxp = w / 2, cyp = top + (h - top - legendH) / 2;
      const hole = kind === 'doughnut' ? r * (Number(attr(kids(chart, 'holeSize')[0], 'val') || 50) / 100) : 0;
      let a = -Math.PI / 2 + ((Number(attr(kids(chart, 'firstSliceAng')[0], 'val') || 0) * Math.PI) / 180);
      vals.forEach((v, i) => {
        if (!v) return;
        const sw = (v / total) * Math.PI * 2, e = a + sw, big = sw > Math.PI ? 1 : 0;
        const P = (ang, rad) => `${cxp + rad * Math.cos(ang)} ${cyp + rad * Math.sin(ang)}`;
        const d = sw >= Math.PI * 2 - 1e-6
          ? `M${P(0, r)}A${r} ${r} 0 1 1 ${P(Math.PI, r)}A${r} ${r} 0 1 1 ${P(0, r)}Z` + (hole ? `M${P(0, hole)}A${hole} ${hole} 0 1 0 ${P(Math.PI, hole)}A${hole} ${hole} 0 1 0 ${P(0, hole)}Z` : '')
          : hole ? `M${P(a, r)}A${r} ${r} 0 ${big} 1 ${P(e, r)}L${P(e, hole)}A${hole} ${hole} 0 ${big} 0 ${P(a, hole)}Z` : `M${cxp} ${cyp}L${P(a, r)}A${r} ${r} 0 ${big} 1 ${P(e, r)}Z`;
        svg.append(S('path', { d, fill: s.dPt.get(i) || theme(`accent${(i % 6) + 1}`, cx), stroke: '#fff', 'stroke-width': 1.5, 'fill-rule': 'evenodd' }));
        a = e;
      });
      return svg;
    }

    const horizontal = kind === 'bar' && attr(kids(chart, 'barDir')[0], 'val') === 'bar';
    const grouping = attr(kids(chart, 'grouping')[0], 'val') || 'clustered';
    const stacked = /stacked/i.test(grouping) && kind !== 'scatter', percent = grouping === 'percentStacked';
    const n = Math.max(...series.map((s) => Math.max(s.vals.length, s.cats.length)));
    const cats = Array.from({ length: n }, (_, i) => series[0].cats[i] ?? String(i + 1));
    const value = (s, i) => { const v = Number.isFinite(s.vals[i]) ? s.vals[i] : 0; if (!percent) return v; const sum = series.reduce((a, x) => a + Math.abs(x.vals[i] || 0), 0) || 1; return (v / sum) * 100; };
    let lo = 0, hi = 0;
    for (let i = 0; i < n; i++) {
      if (stacked) {
        let pos = 0, neg = 0;
        for (const s of series) { const v = value(s, i); if (v >= 0) pos += v; else neg += v; }
        hi = Math.max(hi, pos); lo = Math.min(lo, neg);
      } else for (const s of series) { const v = value(s, i); hi = Math.max(hi, v); lo = Math.min(lo, v); }
    }
    const sc = niceScale(lo, hi);
    const labelW = Math.max(...[sc.lo, sc.hi].map((v) => fmt(v).length)) * fs * 0.6 + fs * 0.6;
    const catLabelW = horizontal ? Math.min(w * 0.3, Math.max(...cats.map((c) => String(c).length)) * fs * 0.55 + fs) : 0;
    const L = horizontal ? catLabelW : labelW, R = w - fs, Top = top, B = h - legendH - fs * (horizontal ? 1.8 : 1.8);
    const along = (i) => (horizontal ? Top + ((B - Top) * (i + 0.5)) / n : L + ((R - L) * (i + 0.5)) / n);
    const val = (v) => (horizontal ? L + ((v - sc.lo) / (sc.hi - sc.lo)) * (R - L) : B - ((v - sc.lo) / (sc.hi - sc.lo)) * (B - Top));
    for (let v = sc.lo; v <= sc.hi + sc.step / 2; v += sc.step) {
      const p = val(v);
      svg.append(horizontal ? S('line', { x1: p, x2: p, y1: Top, y2: B, stroke: grid }) : S('line', { x1: L, x2: R, y1: p, y2: p, stroke: grid }));
      svg.append(horizontal ? T(p, B + fs * 1.2, fmt(v) + (percent ? '%' : '')) : T(L - fs * 0.4, p + fs * 0.35, fmt(v) + (percent ? '%' : ''), { anchor: 'end' }));
    }
    const every = Math.ceil(n / Math.max(1, Math.floor((horizontal ? B - Top : R - L) / (fs * (horizontal ? 1.4 : 4)))));
    cats.forEach((c, i) => {
      if (i % every) return;
      const label = String(c).length > 18 ? String(c).slice(0, 17) + '…' : String(c);
      svg.append(horizontal ? T(L - fs * 0.4, along(i) + fs * 0.35, label, { anchor: 'end' }) : T(along(i), B + fs * 1.2, label));
    });
    const band = (horizontal ? B - Top : R - L) / n;
    if (kind === 'bar') {
      const gap = Number(attr(kids(chart, 'gapWidth')[0], 'val') || 150) / 100;
      const groupW = band / (1 + gap), barW = stacked ? groupW : groupW / series.length;
      for (let i = 0; i < n; i++) {
        let pos = 0, neg = 0;
        series.forEach((s, k) => {
          const v = value(s, i);
          const from = stacked ? (v >= 0 ? pos : neg) : 0, to = from + v;
          if (stacked) { if (v >= 0) pos = to; else neg = to; }
          const a = val(Math.min(from, to)), z = val(Math.max(from, to));
          const off = along(i) - groupW / 2 + (stacked ? 0 : k * barW);
          svg.append(horizontal
            ? S('rect', { x: a, y: off, width: Math.max(0, z - a), height: barW, fill: s.dPt.get(i) || s.color })
            : S('rect', { x: off, y: z, width: barW, height: Math.max(0, a - z), fill: s.dPt.get(i) || s.color }));
        });
      }
    } else {
      const acc = new Array(n).fill(0);
      series.forEach((s) => {
        const points = cats.map((_, i) => { const v = value(s, i) + (stacked ? acc[i] : 0); if (stacked) acc[i] = v; return [along(i), val(v)]; });
        if (kind === 'area') svg.append(S('path', { d: `M${points[0][0]} ${val(Math.max(sc.lo, 0))}` + points.map((p) => `L${p.join(' ')}`).join('') + `L${points.at(-1)[0]} ${val(Math.max(sc.lo, 0))}Z`, fill: s.color, opacity: 0.85 }));
        else {
          const noLine = kind === 'scatter' && attr(kids(chart, 'scatterStyle')[0], 'val') === 'marker';
          if (!noLine) svg.append(S('polyline', { points: points.map((p) => p.join(',')).join(' '), fill: 'none', stroke: s.color, 'stroke-width': Math.max(2, fs / 6), 'stroke-linejoin': 'round' }));
          for (const p of points) svg.append(S('circle', { cx: p[0], cy: p[1], r: Math.max(2.5, fs / 5), fill: s.color }));
        }
      });
    }
    svg.append(horizontal ? S('line', { x1: val(Math.max(sc.lo, 0)), x2: val(Math.max(sc.lo, 0)), y1: Top, y2: B, stroke: '#bfbfbf' }) : S('line', { x1: L, x2: R, y1: val(Math.max(sc.lo, 0)), y2: val(Math.max(sc.lo, 0)), stroke: '#bfbfbf' }));
    return svg;
  }

  /* ---------- Walking a shape tree ---------- */

  async function renderTree(tree, ctx, out, T) {
    for (const n of tree?.children || []) await renderNode(n, ctx, out, T);
  }

  async function renderNode(n, ctx, out, T) {
    switch (n.localName) {
      case 'AlternateContent': {
        const pick = kids(n, 'Choice')[0] || kids(n, 'Fallback')[0];
        for (const c of pick?.children || []) await renderNode(c, ctx, out, T);
        return;
      }
      case 'sp': case 'cxnSp':
        if (ctx.skipPh && phOf(n)) return;
        return shape(n, ctx, out, T);
      case 'pic':
        if (ctx.skipPh && phOf(n)) return;
        return picture(n, ctx, out, T);
      case 'grpSp': {
        // shortcut: a rotated group draws its members unrotated; rare in lecture slides.
        const x = xfrmOf(n);
        const off = kids(x, 'off')[0], ext = kids(x, 'ext')[0], chOff = kids(x, 'chOff')[0], chExt = kids(x, 'chExt')[0];
        let G = T;
        if (off && ext && chOff && chExt) {
          const kx = Number(attr(ext, 'cx')) / (Number(attr(chExt, 'cx')) || 1), ky = Number(attr(ext, 'cy')) / (Number(attr(chExt, 'cy')) || 1);
          G = {
            sx: T.sx * kx, sy: T.sy * ky,
            ox: T.ox + (Number(attr(off, 'x')) - Number(attr(chOff, 'x')) * kx) * T.sx,
            oy: T.oy + (Number(attr(off, 'y')) - Number(attr(chOff, 'y')) * ky) * T.sy,
          };
        }
        for (const c of n.children) if (!['nvGrpSpPr', 'grpSpPr'].includes(c.localName)) await renderNode(c, ctx, out, G);
        return;
      }
      case 'graphicFrame': {
        if (ctx.skipPh && phOf(n)) return;
        const x = xfrmOf(n);
        const b = x && boxOf(x, T);
        if (!b) return;
        const gd = first(n, 'graphicData');
        const uri = attr(gd, 'uri') || '';
        if (uri.endsWith('/table')) return table(first(gd, 'tbl'), b, ctx, out);
        if (uri.endsWith('/chart')) {
          const path = ctx.relMap.get(rid(first(gd, 'chart')))?.path;
          const doc = path && await ctx.deck.zip.xml(path);
          if (!doc) return;
          const holder = el('div', { className: 'sv-shape' });
          place(holder, b);
          holder.append(chartSvg(doc, b.w, b.h, ctx.cx));
          out.append(holder);
          return;
        }
        if (uri.includes('/diagram')) {
          const relIds = first(gd, 'relIds');
          const dm = await ctx.deck.zip.xml(ctx.relMap.get(attr(relIds, 'r:dm'))?.path || '');
          const relId = attr(first(dm, 'dataModelExt'), 'relId');
          const path = ctx.relMap.get(relId)?.path || [...ctx.relMap.values()].find((r) => r.type === 'diagramDrawing')?.path;
          const drawing = path && await ctx.deck.zip.xml(path);
          if (!drawing) return;
          const sub = { ...ctx, relMap: await rels(ctx.deck.zip, path), inherit: false, skipPh: false };
          await renderTree(first(drawing, 'spTree'), sub, out, { ...T, ox: b.x, oy: b.y });
          return;
        }
        const pic = first(gd, 'pic'); // embedded objects keep a picture of themselves
        if (pic) picture(pic, ctx, out, T, b);
      }
    }
  }

  /* ---------- Decks and slides ---------- */

  const decks = new Map(); // file id -> Promise<deck | null>
  const ready = new Map(); // file id -> deck, once loaded

  function open(fileId) {
    if (!decks.has(fileId)) {
      decks.set(fileId, (async () => {
        const blob = await docStore.get(fileId);
        if (!blob) return null;
        const zip = await readZip(await blob.arrayBuffer());
        const pres = await zip.xml('ppt/presentation.xml');
        const size = first(pres, 'sldSz');
        const presRels = await rels(zip, 'ppt/presentation.xml');
        const urls = new Map();
        const deck = {
          zip, W: px(attr(size, 'cx') || 12192000), H: px(attr(size, 'cy') || 6858000),
          slides: all(first(pres, 'sldIdLst'), 'sldId').map((s) => presRels.get(rid(s))?.path).filter(Boolean),
          infos: new Map(), canvases: new Map(),
          url: (path) => {
            if (!urls.has(path)) {
              urls.set(path, zip.bytes(path).then((b) => b && URL.createObjectURL(new Blob([b], { type: IMG_TYPES[path.split('.').pop().toLowerCase()] || 'application/octet-stream' }))));
            }
            return urls.get(path);
          },
        };
        ready.set(fileId, deck);
        return deck;
      })().catch(() => null));
    }
    return decks.get(fileId);
  }

  function info(deck, path) {
    if (!deck.infos.has(path)) {
      deck.infos.set(path, (async () => {
        const doc = await deck.zip.xml(path);
        const relMap = await rels(deck.zip, path);
        const root = doc.documentElement;
        const tree = first(kids(root, 'cSld')[0], 'spTree');
        const phs = all(tree, 'ph').map((ph) => {
          let s = ph.parentNode;
          while (s && !['sp', 'pic', 'graphicFrame'].includes(s.localName)) s = s.parentNode;
          return { type: attr(ph, 'type') || 'body', idx: attr(ph, 'idx'), node: s };
        }).filter((p) => p.node);
        const rel = (type) => [...relMap.values()].find((r) => r.type === type)?.path;
        const out = { root, relMap, tree, phs, layout: rel('slideLayout'), master: rel('slideMaster') };
        if (root.localName === 'sldMaster') {
          const th = await deck.zip.xml(rel('theme') || '');
          const scheme = { ...OFFICE };
          for (const c of first(th, 'clrScheme')?.children || []) {
            const v = c.firstElementChild;
            const hex = attr(v, 'val') && v.localName === 'srgbClr' ? attr(v, 'val') : attr(v, 'lastClr');
            if (hex) scheme[c.localName] = hex;
          }
          const clrMap = { ...MAP };
          for (const a of kids(root, 'clrMap')[0]?.attributes || []) clrMap[a.localName] = a.value;
          out.cx = {
            scheme, clrMap,
            fonts: { major: attr(first(first(th, 'majorFont'), 'latin'), 'typeface') || 'Calibri Light', minor: attr(first(first(th, 'minorFont'), 'latin'), 'typeface') || 'Calibri' },
          };
          const ts = kids(root, 'txStyles')[0];
          out.txStyles = { title: kids(ts, 'titleStyle')[0], body: kids(ts, 'bodyStyle')[0], other: kids(ts, 'otherStyle')[0] };
        }
        return out;
      })());
    }
    return deck.infos.get(path);
  }

  function background(canvas, chain, cx, deck) {
    for (const inf of chain) {
      const bg = inf && kids(kids(inf.root, 'cSld')[0], 'bg')[0];
      if (!bg) continue;
      const bgPr = kids(bg, 'bgPr')[0];
      const fill = bgPr ? fillOf(bgPr, cx, inf.relMap) : null;
      if (fill?.css) canvas.style.background = fill.css;
      else if (fill?.img) setImage(deck, fill.img, (u) => { canvas.style.backgroundImage = `url("${u}")`; canvas.style.backgroundSize = '100% 100%'; });
      else { const ref = kids(bg, 'bgRef')[0]; const col = ref && colorOf(ref.firstElementChild, cx); if (col) canvas.style.background = col; }
      return;
    }
  }

  async function build(deck, i) {
    if (deck.canvases.has(i)) return deck.canvases.get(i);
    const s = await info(deck, deck.slides[i]);
    const lay = s.layout ? await info(deck, s.layout) : null;
    const mas = lay?.master ? await info(deck, lay.master) : null;
    const cx = mas?.cx || DEFAULT_CX;
    const canvas = el('div', { className: 'sv-canvas' });
    Object.assign(canvas.style, { width: deck.W + 'px', height: deck.H + 'px', background: '#fff', color: theme('tx1', cx) });
    background(canvas, [s, lay, mas], cx, deck);
    const shows = (inf) => attr(inf?.root, 'showMasterSp') !== '0';
    const common = { deck, cx, master: mas, layout: lay };
    if (mas && shows(s) && shows(lay)) await renderTree(mas.tree, { ...common, relMap: mas.relMap, skipPh: true }, canvas, BASE);
    if (lay && shows(s)) await renderTree(lay.tree, { ...common, relMap: lay.relMap, skipPh: true }, canvas, BASE);
    await renderTree(s.tree, { ...common, relMap: s.relMap, inherit: true }, canvas, BASE);
    deck.canvases.set(i, canvas);
    return canvas;
  }

  // Fill slide frames (one per slide, in order) with drawn slides as they scroll near. onMissing runs when the
  // original file is not on this device.
  async function mount(fileId, frames, onMissing) {
    const deck = await open(fileId);
    if (!deck) { onMissing(); return; }
    const fit = (fr) => { const c = fr.firstElementChild; if (c?.classList.contains('sv-canvas')) c.style.transform = `scale(${fr.clientWidth / deck.W})`; };
    const ro = new ResizeObserver((entries) => { for (const e of entries) fit(e.target); });
    const draw = async (fr) => {
      try {
        const canvas = await build(deck, Number(fr.dataset.i));
        fr.replaceChildren(canvas);
        fit(fr);
      } catch {
        fr.replaceChildren(el('p', { className: 'muted small sv-fail', textContent: 'This slide could not be drawn. Switch to Text to read it.' }));
      }
    };
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { io.unobserve(e.target); draw(e.target); }
    }, { root: frames[0]?.closest('.doc-scroll'), rootMargin: '900px 0px' });
    frames.forEach((fr, i) => {
      fr.dataset.i = i;
      fr.style.aspectRatio = `${deck.W} / ${deck.H}`;
      if (deck.canvases.has(i)) { fr.replaceChildren(deck.canvases.get(i)); fit(fr); } else io.observe(fr);
      ro.observe(fr);
    });
  }

  // Width / height of a deck already opened, so frames get their height before drawing (keeps scroll position)
  const ratio = (fileId) => { const d = ready.get(fileId); return d ? `${d.W} / ${d.H}` : null; };

  return { mount, ratio };
})();
