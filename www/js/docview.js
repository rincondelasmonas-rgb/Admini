// Lector de documentos dentro de la app (solo lectura): Word, Excel, PowerPoint, OpenDocument, RTF y EPUB.
// Todo sucede en el teléfono: el archivo se abre como ZIP (librería JSZip, copiada a www/vendor) y se convierte a HTML sencillo
// que el visor muestra dentro de un marco aislado (sin scripts), así un documento nunca puede ejecutar nada.
// Las funciones "puras" (sin DOM) se prueban con `npm test`; el resto se prueba abriendo documentos reales.
import { esc, extOf } from './util.js';

export const VIEWABLE = new Set(['docx', 'xlsx', 'xlsm', 'pptx', 'odt', 'ods', 'odp', 'rtf', 'epub']);
export const canView = (name) => VIEWABLE.has(extOf(name));
export const MAX_DOC_BYTES = 40 * 1024 * 1024;

const MAX_ROWS = 3000;
const MAX_COLS = 120;
const MAX_IMG = 6 * 1024 * 1024;
const MAX_HTML = 12 * 1024 * 1024;

// ---------------------------------------------------------------- utilidades puras

/** 1 -> A, 27 -> AA */
export function colLetter(n) {
  let s = '';
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
}
/** "AB" -> 28; "C12" -> 3 */
export function colIndex(ref) {
  const m = /^([A-Za-z]+)/.exec(ref || '');
  if (!m) return 0;
  let n = 0;
  for (const ch of m[1].toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}
export const rowIndex = (ref) => Number((/(\d+)$/.exec(ref || '') || [0, 0])[1]);

/** Resuelve una ruta relativa dentro de un zip: ("word/", "../media/a.png") -> "media/a.png" */
export function resolvePath(baseDir, rel) {
  let r = String(rel || '');
  try {
    r = decodeURIComponent(r);
  } catch (e) { /* se deja tal cual */ }
  if (r.startsWith('/')) return r.slice(1);
  const parts = String(baseDir).split('/').filter(Boolean);
  for (const seg of r.split('/')) {
    if (seg === '..') parts.pop();
    else if (seg && seg !== '.') parts.push(seg);
  }
  return parts.join('/');
}

const MIME_IMG = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', svg: 'image/svg+xml' };
export const imageMime = (path) => MIME_IMG[extOf(path)] || '';

const pad2 = (n) => String(n).padStart(2, '0');

/** Número de serie de Excel -> fecha UTC (con el error histórico de 1900 y el sistema 1904). */
export function excelDate(serial, date1904 = false) {
  let days = Math.floor(serial);
  const frac = serial - days;
  if (!date1904 && days >= 60) days -= 1; // Excel cree que 1900 fue bisiesto
  const base = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 31);
  return new Date(base + days * 86400000 + Math.round(frac * 86400) * 1000);
}

const BUILTIN_DATE = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
const BUILTIN_PERCENT = { 9: 0, 10: 2 };
const BUILTIN_DECIMALS = { 1: [0, false], 2: [2, false], 3: [0, true], 4: [2, true], 37: [0, true], 38: [0, true], 39: [2, true], 40: [2, true] };

/** ¿Este formato de número es de fecha/hora? (id incorporado o código propio) */
export function isDateFormat(id, code) {
  if (!code) return BUILTIN_DATE.has(id);
  const c = String(code).replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '').replace(/\\./g, '');
  if (/general/i.test(c)) return false;
  return /[dmyhs]/i.test(c) && !/^[#0?,.%\s;()$€-]*$/.test(c);
}

/** Muestra un número como en Excel (decimales, miles, porcentaje) sin entrar en formatos exóticos. */
export function formatNumber(v, id, code) {
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v);
  let decimals = null;
  let grouping = false;
  let pct = false;
  if (code && !/general/i.test(code)) {
    const first = String(code).split(';')[0].replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '');
    const m = /\.([0#?]+)/.exec(first);
    decimals = m ? m[1].length : 0;
    grouping = /#,##|0,0/.test(first);
    pct = first.includes('%');
  } else if (id in BUILTIN_PERCENT) {
    decimals = BUILTIN_PERCENT[id];
    pct = true;
  } else if (id in BUILTIN_DECIMALS) {
    [decimals, grouping] = BUILTIN_DECIMALS[id];
  }
  if (code && /E[+-]/i.test(String(code))) return n.toExponential(decimals || 0).replace('e', 'E').replace(/E([+-])(\d)$/, 'E$10$2');
  if (decimals === null) return String(parseFloat(n.toPrecision(12)));
  const x = pct ? n * 100 : n;
  return `${x.toLocaleString('es-CO', { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: grouping })}${pct ? '%' : ''}`;
}

