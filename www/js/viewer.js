// Visor de imágenes, video, audio, PDF y documentos (Word, Excel, PowerPoint, OpenDocument, RTF, EPUB) y editor de texto.
import { icon } from './icons.js';
import { esc, kind, KIND_LABEL, formatSize, formatDate } from './util.js';
import { fileUrl, Files } from './api.js';
import { layers, confirmDialog } from './ui-kit.js';
import { canView, renderDocument, frameDoc, MAX_DOC_BYTES } from './docview.js';

const $ = (s) => document.querySelector(s);

const VIEW_ACTIONS = [
  { id: 'share', label: 'Compartir', icon: 'share' },
  { id: 'openWith', label: 'Abrir con', icon: 'open' },
  { id: 'details', label: 'Detalles', icon: 'info' },
  { id: 'delete', label: 'Eliminar', icon: 'trash', danger: true },
];

const pv = { layer: null, list: [], idx: 0, tok: 0, onAction: null, io: null, zoomed: false };

// ---------------------------------------------------------------- PDF
// El plugin nativo dibuja cada página como imagen (PdfRenderer de Android): sin internet ni librerías extra.
const PDF_MAX_W = 900; // ancho máximo de una página en pantalla (px CSS)

function pdfWidth(body) {
  const avail = Math.max(200, body.clientWidth - 16);
  return pv.zoomed ? Math.round(avail * 2.2) : Math.min(avail, PDF_MAX_W);
}

function stopPdf() {
  if (pv.io) {
    pv.io.disconnect();
    pv.io = null;
  }
}

function clearPdfCache() {
  Promise.resolve(Files.pdfClear && Files.pdfClear()).catch(() => {});
}

async function showPdf(e, tok, body) {
  body.classList.add('pdf');
  body.innerHTML = '<div class="pv-loading">Abriendo PDF…</div>';
  let info;
  try {
    info = await Files.pdfInfo({ path: e.path });
  } catch (err) {
    if (tok !== pv.tok) return;
    body.classList.remove('pdf');
    body.innerHTML = card(e, (err && err.message) || 'No se pudo abrir este PDF aquí.');
    return;
  }
  if (tok !== pv.tok) return;
  const sizes = info.sizes && info.sizes.length ? info.sizes : [[595, 842]];
  $('#pvInfo').textContent = `${formatSize(e.size)} · ${sizes.length} ${sizes.length === 1 ? 'página' : 'páginas'} · ${formatDate(e.mtime)}${pv.list.length > 1 ? ` · ${pv.idx + 1} de ${pv.list.length}` : ''}`;

  const wrap = document.createElement('div');
  wrap.className = 'pdf-pages';
  wrap.style.setProperty('--pw', `${pdfWidth(body)}px`);
  sizes.forEach(([w, h], i) => {
    const d = document.createElement('div');
    d.className = 'pdf-page';
    d.dataset.p = String(i);
    d.style.aspectRatio = `${w} / ${h}`;
    d.innerHTML = `<span class="pdf-n">${i + 1}</span>`;
    wrap.appendChild(d);
  });
  body.innerHTML = '';
  body.appendChild(wrap);

  // una página se pide solo cuando está cerca de verse; se piden de una en una
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  const renderW = Math.min(2200, Math.round(Math.min(Math.max(200, body.clientWidth - 16), PDF_MAX_W) * dpr * 2));
  const queue = [];
  let busy = false;
  const pump = async () => {
    if (busy) return;
    busy = true;
    while (queue.length && tok === pv.tok) {
      const el = queue.shift();
      try {
        const r = await Files.pdfPage({ path: e.path, page: Number(el.dataset.p), width: renderW });
        if (tok !== pv.tok) break;
        const img = new Image();
        img.alt = `Página ${Number(el.dataset.p) + 1}`;
        img.decoding = 'async';
        img.onload = () => el.querySelector('.pdf-n')?.remove();
        img.src = r.url || fileUrl(r.path);
        el.appendChild(img);
      } catch (err) {
        el.classList.add('err');
        const n = el.querySelector('.pdf-n');
        if (n) n.textContent = 'No se pudo mostrar esta página';
      }
    }
    busy = false;
  };
  stopPdf();
  pv.io = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      pv.io.unobserve(en.target);
      queue.push(en.target);
    }
    // las páginas más cercanas al inicio de la pantalla primero
    queue.sort((a, b) => Number(a.dataset.p) - Number(b.dataset.p));
    pump();
  }, { root: body, rootMargin: '100% 0px' });
  wrap.querySelectorAll('.pdf-page').forEach((p) => pv.io.observe(p));
}

// ---------------------------------------------------------------- documentos (solo lectura)
// El contenido se convierte a HTML y se muestra en un marco con sandbox="" (sin scripts ni acceso a la app).
function docFrame(html, deck) {
  const f = document.createElement('iframe');
  f.className = 'doc-frame';
  f.setAttribute('sandbox', '');
  f.setAttribute('title', 'Documento');
  f.srcdoc = frameDoc(html, false, deck);
  return f;
}

