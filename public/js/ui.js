import { html, useState, useEffect, useRef } from '../vendor/preact.js';
import { api, fileUrl, toHref, navigate } from './backend.js';
export * from '../vendor/preact.js';
export * from './backend.js';

export const APP = document.querySelector('meta[name=app-name]').content;

// ---- moving between pages
export function go(url, replace) {
  navigate(url, replace);
  dispatchEvent(new Event('route'));
  scrollTo(0, 0);
}
export function Link({ href, children, ...p }) {
  return html`<a href=${toHref(href)} ...${p} onClick=${(e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
    e.preventDefault(); go(href);
  }}>${children}</a>`;
}

// ---- wording
export function bytes(n) {
  if (!n) return '0 MB';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(4, Math.floor(Math.log(n) / Math.log(1000)));
  const x = n / 1000 ** i;
  return `${i > 1 && x < 10 ? x.toFixed(1) : Math.round(x)} ${u[i]}`;
}
export function ago(t) {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} hr ago`;
  if (s < 604800) return `${Math.floor(s / 86400)} d ago`;
  return new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}
export function left(s) {
  if (!(s >= 0) || s > 86400) return '';
  if (s < 5) return 'a few seconds left';
  if (s < 60) return `${Math.ceil(s / 5) * 5} sec left`;
  if (s < 3600) return `${Math.ceil(s / 60)} min left`;
  return `${Math.floor(s / 3600)} hr ${Math.round((s % 3600) / 60)} min left`;
}
const two = (n) => String(n).padStart(2, '0');
export function clock(t) {
  t = Math.max(0, Math.floor(t || 0));
  const h = Math.floor(t / 3600);
  return `${h ? h + ':' : ''}${h ? two(Math.floor(t / 60) % 60) : Math.floor(t / 60)}:${two(t % 60)}`;
}
// Hours:minutes:seconds:frames, counted at the file's own frame rate.
export function timecode(t, fps) {
  if (!fps) return clock(t);
  const base = Math.round(fps), f = Math.floor((t || 0) * fps + 0.02), s = Math.floor(f / base);
  return `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}:${two(f % base)}`;
}
export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
export const STATUS = { review: 'Needs review', changes: 'Changes requested', approved: 'Approved' };
export const Status = ({ s }) => html`<span class="status ${s}">${STATUS[s]}</span>`;

// ---- small choices remembered in this browser
let saved = { rail: true };
try { saved = { rail: true, ...JSON.parse(localStorage.getItem('prefs')) }; } catch { /* storage is off */ }
export const prefs = () => saved;
export function setPref(k, v) {
  saved = { ...saved, [k]: v };
  try { localStorage.setItem('prefs', JSON.stringify(saved)); } catch { /* it still applies until the page closes */ }
  dispatchEvent(new Event('prefs'));
}

// ---- brand
export const Logo = ({ size = 28 }) => html`<svg class="logo" width=${size} height=${size} viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#2fc87a" /><g fill="none" stroke="#08140d" stroke-width="2.6" stroke-linecap="round"><circle cx="16" cy="16" r="8.2" /><path d="M16 16V11.6M16 16l3.8 2.2M16 16l-3.8 2.2" /></g></svg>`;
// The last word of the name is set in green.
export const Wordmark = () => { const w = APP.split(' '), last = w.length > 1 ? w.pop() : ''; return html`<span class="word">${w.join(' ')}${last && html` <em>${last}</em>`}</span>`; };

// ---- icons
const P = {
  home: '<path d="M4 11l8-7 8 7v9h-5.5v-6h-5v6H4z"/>', search: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>', panel: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M9.5 4.5v15"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/>',
  gear: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.250a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.730l-.22.380a2 2 0 0 0 .73 2.73l.15.100a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.090a2 2 0 0 0-.73 2.73l.22.380a2 2 0 0 0 2.73.730l.15-.08a2 2 0 0 1 2 0l.43.250a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.080a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.080a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>', list: '<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>', sort: '<path d="M4 6h16M4 12h10M4 18h5"/>',
  play: '<path d="M7 4.5v15l12-7.5z" fill="currentColor"/>',
  pause: '<path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" fill="currentColor" stroke="none"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  file: '<path d="M6 3h8l4 4v14H6zM14 3v4h4"/>',
  audio: '<path d="M4 10v4M8 6v12M12 9v6M16 4v16M20 10v4"/>',
  up: '<path d="M12 16V4M7 9l5-5 5 5M4 20h16"/>', down: '<path d="M12 4v12M7 11l5 5 5-5M4 20h16"/>',
  pin: '<path d="M9 4h6l-1 6 3 3v2H7v-2l3-3-1-6zM12 15v5"/>',
  link: '<path d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1"/>',
  more: '<g fill="currentColor" stroke="none"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></g>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>', check: '<path d="M4 12.5l5 5L20 6.5"/>', plus: '<path d="M12 5v14M5 12h14"/>',
  back: '<path d="M20 12H4M11 5l-7 7 7 7"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 21h4"/>', left: '<path d="M15 5l-7 7 7 7"/>', right: '<path d="M9 5l7 7-7 7"/>',
  sound: '<path d="M4 10v4h4l5 4V6L8 10zM16.5 9a4 4 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11"/>', mute: '<path d="M4 10v4h4l5 4V6L8 10zM17 10l4 4M21 10l-4 4"/>',
  full: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>', pen: '<path d="M4 20l1-4L16.5 4.5l3 3L8 19zM14 7l3 3"/>',
  comment: '<path d="M4 5h16v11H11l-5 4v-4H4z"/>', lock: '<path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3"/>', undo: '<path d="M8 5L4 9l4 4M4 9h10a5 5 0 0 1 0 10h-3"/>',
};
export const Icon = ({ i, size = 20 }) => html`<svg class="icon" width=${size} height=${size} viewBox="0 0 24 24" aria-hidden="true"
  dangerouslySetInnerHTML=${{ __html: P[i] }} />`;