/** Fecha u hora como se ve en Excel (dd/mm/aaaa, hh:mm o ambas). `id` se usa cuando el formato es uno incorporado. */
export function formatDateValue(serial, code, date1904, id = 14) {
  const d = excelDate(serial, date1904);
  let hasTime;
  let hasDate;
  if (code) {
    const c = String(code).replace(/"[^"]*"/g, '').replace(/\[[^\]]*\]/g, '');
    hasTime = /[hs]/i.test(c);
    hasDate = /[dy]/i.test(c);
  } else {
    hasTime = [18, 19, 20, 21, 22, 45, 46, 47].includes(id);
    hasDate = !(id >= 18 && id <= 21) && !(id >= 45 && id <= 47);
  }
  const date = `${pad2(d.getUTCDate())}/${pad2(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
  const time = `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`;
  if (hasTime && !hasDate) return time;
  if (hasTime && hasDate) return `${date} ${time}`;
  return date;
}

// ---------------------------------------------------------------- RTF (sin DOM)

const CP1252 = { 0x80: '€', 0x82: '‚', 0x83: 'ƒ', 0x84: '„', 0x85: '…', 0x86: '†', 0x87: '‡', 0x88: 'ˆ', 0x89: '‰', 0x8a: 'Š', 0x8b: '‹', 0x8c: 'Œ', 0x8e: 'Ž', 0x91: '‘', 0x92: '’', 0x93: '“', 0x94: '”', 0x95: '•', 0x96: '–', 0x97: '—', 0x98: '˜', 0x99: '™', 0x9a: 'š', 0x9b: '›', 0x9c: 'œ', 0x9e: 'ž', 0x9f: 'Ÿ' };
const RTF_SKIP = new Set(['fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'header', 'footer', 'headerl', 'headerr', 'footerl', 'footerr', 'footnote', 'object', 'themedata', 'colorschememapping', 'latentstyles', 'datastore', 'generator', 'listtable', 'listoverridetable', 'rsidtbl', 'fldinst', 'xmlnstbl', 'bkmkstart', 'bkmkend', 'private']);

/** RTF -> HTML (párrafos, negrita, cursiva, subrayado, tabulaciones y caracteres con acento). */
export function rtfToHtml(src) {
  const text = String(src);
  let i = 0;
  const stack = [];
  let st = { skip: false, b: false, i: false, u: false, uc: 1 };
  let para = '';
  let run = '';
  const out = [];
  const flushRun = () => {
    if (!run) return;
    let h = esc(run);
    if (st.b) h = `<strong>${h}</strong>`;
    if (st.i) h = `<em>${h}</em>`;
    if (st.u) h = `<u>${h}</u>`;
    para += h;
    run = '';
  };
  const flushPara = () => {
    flushRun();
    out.push(para ? `<p>${para}</p>` : '<p class="e"></p>');
    para = '';
  };
  let skipChars = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '{') {
      flushRun();
      stack.push({ ...st });
      i++;
      // "{\*\destino" y destinos conocidos se saltan completos
      const m = /^\\\*?\\?([a-z]+)/i.exec(text.slice(i, i + 40));
      if (m && (text.startsWith('\\*', i) || RTF_SKIP.has(m[1].toLowerCase()))) st.skip = true;
    } else if (ch === '}') {
      flushRun();
      st = stack.pop() || st;
      i++;
    } else if (ch === '\\') {
      const nx = text[i + 1];
      if (nx === '\\' || nx === '{' || nx === '}') {
        if (!st.skip && !skipChars) run += nx;
        skipChars = skipChars ? skipChars - 1 : 0;
        i += 2;
      } else if (nx === "'") {
        const code = parseInt(text.slice(i + 2, i + 4), 16);
        if (!st.skip) {
          if (skipChars) skipChars--;
          else run += CP1252[code] || String.fromCharCode(code);
        }
        i += 4;
      } else if (nx === '~') {
        if (!st.skip) run += ' ';
        i += 2;
      } else if (nx === '-' || nx === '_') {
        if (!st.skip) run += nx === '_' ? '‑' : '';
        i += 2;
      } else if (/[a-z]/i.test(nx || '')) {
        const m = /^\\([a-z]+)(-?\d+)? ?/i.exec(text.slice(i, i + 40));
        const w = m[1].toLowerCase();
        const n = m[2] !== undefined ? Number(m[2]) : null;
        i += m[0].length;
        if (st.skip) continue;
        if (w === 'par' || w === 'sect' || w === 'page') flushPara();
        else if (w === 'line') run += '\n';
        else if (w === 'tab') run += '    ';
        else if (w === 'b') { flushRun(); st.b = n !== 0; }
        else if (w === 'i') { flushRun(); st.i = n !== 0; }
        else if (w === 'ul') { flushRun(); st.u = n !== 0; }
        else if (w === 'ulnone') { flushRun(); st.u = false; }
        else if (w === 'pard' || w === 'plain') { flushRun(); st.b = false; st.i = false; st.u = false; }
        else if (w === 'uc') st.uc = n === null ? 1 : n;
        else if (w === 'u' && n !== null) {
          run += String.fromCharCode(n < 0 ? n + 65536 : n);
          skipChars = st.uc;
        } else if (w === 'emdash') run += '—';
        else if (w === 'endash') run += '–';
        else if (w === 'bullet') run += '•';
        else if (w === 'lquote') run += '‘';
        else if (w === 'rquote') run += '’';
        else if (w === 'ldblquote') run += '“';
        else if (w === 'rdblquote') run += '”';
      } else {
        i += 2;
      }
    } else if (ch === '\r' || ch === '\n') {
      i++;
    } else {
      if (!st.skip) {
        if (skipChars) skipChars--;
        else run += ch;
      }
      i++;
    }
  }
  flushPara();
  // se quitan los párrafos vacíos del final y se juntan los vacíos seguidos
  const html = out.join('').replace(/(<p class="e"><\/p>){2,}/g, '<p class="e"></p>').replace(/(<p class="e"><\/p>)+$/, '');
  return html.replace(/\n/g, '<br>');
}

// ---------------------------------------------------------------- ayudas de XML y zip (necesitan DOM)

const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const RID = (el) => (el ? el.getAttributeNS(NS_R, 'id') : null);
const A = (el, name) => {
  if (!el || !el.attributes) return null;
  for (const a of el.attributes) if (a.localName === name) return a.value;
  return null;
};
const kids = (el, ...names) => (el ? [...el.children].filter((c) => names.includes(c.localName)) : []);
const kid = (el, name) => (el ? [...el.children].find((c) => c.localName === name) || null : null);
const all = (el, name) => [...el.getElementsByTagNameNS('*', name)];
const isOn = (el) => !!el && !['false', '0', 'off', 'none'].includes((A(el, 'val') || 'true').toLowerCase());

function parseXml(t) {
  const d = new DOMParser().parseFromString(t, 'application/xml');
  if (d.getElementsByTagName('parsererror').length) throw new Error('El archivo está dañado o no es válido.');
  return d;
}

async function zipText(zip, path) {
  const f = zip.file(path.replace(/^\//, ''));
  return f ? f.async('string') : null;
}
async function zipXml(zip, path) {
  const t = await zipText(zip, path);
  return t === null ? null : parseXml(t);
}
async function zipDataUrl(zip, path, mime) {
  const f = zip.file(path.replace(/^\//, ''));
  if (!f) return '';
  const m = mime || imageMime(path);
  if (!m) return '';
  const size = f._data && f._data.uncompressedSize;
  if (size && size > MAX_IMG) return '';
  return `data:${m};base64,${await f.async('base64')}`;
}

async function readRels(zip, relsPath) {
  const map = new Map();
  const xml = await zipXml(zip, relsPath);
  if (!xml) return map;
  for (const r of all(xml, 'Relationship')) map.set(A(r, 'Id'), { target: A(r, 'Target'), external: A(r, 'TargetMode') === 'External', type: A(r, 'Type') || '' });
  return map;
}

export async function loadZip(buf) {
  if (!window.JSZip) {
    await new Promise((ok, fail) => {
      const s = document.createElement('script');
      s.src = 'vendor/jszip.min.js';
      s.onload = ok;
      s.onerror = () => fail(new Error('Falta el lector de documentos (JSZip). Vuelve a instalar la app.'));
      document.head.appendChild(s);
    });
  }
  try {
    return await window.JSZip.loadAsync(buf);
  } catch (e) {
    throw new Error('No se pudo abrir: el archivo está dañado o protegido con contraseña.');
  }
}

const img = (src, alt = '', w = 0) => (src ? `<img src="${src}" alt="${esc(alt)}"${w > 0 ? ` style="width:${Math.round(w)}px"` : ''}>` : '');

// ---------------------------------------------------------------- tablas de hoja de cálculo

/** rows: arreglo de filas; cada celda es null o { t: texto, cs, rs }. */
function sheetTable(rows, truncated) {
  let cols = 0;
  rows.forEach((r) => { cols = Math.max(cols, r.length); });
  if (!rows.length || !cols) return '<p class="muted">Esta hoja está vacía.</p>';
  const head = `<tr><th class="rn"></th>${Array.from({ length: cols }, (_, c) => `<th>${colLetter(c + 1)}</th>`).join('')}</tr>`;
  const body = rows.map((r, ri) => {
    let tds = '';
    for (let c = 0; c < cols; c++) {
      const cell = r[c];
      if (cell === undefined || cell === null) {
        tds += '<td></td>';
      } else if (cell.skip) {
        continue;
      } else {
        const num = /^-?[\d.,]+%?$/.test(cell.t) ? ' class="n"' : '';
        tds += `<td${num}${cell.cs > 1 ? ` colspan="${cell.cs}"` : ''}${cell.rs > 1 ? ` rowspan="${cell.rs}"` : ''}>${esc(cell.t).replace(/\n/g, '<br>')}</td>`;
      }
    }
    return `<tr><th class="rn">${ri + 1}</th>${tds}</tr>`;
  }).join('');
  return `<div class="sheet"><table class="grid"><thead>${head}</thead><tbody>${body}</tbody></table></div>${truncated ? `<p class="muted">Se muestran las primeras ${MAX_ROWS} filas y ${MAX_COLS} columnas.</p>` : ''}`;
}

// ---------------------------------------------------------------- DOCX

class ListBuilder {
  constructor() {
    this.out = '';
    this.stack = [];
  }

  item(level, ordered, inner) {
    const lv = Math.max(0, Math.min(level, 5));
    while (this.stack.length > lv + 1) this.close();
    if (this.stack.length === lv + 1 && this.stack[lv] !== ordered) this.close();
    while (this.stack.length < lv + 1) {
      this.out += ordered ? '<ol>' : '<ul>';
      this.stack.push(ordered);
    }
    this.out += `<li>${inner}</li>`;
  }

  close() {
    this.out += this.stack.pop() ? '</ol>' : '</ul>';
  }

  flush() {
    while (this.stack.length) this.close();
    const o = this.out;
    this.out = '';
    return o;
  }
}

async function docxContext(zip) {
  const rels = await readRels(zip, 'word/_rels/document.xml.rels');
  const styles = new Map();
  const sx = await zipXml(zip, 'word/styles.xml');
  if (sx) {
    for (const s of all(sx, 'style')) {
      const np = kid(kid(s, 'pPr'), 'numPr');
      styles.set(A(s, 'styleId'), {
        name: (A(kid(s, 'name'), 'val') || '').toLowerCase(),
        based: A(kid(s, 'basedOn'), 'val'),
        num: np && A(kid(np, 'numId'), 'val') ? { numId: A(kid(np, 'numId'), 'val'), ilvl: Number(A(kid(np, 'ilvl'), 'val') || 0) } : null,
      });
    }
  }
  const nums = new Map();
  const abstracts = new Map();
  const nx = await zipXml(zip, 'word/numbering.xml');
  if (nx) {
    for (const a of all(nx, 'abstractNum')) {
      const lv = new Map();
      for (const l of kids(a, 'lvl')) lv.set(Number(A(l, 'ilvl')), A(kid(l, 'numFmt'), 'val') || 'decimal');
      abstracts.set(A(a, 'abstractNumId'), lv);
    }
    for (const n of all(nx, 'num')) nums.set(A(n, 'numId'), A(kid(n, 'abstractNumId'), 'val'));
  }
  const cache = new Map();
  return {
    zip,
    rels,
    async image(rid) {
      const r = rels.get(rid);
      if (!r || r.external) return '';
      const p = resolvePath('word/', r.target);
      if (!cache.has(p)) cache.set(p, zipDataUrl(zip, p));
      return cache.get(p);
    },
    /** Lista definida por el estilo del párrafo (p. ej. "Lista con viñetas"), siguiendo los estilos base. */
    styleNum(styleId) {
      let id = styleId;
      for (let k = 0; id && k < 8; k++) {
        const s = styles.get(id);
        if (s && s.num) return s.num;
        id = s ? s.based : null;
      }
      return null;
    },
    heading(styleId) {
      let id = styleId;
      for (let k = 0; id && k < 8; k++) {
        const s = styles.get(id);
        const probe = `${id} ${s ? s.name : ''}`.toLowerCase();
        const m = /heading\s*(\d)/.exec(probe);
        if (m) return Math.min(6, Number(m[1]));
        if (/\btitle\b|^título$/.test(probe.trim()) || /^title/.test(probe)) return 1;
        id = s ? s.based : null;
      }
      return 0;
    },
    ordered(numId, lvl) {
      const fmt = (abstracts.get(nums.get(numId)) || new Map()).get(lvl);
      return !!fmt && fmt !== 'bullet' && fmt !== 'none';
    },
  };
}

async function docxInline(nodes, ctx) {
  let out = '';
  for (const n of nodes) {
    const name = n.localName;
    if (name === 'r') out += await docxRun(n, ctx);
    else if (name === 'hyperlink' || name === 'smartTag' || name === 'fldSimple' || name === 'ins' || name === 'sdt' || name === 'sdtContent') {
      const inner = await docxInline([...(name === 'sdt' ? kids(n, 'sdtContent') : [n])].flatMap((x) => [...x.children]), ctx);
      out += name === 'hyperlink' ? `<span class="a">${inner}</span>` : inner;
    }
  }
  return out;
}

async function docxRun(r, ctx) {
  const rPr = kid(r, 'rPr');
  const f = {
    b: isOn(kid(rPr, 'b')), i: isOn(kid(rPr, 'i')), u: isOn(kid(rPr, 'u')), s: isOn(kid(rPr, 'strike')),
    sup: A(kid(rPr, 'vertAlign'), 'val') === 'superscript', sub: A(kid(rPr, 'vertAlign'), 'val') === 'subscript',
  };
  let txt = '';
  let extra = '';
  const flush = () => {
    if (!txt) return '';
    let h = esc(txt);
    if (f.b) h = `<strong>${h}</strong>`;
    if (f.i) h = `<em>${h}</em>`;
    if (f.u) h = `<u>${h}</u>`;
    if (f.s) h = `<s>${h}</s>`;
    if (f.sup) h = `<sup>${h}</sup>`;
    if (f.sub) h = `<sub>${h}</sub>`;
    txt = '';
    return h;
  };
  for (const c of r.children) {
    const n = c.localName;
    if (n === 't') txt += c.textContent;
    else if (n === 'tab') txt += '    ';
    else if (n === 'noBreakHyphen') txt += '‑';
    else if (n === 'br' || n === 'cr') {
      extra += flush();
      extra += A(c, 'type') === 'page' ? '<hr class="pb">' : '<br>';
    } else if (n === 'drawing') {
      extra += flush();
      const blip = all(c, 'blip')[0];
      const ext = all(c, 'extent')[0];
      const alt = A(all(c, 'docPr')[0], 'descr') || '';
      if (blip) extra += img(await ctx.image(A(blip, 'embed')), alt, ext ? Number(A(ext, 'cx')) / 9525 : 0);
    } else if (n === 'pict') {
      extra += flush();
      const im = all(c, 'imagedata')[0];
      if (im) extra += img(await ctx.image(A(im, 'id')), '');
    }
  }
  return extra + flush();
}

async function docxBlocks(parent, ctx) {
  const lists = new ListBuilder();
  let html = '';
  const push = (h) => {
    html += lists.flush() + h;
  };
  const children = [];
  for (const c of parent.children) {
    if (c.localName === 'sdt') children.push(...kids(kid(c, 'sdtContent'), 'p', 'tbl'));
    else children.push(c);
  }
  for (const c of children) {
    if (c.localName === 'p') {
      const pPr = kid(c, 'pPr');
      const inner = await docxInline([...c.children], ctx);
      const numPr = kid(pPr, 'numPr');
      let numId = A(kid(numPr, 'numId'), 'val');
      let lvl = Number(A(kid(numPr, 'ilvl'), 'val') || 0);
      if (!numPr) {
        const sn = ctx.styleNum(A(kid(pPr, 'pStyle'), 'val'));
        if (sn) {
          numId = sn.numId;
          lvl = sn.ilvl;
        }
      }
      if (numId && numId !== '0') {
        lists.item(lvl, ctx.ordered(numId, lvl), inner || '&nbsp;');
        continue;
      }
      const level = ctx.heading(A(kid(pPr, 'pStyle'), 'val'));
      const jc = A(kid(pPr, 'jc'), 'val');
      const align = { center: 'center', right: 'right', end: 'right', both: 'justify' }[jc];
      const style = align ? ` style="text-align:${align}"` : '';
      if (!inner.trim() && !/<img|<hr/.test(inner)) push('<p class="e"></p>');
      else push(level ? `<h${level}${style}>${inner}</h${level}>` : `<p${style}>${inner}</p>`);
    } else if (c.localName === 'tbl') {
      push(await docxTable(c, ctx));
    }
  }
  return html + lists.flush();
}

async function docxTable(tbl, ctx) {
  const open = new Map(); // columna -> celda que empezó una combinación vertical
  const rows = [];
  for (const tr of kids(tbl, 'tr')) {
    let col = 0;
    const cells = [];
    for (const tc of kids(tr, 'tc')) {
      const pr = kid(tc, 'tcPr');
      const span = Number(A(kid(pr, 'gridSpan'), 'val') || 1);
      const vm = kid(pr, 'vMerge');
      if (vm && (A(vm, 'val') || 'continue') !== 'restart') {
        const o = open.get(col);
        if (o) o.rs++;
        col += span;
        continue;
      }
      const cell = { rs: 1, span, html: await docxBlocks(tc, ctx) };
      if (vm) open.set(col, cell);
      else open.delete(col);
      cells.push(cell);
      col += span;
    }
    rows.push(cells);
  }
  const body = rows.map((cells) => `<tr>${cells.map((c) => `<td${c.span > 1 ? ` colspan="${c.span}"` : ''}${c.rs > 1 ? ` rowspan="${c.rs}"` : ''}>${c.html}</td>`).join('')}</tr>`).join('');
  return `<div class="sheet"><table class="doc">${body}</table></div>`;
}

async function docxToHtml(zip) {
  const xml = await zipXml(zip, 'word/document.xml');
  if (!xml) throw new Error('No es un documento de Word válido.');
  const ctx = await docxContext(zip);
  const body = all(xml, 'body')[0];
  return docxBlocks(body, ctx);
}

// ---------------------------------------------------------------- PPTX

async function pptxToHtml(zip) {
  const pres = await zipXml(zip, 'ppt/presentation.xml');
  if (!pres) throw new Error('No es una presentación válida.');
  const rels = await readRels(zip, 'ppt/_rels/presentation.xml.rels');
  const ids = all(pres, 'sldId').map(RID);
  const slidePaths = ids.map((rid) => (rels.get(rid) ? resolvePath('ppt/', rels.get(rid).target) : null)).filter(Boolean);
  if (!slidePaths.length) throw new Error('La presentación no tiene diapositivas.');

  let html = '';
  let n = 0;
  for (const sp of slidePaths) {
    n++;
    const sx = await zipXml(zip, sp);
    if (!sx) continue;
    const dir = sp.slice(0, sp.lastIndexOf('/') + 1);
    const srels = await readRels(zip, `${dir}_rels/${sp.slice(sp.lastIndexOf('/') + 1)}.rels`);
    const tree = all(sx, 'spTree')[0];
    let body = '';
    const lists = new ListBuilder();

    const para = async (p, ph) => {
      let inner = '';
      for (const c of p.children) {
        if (c.localName === 'r' || c.localName === 'fld') {
          const rp = kid(c, 'rPr');
          let t = esc(kids(c, 't').map((x) => x.textContent).join(''));
          if (A(rp, 'b') === '1') t = `<strong>${t}</strong>`;
          if (A(rp, 'i') === '1') t = `<em>${t}</em>`;
          if (A(rp, 'u') && A(rp, 'u') !== 'none') t = `<u>${t}</u>`;
          inner += t;
        } else if (c.localName === 'br') inner += '<br>';
      }
      const pPr = kid(p, 'pPr');
      const bullet = pPr && (kid(pPr, 'buChar') || kid(pPr, 'buAutoNum'));
      const none = pPr && kid(pPr, 'buNone');
      const asList = !!bullet || (ph === 'body' && !none);
      if (!inner.trim()) return '';
      if (asList) {
        lists.item(Number(A(pPr, 'lvl') || 0), !!(pPr && kid(pPr, 'buAutoNum')), inner);
        return '';
      }
      const flushed = lists.flush();
      return `${flushed}<p>${inner}</p>`;
    };

    const walk = async (parent) => {
      for (const c of parent.children) {
        const name = c.localName;
        if (name === 'sp') {
          const ph = all(c, 'ph')[0];
          const type = ph ? (A(ph, 'type') || 'body') : '';
          const tx = kid(c, 'txBody');
          if (!tx) continue;
          const isTitle = type === 'title' || type === 'ctrTitle';
          if (isTitle) {
            const t = kids(tx, 'p').map((p) => kids(p, 'r', 'fld').map((r) => kids(r, 't').map((x) => x.textContent).join('')).join('')).filter(Boolean).join(' ');
            if (t) body += `${lists.flush()}<h2>${esc(t)}</h2>`;
          } else if (type !== 'sldNum' && type !== 'ftr' && type !== 'dt') {
            for (const p of kids(tx, 'p')) body += await para(p, type);
            body += lists.flush();
          }
        } else if (name === 'pic') {
          const blip = all(c, 'blip')[0];
          const r = blip && srels.get(A(blip, 'embed'));
          if (r && !r.external) body += `${lists.flush()}${img(await zipDataUrl(zip, resolvePath(dir, r.target)), A(all(c, 'cNvPr')[0], 'descr') || '')}`;
        } else if (name === 'graphicFrame') {
          const tbl = all(c, 'tbl')[0];
          if (tbl) {
            const rows = kids(tbl, 'tr').map((tr) => `<tr>${kids(tr, 'tc').map((tc) => `<td>${all(tc, 'p').map((p) => esc(all(p, 't').map((x) => x.textContent).join(''))).filter(Boolean).join('<br>')}</td>`).join('')}</tr>`).join('');
            body += `${lists.flush()}<div class="sheet"><table class="doc">${rows}</table></div>`;
          } else {
            body += `${lists.flush()}<p class="muted">[Gráfico u objeto: ábrelo con otra app para verlo]</p>`;
          }
        } else if (name === 'grpSp') {
          await walk(c);
        }
      }
    };
    if (tree) await walk(tree);
    body += lists.flush();
    html += `<section class="slide"><div class="slide-n">Diapositiva ${n}</div>${body || '<p class="muted">Sin texto ni imágenes.</p>'}</section>`;
  }
  return html;
}

// ---------------------------------------------------------------- XLSX

async function xlsxToSheets(zip) {
  const wb = await zipXml(zip, 'xl/workbook.xml');
  if (!wb) throw new Error('No es un libro de Excel válido.');
  const rels = await readRels(zip, 'xl/_rels/workbook.xml.rels');
  const date1904 = all(wb, 'workbookPr').some((p) => A(p, 'date1904') === '1' || A(p, 'date1904') === 'true');

  const shared = [];
  const ss = await zipXml(zip, 'xl/sharedStrings.xml');
  if (ss) {
    for (const si of all(ss, 'si')) {
      shared.push(all(si, 't').filter((t) => t.parentNode.localName !== 'rPh').map((t) => t.textContent).join(''));
    }
  }
  const fmtCodes = new Map();
  const xfs = [];
  const st = await zipXml(zip, 'xl/styles.xml');
  if (st) {
    for (const nf of all(st, 'numFmt')) fmtCodes.set(Number(A(nf, 'numFmtId')), A(nf, 'formatCode'));
    const xf = all(st, 'cellXfs')[0];
    if (xf) for (const x of kids(xf, 'xf')) xfs.push(Number(A(x, 'numFmtId') || 0));
  }
  const fmt = (s) => {
    const id = xfs[s] || 0;
    return { id, code: fmtCodes.get(id) };
  };

  const sheets = [];
  for (const sh of all(wb, 'sheet')) {
    if (A(sh, 'state') === 'hidden' || A(sh, 'state') === 'veryHidden') continue;
    const r = rels.get(A(sh, 'id'));
    if (!r) continue;
    const sx = await zipXml(zip, resolvePath('xl/', r.target));
    if (!sx) continue;

    const merges = new Map();
    for (const m of all(sx, 'mergeCell')) {
      const [a, b] = (A(m, 'ref') || '').split(':');
      if (!b) continue;
      const r1 = rowIndex(a);
      const c1 = colIndex(a);
      const r2 = rowIndex(b);
      const c2 = colIndex(b);
      merges.set(`${r1}:${c1}`, { cs: c2 - c1 + 1, rs: r2 - r1 + 1, r2, c2 });
    }
    const coveredSet = new Set();
    for (const [k, v] of merges) {
      const [r1, c1] = k.split(':').map(Number);
      for (let rr = r1; rr <= Math.min(v.r2, MAX_ROWS); rr++) {
        for (let cc = c1; cc <= Math.min(v.c2, MAX_COLS); cc++) if (rr !== r1 || cc !== c1) coveredSet.add(`${rr}:${cc}`);
      }
    }

    const rows = [];
    let truncated = false;
    let maxCol = 0;
    for (const row of all(sx, 'row')) {
      const ri = Number(A(row, 'r')) || rows.length + 1;
      if (ri > MAX_ROWS) {
        truncated = true;
        break;
      }
      while (rows.length < ri - 1) rows.push([]);
      const line = [];
      for (const c of kids(row, 'c')) {
        const ref = A(c, 'r');
        const ci = ref ? colIndex(ref) : line.length + 1;
        if (ci > MAX_COLS) {
          truncated = true;
          continue;
        }
        const t = A(c, 't');
        const v = kid(c, 'v');
        let text = '';
        if (t === 'inlineStr') text = all(c, 't').map((x) => x.textContent).join('');
        else if (v) {
          const raw = v.textContent;
          if (t === 's') text = shared[Number(raw)] ?? '';
          else if (t === 'b') text = raw === '1' ? 'VERDADERO' : 'FALSO';
          else if (t === 'str' || t === 'e') text = raw;
          else {
            const f = fmt(Number(A(c, 's') || 0));
            text = isDateFormat(f.id, f.code) ? formatDateValue(Number(raw), f.code, date1904, f.id) : formatNumber(raw, f.id, f.code);
          }
        }
        if (!text) continue;
        const mg = merges.get(`${ri}:${ci}`);
        line[ci - 1] = { t: text, cs: mg ? mg.cs : 1, rs: mg ? mg.rs : 1 };
        maxCol = Math.max(maxCol, ci);
      }
      rows[ri - 1] = line;
    }
    // celdas tapadas por una combinación no se dibujan
    rows.forEach((line, i) => {
      for (let c = 0; c < maxCol; c++) if (!line[c] && coveredSet.has(`${i + 1}:${c + 1}`)) line[c] = { skip: true };
    });
    while (rows.length && !rows[rows.length - 1].some((x) => x && !x.skip)) rows.pop();
    rows.forEach((l) => { for (let c = 0; c < l.length; c++) if (l[c] === undefined) l[c] = null; });
    sheets.push({ name: A(sh, 'name') || `Hoja ${sheets.length + 1}`, html: sheetTable(rows, truncated) });
  }
  if (!sheets.length) throw new Error('El libro no tiene hojas visibles.');
  return sheets;
}

// ---------------------------------------------------------------- OpenDocument (odt, ods, odp)

function odfStyles(doc) {
  const text = new Map();
  const para = new Map();
  const lists = new Map();
  for (const s of all(doc, 'style')) {
    const name = A(s, 'name');
    const tp = kid(s, 'text-properties');
    if (tp) {
      text.set(name, {
        b: A(tp, 'font-weight') === 'bold',
        i: A(tp, 'font-style') === 'italic',
        u: !!A(tp, 'text-underline-style') && A(tp, 'text-underline-style') !== 'none',
      });
    }
    const pp = kid(s, 'paragraph-properties');
    const al = pp && A(pp, 'text-align');
    if (al) para.set(name, { center: 'center', end: 'right', right: 'right', justify: 'justify' }[al] || '');
  }
  for (const ls of all(doc, 'list-style')) {
    const first = ls.children[0];
    lists.set(A(ls, 'name'), !!first && first.localName === 'list-level-style-number');
  }
  return { text, para, lists };
}

async function odfInline(node, ctx) {
  let out = '';
  for (const c of node.childNodes) {
    if (c.nodeType === 3) {
      out += esc(c.nodeValue);
      continue;
    }
    if (c.nodeType !== 1) continue;
    const n = c.localName;
    if (n === 'span') {
      let h = await odfInline(c, ctx);
      const s = ctx.styles.text.get(A(c, 'style-name'));
      if (s) {
        if (s.b) h = `<strong>${h}</strong>`;
        if (s.i) h = `<em>${h}</em>`;
        if (s.u) h = `<u>${h}</u>`;
      }
      out += h;
    } else if (n === 'a') out += `<span class="a">${await odfInline(c, ctx)}</span>`;
    else if (n === 's') out += ' '.repeat(Number(A(c, 'c') || 1));
    else if (n === 'tab') out += '    ';
    else if (n === 'line-break') out += '<br>';
    else if (n === 'frame') {
      for (const im of all(c, 'image')) {
        const href = A(im, 'href');
        if (href && !/^(https?:|data:)/.test(href)) out += img(await zipDataUrl(ctx.zip, resolvePath('', href)), (all(c, 'title')[0] || {}).textContent || '');
      }
    }
  }
  return out;
}

async function odfBlocks(parent, ctx) {
  let html = '';
  for (const c of parent.children) {
    const n = c.localName;
    if (n === 'h') {
      const lv = Math.min(6, Number(A(c, 'outline-level') || 1));
      html += `<h${lv}>${await odfInline(c, ctx)}</h${lv}>`;
    } else if (n === 'p') {
      const inner = await odfInline(c, ctx);
      const al = ctx.styles.para.get(A(c, 'style-name'));
      html += inner.trim() ? `<p${al ? ` style="text-align:${al}"` : ''}>${inner}</p>` : '<p class="e"></p>';
    } else if (n === 'list') html += await odfList(c, ctx);
    else if (n === 'table') html += await odfTable(c, ctx);
    else if (n === 'section' || n === 'text-box') html += await odfBlocks(c, ctx);
    else if (n === 'frame') html += await odfBlocks(c, ctx);
    else if (n === 'image') {
      const href = A(c, 'href');
      if (href && !/^(https?:|data:)/.test(href)) html += img(await zipDataUrl(ctx.zip, resolvePath('', href)));
    }
  }
  return html;
}

async function odfList(list, ctx, inherited) {
  const ordered = ctx.styles.lists.has(A(list, 'style-name')) ? ctx.styles.lists.get(A(list, 'style-name')) : !!inherited;
  let items = '';
  for (const it of kids(list, 'list-item', 'list-header')) {
    const parts = [];
    for (const c of it.children) {
      if (c.localName === 'list') parts.push(await odfList(c, ctx, ordered));
      else if (c.localName === 'p' || c.localName === 'h') parts.push(await odfInline(c, ctx));
    }
    items += `<li>${parts.join('<br>').replace(/<br>(<[ou]l>)/g, '$1')}</li>`;
  }
  return ordered ? `<ol>${items}</ol>` : `<ul>${items}</ul>`;
}

async function odfTable(tbl, ctx) {
  let rows = '';
  const walk = async (parent) => {
    for (const r of kids(parent, 'table-row', 'table-header-rows', 'table-row-group', 'table-rows')) {
      if (r.localName !== 'table-row') {
        await walk(r);
        continue;
      }
      let cells = '';
      for (const c of kids(r, 'table-cell')) {
        const cs = Number(A(c, 'number-columns-spanned') || 1);
        const rs = Number(A(c, 'number-rows-spanned') || 1);
        const rep = Math.min(Number(A(c, 'number-columns-repeated') || 1), 30);
        const inner = await odfBlocks(c, ctx);
        cells += `<td${cs > 1 ? ` colspan="${cs}"` : ''}${rs > 1 ? ` rowspan="${rs}"` : ''}>${inner}</td>`.repeat(inner ? rep : 1);
      }
      rows += `<tr>${cells}</tr>`;
    }
  };
  await walk(tbl);
  return `<div class="sheet"><table class="doc">${rows}</table></div>`;
}

async function odsToSheets(doc) {
  const sheets = [];
  for (const t of all(doc, 'table')) {
    if (t.parentNode.localName !== 'spreadsheet') continue;
    const rows = [];
    let truncated = false;
    let maxCol = 0;
    const walk = (parent) => {
      for (const r of kids(parent, 'table-row', 'table-header-rows', 'table-row-group', 'table-rows')) {
        if (r.localName !== 'table-row') {
          walk(r);
          continue;
        }
        const line = [];
        let col = 0;
        for (const c of kids(r, 'table-cell', 'covered-table-cell')) {
          const rep = Number(A(c, 'number-columns-repeated') || 1);
          const type = A(c, 'value-type');
          let text = kids(c, 'p').map((p) => p.textContent).join('\n');
          if (!text && type === 'float') text = String(A(c, 'value'));
          if (!text && type === 'date') text = A(c, 'date-value') || '';
          if (c.localName === 'covered-table-cell') {
            for (let k = 0; k < Math.min(rep, MAX_COLS); k++) line[col + k] = { skip: true };
          } else if (text) {
            if (col >= MAX_COLS) truncated = true;
            const cs = Number(A(c, 'number-columns-spanned') || 1);
            const rs = Number(A(c, 'number-rows-spanned') || 1);
            for (let k = 0; k < Math.min(rep, 30) && col + k < MAX_COLS; k++) line[col + k] = { t: text, cs, rs };
            maxCol = Math.max(maxCol, Math.min(col + Math.min(rep, 30), MAX_COLS));
          }
          col += rep;
        }
        const repRows = Number(A(r, 'number-rows-repeated') || 1);
        const empty = !line.some((x) => x && !x.skip);
        for (let k = 0; k < (empty ? 1 : Math.min(repRows, 50)); k++) {
          if (rows.length >= MAX_ROWS) {
            if (!empty) truncated = true;
            return;
          }
          rows.push(line);
        }
      }
    };
    walk(t);
    while (rows.length && !rows[rows.length - 1].some((x) => x && !x.skip)) rows.pop();
    rows.forEach((l) => { for (let c = 0; c < l.length; c++) if (l[c] === undefined) l[c] = null; });
    sheets.push({ name: A(t, 'name') || `Hoja ${sheets.length + 1}`, html: sheetTable(rows, truncated) });
  }
  if (!sheets.length) throw new Error('El libro no tiene hojas.');
  return sheets;
}

async function odfToDoc(zip, ext) {
  const xml = await zipXml(zip, 'content.xml');
  if (!xml) throw new Error('No es un documento OpenDocument válido.');
  const ctx = { zip, styles: odfStyles(xml) };
  const body = all(xml, 'body')[0];
  if (ext === 'ods') return { kind: 'sheets', sections: await odsToSheets(xml) };
  if (ext === 'odp') {
    let html = '';
    let n = 0;
    for (const page of all(body, 'page')) {
      n++;
      const inner = await odfBlocks(page, ctx);
      html += `<section class="slide"><div class="slide-n">Diapositiva ${n}${A(page, 'name') ? ` · ${esc(A(page, 'name'))}` : ''}</div>${inner || '<p class="muted">Sin texto ni imágenes.</p>'}</section>`;
    }
    return { kind: 'flow', sections: [{ name: '', html }] };
  }
  const text = kid(body, 'text');
  return { kind: 'flow', sections: [{ name: '', html: await odfBlocks(text || body, ctx) }] };
}

// ---------------------------------------------------------------- EPUB

const DROP = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'IFRAME', 'OBJECT', 'EMBED', 'FORM', 'INPUT', 'BUTTON', 'BASE', 'AUDIO', 'VIDEO', 'NOSCRIPT', 'TEMPLATE']);

/** Limpia HTML ajeno: sin scripts, estilos, formularios ni enlaces; las imágenes se reemplazan por las del zip. */
async function cleanNode(node, resolveImg) {
  let out = '';
  for (const c of node.childNodes) {
    if (c.nodeType === 3) {
      out += esc(c.nodeValue);
      continue;
    }
    if (c.nodeType !== 1) continue;
    const tag = c.tagName.toUpperCase();
    if (DROP.has(tag)) continue;
    const t = tag.toLowerCase();
    if (t === 'img' || t === 'image') {
      const src = c.getAttribute('src') || c.getAttribute('href') || c.getAttribute('xlink:href');
      out += src ? img(await resolveImg(src), c.getAttribute('alt') || '') : '';
      continue;
    }
    const inner = await cleanNode(c, resolveImg);
    if (t === 'a') out += `<span class="a">${inner}</span>`;
    else if (/^(p|h[1-6]|ul|ol|li|blockquote|pre|code|em|strong|b|i|u|s|sub|sup|br|hr|table|thead|tbody|tfoot|tr|td|th|caption|div|span|figure|figcaption|dl|dt|dd|small|cite|q)$/.test(t)) {
      const attrs = (t === 'td' || t === 'th') ? ['colspan', 'rowspan'].map((k) => (c.getAttribute(k) ? ` ${k}="${esc(c.getAttribute(k))}"` : '')).join('') : '';
      out += (t === 'br' || t === 'hr') ? `<${t}>` : `<${t}${attrs}>${inner}</${t}>`;
    } else out += inner;
  }
  return out;
}

async function epubToHtml(zip) {
  const cont = await zipXml(zip, 'META-INF/container.xml');
  const rootPath = cont && A(all(cont, 'rootfile')[0], 'full-path');
  if (!rootPath) throw new Error('No es un libro EPUB válido.');
  const opf = await zipXml(zip, rootPath);
  const dir = rootPath.slice(0, rootPath.lastIndexOf('/') + 1);
  const manifest = new Map();
  for (const it of all(opf, 'item')) manifest.set(A(it, 'id'), { href: A(it, 'href'), type: A(it, 'media-type') });
  const title = (all(opf, 'title')[0] || {}).textContent || '';
  let html = title ? `<h1 class="book">${esc(title)}</h1>` : '';
  const cache = new Map();
  let total = 0;
  for (const ref of all(opf, 'itemref')) {
    const it = manifest.get(A(ref, 'idref'));
    if (!it || !/x?html/.test(it.type || '')) continue;
    const path = resolvePath(dir, it.href);
    const text = await zipText(zip, path);
    if (!text) continue;
    let d = new DOMParser().parseFromString(text, 'application/xhtml+xml');
    if (d.getElementsByTagName('parsererror').length) d = new DOMParser().parseFromString(text, 'text/html');
    const bodyEl = d.getElementsByTagName('body')[0] || d.documentElement;
    const cdir = path.slice(0, path.lastIndexOf('/') + 1);
    const part = await cleanNode(bodyEl, (src) => {
      const p = resolvePath(cdir, src);
      if (!cache.has(p)) cache.set(p, zipDataUrl(zip, p));
      return cache.get(p);
    });
    total += part.length;
    if (total > MAX_HTML) {
      html += '<p class="muted">El libro es muy largo: se muestra solo la primera parte. Ábrelo con otra app para leerlo completo.</p>';
      break;
    }
    html += `<section class="chapter">${part}</section>`;
  }
  return html;
}

// ---------------------------------------------------------------- hoja de estilo y entrada principal

export const FRAME_CSS = `
:root{color-scheme:light}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;padding:16px 16px 40px;background:#fff;color:#16222a;font:16px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;overflow-wrap:anywhere}
.wrap{max-width:820px;margin:0 auto}
h1,h2,h3,h4,h5,h6{line-height:1.25;margin:1.2em 0 .5em}h1{font-size:1.6rem}h2{font-size:1.35rem}h3{font-size:1.15rem}h4,h5,h6{font-size:1rem}
p{margin:.55em 0}p.e{margin:0;min-height:.6em}
ul,ol{padding-left:1.4em;margin:.5em 0}li{margin:.2em 0}
img{max-width:100%;height:auto;display:block;margin:.6em 0}
.a{color:#0b5cad;text-decoration:underline}
hr.pb{border:0;border-top:1px dashed #b8c4cc;margin:1.4em 0}
.muted{color:#6a7a84;font-size:.9rem}
.sheet{overflow-x:auto;margin:.8em 0;-webkit-overflow-scrolling:touch;border:1px solid #d5dee3;border-radius:4px}
table{border-collapse:collapse;font-size:.9rem}
table.doc td,table.doc th{border:1px solid #cdd7dc;padding:5px 8px;vertical-align:top;min-width:40px}
table.doc td p{margin:.1em 0}
table.grid{font-size:.85rem;font-variant-numeric:tabular-nums;width:max-content;overflow-wrap:normal;word-break:normal}
table.grid td{border:1px solid #e1e8eb;padding:4px 8px;max-width:320px;white-space:pre;overflow:hidden;text-overflow:ellipsis;vertical-align:top}
table.grid td.n{text-align:right}
table.grid th{position:sticky;top:0;background:#eef3f5;color:#55666f;font-weight:600;border:1px solid #d5dee3;padding:4px 8px;text-align:center}
table.grid th.rn{position:sticky;left:0;min-width:36px;font-weight:500}
table.grid thead th.rn{left:0;z-index:2}
.slide{border:1px solid #d5dee3;border-radius:8px;padding:14px 16px;margin:14px 0;background:#fbfdfe;box-shadow:0 1px 2px rgba(0,0,0,.06)}
.slide-n{font-size:.75rem;color:#6a7a84;text-transform:uppercase;letter-spacing:.04em;margin-bottom:6px}
.slide h2{margin-top:.2em}
.chapter{margin:0 0 1.6em}
h1.book{text-align:center;margin:.4em 0 1em}
blockquote{margin:.8em 0;padding-left:12px;border-left:3px solid #cdd7dc;color:#44545d}
pre{white-space:pre-wrap;background:#f3f7f9;padding:10px;border-radius:4px;font-size:.85rem}
`;

export function frameDoc(inner, bare = false) {
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${FRAME_CSS}${bare ? 'body{padding:0}' : ''}</style></head><body><div class="${bare ? '' : 'wrap'}">${inner}</div></body></html>`;
}

/** Convierte el archivo en { kind: 'flow' | 'sheets', sections: [{ name, html }] } (html es solo el contenido). */
export async function renderDocument(name, buf) {
  const ext = extOf(name);
  if (ext === 'rtf') {
    const text = new TextDecoder('latin1').decode(buf);
    if (!text.startsWith('{\\rtf')) throw new Error('No es un archivo RTF válido.');
    return { kind: 'flow', sections: [{ name: '', html: rtfToHtml(text) }] };
  }
  const zip = await loadZip(buf);
  if (ext === 'docx') return { kind: 'flow', sections: [{ name: '', html: await docxToHtml(zip) }] };
  if (ext === 'pptx') return { kind: 'flow', sections: [{ name: '', html: await pptxToHtml(zip) }] };
  if (ext === 'xlsx' || ext === 'xlsm') return { kind: 'sheets', sections: await xlsxToSheets(zip) };
  if (ext === 'epub') return { kind: 'flow', sections: [{ name: '', html: await epubToHtml(zip) }] };
  if (ext === 'odt' || ext === 'ods' || ext === 'odp') return odfToDoc(zip, ext);
  throw new Error('Este formato no se puede mostrar aquí.');
}
