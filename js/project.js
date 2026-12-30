// Project settings: how a project looks, what it is for, and who can see into it.
import { html, api, useState, useEffect, useRef, useLoad, Icon, Loading, Dialog, Art, Cover, COVERS, scenes, coverOf, bytes, plural, fail, toast, fileUrl, shares, dueText, go as visit } from './ui.js';

const send = async (p, body) => { const r = await api(p, { method: 'PATCH', body }); dispatchEvent(new Event('data')); return r; };
export const LINKS = { comments: true, approve: true, download: false };
export const pictureOf = (p) => (p.look === 'art' ? p.art : p.look === 'picture' && p.cover ? fileUrl('', 'thumb', { id: p.cover, thumb: p.cover }) : null) || null;
const dateStr = (t) => { const d = new Date(t); return new Date(d - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); };

// Makes a small square picture out of any image, small enough to keep with the project.
async function squarePicture(file) {
  let img;
  try { img = await createImageBitmap(file); } catch { throw new Error("That picture can't be opened here. Try a JPG or PNG."); }
  const side = Math.min(img.width, img.height);
  for (const [px, q] of [[560, 0.84], [480, 0.78], [400, 0.7], [320, 0.6]]) {
    const c = Object.assign(document.createElement('canvas'), { width: px, height: px }), x = c.getContext('2d');
    x.fillStyle = '#131a17'; x.fillRect(0, 0, px, px);
    x.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, px, px);
    const url = c.toDataURL('image/jpeg', q);
    if (url.length < 64_000) return url;
  }
  throw new Error('That picture is too detailed. Try another one.');
}

export const Switch = ({ icon, title, text, on, set }) => html`<label class="opt"><${Icon} i=${icon} size="19" /><span><b>${title}</b><small>${text}</small></span><input type="checkbox" class="switch" role="switch" checked=${on} onChange=${(e) => set(e.target.checked)} /></label>`;

export function ProjectSettings({ id, tab = 'about', onClose }) {
  const { data, error } = useLoad(() => api('/projects'), [id]), p = data?.projects.find((x) => x.id === id);
  if (!p) return html`<${Dialog} title="Project settings" onClose=${onClose}><${Loading} error=${error ?? (data && new Error('That project no longer exists.'))} /><//>`;
  return html`<${Form} p=${p} auto=${scenes(data.projects).get(id)} start=${tab} onClose=${onClose} />`;
}