// ---- messages
let push = () => {};
export const toast = (msg, action) => push({ msg, action, id: Math.random() });
export const fail = (e) => toast(e.message);
export function Toasts() {
  const [list, set] = useState([]);
  push = (t) => { set((l) => [...l.slice(-2), t]); setTimeout(() => set((l) => l.filter((x) => x.id !== t.id)), t.action ? 8000 : 5000); };
  return html`<div class="toasts" role="status">${list.map((t) => html`<div class="toast" key=${t.id}>${t.msg}
    ${t.action && html`<button class="text" onClick=${() => { t.action.run(); set((l) => l.filter((x) => x.id !== t.id)); }}>${t.action.label}</button>`}</div>`)}</div>`;
}

// ---- dialogs and menus
export function Dialog({ title, onClose, children }) {
  const ref = useRef();
  useEffect(() => { ref.current.showModal(); }, []);
  return html`<dialog ref=${ref} class="dialog" aria-label=${title} onCancel=${(e) => { e.preventDefault(); onClose(); }}
    onMouseDown=${(e) => { if (e.target === ref.current) onClose(); }}>
    <div class="dialog-in"><header><h2>${title}</h2><button class="icon-btn" aria-label="Close" onClick=${onClose}><${Icon} i="x" /></button></header>${children}</div>
  </dialog>`;
}
export function NameDialog({ title, label, value = '', action, onSave, onClose, cancel = onClose }) {
  const [v, set] = useState(value), [err, setErr] = useState(''), [busy, setBusy] = useState(false);
  const ref = useRef();
  useEffect(() => { ref.current.focus(); ref.current.select(); }, []);
  const save = async (e) => {
    e.preventDefault(); setBusy(true);
    try { await onSave(v); onClose(); } catch (x) { setErr(x.message); setBusy(false); }
  };
  return html`<${Dialog} title=${title} onClose=${cancel}><form onSubmit=${save}>
    <label class="field">${label}<input ref=${ref} value=${v} maxlength="200" onInput=${(e) => set(e.target.value)} /></label>
    ${err && html`<p class="error" role="alert">${err}</p>`}
    <footer><button type="button" class="btn" onClick=${cancel}>Cancel</button><button class="btn primary" disabled=${busy || !v.trim()}>${action}</button></footer>
  </form><//>`;
}
export function Confirm({ title, children, action, onYes, onClose }) {
  const [busy, setBusy] = useState(false);
  return html`<${Dialog} title=${title} onClose=${onClose}><p>${children}</p><footer>
    <button class="btn" onClick=${onClose}>Cancel</button>
    <button class="btn danger" disabled=${busy} onClick=${async () => { setBusy(true); try { await onYes(); } catch (e) { fail(e); } onClose(); }}>${action}</button></footer><//>`;
}
// Opens a menu upwards when the screen's edge, the phone's bottom bar or the upload box is in the way below.
function place(el) {
  if (!el || el.closest('.side, .controls')) return;
  const by = el.parentElement.getBoundingClientRect(), left = by.right - el.offsetWidth, tall = el.offsetHeight + 8;
  const floor = Math.min(innerHeight, ...[...document.querySelectorAll('.tray, .side')].map((x) => x.getBoundingClientRect()).filter((r) => r.top > by.bottom && r.left < by.right && r.right > left).map((r) => r.top));
  if (by.bottom + tall > floor && by.top > tall) el.classList.add('above');
}
export function Menu({ label, icon = 'more', children, items, cls = 'icon-btn' }) {
  const [open, set] = useState(false), ref = useRef();
  useEffect(() => {
    if (!open) return;
    const off = (e) => { if (e.type === 'keydown' ? e.key === 'Escape' : !ref.current?.contains(e.target)) set(false); };
    addEventListener('mousedown', off); addEventListener('keydown', off);
    return () => { removeEventListener('mousedown', off); removeEventListener('keydown', off); };
  }, [open]);
  return html`<div class="menu" ref=${ref}>
    <button class=${cls} aria-label=${label} aria-expanded=${open} onClick=${(e) => { e.preventDefault(); e.stopPropagation(); set(!open); }}>${children || html`<${Icon} i=${icon} />`}</button>
    ${open && html`<div class="menu-list" ref=${place}>${items.filter(Boolean).map((it) => html`<button class=${it.danger ? 'danger' : ''} onClick=${(e) => { e.stopPropagation(); set(false); it.run(); }}>${it.label}${it.on && html`<${Icon} i="check" size="16" />`}</button>`)}</div>`}
  </div>`;
}