async function showDoc(e, tok, body) {
  body.classList.add('doc');
  body.innerHTML = '<div class="pv-loading">Abriendo documento…</div>';
  const fail = (msg) => {
    if (tok !== pv.tok) return;
    body.classList.remove('doc');
    body.innerHTML = card(e, msg);
  };
  if (e.size > MAX_DOC_BYTES) return fail('Es muy grande para verlo aquí: ábrelo con otra app.');
  let doc;
  try {
    const res = await fetch(fileUrl(e.path));
    if (!res.ok) throw new Error('No se pudo leer el archivo.');
    doc = await renderDocument(e.name, await res.arrayBuffer());
  } catch (err) {
    return fail((err && err.message) || 'No se pudo mostrar este documento aquí.');
  }
  if (tok !== pv.tok) return undefined;
  body.innerHTML = '';
  const sections = doc.sections;
  const show = (i) => {
    body.querySelector('.doc-frame')?.remove();
    body.appendChild(docFrame(sections[i].html, doc.kind === 'slides' ? 'deck' : ''));
    body.querySelectorAll('.doc-tab').forEach((t, k) => t.setAttribute('aria-selected', String(k === i)));
  };
  if (doc.kind === 'sheets' && sections.length > 1) {
    const tabs = document.createElement('div');
    tabs.className = 'doc-tabs';
    tabs.setAttribute('role', 'tablist');
    sections.forEach((sec, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'doc-tab';
      b.setAttribute('role', 'tab');
      b.textContent = sec.name;
      b.addEventListener('click', () => show(i));
      tabs.appendChild(b);
    });
    body.appendChild(tabs);
  }
  if (doc.kind === 'slides') {
    // ampliar: el marco no ejecuta scripts, así que se vuelve a dibujar con las diapositivas más anchas
    const z = document.createElement('button');
    z.type = 'button';
    z.className = 'doc-tab doc-zoom';
    z.textContent = 'Ampliar';
    z.addEventListener('click', () => {
      const big = z.textContent === 'Ampliar';
      z.textContent = big ? 'Ajustar' : 'Ampliar';
      body.querySelector('.doc-frame')?.remove();
      body.appendChild(docFrame(sections[0].html, big ? 'deck big' : 'deck'));
    });
    const bar = document.createElement('div');
    bar.className = 'doc-tabs';
    bar.appendChild(z);
    body.appendChild(bar);
  }
  show(0);
  const extra = doc.kind === 'sheets' ? `${sections.length} ${sections.length === 1 ? 'hoja' : 'hojas'}` : '';
  $('#pvInfo').textContent = `${formatSize(e.size)} · ${extra ? `${extra} · ` : ''}solo lectura · ${formatDate(e.mtime)}`;
  return undefined;
}

function togglePdfZoom(body, pageEl) {
  const wrap = body.querySelector('.pdf-pages');
  if (!wrap) return;
  const before = pageEl.getBoundingClientRect();
  const frac = (body.getBoundingClientRect().top - before.top + body.clientHeight / 2) / Math.max(1, before.height);
  pv.zoomed = !pv.zoomed;
  body.classList.toggle('zoom', pv.zoomed);
  wrap.style.setProperty('--pw', `${pdfWidth(body)}px`);
  // se mantiene a la vista la misma parte de la página y se centra en horizontal
  const after = pageEl.getBoundingClientRect();
  body.scrollTop += after.top + frac * after.height - (body.getBoundingClientRect().top + body.clientHeight / 2);
  body.scrollLeft = pv.zoomed ? Math.max(0, (body.scrollWidth - body.clientWidth) / 2) : 0;
}


function card(e, note) {
  const k = kind(e);
  return `<div class="pv-card"><div class="pv-fileicon c-${k}">${icon(k)}</div><h2>${esc(e.name)}</h2>
    ${note ? `<p class="note">${esc(note)}</p>` : ''}
    <button type="button" class="btn tonal pv-open" data-open>${icon('open')}Abrir con otra app</button></div>`;
}

function show() {
  const tok = ++pv.tok;
  const e = pv.list[pv.idx];
  if (!e) return closeViewer();
  const body = $('#pvBody');
  body.classList.remove('zoom', 'pdf', 'doc');
  pv.zoomed = false;
  stopPdf();
  body.querySelectorAll('video,audio').forEach((m) => {
    m.pause();
    m.removeAttribute('src');
    m.load();
  });
  body.innerHTML = '';
  $('#pvName').textContent = e.name;
  $('#pvInfo').textContent = `${formatSize(e.size)} · ${KIND_LABEL[kind(e)]} · ${formatDate(e.mtime)}${pv.list.length > 1 ? ` · ${pv.idx + 1} de ${pv.list.length}` : ''}`;
  const k = kind(e);
  // en un PDF las flechas tapan el texto: se cambia de archivo desde la lista
  const noArrows = k === 'pdf' || k === 'doc';
  $('#pvPrev').classList.toggle('hidden', pv.list.length < 2 || noArrows);
  $('#pvNext').classList.toggle('hidden', pv.list.length < 2 || noArrows);
  const fail = () => {
    if (tok === pv.tok) body.innerHTML = card(e, 'No se pudo mostrar este archivo aquí.');
  };
  const url = fileUrl(e.path);
  let el;
  if (k === 'image') {
    el = document.createElement('img');
    el.className = 'pv-img';
    el.alt = e.name;
    el.addEventListener('click', () => body.classList.toggle('zoom'));
  } else if (k === 'video') {
    el = document.createElement('video');
    el.controls = true;
    el.playsInline = true;
    el.preload = 'metadata';
  } else if (k === 'audio') {
    const wrap = document.createElement('div');
    wrap.className = 'pv-audio';
    wrap.innerHTML = `<div class="pv-fileicon c-audio">${icon('audio')}</div>`;
    el = document.createElement('audio');
    el.controls = true;
    el.preload = 'metadata';
    wrap.appendChild(el);
    el.addEventListener('error', fail);
    el.src = url;
    body.appendChild(wrap);
    return;
  } else if (k === 'pdf') {
    showPdf(e, tok, body);
    return;
  } else if (k === 'doc' && canView(e.name)) {
    showDoc(e, tok, body);
    return;
  } else {
    body.innerHTML = card(e);
    return;
  }
  el.addEventListener('error', fail);
  el.src = url;
  body.appendChild(el);
}