function Form({ p, auto, start, onClose }) {
  const [tab, go] = useState(start), [busy, setBusy] = useState(false), [err, setErr] = useState(''), name = useRef(), pick = useRef();
  const [o, put] = useState({ name: p.name, note: p.note, due: p.due ? dateStr(p.due) : '', look: p.look ?? null, art: p.art ?? null, muted: p.muted, inactive: p.inactive, restricted: p.restricted, links: { ...LINKS, ...p.links } });
  const set = (x) => { setErr(''); put((was) => ({ ...was, ...x })); };
  const own = coverOf(o.look), now = { ...p, look: o.look, art: o.art }, picture = pictureOf(now), look = own ?? auto, mine = p.cover && fileUrl('', 'thumb', { id: p.cover, thumb: p.cover });
  const due = o.due ? new Date(`${o.due}T12:00:00`).getTime() : null;
  useEffect(() => { if (start === 'about' && matchMedia('(hover: hover)').matches) name.current?.select(); }, []);
  const upload = async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (f) try { const art = await squarePicture(f); set({ art, look: 'art' }); } catch (x) { setErr(x.message); }
  };
  const save = async (e) => {
    e.preventDefault();
    if (!o.name.trim()) { go('about'); return setErr('Give the project a name.'); }
    setBusy(true);
    try {
      await send(`/projects/${p.id}`, { name: o.name, note: o.note, due, look: o.look, ...(o.art !== p.art && { art: o.art }), muted: o.muted, inactive: o.inactive, restricted: o.restricted, links: o.links });
      onClose(); toast('Project saved');
    } catch (x) { setErr(x.message); setBusy(false); }
  };
  const tabs = [['about', 'About'], ['cover', 'Cover'], ['share', shares ? 'Sharing' : null]].filter(([, t]) => t);
  const choice = (key, on, picked, inner, label) => html`<button type="button" key=${key} aria-pressed=${on} onClick=${picked}><span class="mini-art">${inner}</span>${label}</button>`;
  return html`<${Dialog} title="Project settings" cls="wide" hold onClose=${onClose}><form class="ps" onSubmit=${save}>
    <aside class="ps-side"><div class="tile"><${Cover} id=${p.id} look=${look} picture=${picture} name=${o.name || 'Untitled'} sub=${p.files ? `${plural(p.files, 'file')} · ${bytes(p.bytes)}` : 'Empty'} chips=${[o.restricted && ['lock', 'Private'], o.inactive && ['archive', 'Inactive']].filter(Boolean)} />
        <div class="tile-foot"><span>${due && !o.inactive ? dueText(due).text : 'No due date'}</span></div></div>
      <dl><dt>Made</dt><dd>${new Date(p.created_at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}</dd><dt>Storage</dt><dd>${bytes(p.bytes)}</dd>${shares && html`<dt>Live links</dt><dd>${p.live}</dd>`}</dl></aside>
    <div class="ps-main"><div class="ps-tabs" role="tablist">${tabs.map(([k, t]) => html`<button type="button" role="tab" aria-selected=${tab === k} onClick=${() => go(k)}>${t}</button>`)}</div>
      <div class="ps-body" role="tabpanel">
      ${tab === 'about' && html`<label class="field">Name<input ref=${name} value=${o.name} maxlength="200" onInput=${(e) => set({ name: e.target.value })} /></label>
        <label class="field">Notes, only you see these<textarea rows="3" maxlength="600" placeholder="Client, brief, anything to remember" value=${o.note} onInput=${(e) => set({ note: e.target.value })}></textarea></label>
        <label class="field">Due date<input type="date" value=${o.due} onInput=${(e) => set({ due: e.target.value })} /></label>
        <div class="opts">${shares && html`<${Switch} icon="bell" title="Notifications" text="Tell me when clients comment or approve" on=${!o.muted} set=${(v) => set({ muted: !v })} />`}
          <${Switch} icon="archive" title="Active project" text="Turn off when the job is finished. It leaves Home, and nothing is deleted" on=${!o.inactive} set=${(v) => set({ inactive: !v })} /></div>`}
      ${tab === 'cover' && html`<div class="covers" role="group" aria-label="Cover">${COVERS.map(([key, label], i) => choice(key, !picture && i === look, () => set({ look: key }), html`<${Art} look=${i} />`, label))}
          ${mine && choice('picture', o.look === 'picture', () => set({ look: 'picture' }), html`<img class="cover-pic" src=${mine} alt="" />`, 'From a file')}
          ${o.art && choice('art', o.look === 'art', () => set({ look: 'art' }), html`<img class="cover-pic" src=${o.art} alt="" />`, 'Your picture')}
          <button type="button" class="add" onClick=${() => pick.current.click()}><span class="mini-art"><${Icon} i="image" size="22" /></span>${o.art ? 'Change picture' : 'Add your picture'}</button></div>
        <input ref=${pick} type="file" class="art-file" accept="image/*" hidden onChange=${upload} />
        <button type="button" class="text" disabled=${o.look == null} onClick=${() => set({ look: null })}>Choose a cover for me</button>`}
      ${tab === 'share' && html`<p class="ps-tip"><${Icon} i="folder" size="18" /><span>A project is your own workspace, so it is never shared as a whole. Open it and share a <b>folder</b> or a <b>file</b> from inside.</span></p>
        <div class="opts"><${Switch} icon="lock" title="Private project" text=${o.restricted ? 'Nobody but you can get in. Its review links are paused' : p.live ? `Pause ${p.live === 1 ? 'the review link' : `all ${p.live} review links`} from this project` : 'Block review links from this project'} on=${o.restricted} set=${(v) => set({ restricted: v })} /></div>
        <h3 class="ps-h">New links from this project start with</h3>
        <div class="opts ${o.restricted ? 'off' : ''}"><${Switch} icon="comment" title="Comments" text="Clients can leave notes on the video" on=${o.links.comments} set=${(v) => set({ links: { ...o.links, comments: v } })} />
          <${Switch} icon="check" title="Approval" text="Clients can approve or ask for changes" on=${o.links.approve} set=${(v) => set({ links: { ...o.links, approve: v } })} />
          <${Switch} icon="down" title="Downloads" text="Clients can save the original files" on=${o.links.download} set=${(v) => set({ links: { ...o.links, download: v } })} /></div>
        ${p.live > 0 && html`<button type="button" class="ps-links" onClick=${() => { onClose(); visit('/links'); }}>See ${p.live === 1 ? 'the live link' : `${p.live} live links`}<${Icon} i="right" size="16" /></button>`}`}
      </div></div>
    ${err && html`<p class="error" role="alert">${err}</p>`}
    <footer><button type="button" class="btn" onClick=${onClose}>Cancel</button><button class="btn primary" disabled=${busy}>Save</button></footer></form><//>`;
}