// Loads data for a page, and again whenever refresh() is called.
export function useLoad(fn, deps) {
  const [s, set] = useState({}), n = useRef(0);
  const load = async () => {
    const me = ++n.current;
    try { const data = await fn(); if (me === n.current) set({ data }); } catch (e) { if (me === n.current) set((o) => (o.data ? o : { error: e })); }
  };
  const again = useRef(); again.current = load;
  useEffect(() => { set({}); load(); return () => { n.current++; }; }, deps);
  // The hosted version announces other people's changes as they happen.
  useEffect(() => { const f = () => again.current(); addEventListener('data', f); return () => removeEventListener('data', f); }, []);
  return { ...s, refresh: load };
}
export const Loading = ({ error }) => html`<div class="state">${error ? html`<p>${error.message}</p>` : html`<span class="spin" aria-label="Loading"></span>`}</div>`;

// Plays three seconds of a video on its card while the mouse is over it.
const calm = matchMedia('(prefers-reduced-motion: reduce)');
export function usePeek() {
  const [on, set] = useState(false), wait = useRef(0);
  useEffect(() => () => clearTimeout(wait.current), []);
  return [on, {
    onPointerEnter: (e) => { if (e.pointerType === 'mouse' && !calm.matches) wait.current = setTimeout(() => set(true), 140); },
    onPointerLeave: () => { clearTimeout(wait.current); set(false); },
  }];
}
export function Peek({ v, base = '' }) {
  const [ready, setReady] = useState(false), src = v.clip ? fileUrl(base, 'clip', v) : fileUrl(base, 'media', v);
  // Older videos have no short preview of their own, so three seconds of the video itself are used.
  const from = v.clip ? 0 : Math.max(0, Math.min((v.duration || 0) * 0.25, (v.duration || 0) - 3));
  if (!src) return null;
  return html`<video class="peek ${ready ? 'on' : ''}" src=${src} muted loop=${!!v.clip} autoplay playsinline disablepictureinpicture tabindex="-1" aria-hidden="true"
    ref=${(el) => { if (el) el.muted = true; }} onLoadedMetadata=${(e) => { if (from) e.target.currentTime = from; }} onPlaying=${() => setReady(true)}
    onTimeUpdate=${(e) => { if (!v.clip && e.target.currentTime > from + 3) e.target.currentTime = from; }} />${ready && html`<i class="peek-bar"></i>`}`;
}

