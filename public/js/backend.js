// How the interface reaches its data when it runs on your own server.
// hosted/js/backend.js is the other version of this file, for the page hosted on claude.ai.
export const hosted = false;
export const account = null, claudeTags = false, shares = true, google = null; // used by the versions without a server
export const LIMIT_NOTE = 'Any file type, up to 5 TB each. If your connection drops, uploads pick up where they stopped.';

export async function api(path, { method = 'GET', body } = {}) {
  let r;
  try {
    r = await fetch('/api' + path, {
      method, headers: { ...(method !== 'GET' && { 'X-Green-Vault': '1' }), ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
    });
  } catch { throw new Error("Can't reach the server. Check your connection and try again."); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    if (r.status === 401 && !path.startsWith('/s/') && path !== '/login') dispatchEvent(new Event('signed-out'));
    throw Object.assign(new Error(data.error || 'Something went wrong. Try again.'), { status: r.status, data });
  }
  return data;
}

export const fileUrl = (base, kind, v) => `/api${base}/${kind}/${v.id}`;
export const playUrl = () => ''; // the server picks the copy to play by itself
// The server packs the ZIP while it is sent, so the browser's own download list shows how far it is.
export async function downloadZip(base, { folders = [], assets = [], name }) {
  const q = base ? `${base}/zip?folder=${folders[0] || ''}` : `/zip?folders=${folders}&assets=${assets}&name=${encodeURIComponent(name)}`;
  await api(`${q}&check=1`);
  location.assign(`/api${q}`);
  return true;
}
export const ART_MAX = 130_000;
// The server makes the smaller copy while it is sent.
export async function downloadSmaller(base, v, { short, bitrate }) { location.assign(`/api${base}/download/${v.id}?short=${short}&bitrate=${bitrate}`); return true; }
export const download = async (base, v) => { location.assign(fileUrl(base, 'download', v)); };

// Addresses are ordinary paths.
export const toHref = (path) => path;
export const currentPath = () => location.pathname;
export const navEvent = 'popstate';
export const navigate = (path, replace) => history[replace ? 'replaceState' : 'pushState'](null, '', path);

// ---- uploads: files go up in parts, so a dropped connection repeats one part, not the file
const PARTS = 6, TRIES = 8;
let busy = 0;
const waiting = [];
const slot = () => new Promise((ok) => { if (busy < PARTS) { busy++; ok(); } else waiting.push(ok); });
const free = () => { const next = waiting.shift(); if (next) next(); else busy--; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const online = () => (navigator.onLine ? null : new Promise((r) => addEventListener('online', r, { once: true })));

function put(item, url, blob, n, changed) {
  return new Promise((ok, no) => {
    const x = new XMLHttpRequest();
    x.open('PUT', url);
    if (url.startsWith('/')) x.setRequestHeader('X-Green-Vault', '1');
    let last = Date.now();
    x.upload.onprogress = (e) => { last = Date.now(); item.live.set(n, e.loaded); changed(); };
    // A connection that goes quiet for a minute is dropped and tried again.
    const watch = setInterval(() => { if (Date.now() - last > 60_000) x.abort(); }, 5000);
    x.onloadend = () => {
      clearInterval(watch); item.xhr.delete(x); item.live.delete(n);
      if (x.status >= 200 && x.status < 300) { item.done += blob.size; ok(); }
      else no(Object.assign(new Error(x.status ? `Storage refused the upload (${x.status}).` : 'The connection dropped.'), { status: x.status }));
    };
    item.xhr.add(x);
    x.send(blob);
  });
}

export async function sendFile(item, changed) {
  const { file, where } = item;
  item.xhr = new Set();
  const u = await api('/uploads', { method: 'POST', body: { ...where, filename: file.name, size: file.size, last_modified: file.lastModified } });
  item.uploadId = u.id;
  const range = (n) => file.slice((n - 1) * u.part_size, Math.min(n * u.part_size, file.size));
  const have = new Set(u.done);
  item.done = u.done.reduce((s, n) => s + range(n).size, 0);
  let todo = Array.from({ length: u.parts }, (_, i) => i + 1).filter((n) => !have.has(n));
  const gone = () => { if (item.state !== 'uploading') throw new Error('Cancelled'); };

  for (let round = 0; ; round++) {
    let at = 0, stop = null;
    const lane = async () => {
      while (at < todo.length && !stop) {
        const n = todo[at++];
        for (let tries = 0; ; tries++) {
          await online();
          await slot();
          try {
            if (stop) return;
            gone();
            const { urls } = await api(`/uploads/${u.id}/urls`, { method: 'POST', body: { parts: [n] } });
            await put(item, urls[n], range(n), n, changed);
            break;
          } catch (e) {
            if (item.state !== 'uploading' || tries >= TRIES || [401, 404].includes(e.status)) { stop = e; throw e; }
          } finally { free(); }
          await sleep(Math.min(30_000, 1000 * 2 ** tries));
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARTS, todo.length) }, lane));
    gone();
    try { await api(`/uploads/${u.id}/complete`, { method: 'POST' }); return; } catch (e) {
      if (!e.data?.missing || round > 2) throw e;
      todo = e.data.missing;
      item.done = file.size - todo.reduce((s, n) => s + range(n).size, 0);
    }
  }
}
export function cancelFile(item) {
  item.xhr?.forEach((x) => x.abort());
  if (item.uploadId) api(`/uploads/${item.uploadId}`, { method: 'DELETE' }).catch(() => {});
}