export function initViewer(onAction) {
  pv.onAction = onAction;
  $('#pvActions').innerHTML = VIEW_ACTIONS
    .map((a) => `<button type="button" class="act ${a.danger ? 'danger' : ''}" data-act="${a.id}">${icon(a.icon)}<span>${a.label}</span></button>`)
    .join('');
  $('#pvBack').addEventListener('click', closeViewer);
  $('#pvPrev').addEventListener('click', () => step(-1));
  $('#pvNext').addEventListener('click', () => step(1));
  $('#pvActions').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-act]');
    if (b && pv.list[pv.idx]) pv.onAction(b.dataset.act, pv.list[pv.idx]);
  });
  $('#pvBody').addEventListener('click', (ev) => {
    const page = ev.target.closest('.pdf-page');
    if (page) return togglePdfZoom($('#pvBody'), page);
    if (ev.target.closest('[data-open]') && pv.list[pv.idx]) pv.onAction('openWith', pv.list[pv.idx]);
  });
}

function step(d) {
  if (pv.list.length < 2) return;
  pv.idx = (pv.idx + d + pv.list.length) % pv.list.length;
  show();
}

export function openViewer(list, idx) {
  if (idx < 0 || !list[idx]) return;
  pv.list = list;
  pv.idx = idx;
  if (!pv.layer) {
    pv.layer = layers.push(closeViewer);
    $('#viewer').classList.remove('hidden');
  }
  show();
}

export function viewerEntry() {
  return pv.layer ? pv.list[pv.idx] : null;
}

/** Cambia el nombre/ruta del elemento abierto (tras renombrar). */
export function viewerReplace(entry) {
  if (pv.layer) {
    pv.list[pv.idx] = entry;
    show();
  }
}

export function closeViewer() {
  if (!pv.layer) return;
  layers.remove(pv.layer);
  pv.layer = null;
  pv.tok++;
  stopPdf();
  clearPdfCache();
  const body = $('#pvBody');
  body.querySelectorAll('video,audio').forEach((m) => {
    m.pause();
    m.removeAttribute('src');
    m.load();
  });
  body.innerHTML = '';
  body.classList.remove('zoom', 'pdf', 'doc');
  $('#viewer').classList.add('hidden');
}

// ---------------------------------------------------------------- editor de texto
const ed = { layer: null, dirty: false, entry: null, save: null };

/** save(texto) -> Promise: guarda el archivo. Si falla, lanza el error (se muestra y se sigue editando). */
export function openEditor(entry, text, { save, onError }) {
  if (ed.layer) return;
  ed.entry = entry;
  ed.dirty = false;
  ed.save = save;
  const area = $('#edText');
  area.value = text;
  $('#edName').textContent = entry.name;
  $('#edSave').disabled = true;
  $('#editor').classList.remove('hidden');
  ed.layer = layers.push(requestClose);

  area.oninput = () => {
    ed.dirty = true;
    $('#edSave').disabled = false;
    $('#edName').textContent = `${entry.name} •`;
  };
  $('#edSave').onclick = async () => {
    $('#edSave').disabled = true;
    try {
      await ed.save(area.value);
      ed.dirty = false;
      $('#edName').textContent = entry.name;
    } catch (e) {
      $('#edSave').disabled = false;
      if (onError) onError(e);
    }
  };
  $('#edBack').onclick = requestClose;
  setTimeout(() => area.focus(), 80);
}

async function requestClose() {
  if (!ed.layer) return;
  if (ed.dirty) {
    // la capa sigue en la pila mientras se pregunta; el diálogo queda por encima
    const discard = await confirmDialog({ title: '¿Descartar los cambios?', message: 'Hay cambios sin guardar en este archivo.', confirmText: 'Descartar', danger: true });
    if (!discard) return;
  }
  layers.remove(ed.layer);
  ed.layer = null;
  ed.dirty = false;
  $('#editor').classList.add('hidden');
  $('#edText').value = '';
}

export const editorOpen = () => !!ed.layer;