export function AssetCard({ a, base, href, menu, drag, note }) {
  const v = a.version, [over, hover] = usePeek();
  return html`<article class="card asset" ...${drag} ...${hover}>
    <${Link} href=${href} class="card-link" aria-label=${a.name} />
    <div class="thumb">${v.thumb && fileUrl(base, 'thumb', v) ? html`<img src=${fileUrl(base, 'thumb', v)} alt="" loading="lazy" />`
      : html`<span class="ph"><${Icon} i=${v.kind === 'audio' ? 'audio' : 'file'} size="34" /></span>`}
      ${over && v.kind === 'video' && v.playable && html`<${Peek} v=${v} base=${base} />`}
      ${v.duration ? html`<span class="dur">${clock(v.duration)}</span>` : ''}
      ${v.n > 1 && html`<span class="ver">v${v.n}</span>`}${v.draft && html`<span class="draft" title="Ready to watch and share. The full-quality file replaces this copy when its upload finishes.">Quick copy</span>`}</div>
    <div class="card-body"><h3 title=${a.name}>${a.name}</h3>${menu}
      <p>${a.status === 'review' ? html`<span class="note-line">${note ?? bytes(v.size)}</span>` : html`<${Status} s=${a.status} />`}${a.comments > 0 && html`<span class="count" title="Open comments"><${Icon} i="comment" size="15" />${a.comments}</span>`}</p></div>
  </article>`;
}
// Cover art for projects and folders: a vault dial that turns slowly while its rings open outwards.
// Each scene is [name, shade, colour, light].
export const SCENES = [
  ['Emerald', '#0d3d31', '#23a673', '#a9f5cc'], ['Lagoon', '#0d3646', '#2596aa', '#aef0ea'], ['Moss', '#23432a', '#6fae58', '#e4f7a8'], ['Ocean', '#152f55', '#3b84c4', '#aee0fb'],
  ['Gold', '#40311a', '#b8934a', '#fbe6ae'], ['Slate', '#27304a', '#6a84b4', '#cfe0f8'], ['Plum', '#35224e', '#8a62bd', '#e4c6fb'], ['Coral', '#4d2528', '#c96a5c', '#ffd2b8'],
];
const SPOTS = [[64, 38], [32, 34], [73, 46], [50, 30], [27, 46]]; // clear of the name and the corner icons
const mix = (s) => [...s].reduce((n, c) => Math.imul(n ^ c.codePointAt(0), 16777619) >>> 0, 2166136261);
const lookOf = (id) => [(mix(id) >>> 7) % 7, (mix(id) >>> 12) % SPOTS.length];
// Picks colours and a place for the dial from the id, so they stay the same, but never those of the two before it.
export function scenes(list) {
  const out = new Map(), last = [];
  for (const { id, look: own } of [...list].sort((a, b) => (a.created_at ?? 0) - (b.created_at ?? 0) || (a.id < b.id ? -1 : 1))) {
    const look = lookOf(id).map((n, i) => { const all = [7, SPOTS.length][i]; while (last.some((x) => x[i] === n)) n = (n + 1) % all; return n; });
    if (SCENES[own]) look[0] = Number(own);
    out.set(id, look); last.push(look); if (last.length > 2) last.shift();
  }
  return out;
}
// Every ring is STEP times the size of the one inside it, so growing them all by one step loops without a jump.
const STEP = 1.26, RINGS = Array.from({ length: 11 }, (_, i) => 13 * STEP ** i);
const TICKS = Array.from({ length: 48 }, (_, i) => { const a = (i * Math.PI) / 24, r = i % 4 ? 37.5 : 34.5; return `M${(r * Math.cos(a)).toFixed(1)} ${(r * Math.sin(a)).toFixed(1)}L${(41 * Math.cos(a)).toFixed(1)} ${(41 * Math.sin(a)).toFixed(1)}`; }).join('');
export function Art({ id, look, still }) {
  const [colours, spot] = look ?? lookOf(id), [, deep, mid, light] = SCENES[colours], [x, y] = SPOTS[spot];
  return html`<span class="art-bg ${still ? 'still' : ''}" aria-hidden="true" style=${{ '--deep': deep, '--mid': mid, '--light': light, '--x': `${x}%`, '--y': `${y}%`, '--late': `${-(mix(id) % 40)}s` }}>
    <i class="art-glow"></i><i class="art-sheen"></i>
    <svg class="art-rings" viewBox="-100 -100 200 200">${RINGS.map((r) => html`<circle r=${r.toFixed(2)} stroke-width=${(r * 0.0085).toFixed(3)} />`)}</svg>
    <svg class="art-dial" viewBox="-100 -100 200 200"><circle class="face" r="43" /><path d=${TICKS} /><circle r="28" /><path class="notch" d="M0-42V-33" /><path class="spoke" d="M0 0V-17M0 0L14.7 8.5M0 0L-14.7 8.5" /><circle class="spoke" r="17" /></svg></span>`;
}
export function Tile({ id, look, picture, name, sub, foot, href, chips, clip, base = '', menu, cls = '', drop }) {
  const [over, hover] = usePeek();
  return html`<article class="card tile ${cls}" ...${drop} ...${hover}><${Link} href=${href} class="card-link" aria-label=${name} />
    <div class="cover">${picture ? html`<img class="cover-pic" src=${picture} alt="" loading="lazy" />` : html`<${Art} id=${id} look=${look} />`}${over && clip && html`<${Peek} v=${{ clip }} base=${base} />`}
      ${chips?.length > 0 && html`<span class="chips">${chips.map(([icon, label]) => html`<span title=${label}><${Icon} i=${icon} size="14" /></span>`)}</span>`}
      <div class="cover-text"><h3 title=${name}>${name}</h3><p>${sub}</p></div></div>
    <div class="tile-foot"><span>${foot}</span>${menu}</div></article>`;
}
export const FolderCard = ({ f, look, href, menu, drop, base }) => html`<${Tile} cls="folder" id=${f.id} look=${look} name=${f.name} sub=${plural(f.items, 'item')} foot=${f.updated_at ? `Updated ${ago(f.updated_at)}` : 'Folder'} chips=${[['folder', 'Folder']]} clip=${f.clip} ...${{ href, menu, drop, base }} />`;
