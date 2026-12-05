// PowerPoint (.pptx) con su diseño: cada diapositiva se dibuja con posiciones, colores, fondos, formas, textos,
// imágenes y tablas, heredando del patrón y del diseño igual que PowerPoint. Salida: HTML sin scripts.
// Las medidas van en "cqw" (porcentaje del ancho de la diapositiva) para que se escale sin deformarse.
import { esc } from './util.js';

const A = (el, name) => {
  if (!el) return null;
  for (const a of el.attributes) if (a.localName === name) return a.value;
  return null;
};
const kids = (el, name) => (el ? [...el.children].filter((c) => !name || c.localName === name) : []);
const kid = (el, ...path) => path.reduce((e, n) => (e ? [...e.children].find((c) => c.localName === n) || null : null), el);
const all = (el, name) => (el ? [...el.getElementsByTagNameNS('*', name)] : []);
const num = (v, d = 0) => (v === null || v === undefined || v === '' ? d : Number(v));
const NSR = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const rid = (el, n = 'embed') => (el ? el.getAttributeNS(NSR, n) : null);

// ------------------------------------------------------------ color
const PRESET = { black: '000000', white: 'FFFFFF', red: 'FF0000', green: '008000', blue: '0000FF', yellow: 'FFFF00', gray: '808080', orange: 'FFA500' };

export function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  const d = mx - mn;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
export function hslToRgb([h, s, l]) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [r, g, b].map((v) => Math.round((v + m) * 255));
}

/** hex "RRGGBB" + modificadores [[nombre, valor 0..1]] -> color CSS */
export function applyMods(hex, mods) {
  let rgb = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) || 0);
  let alpha = 1;
  for (const [n, v] of mods) {
    if (n === 'alpha') alpha = v;
    else if (n === 'tint') rgb = rgb.map((c) => Math.round(255 - (255 - c) * v));
    else if (n === 'shade') rgb = rgb.map((c) => Math.round(c * v));
    else if (n === 'lumMod' || n === 'lumOff' || n === 'satMod') {
      const hsl = rgbToHsl(rgb);
      if (n === 'lumMod') hsl[2] *= v;
      else if (n === 'lumOff') hsl[2] += v;
      else hsl[1] *= v;
      hsl[1] = Math.min(1, hsl[1]);
      hsl[2] = Math.max(0, Math.min(1, hsl[2]));
      rgb = hslToRgb(hsl);
    }
  }
  return alpha < 1 ? `rgba(${rgb.join(',')},${+alpha.toFixed(3)})` : `#${rgb.map((c) => c.toString(16).padStart(2, '0')).join('')}`;
}

/** el: elemento que contiene srgbClr / schemeClr / ... */
function color(el, ctx, phClr) {
  const c = kids(el).find((x) => /Clr$/.test(x.localName));
  if (!c) return null;
  const t = c.localName;
  let hex = null;
  if (t === 'srgbClr') hex = A(c, 'val');
  else if (t === 'sysClr') hex = A(c, 'lastClr') || (A(c, 'val') === 'window' ? 'FFFFFF' : '000000');
  else if (t === 'prstClr') hex = PRESET[A(c, 'val')] || '808080';
  else if (t === 'scrgbClr') hex = ['r', 'g', 'b'].map((k) => Math.round(num(A(c, k)) / 100000 * 255).toString(16).padStart(2, '0')).join('');
  else if (t === 'schemeClr') {
    let v = A(c, 'val');
    if (v === 'phClr') {
      if (phClr) return phClr;
      v = 'accent1';
    }
    v = ctx.clrMap[v] || v;
    hex = ctx.theme.colors[v];
  }
  if (!hex) return null;
  return applyMods(hex, kids(c).map((m) => [m.localName, num(A(m, 'val')) / 100000]));
}

// ------------------------------------------------------------ rellenos y líneas
const FILLS = ['noFill', 'solidFill', 'gradFill', 'blipFill', 'pattFill', 'grpFill'];
const fillEl = (pr) => kids(pr).find((c) => FILLS.includes(c.localName)) || null;

/** -> valor CSS para "background", 'none' si no hay relleno, null si no se define */
async function fillCss(f, ctx, part, phClr) {
  if (!f) return null;
  const t = f.localName;
  if (t === 'noFill') return 'none';
  if (t === 'solidFill') return color(f, ctx, phClr);
  if (t === 'pattFill') return color(kid(f, 'fgClr'), ctx, phClr);
  if (t === 'grpFill') return ctx.grpFill || null;
  if (t === 'gradFill') {
    const stops = all(f, 'gs').map((g) => [num(A(g, 'pos')) / 1000, color(g, ctx, phClr) || 'transparent']).sort((a, b) => a[0] - b[0]);
    if (!stops.length) return null;
    const list = stops.map(([p, c]) => `${c} ${p}%`).join(',');
    if (kid(f, 'path')) return `radial-gradient(circle at center,${list})`;
    return `linear-gradient(${num(A(kid(f, 'lin'), 'ang')) / 60000 + 90}deg,${list})`;
  }
  const url = await part.image(rid(kid(f, 'blip')));
  return url ? `url('${url}') center/100% 100% no-repeat` : null;
}

