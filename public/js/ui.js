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
// Cover art for projects and folders: two folds of silk catching the light. Each scene is
// [top colour, bottom colour, light on the first fold, light on the second, shade].
const SCENES = [
  ['#18b877', '#0c6f73', '#b6fbc0', '#35e0c8', '#04302b'],
  ['#2b74e8', '#1aa0a8', '#8ff4ea', '#4fe39a', '#0c2560'],
  ['#58b536', '#0b8a66', '#eefb97', '#3fe0ac', '#093a2b'],
  ['#5a5cf0', '#2688c8', '#92eaff', '#3fe0a0', '#1e1a63'],
  ['#0fa3b4', '#0d7c58', '#a5fbe9', '#a6f07a', '#063a44'],
  ['#d99a2e', '#3f9a55', '#fff3a8', '#5fe6a4', '#3d2a08'],
  ['#8a55e6', '#2d7fc4', '#f3b8ff', '#46dcc4', '#2b155f'],
];
// Each shape is two folds, and where the light lands on the edge of each one.
const FOLDS = [
  ['M-30-30V34C24 58 58 116 116 120 160 122 196 98 230 84V-30Z', 74, 104, 'M230 118C176 120 158 168 104 176 66 182 40 196 22 230H230Z', 176, 146],
  ['M230-30V140C190 118 178 62 124 48 84 38 52 14 40-30Z', 142, 54, 'M-30 78C28 80 52 138 104 152 146 162 168 190 176 230H-30Z', 44, 112],
  ['M-30 142C12 46 104 14 230 52V-30H-30Z', 52, 62, 'M230 96C158 82 108 122 82 158 60 188 20 196-30 190V230H230Z', 116, 122],
  ['M84-30C46 34 128 72 108 132 96 170 44 176-30 168V-30Z', 104, 92, 'M230 22C172 48 190 104 156 136 130 160 128 196 132 230H230Z', 176, 98],
  ['M-30 66C40 20 92 104 146 74 186 52 200 10 206-30H-30Z', 112, 80, 'M230 60C196 128 140 120 96 142 52 164 34 200 30 230H230Z', 150, 124],
];
const mix = (s) => [...s].reduce((n, c) => Math.imul(n ^ c.codePointAt(0), 16777619) >>> 0, 2166136261);
const lookOf = (id) => [(mix(id) >>> 7) % SCENES.length, (mix(id) >>> 12) % FOLDS.length];
// Picks colours and a shape for each one from its id, so they stay the same, but never those of the two before it.
export function scenes(list) {
  const out = new Map(), last = [];
  for (const { id } of [...list].sort((a, b) => (a.created_at ?? 0) - (b.created_at ?? 0) || (a.id < b.id ? -1 : 1))) {
    const look = lookOf(id).map((n, i) => { const all = [SCENES, FOLDS][i].length; while (last.some((x) => x[i] === n)) n = (n + 1) % all; return n; });
    out.set(id, look); last.push(look); if (last.length > 2) last.shift();
  }
  return out;
}
let drawn = 0;
export function Art({ id, look }) {
  const key = useRef(); key.current ??= `art${++drawn}`;
  const k = key.current, [colours, shape] = look ?? lookOf(id), [top, low, one, two, shade] = SCENES[colours], [a, ax, ay, b, bx, by] = FOLDS[shape];
  const light = (name, x, y, r, c, o) => html`<radialGradient id=${k + name} gradientUnits="userSpaceOnUse" cx=${x} cy=${y} r=${r}><stop stop-color=${c} stop-opacity=${o} /><stop offset=".55" stop-color=${c} stop-opacity=${o * 0.36} /><stop offset="1" stop-color=${c} stop-opacity="0" /></radialGradient>`;
  return html`<svg class="art-bg" aria-hidden="true" viewBox="0 0 200 200" preserveAspectRatio="xMidYMid slice"><defs>
      <linearGradient id=${`${k}g`} x1=".1" y1="0" x2=".8" y2="1"><stop stop-color=${top} /><stop offset="1" stop-color=${low} /></linearGradient>
      ${light('a', ax, ay, 118, one, 0.95)}${light('b', bx, by, 104, two, 0.72)}${light('l', ax, ay, 74, '#fff', 0.75)}${light('m', bx, by, 66, '#fff', 0.4)}${light('s', 16, 204, 150, shade, 0.9)}</defs>
    <rect width="200" height="200" fill=${`url(#${k}g)`} /><rect width="200" height="200" fill=${`url(#${k}s)`} />
    <g class="fold two"><path d=${b} fill=${`url(#${k}b)`} /><path d=${b} fill="none" stroke=${`url(#${k}m)`} stroke-width=".7" /></g>
    <g class="fold"><path d=${a} fill=${`url(#${k}a)`} /><path d=${a} fill="none" stroke=${`url(#${k}l)`} stroke-width=".8" /></g></svg>`;
}
export function Tile({ id, look, name, sub, foot, href, chips, clip, base = '', menu, cls = '', drop }) {
  const [over, hover] = usePeek();
  return html`<article class="card tile ${cls}" ...${drop} ...${hover}><${Link} href=${href} class="card-link" aria-label=${name} />
    <div class="cover"><${Art} id=${id} look=${look} />${over && clip && html`<${Peek} v=${{ clip }} base=${base} />`}
      ${chips?.length > 0 && html`<span class="chips">${chips.map(([icon, label]) => html`<span title=${label}><${Icon} i=${icon} size="14" /></span>`)}</span>`}
      <div class="cover-text"><h3 title=${name}>${name}</h3><p>${sub}</p></div></div>
    <div class="tile-foot"><span>${foot}</span>${menu}</div></article>`;
}
export const FolderCard = ({ f, look, href, menu, drop, base }) => html`<${Tile} cls="folder" id=${f.id} look=${look} name=${f.name} sub=${plural(f.items, 'item')} foot=${f.updated_at ? `Updated ${ago(f.updated_at)}` : 'Folder'} chips=${[['folder', 'Folder']]} clip=${f.clip} ...${{ href, menu, drop, base }} />`;
