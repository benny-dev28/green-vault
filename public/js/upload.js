// Uploads run outside the pages so they carry on while you browse.
import { api, html, useState, useEffect, Icon, bytes, clock, plural, sendFile, cancelFile } from './ui.js';

const FILES = 4;
let items = [];
const listeners = new Set();
let queued = false;
const changed = () => { if (!queued) { queued = true; setTimeout(() => { queued = false; listeners.forEach((f) => f()); }, 120); } };
export const uploadDone = new Set(); // pages add a callback to refresh themselves

export const uploading = (project, folder) => items.some((i) => ['waiting', 'uploading'].includes(i.state) && !i.where.asset_id && i.where.project_id === project && (i.where.folder_id ?? null) === (folder ?? null));
export const busyUploading = () => items.some((i) => ['waiting', 'uploading'].includes(i.state));

export function addFiles(files, where) {
  for (const file of files) items.push({ id: Math.random(), file, where, name: file.name, size: file.size, state: 'waiting', done: 0, live: new Map(), marks: [] });
  changed(); pump(); dispatchEvent(new Event('uploads'));
}

function pump() {
  while (items.filter((i) => i.state === 'uploading').length < FILES) {
    const next = items.find((i) => i.state === 'waiting');
    if (!next) break;
    next.state = 'uploading';
    sendFile(next, changed).then(() => { next.state = 'done'; uploadDone.forEach((f) => f(next)); }, (e) => {
      if (next.state === 'cancelled') return;
      next.state = 'failed'; next.error = e.message; next.final = e.final; // final: trying again can't help
    }).finally(() => {
      changed(); pump(); dispatchEvent(new Event('uploads')); if (next.preview) setTimeout(() => URL.revokeObjectURL(next.preview), 15_000);
      // Once everything has arrived, tidy the list away by itself.
      if (items.every((i) => i.state === 'done')) setTimeout(() => { if (items.every((i) => i.state === 'done')) { items = []; changed(); } }, 5000);
    });
  }
}

function cancel(i) {
  const was = i.state;
  i.state = 'cancelled';
  if (was !== 'done') cancelFile(i);
  items = items.filter((x) => x !== i);
  changed(); pump();
}

addEventListener('beforeunload', (e) => { if (items.some((i) => ['waiting', 'uploading'].includes(i.state))) e.preventDefault(); });

const sent = (i) => (i.state === 'done' ? i.size : Math.min(i.size, i.done + [...i.live.values()].reduce((a, b) => a + b, 0)));
function timeLeft(i) {
  const now = Date.now(), s = sent(i), m = i.marks;
  if (!m.length || now - m[m.length - 1][0] > 1000) m.push([now, s]);
  while (m.length > 20) m.shift();
  const rate = (s - m[0][1]) / ((now - m[0][0]) / 1000);
  return m.length > 3 && rate > 0 ? `${clock((i.size - s) / rate)} left` : '';
}

export function UploadTray() {
  const [, tick] = useState(0), [open, setOpen] = useState(true);
  useEffect(() => { const f = () => tick((n) => n + 1); listeners.add(f); return () => listeners.delete(f); }, []);
  if (!items.length) return null;
  const active = items.filter((i) => ['waiting', 'uploading'].includes(i.state)), failed = items.filter((i) => i.state === 'failed');
  const total = items.reduce((s, i) => s + i.size, 0), got = items.reduce((s, i) => s + sent(i), 0);
  const title = active.length ? `Uploading ${plural(active.length, 'file')}` : failed.length ? `${plural(failed.length, 'file')} not uploaded` : 'Uploads finished';
  return html`<section class="tray" aria-label="Uploads">
    <header><button class="tray-title" aria-expanded=${open} onClick=${() => setOpen(!open)}>${title}<small>${active.length ? `${Math.floor((got / total) * 100)}%` : ''}</small></button>
      ${!active.length && html`<button class="icon-btn" aria-label="Clear list" onClick=${() => { items = []; changed(); }}><${Icon} i="x" size="18" /></button>`}</header>
    ${active.length > 0 && html`<progress max=${total} value=${got} />`}
    ${open && html`<ul>${items.map((i) => html`<li key=${i.id}><div><b title=${i.name}>${i.name}</b>
      <small>${i.state === 'uploading' ? (i.stage || `${bytes(sent(i))} of ${bytes(i.size)}  ${timeLeft(i)}`) : i.state === 'done' ? `${bytes(i.size)}, uploaded` : i.state === 'failed' ? i.error : 'Waiting'}</small></div>
      ${i.state === 'failed' && !i.final && html`<button class="btn small" onClick=${() => { i.state = 'waiting'; i.marks = []; changed(); pump(); }}>Resume</button>`}
      ${i.state === 'done' ? html`<${Icon} i="check" size="18" />` : html`<button class="icon-btn" aria-label=${`Cancel ${i.name}`} onClick=${() => cancel(i)}><${Icon} i="x" size="18" /></button>`}</li>`)}</ul>`}
  </section>`;
}

// Files on their way up, shown as cards in the folder they are going to.
export function Arriving({ project, folder }) {
  const [, tick] = useState(0);
  useEffect(() => { const f = () => tick((n) => n + 1); listeners.add(f); return () => listeners.delete(f); }, []);
  return items.filter((i) => ['waiting', 'uploading'].includes(i.state) && !i.where.asset_id && i.where.project_id === project && (i.where.folder_id ?? null) === folder)
    .map((i) => html`<article class="card asset ghost" key=${i.id}><div class="thumb">${i.preview ? html`<img src=${i.preview} alt="" />` : html`<span class="ph"><span class="spin"></span></span>`}<i class="going" style=${{ width: `${(sent(i) / i.size) * 100}%` }}></i></div>
      <div class="card-body"><h3 title=${i.name}>${i.name}</h3><p><span class="note-line">${i.state === 'waiting' ? 'Waiting' : i.stage || `${Math.floor((sent(i) / i.size) * 100)}%`}</span></p></div></article>`);
}

// Reads a drop that may contain folders, keeping their structure.
export async function readDrop(dt) {
  const entries = [...dt.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length) return [...dt.files].map((file) => ({ file, path: [] }));
  const out = [];
  const walk = async (e, path) => {
    if (e.isFile) { const file = await new Promise((ok, no) => e.file(ok, no)); if (!/^(\.|Thumbs\.db$)/.test(file.name)) out.push({ file, path }); return; }
    const rd = e.createReader();
    for (;;) {
      const batch = await new Promise((ok, no) => rd.readEntries(ok, no));
      if (!batch.length) break;
      for (const x of batch) await walk(x, [...path, e.name]);
    }
  };
  for (const e of entries) await walk(e, []);
  return out;
}
export async function addTree(list, project_id, parent_id) {
  const groups = new Map();
  for (const { file, path } of list) { const k = JSON.stringify(path); groups.set(k, [...(groups.get(k) || []), file]); }
  for (const [k, files] of groups) {
    const path = JSON.parse(k);
    const folder_id = path.length ? (await api('/folders/ensure', { method: 'POST', body: { project_id, parent_id, path } })).id : parent_id;
    addFiles(files, { project_id, folder_id });
  }
}