async function lineCss(spPr, style, ctx) {
  const ln = kid(spPr, 'ln');
  if (kid(ln, 'noFill')) return null;
  let c = ln && kid(ln, 'solidFill') ? color(kid(ln, 'solidFill'), ctx) : null;
  if (!c && ln && kid(ln, 'gradFill')) c = color(all(ln, 'gs')[0], ctx);
  const ref = kid(style, 'lnRef');
  if (!c && ref && num(A(ref, 'idx')) > 0) c = color(ref, ctx);
  if (!c) return null;
  const dash = A(kid(ln, 'prstDash'), 'val');
  return { c, w: Math.max(num(A(ln, 'w'), 9525), 6350), dash: dash && dash !== 'solid' };
}

// ------------------------------------------------------------ geometría (puntos en %)
const P = {
  triangle: '50,0 100,100 0,100', rtTriangle: '0,0 100,100 0,100', diamond: '50,0 100,50 50,100 0,50',
  parallelogram: '25,0 100,0 75,100 0,100', trapezoid: '25,0 75,0 100,100 0,100', pentagon: '50,0 100,38 82,100 18,100 0,38',
  hexagon: '25,0 75,0 100,50 75,100 25,100 0,50', octagon: '29,0 71,0 100,29 100,71 71,100 29,100 0,71 0,29',
  chevron: '0,0 75,0 100,50 75,100 0,100 25,50', homePlate: '0,0 75,0 100,50 75,100 0,100',
  rightArrow: '0,25 60,25 60,0 100,50 60,100 60,75 0,75', leftArrow: '40,0 40,25 100,25 100,75 40,75 40,100 0,50',
  downArrow: '25,0 75,0 75,60 100,60 50,100 0,60 25,60', upArrow: '50,0 100,40 75,40 75,100 25,100 25,40 0,40',
  star5: '50,0 61,38 100,38 68,62 79,100 50,76 21,100 32,62 0,38 39,38', plus: '33,0 67,0 67,33 100,33 100,67 67,67 67,100 33,100 33,67 0,67 0,33 33,33',
};

function geometry(spPr, w, h, ctx) {
  const g = kid(spPr, 'prstGeom');
  const p = A(g, 'prst');
  if (p === 'ellipse' || p === 'flowChartConnector' || p === 'donut') return 'border-radius:50%;';
  if (p === 'roundRect' || p === 'flowChartAlternateProcess' || /^round/.test(p || '')) {
    const gd = all(g, 'gd')[0];
    const adj = gd ? num((A(gd, 'fmla') || '').split(' ')[1], 16667) : 16667;
    return `border-radius:${ctx.u(Math.min(w, h) * adj / 100000)};`;
  }
  if (p === 'flowChartTerminator') return `border-radius:${ctx.u(h / 2)};`;
  if (P[p]) return `clip-path:polygon(${P[p].split(' ').map((x) => x.split(',').map((v) => `${v}%`).join(' ')).join(',')});`;
  return '';
}

