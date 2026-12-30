// Project settings. A project is a folder on Home, so there is little to set: its name, its cover, and a lock.
import { html, api, useState, useRef, useLoad, Icon, Loading, Dialog, Art, Cover, COVERS, scenes, coverOf, bytes, plural, toast, fileUrl, shares, ART_MAX } from './ui.js';

const thumbOf = (p) => p.cover && fileUrl('', 'thumb', { id: p.cover, thumb: p.cover });
export const pictureOf = (p) => (p.look === 'art' ? p.art : p.look === 'picture' ? thumbOf(p) : null) || null;

// Makes a square picture of at most 720 by 720 out of any image, small enough to keep with the project. The image
// itself is never kept.
async function squarePicture(file) {
  let img;
  try { img = await createImageBitmap(file); } catch { throw new Error("That picture can't be opened here. Try a JPG or PNG."); }
  const side = Math.min(img.width, img.height);
  for (const [px, q] of [[720, 0.84], [720, 0.76], [720, 0.66], [640, 0.6], [560, 0.6], [480, 0.6], [360, 0.55]]) {
    const c = Object.assign(document.createElement('canvas'), { width: px, height: px }), x = c.getContext('2d');
    x.imageSmoothingQuality = 'high'; x.fillStyle = '#131a17'; x.fillRect(0, 0, px, px);
    x.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, px, px);
    const webp = c.toDataURL('image/webp', q), url = webp.startsWith('data:image/webp') ? webp : c.toDataURL('image/jpeg', q); // some browsers only make JPG
    if (url.length < ART_MAX) return url;
  }
  throw new Error('That picture is too detailed. Try another one.');
}

// Any picture as a small one that fits w by h: filled edge to edge, or whole with its see-through parts kept.
export async function shrunk(file, w, h, most, whole) {
  let img;
  try { img = await createImageBitmap(file); } catch { throw new Error("That picture can't be opened here. Try a JPG or PNG."); }
  for (const [k, q] of [[1, 0.86], [1, 0.74], [0.8, 0.7], [0.6, 0.65], [0.45, 0.6]]) {
    const fit = whole ? Math.min(1 / k, w / img.width, h / img.height) * k : Math.max((w * k) / img.width, (h * k) / img.height), cw = Math.round(whole ? img.width * fit : w * k), ch = Math.round(whole ? img.height * fit : h * k);
    const c = Object.assign(document.createElement('canvas'), { width: Math.max(1, cw), height: Math.max(1, ch) }), x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
    x.drawImage(img, (cw - img.width * fit) / 2, (ch - img.height * fit) / 2, img.width * fit, img.height * fit);
    const webp = c.toDataURL('image/webp', q), url = webp.startsWith('data:image/webp') ? webp : whole ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', q);
    if (url.length < most) return url;
  }
  throw new Error('That picture is too detailed. Try another one.');
}

export function ProjectSettings({ id, onClose }) {
  const { data, error } = useLoad(() => api('/projects'), [id]), p = data?.projects.find((x) => x.id === id);
  if (!p) return html`<${Dialog} title="Project settings" onClose=${onClose}><${Loading} error=${error ?? (data && new Error('That project no longer exists.'))} /><//>`;
  return html`<${Panel} p=${p} auto=${scenes(data.projects).get(id)} onClose=${onClose} />`;
}

function Panel({ p, auto, onClose }) {
  const [o, put] = useState({ name: p.name, look: p.look ?? null, art: p.art ?? null, restricted: p.restricted }), [busy, setBusy] = useState(false), [err, setErr] = useState(''), pick = useRef();
  const set = (x) => { setErr(''); put((was) => ({ ...was, ...x })); };
  const picture = pictureOf({ ...p, ...o }), look = coverOf(o.look) ?? auto, mine = thumbOf(p);
  const upload = async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (f) try { const art = await squarePicture(f); set({ art, look: 'art' }); } catch (x) { setErr(x.message); }
  };
  const save = async (e) => {
    e.preventDefault();
    if (!o.name.trim()) return setErr('Give the project a name.');
    setBusy(true);
    try {
      await api(`/projects/${p.id}`, { method: 'PATCH', body: { name: o.name, look: o.look, restricted: o.restricted, ...(o.look !== 'art' ? { art: null } : o.art !== p.art && { art: o.art }) } });
      dispatchEvent(new Event('data')); onClose(); toast('Project saved');
    } catch (x) { setErr(x.message); setBusy(false); }
  };
  const swatch = (label, on, choose, inner) => html`<button type="button" class="swatch" title=${label} aria-label=${label} aria-pressed=${on} onClick=${choose}>${inner}</button>`;
  return html`<${Dialog} title="Project settings" cls="panel-dialog" hold onClose=${onClose}><form class="ps" onSubmit=${save}>
    <${Cover} id=${p.id} look=${look} picture=${picture} name=${o.name || 'Untitled'} sub=${p.files ? `${plural(p.files, 'file')} · ${bytes(p.bytes)}` : 'Empty'} chips=${o.restricted ? [['lock', 'Locked']] : []} />
    <div class="swatches" role="group" aria-label="Cover">${COVERS.map(([key, label], i) => swatch(label, !picture && i === look, () => set({ look: key }), html`<${Art} still look=${i} />`))}
      ${mine && swatch('A picture from this project', o.look === 'picture', () => set({ look: 'picture' }), html`<img class="cover-pic" src=${mine} alt="" />`)}
      ${o.art && html`<span class="own-pic">${swatch('Your image', o.look === 'art', () => set({ look: 'art' }), html`<img class="cover-pic" src=${o.art} alt="" />`)}<button type="button" class="drop-pic" aria-label="Remove your image" title="Remove your image" onClick=${() => set({ art: null, look: o.look === 'art' ? null : o.look })}><${Icon} i="x" size="11" /></button></span>`}
      <button type="button" class="swatch add" onClick=${() => pick.current.click()}><${Icon} i="image" size="18" />${o.art ? 'Change image' : 'Add image'}</button></div>
    <input ref=${pick} type="file" class="art-file" accept="image/*" hidden onChange=${upload} />
    <label class="field">Name<input value=${o.name} maxlength="200" onInput=${(e) => set({ name: e.target.value })} /></label>
    ${shares && html`<label class="lock-row ${o.restricted ? 'on' : ''}"><${Icon} i="lock" size="20" /><span><b>${o.restricted ? 'Locked' : 'Lock this project'}</b><small>${o.restricted ? 'Only you can open anything in it. Links to its files are off until you unlock it.' : 'Only you will be able to open what is inside.'}</small></span><input type="checkbox" class="switch" role="switch" checked=${o.restricted} onChange=${(e) => set({ restricted: e.target.checked })} /></label>`}
    ${err && html`<p class="error" role="alert">${err}</p>`}
    <footer><button type="button" class="btn" onClick=${onClose}>Cancel</button><button class="btn primary" disabled=${busy}>Save</button></footer></form><//>`;
}
