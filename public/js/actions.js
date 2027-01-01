// Things several pages do to projects, folders and files.
import { api, go, toast, fail, useState, useRef, plural, toHref, downloadZip, download, working, copyText, bytes, downloadSmaller, account } from './ui.js';
import { sizesOf, NAMES } from './sizes.js';
import { readDrop } from './upload.js';

// Every change is announced, so the sidebar and open page refresh themselves.
export const changed = () => dispatchEvent(new Event('data'));
const send = (method) => async (p, body) => { const r = await api(p, { method, body }); changed(); return r; };
export const post = send('POST'), patch = send('PATCH'), del = send('DELETE');

// Does the same thing to several items, one after another, and announces it once.
export async function each(list, run, said) {
  let wrong = null;
  for (const x of list) try { await run(x); } catch (e) { wrong = e; }
  changed();
  if (wrong) fail(wrong); else if (said) toast(...[].concat(said));
}
export const trash = async (type, x, refresh, after) => {
  try {
    await api(`/trash/${type}/${x.id}`, { method: 'POST' }); // leave the page before anything reloads it
    after?.(); refresh?.(); changed();
    toast(`“${x.name}” moved to trash`, { label: 'Undo', run: () => post(`/trash/${type}/${x.id}/restore`).then(() => { refresh?.(); if (after) go(pathOf({ ...x, type })); }, fail) });
  } catch (e) { fail(e); }
};
export const trashAll = (list) => each(list, (x) => api(`/trash/${x.type}/${x.id}`, { method: 'POST' }), [`${plural(list.length, 'item')} moved to trash`, { label: 'Undo', run: () => each(list, (x) => api(`/trash/${x.type}/${x.id}/restore`, { method: 'POST' })) }]);

// The plain link to something in the vault. It asks for an account; share links don't.
export const pathOf = (x) => (x.type === 'folder' ? `/p/${x.project_id}/f/${x.id}` : `/a/${x.id}`);
export const copyLink = async (x) => {
  if (!account) return copyText(new URL(toHref(pathOf(x)), location.href).href, 'Link copied. It opens after logging in');
  const link = post('/shares', { member: true, [x.type === 'folder' ? 'folder_id' : 'asset_id']: x.id }).then((s) => s.url);
  try { await link; } catch (e) { return fail(e); }
  return copyText(link, 'Link copied. It opens for anyone with an account');
};

// Copies go next to the original unless a place is given: { project_id, folder_id, name }.
export async function copyItems(list, to) {
  let made = null, wrong = null;
  const note = working(list.length > 1 ? `Copying ${plural(list.length, 'item')}…` : `Copying “${list[0].name}”…`);
  for (const x of list) try { made = await api(`/copy/${x.type}/${x.id}`, { method: 'POST', body: to ? { project_id: to.project_id, folder_id: to.folder_id } : {} }); } catch (e) { wrong = e; }
  changed(); note.done();
  if (wrong) return fail(wrong);
  if (to) toast(`${list.length > 1 ? plural(list.length, 'item') : `“${list[0].name}”`} copied to ${to.name}`, { label: 'Open', run: () => go(to.folder_id ? `/p/${to.project_id}/f/${to.folder_id}` : `/p/${to.project_id}`) });
  else toast(list.length > 1 ? `${plural(list.length, 'item')} duplicated` : `“${made.name}” made`);
}

// What a file can be downloaded as. Videos offer smaller sizes; everything else has just the one.
export function downloadChoices(v, base = '') {
  const whole = () => download(base, v).catch(fail);
  if (v.proxies?.length) { // ready-made copies, so nothing has to be made first
    const k = (short) => Math.min(1, short / Math.min(v.width, v.height)), even = (n) => 2 * Math.round(n / 2), line = (short, size, run) => ({ label: `${even(v.width * k(short))} × ${even(v.height * k(short))}`, tag: NAMES[short], note: bytes(size), run });
    return [...(v.draft || !v.size ? [] : [{ title: 'Original' }, { ...line(Math.min(v.width, v.height), v.size, whole), label: `${v.width} × ${v.height}` }]), { title: 'Smaller copies, as MP4' }, ...v.proxies.map((p) => line(p.short, p.size, () => download(base, v, p.short).catch(fail)))];
  }
  const s = sizesOf(v);
  if (!s) return null;
  const row = (x, size, run, about) => ({ label: `${x.width} × ${x.height}`, tag: NAMES[x.short], note: `${about ? 'about ' : ''}${bytes(size)}`, run });
  return [
    { title: v.source_size ? 'Best quality kept here' : 'Original' }, row(s.own, v.size, whole),
    s.copies.length > 0 && { title: 'Smaller copies, as MP4' }, ...s.copies.map((c) => row(c, c.size, () => shrinkAndSave(v, base, c), true)),
  ];
}
async function shrinkAndSave(v, base, c) {
  let on = true;
  const note = working(`Getting your ${c.short}p copy ready…`, () => { on = false; note.done('Download cancelled'); });
  try {
    const ok = await downloadSmaller(base, v, { short: c.short, bitrate: c.bitrate }, (p) => on && note.say(`Making your ${c.short}p copy · ${Math.floor(p * 100)}%`), () => on);
    if (ok && on) note.done(`Your ${c.short}p copy is downloading`);
  } catch (e) { if (on) note.done(e.message); }
}

// One file downloads as it is. A folder, or several things at once, become one ZIP.
export async function downloadItems(list, base = '', name) {
  if (list.length === 1 && list[0].type === 'asset') return download(base, list[0].version).catch(fail);
  let on = true;
  const what = name ?? (list.length === 1 ? list[0].name : 'Green Vault files'), note = working(`Getting “${what}” ready…`, () => { on = false; note.done('Download cancelled'); });
  try {
    const ok = await downloadZip(base, { name: what, folders: list.filter((x) => x.type === 'folder').map((x) => x.id), assets: list.filter((x) => x.type !== 'folder').map((x) => x.id) }, (p) => on && note.say(`Zipping ${plural(p.files, 'file')} · ${Math.floor(p.part * 100)}%`), () => on);
    if (ok && on) note.done(`“${what}.zip” is downloading`);
  } catch (e) { if (on) note.done(e.message); }
}

// Lets a page accept files dragged in from the computer.
export function useDrop(on, take) {
  const [over, setOver] = useState(false), depth = useRef(0);
  const isFiles = (e) => [...e.dataTransfer.types].includes('Files');
  return [over, !on ? {} : {
    onDragEnter: (e) => { if (isFiles(e)) { e.preventDefault(); depth.current++; setOver(true); } },
    onDragLeave: (e) => { if (isFiles(e) && --depth.current <= 0) { depth.current = 0; setOver(false); } },
    onDragOver: (e) => { if (isFiles(e)) e.preventDefault(); },
    onDrop: async (e) => { if (!isFiles(e)) return; e.preventDefault(); depth.current = 0; setOver(false); try { take(await readDrop(e.dataTransfer)); } catch (x) { fail(x); } },
  }];
}