/** Forma libre (custGeom) -> SVG */
function customSvg(spPr, fill, line, ctx) {
  const paths = all(kid(spPr, 'custGeom'), 'path').map((path) => {
    const pw = num(A(path, 'w'), 1) || 1;
    const ph = num(A(path, 'h'), 1) || 1;
    const pt = (e) => `${+(num(A(e, 'x')) / pw * 1000).toFixed(2)} ${+(num(A(e, 'y')) / ph * 1000).toFixed(2)}`;
    let d = '';
    for (const c of kids(path)) {
      const pts = kids(c, 'pt').map(pt);
      if (c.localName === 'moveTo') d += `M${pts[0]}`;
      else if (c.localName === 'lnTo') d += `L${pts[0]}`;
      else if (c.localName === 'cubicBezTo') d += `C${pts.join(' ')}`;
      else if (c.localName === 'quadBezTo') d += `Q${pts.join(' ')}`;
      else if (c.localName === 'close') d += 'Z';
    }
    return d;
  }).join('');
  if (!paths) return '';
  const solid = fill && /^(#|rgb)/.test(fill) ? fill : fill && fill !== 'none' ? (/(#[0-9a-f]{6}|rgba?\([^)]*\))/i.exec(fill) || [])[1] : null;
  return `<svg class="geo" viewBox="0 0 1000 1000" preserveAspectRatio="none"><path d="${paths}" fill="${solid || 'none'}"${line ? ` stroke="${line.c}" stroke-width="${Math.max(1, line.w / 12700)}" vector-effect="non-scaling-stroke"` : ''}/></svg>`;
}

// ------------------------------------------------------------ texto
const PH_KIND = (t) => (t === 'title' || t === 'ctrTitle' ? 'title' : t === 'dt' || t === 'ftr' || t === 'sldNum' ? 'other' : 'body');

function lvlProps(chain, lvl) {
  const out = [];
  for (const lst of chain) {
    if (!lst) continue;
    const d = kid(lst, 'defPPr');
    if (d) out.push(d);
    const l = kid(lst, `lvl${lvl + 1}pPr`);
    if (l) out.push(l);
  }
  return out; // de menor a mayor prioridad
}
const pick = (list, fn) => {
  for (let i = list.length - 1; i >= 0; i--) {
    const v = list[i] && fn(list[i]);
    if (v !== null && v !== undefined && v !== false) return v;
  }
  return null;
};

function fontFace(name, ctx) {
  if (!name) return null;
  if (name.startsWith('+mj')) return ctx.theme.major;
  if (name.startsWith('+mn')) return ctx.theme.minor;
  return name;
}
const FALLBACK = { calibri: 'Carlito,Roboto', cambria: 'Caladea,serif', arial: 'Arimo,Helvetica', 'times new roman': 'Tinos,serif', georgia: 'serif', 'courier new': 'monospace', consolas: 'monospace', impact: 'sans-serif-condensed' };
const family = (n) => {
  const clean = String(n || 'Calibri').replace(/["'<>;{}\\]/g, '');
  return `'${clean}',${FALLBACK[clean.toLowerCase()] || 'Roboto'},sans-serif`;
};

async function textHtml(tx, chain, ctx, opts) {
  const body = opts.bodyPrs;
  const fit = pick(body, (b) => kid(b, 'normAutofit'));
  const scale = num(A(fit, 'fontScale'), 100000) / 100000;
  const counters = [];
  let html = '';
  let empty = true;
  for (const p of kids(tx, 'p')) {
    const pPr = kid(p, 'pPr');
    const lvl = num(A(pPr, 'lvl'));
    const pr = [...lvlProps(chain, lvl), pPr].filter(Boolean);
    const defR = pr.map((x) => (x === pPr ? null : kid(x, 'defRPr'))).filter(Boolean);
    const runCss = (rPr) => {
      const rs = [...defR, rPr].filter(Boolean);
      const sz = (num(pick(rs, (r) => A(r, 'sz')), 1800) / 100) * scale;
      const fill = pick(rs, (r) => kid(r, 'solidFill') || kid(r, 'gradFill'));
      let col = fill ? color(fill.localName === 'gradFill' ? all(fill, 'gs')[0] : fill, ctx) : null;
      // el color del estilo de la forma va por encima de los valores heredados, pero por debajo del texto propio
      if (!(rPr && kid(rPr, 'solidFill')) && opts.fontColor) col = opts.fontColor;
      if (rPr && kid(rPr, 'hlinkClick') && !kid(rPr, 'solidFill')) col = `#${ctx.theme.colors.hlink || '0563C1'}`;
      const on = (k) => pick(rs, (r) => A(r, k));
      const u = on('u');
      const strike = on('strike');
      const deco = [u && u !== 'none' ? 'underline' : '', strike && strike !== 'noStrike' ? 'line-through' : ''].join(' ').trim();
      const base = num(on('baseline'));
      const face = fontFace(pick(rs, (r) => A(kid(r, 'latin'), 'typeface')), ctx) || opts.font;
      let css = `font-size:${ctx.u(sz * 12700 * (base ? 0.65 : 1))};font-family:${family(face)};color:${col || color(ctx.tx1, ctx) || '#000'};`;
      css += `font-weight:${['1', 'true'].includes(on('b')) ? 700 : 400};`;
      if (['1', 'true'].includes(on('i'))) css += 'font-style:italic;';
      if (deco) css += `text-decoration:${deco};`;
      if (base) css += `vertical-align:${base > 0 ? 'super' : 'sub'};`;
      if (on('cap') === 'all') css += 'text-transform:uppercase;';
      const spc = num(on('spc'));
      if (spc) css += `letter-spacing:${ctx.u(spc * 127)};`;
      const hl = rPr && kid(rPr, 'highlight');
      if (hl) css += `background:${color(hl, ctx)};`;
      return { css, sz };
    };

    let inner = '';
    let first = null;
    for (const c of p.children) {
      if (c.localName === 'br') inner += '<br>';
      else if (c.localName === 'r' || c.localName === 'fld') {
        const s = runCss(kid(c, 'rPr'));
        first = first || s;
        let t = kid(c, 't')?.textContent || '';
        if (A(c, 'type') === 'slidenum') t = String(ctx.slideNo);
        if (t) inner += `<span style="${s.css}">${esc(t)}</span>`;
      }
    }
    const end = first || runCss(kid(p, 'endParaRPr'));
    if (inner) empty = false;

    const algn = pick(pr, (x) => A(x, 'algn'));
    const marL = num(pick(pr, (x) => A(x, 'marL')));
    const indent = num(pick(pr, (x) => A(x, 'indent')));
    const spacing = (tag, d) => {
      const s = pick(pr, (x) => kid(x, tag));
      if (!s) return d;
      const pct = kid(s, 'spcPct');
      if (pct) return { pct: num(A(pct, 'val')) / 100000 };
      return { pt: num(A(kid(s, 'spcPts'), 'val')) / 100 };
    };
    const ln = spacing('lnSpc', { pct: 1 });
    const gap = (g) => (!g ? '0' : ctx.u((g.pt !== undefined ? g.pt : g.pct * end.sz) * 12700 * scale));
    const lh = ln.pct !== undefined ? +(ln.pct * 1.2 * (1 - num(A(fit, 'lnSpcReduction')) / 100000)).toFixed(3) : ctx.u(ln.pt * 12700 * scale);
    let css = `text-align:${{ ctr: 'center', r: 'right', just: 'justify', dist: 'justify' }[algn] || 'left'};line-height:${lh};`;
    css += `margin:${gap(spacing('spcBef'))} 0 ${gap(spacing('spcAft'))} 0;padding-left:${ctx.u(marL)};font-size:${ctx.u(end.sz * 12700)};`;

    const bu = pick(pr, (x) => kids(x).find((k) => ['buNone', 'buChar', 'buAutoNum', 'buBlip'].includes(k.localName)));
    let bullet = '';
    if (inner && bu && bu.localName !== 'buNone') {
      let ch = '•';
      if (bu.localName === 'buChar') {
        ch = A(bu, 'char') || '•';
        // las viñetas de Wingdings no existen en Android
        if (/wingdings|symbol/i.test(A(pick(pr, (x) => kid(x, 'buFont')), 'typeface') || '')) ch = { '§': '▪', 'Ø': '➢', 'ü': '✓', 'q': '❑', 'v': '❖' }[ch] || '•';
      } else if (bu.localName === 'buAutoNum') {
        counters[lvl] = counters[lvl] ? counters[lvl] + 1 : num(A(bu, 'startAt'), 1);
        const type = A(bu, 'type') || '';
        const n = counters[lvl];
        const v = /^alphaLc/.test(type) ? String.fromCharCode(96 + n) : /^alphaUc/.test(type) ? String.fromCharCode(64 + n) : String(n);
        ch = `${v}${/ParenR/.test(type) ? ')' : '.'}`;
      }
      const bc = pick(pr, (x) => kid(x, 'buClr'));
      bullet = `<span style="${end.css}display:inline-block;min-width:${ctx.u(Math.max(0, -indent))};text-indent:0;${bc ? `color:${color(bc, ctx)};` : ''}">${esc(ch)}&nbsp;</span>`;
      if (indent) css += `text-indent:${ctx.u(indent)};`;
    } else if (indent) css += `text-indent:${ctx.u(indent)};`;
    if (!bu || bu.localName !== 'buAutoNum') counters.length = lvl;

    html += `<p style="${css}">${bullet}${inner || '&#8203;'}</p>`;
  }
  return empty ? '' : html;
}

// ------------------------------------------------------------ elementos
function xfrmOf(x) {
  const off = kid(x, 'off');
  const ext = kid(x, 'ext');
  if (!off || !ext) return null;
  return { x: num(A(off, 'x')), y: num(A(off, 'y')), w: num(A(ext, 'cx')), h: num(A(ext, 'cy')), rot: num(A(x, 'rot')) / 60000, fh: A(x, 'flipH') === '1', fv: A(x, 'flipV') === '1' };
}

function box(f, g, ctx) {
  const x = g.ox + f.x * g.sx;
  const y = g.oy + f.y * g.sy;
  const w = f.w * g.sx;
  const h = f.h * g.sy;
  const t = f.rot ? `rotate(${f.rot}deg)` : '';
  return { w, h, css: `left:${ctx.u(x)};top:${ctx.u(y)};width:${ctx.u(w)};height:${ctx.u(h)};${t ? `transform:${t};` : ''}` };
}
const flip = (f) => (f.fh || f.fv ? `transform:scale(${f.fh ? -1 : 1},${f.fv ? -1 : 1});` : '');

const phOf = (el) => all(kids(el).find((c) => /^nv/.test(c.localName)), 'ph')[0] || null;

function findPh(part, ph) {
  if (!part || !ph) return null;
  const type = A(ph, 'type') || 'obj';
  const idx = A(ph, 'idx');
  const list = part.placeholders;
  const same = (t) => (t === 'ctrTitle' ? 'title' : t === 'subTitle' || t === 'obj' ? 'body' : t);
  return (idx !== null && list.find((p) => p.idx === idx)) || list.find((p) => same(p.type) === same(type)) || null;
}

async function shape(el, part, g, ctx) {
  const ph = phOf(el);
  const lay = findPh(part.layout, ph);
  const mas = findPh(part.master || part.layout?.master, lay ? lay.ph : ph);
  const own = kid(el, 'spPr');
  const prs = [mas?.spPr, lay?.spPr, own];
  const f = pick(prs, (p) => xfrmOf(kid(p, 'xfrm'))) || xfrmOf(kid(el, 'txXfrm'));
  if (!f) return '';
  const b = box(f, g, ctx);
  const style = kid(el, 'style');
  const fillPr = pick(prs, (p) => fillEl(p));
  let fill = await fillCss(fillPr, ctx, part);
  const fillRef = kid(style, 'fillRef');
  if (fill === null && fillRef && num(A(fillRef, 'idx')) > 0) fill = color(fillRef, ctx);
  const line = await lineCss(pick(prs, (p) => (kid(p, 'ln') ? p : null)) || own, style, ctx);
  const geomPr = pick(prs, (p) => (kid(p, 'prstGeom') || kid(p, 'custGeom') ? p : null));
  const isLine = el.localName === 'cxnSp' || /^(line|straightConnector)/.test(A(kid(geomPr, 'prstGeom'), 'prst') || '');

  if (isLine) {
    if (!line) return '';
    return `<div class="el" style="${b.css}"><svg class="geo" style="${flip(f)}" viewBox="0 0 ${Math.max(1, b.w)} ${Math.max(1, b.h)}" preserveAspectRatio="none"><line x1="0" y1="0" x2="${b.w}" y2="${b.h}" stroke="${line.c}" stroke-width="${Math.max(1, line.w / 12700)}" vector-effect="non-scaling-stroke"${line.dash ? ' stroke-dasharray="6 4"' : ''}/></svg></div>`;
  }

  let back = '';
  if (kid(geomPr, 'custGeom')) back = `<div class="bg" style="${flip(f)}">${customSvg(geomPr, fill, line, ctx)}</div>`;
  else {
    let css = '';
    if (fill && fill !== 'none') css += `background:${fill};`;
    if (line) css += `border:${ctx.u(line.w)} ${line.dash ? 'dashed' : 'solid'} ${line.c};`;
    if (css) {
      if (all(own, 'outerShdw').length) css += 'box-shadow:0 .4cqw 1cqw rgba(0,0,0,.3);';
      back = `<div class="bg" style="${css}${geometry(geomPr, b.w, b.h, ctx)}${flip(f)}"></div>`;
    }
  }

  let text = '';
  const tx = kid(el, 'txBody');
  if (tx) {
    const kindName = ph ? PH_KIND(A(ph, 'type') || 'obj') : null;
    const master = part.master || part.layout?.master || part;
    const chain = [ctx.defaultStyle, kindName ? master.txStyles?.[kindName] : null, mas?.lstStyle, lay?.lstStyle, kid(tx, 'lstStyle')];
    const bodyPrs = [mas?.bodyPr, lay?.bodyPr, kid(tx, 'bodyPr')].filter(Boolean);
    const attr = (n, d) => pick(bodyPrs, (x) => A(x, n)) ?? d;
    const fontRef = kid(style, 'fontRef');
    const inner = await textHtml(tx, chain, ctx, {
      bodyPrs,
      fontColor: fontRef ? color(fontRef, ctx) : null,
      font: kindName === 'title' || A(fontRef, 'idx') === 'major' ? ctx.theme.major : ctx.theme.minor,
    });
    if (inner) {
      const anchor = { ctr: 'center', b: 'flex-end' }[attr('anchor', 't')] || 'flex-start';
      const pad = [['tIns', 45720], ['rIns', 91440], ['bIns', 45720], ['lIns', 91440]].map(([n, d]) => ctx.u(num(attr(n, d)))).join(' ');
      const vert = attr('vert', 'horz');
      const wm = vert === 'vert' || vert === 'eaVert' ? 'writing-mode:vertical-rl;' : vert === 'vert270' ? 'writing-mode:vertical-rl;transform:rotate(180deg);' : '';
      text = `<div class="tx" style="justify-content:${anchor};padding:${pad};${wm}${attr('wrap', 'square') === 'none' ? 'white-space:pre;' : ''}"><div>${inner}</div></div>`;
    }
  }
  if (!back && !text) return '';
  return `<div class="el" style="${b.css}">${back}${text}</div>`;
}

async function picture(el, part, g, ctx) {
  const ph = phOf(el);
  const lay = findPh(part.layout, ph);
  const spPr = kid(el, 'spPr');
  const f = pick([lay?.spPr, spPr], (p) => xfrmOf(kid(p, 'xfrm')));
  if (!f) return '';
  const b = box(f, g, ctx);
  const bf = kid(el, 'blipFill');
  const url = await part.image(rid(kid(bf, 'blip')));
  const line = await lineCss(spPr, kid(el, 'style'), ctx);
  const src = kid(bf, 'srcRect');
  const [l, t, r, bt] = ['l', 't', 'r', 'b'].map((k) => num(A(src, k)) / 100000);
  const vw = Math.max(0.01, 1 - l - r);
  const vh = Math.max(0.01, 1 - t - bt);
  const content = url
    ? `<img src="${url}" alt="" style="position:absolute;width:${100 / vw}%;height:${100 / vh}%;left:${-100 * l / vw}%;top:${-100 * t / vh}%">`
    : '<div class="na">Imagen en un formato que Android no puede mostrar</div>';
  return `<div class="el" style="${b.css}"><div class="bg" style="overflow:hidden;${geometry(spPr, b.w, b.h, ctx)}${line ? `border:${ctx.u(line.w)} solid ${line.c};` : ''}${flip(f)}">${content}</div></div>`;
}

async function table(tbl, f, g, ctx, part) {
  const b = box(f, g, ctx);
  const tblPr = kid(tbl, 'tblPr');
  const on = (n) => A(tblPr, n) === '1';
  const styled = !!kid(tblPr, 'tableStyleId');
  const accent = ctx.theme.colors.accent1 || '4472C4';
  const cols = kids(kid(tbl, 'tblGrid'), 'gridCol').map((c) => num(A(c, 'w')));
  const total = cols.reduce((a, c) => a + c, 0) || 1;
  const rows = kids(tbl, 'tr');
  let html = '';
  for (let r = 0; r < rows.length; r++) {
    const head = r === 0 && on('firstRow');
    let tds = '';
    for (const tc of kids(rows[r], 'tc')) {
      if (A(tc, 'hMerge') === '1' || A(tc, 'vMerge') === '1') continue;
      const tcPr = kid(tc, 'tcPr');
      let fill = await fillCss(fillEl(tcPr), ctx, part);
      if (fill === null && styled) fill = head ? `#${accent}` : applyMods(accent, [['tint', on('bandRow') && (r - (on('firstRow') ? 1 : 0)) % 2 === 0 ? 0.3 : 0.14]]);
      const tx = kid(tc, 'txBody');
      const inner = tx ? await textHtml(tx, [ctx.defaultStyle, kid(tx, 'lstStyle')], ctx, { bodyPrs: [], fontColor: head && styled ? '#ffffff' : null, font: ctx.theme.minor }) : '';
      const border = (tag, side) => {
        const ln = kid(tcPr, tag);
        if (kid(ln, 'noFill')) return `border-${side}:0;`;
        const c = ln && color(kid(ln, 'solidFill'), ctx);
        return c ? `border-${side}:${ctx.u(num(A(ln, 'w'), 12700))} solid ${c};` : '';
      };
      const span = num(A(tc, 'gridSpan'), 1);
      const rs = num(A(tc, 'rowSpan'), 1);
      tds += `<td${span > 1 ? ` colspan="${span}"` : ''}${rs > 1 ? ` rowspan="${rs}"` : ''} style="${fill && fill !== 'none' ? `background:${fill};` : ''}${head && styled ? 'font-weight:700;' : ''}vertical-align:${{ ctr: 'middle', b: 'bottom' }[A(tcPr, 'anchor')] || 'top'};padding:${ctx.u(45720)} ${ctx.u(91440)};border:${ctx.u(12700)} solid ${styled ? '#fff' : 'transparent'};${border('lnL', 'left')}${border('lnR', 'right')}${border('lnT', 'top')}${border('lnB', 'bottom')}">${inner}</td>`;
    }
    html += `<tr style="height:${ctx.u(num(A(rows[r], 'h')) * g.sy)}">${tds}</tr>`;
  }
  return `<div class="el" style="${b.css}"><table><colgroup>${cols.map((c) => `<col style="width:${c / total * 100}%">`).join('')}</colgroup>${html}</table></div>`;
}

async function frame(el, part, g, ctx) {
  const f = xfrmOf(kid(el, 'xfrm'));
  if (!f) return '';
  const tbl = all(el, 'tbl')[0];
  if (tbl) return table(tbl, f, g, ctx, part);
  const dm = all(el, 'relIds')[0];
  if (dm && part.drawings.length) {
    // SmartArt: PowerPoint guarda un dibujo ya calculado
    const index = num(/(\d+)\.xml$/.exec(part.rels.get(rid(dm, 'dm'))?.target || '')?.[1], 1);
    const path = part.drawings.find((p) => p.endsWith(`drawing${index}.xml`)) || part.drawings[0];
    const dx = await ctx.xml(path);
    const tree = all(dx, 'spTree')[0];
    if (tree) return walk(tree, part, { ox: g.ox + f.x * g.sx, oy: g.oy + f.y * g.sy, sx: g.sx, sy: g.sy }, ctx, false);
  }
  const b = box(f, g, ctx);
  const ole = all(el, 'blipFill')[0];
  const url = ole && await part.image(rid(kid(ole, 'blip')));
  return `<div class="el" style="${b.css}">${url ? `<img src="${url}" alt="" style="width:100%;height:100%">` : '<div class="na">Gráfico: ábrelo con otra app para verlo</div>'}</div>`;
}

async function walk(tree, part, g, ctx, skipPh) {
  let out = '';
  for (const el of tree.children) {
    let n = el.localName;
    if (n === 'AlternateContent') {
      const alt = kid(el, 'Fallback') || kid(el, 'Choice');
      if (alt) out += await walk(alt, part, g, ctx, skipPh);
      continue;
    }
    if (all(kids(el).find((c) => /^nv/.test(c.localName)), 'cNvPr')[0]?.getAttribute('hidden') === '1') continue;
    if (skipPh && phOf(el)) continue;
    if (n === 'sp' || n === 'cxnSp') out += await shape(el, part, g, ctx);
    else if (n === 'pic') out += await picture(el, part, g, ctx);
    else if (n === 'graphicFrame') out += await frame(el, part, g, ctx);
    else if (n === 'grpSp') {
      const x = kid(el, 'grpSpPr', 'xfrm');
      const f = xfrmOf(x);
      let sub = g;
      if (f) {
        const co = kid(x, 'chOff');
        const ce = kid(x, 'chExt');
        const sx = g.sx * (num(A(ce, 'cx')) ? f.w / num(A(ce, 'cx')) : 1);
        const sy = g.sy * (num(A(ce, 'cy')) ? f.h / num(A(ce, 'cy')) : 1);
        sub = { sx, sy, ox: g.ox + f.x * g.sx - num(A(co, 'x')) * sx, oy: g.oy + f.y * g.sy - num(A(co, 'y')) * sy };
      }
      const prev = ctx.grpFill;
      ctx.grpFill = await fillCss(fillEl(kid(el, 'grpSpPr')), ctx, part) || prev;
      out += await walk(el, part, sub, ctx, skipPh);
      ctx.grpFill = prev;
    }
  }
  return out;
}

// ------------------------------------------------------------ presentación
/** io: { xml(path), rels(path) -> Map, image(path), resolve(dir, target) } */
export async function renderPptx(io) {
  const pres = await io.xml('ppt/presentation.xml');
  if (!pres) throw new Error('No es una presentación válida.');
  const presRels = await io.rels('ppt/_rels/presentation.xml.rels');
  const size = all(pres, 'sldSz')[0];
  const W = num(A(size, 'cx'), 12192000);
  const H = num(A(size, 'cy'), 6858000);

  const cache = new Map();
  async function loadPart(path) {
    if (!path) return null;
    if (cache.has(path)) return cache.get(path);
    const cut = path.lastIndexOf('/') + 1;
    const dir = path.slice(0, cut);
    const rels = await io.rels(`${dir}_rels/${path.slice(cut)}.rels`);
    const doc = await io.xml(path);
    const abs = (r) => (r && !r.external ? io.resolve(dir, r.target) : null);
    const byType = (end) => [...rels.values()].filter((r) => r.type.endsWith(`/${end}`)).map(abs).filter(Boolean);
    const part = {
      doc,
      rels,
      byType,
      drawings: byType('diagramDrawing'),
      image: async (id) => {
        const p = abs(rels.get(id));
        return p ? io.image(p) : '';
      },
      placeholders: all(doc, 'sp').concat(all(doc, 'pic')).map((el) => {
        const ph = phOf(el);
        const tx = kid(el, 'txBody');
        return ph && { ph, type: A(ph, 'type') || 'obj', idx: A(ph, 'idx'), spPr: kid(el, 'spPr'), lstStyle: kid(tx, 'lstStyle'), bodyPr: kid(tx, 'bodyPr') };
      }).filter(Boolean),
    };
    cache.set(path, part);
    return part;
  }

  const themes = new Map();
  async function loadTheme(path) {
    if (themes.has(path)) return themes.get(path);
    const x = path ? await io.xml(path) : null;
    const colors = {};
    for (const c of kids(all(x, 'clrScheme')[0])) {
      const v = c.children[0];
      colors[c.localName] = A(v, 'lastClr') || A(v, 'val');
    }
    const t = {
      colors,
      major: A(kid(all(x, 'majorFont')[0], 'latin'), 'typeface') || 'Calibri',
      minor: A(kid(all(x, 'minorFont')[0], 'latin'), 'typeface') || 'Calibri',
      bgFills: kids(all(x, 'bgFillStyleLst')[0]),
    };
    themes.set(path, t);
    return t;
  }

  const slides = all(pres, 'sldId').map((s) => presRels.get(rid(s, 'id'))).filter(Boolean).map((r) => io.resolve('ppt/', r.target));
  if (!slides.length) throw new Error('La presentación no tiene diapositivas.');
  const u = (emu) => `${+(emu / W * 100).toFixed(4)}cqw`;
  const tx1 = new DOMParser().parseFromString('<f xmlns="a"><schemeClr val="tx1"/></f>', 'application/xml').documentElement;

  let html = '';
  for (let i = 0; i < slides.length; i++) {
    const slide = await loadPart(slides[i]);
    if (!slide?.doc) continue;
    const layout = await loadPart(slide.byType('slideLayout')[0]);
    const master = await loadPart(layout?.byType('slideMaster')[0]);
    const theme = await loadTheme(master?.byType('theme')[0]);
    if (master) {
      const st = all(master.doc, 'txStyles')[0];
      master.txStyles = { title: kid(st, 'titleStyle'), body: kid(st, 'bodyStyle'), other: kid(st, 'otherStyle') };
    }
    if (layout) layout.master = master;
    slide.layout = layout;

    const map = {};
    const addMap = (el) => { if (el) for (const a of el.attributes) map[a.localName] = a.value; };
    addMap(all(master?.doc, 'clrMap')[0]);
    addMap(all(layout?.doc, 'overrideClrMapping')[0]);
    addMap(all(slide.doc, 'overrideClrMapping')[0]);
    const ctx = { u, theme, clrMap: map, tx1, defaultStyle: all(pres, 'defaultTextStyle')[0] || null, slideNo: i + 1, xml: io.xml, grpFill: null };

    // fondo: el de la diapositiva; si no, el del diseño; si no, el del patrón
    let bg = null;
    for (const part of [slide, layout, master]) {
      const el = part && kid(part.doc.documentElement, 'cSld', 'bg');
      if (!el) continue;
      const pr = kid(el, 'bgPr');
      const ref = kid(el, 'bgRef');
      if (pr) bg = await fillCss(fillEl(pr), ctx, part);
      else if (ref) {
        const phClr = color(ref, ctx);
        const idx = num(A(ref, 'idx'));
        const f = idx > 1000 ? theme.bgFills[idx - 1001] : null;
        bg = (f && f.localName !== 'blipFill' ? await fillCss(f, ctx, part, phClr) : null) || phClr;
      }
      if (bg) break;
    }

    const g = { ox: 0, oy: 0, sx: 1, sy: 1 };
    let body = '';
    const showMaster = (p) => !p || p.doc.documentElement.getAttribute('showMasterSp') !== '0';
    const layers = [];
    if (master && showMaster(slide) && showMaster(layout)) layers.push([master, true]);
    if (layout && showMaster(slide)) layers.push([layout, true]);
    layers.push([slide, false]);
    for (const [part, skip] of layers) {
      const tree = all(part.doc, 'spTree')[0];
      if (tree) body += await walk(tree, part, g, ctx, skip);
    }
    html += `<div class="slide-n">Diapositiva ${i + 1} de ${slides.length}</div><div class="stage" style="aspect-ratio:${W}/${H}"><div class="canvas" style="background:${bg && bg !== 'none' ? bg : '#fff'}">${body}</div></div>`;
  }
  return html;
}
