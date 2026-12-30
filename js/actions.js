// Things several pages do to projects, folders and files.
import { api, go, toast, fail, useState, useRef, plural } from './ui.js';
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
    toast(`“${x.name}” moved to trash`, { label: 'Undo', run: () => post(`/trash/${type}/${x.id}/restore`).then(() => { refresh?.(); if (after) go(`/a/${x.id}`); }, fail) });
  } catch (e) { fail(e); }
};
export const trashAll = (list) => each(list, (x) => api(`/trash/${x.type}/${x.id}`, { method: 'POST' }), [`${plural(list.length, 'item')} moved to trash`, { label: 'Undo', run: () => each(list, (x) => api(`/trash/${x.type}/${x.id}/restore`, { method: 'POST' })) }]);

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
