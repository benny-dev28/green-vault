import { html, api, useState, useEffect, useRef, useLoad, APP, Icon, Link, Loading, Menu, Dialog, NameDialog, Confirm, AssetCard, FolderCard, Tile, Art, scenes, coverOf, dueText, setPref, Status, STATUS, bytes, ago, plural, fail, toast, go, hosted, fileUrl, download, LIMIT_NOTE, Logo, Wordmark, prefs, account, shares, google } from './ui.js';
import { addFiles, addTree, readDrop, uploadDone, UploadTray, Arriving, uploading, busyUploading } from './upload.js';
import { Viewer } from './viewer.js';
import { ProjectSettings, pictureOf, LINKS } from './project.js';
import { Sidebar, Search, Notifications, Settings, WhereTo } from './sidebar.js';

// Every change is announced, so the sidebar and open page refresh themselves.
const send = (method) => async (p, body) => { const r = await api(p, { method, body }); dispatchEvent(new Event('data')); return r; };
const post = send('POST'), patch = send('PATCH'), del = send('DELETE');
uploadDone.add(() => dispatchEvent(new Event('data')));

export function Login({ onDone }) {
  const [pw, set] = useState(''), [err, setErr] = useState('');
  return html`<main class="gate"><form onSubmit=${async (e) => { e.preventDefault(); try { await post('/login', { password: pw }); onDone(); } catch (x) { setErr(x.message); } }}>
    <${Logo} size="48" /><h1><${Wordmark} /></h1>
    <label class="field">Password<input type="password" autocomplete="current-password" autofocus value=${pw} onInput=${(e) => set(e.target.value)} /></label>
    ${err && html`<p class="error" role="alert">${err}</p>`}<button class="btn primary" disabled=${!pw}>Sign in</button></form></main>`;
}

export function Owner({ path, me, reloadMe }) {
  const [dialog, setDialog] = useState(null), [, redraw] = useState(0), files = useRef(), tree = useRef();
  const close = () => setDialog(null);
  const [kind, id, , folder] = path;
  const search = () => setDialog(html`<${Search} onClose=${close} />`);
  const newProject = () => setDialog(html`<${NameDialog} title="New project" label="Project name" action="Create project" onClose=${close} onSave=${async (name) => { const p = await post('/projects', { name }); go(`/p/${p.id}`); }} />`);
  useEffect(() => {
    const pref = () => redraw((n) => n + 1);
    const key = (e) => {
      const slash = e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey, k = e.key.toLowerCase() === 'k' && (e.metaKey || e.ctrlKey);
      if ((slash && !e.target.closest('input, textarea')) || k) { if (document.querySelector('dialog[open]')) return; e.preventDefault(); search(); }
    };
    const news = () => { if (document.hidden && !busyUploading()) location.reload(); else toast('A new version of Green Vault is ready', { label: 'Refresh', run: () => location.reload() }); };
    const say = (e) => toast(e.detail);
    addEventListener('new-version', news); addEventListener('say', say); addEventListener('prefs', pref); addEventListener('keydown', key);
    return () => { removeEventListener('new-version', news); removeEventListener('say', say); removeEventListener('prefs', pref); removeEventListener('keydown', key); };
  }, []);
  // Inside a project, files go right there. Anywhere else, you're asked which project.
  const upload = (list) => {
    if (!list.length) return;
    if (kind === 'p' && id) addTree(list, id, folder || null).then(() => dispatchEvent(new Event('data')), fail);
    else setDialog(html`<${WhereTo} list=${list} onClose=${close} />`);
  };
  const chosen = (e, deep) => {
    const list = [...e.target.files].map((file) => ({ file, path: deep ? file.webkitRelativePath.split('/').slice(0, -1) : [] })).filter((x) => !x.file.name.startsWith('.'));
    e.target.value = ''; upload(list);
  };
  const pick = (deep) => (deep ? tree : files).current.click();
  const ctx = { setDialog, close, reloadMe, me, newProject, upload, pick, search };
  let page;
  if (!kind) page = html`<${Home} ...${ctx} />`;
  else if (kind === 'p' && id) page = html`<${Library} key=${id} id=${id} folder=${folder || null} ...${ctx} />`;
  else if (kind === 'a' && id) page = html`<${Asset} id=${id} ...${ctx} />`;
  else if (kind === 'notifications') page = html`<${Notifications} reloadMe=${reloadMe} />`;
  else if (kind === 'settings') page = html`<${Settings} me=${me} reloadMe=${reloadMe} signOut=${() => (account ? account.signOut() : api('/logout', { method: 'POST' }).then(() => location.assign('/'), fail))} />`;
  else if (kind === 'links' && shares) page = html`<${Links} ...${ctx} />`;
  else if (kind === 'trash' && me.edit) page = html`<${Trash} ...${ctx} />`;
  else page = html`<div class="state"><p>That page doesn't exist.</p><${Link} href="/" class="btn">Go home<//></div>`;
  return html`<div class="shell ${kind === 'a' ? 'viewing' : ''} ${prefs().rail ? 'rail' : ''} ${prefs().small ? 'compact' : ''}">
    <${Sidebar} ...${{ path, me, newProject, search, pick }} /><div class="content"><div class="view" key=${path.join('/') || 'home'}>${page}</div></div>
    <input ref=${files} class="pick" type="file" multiple hidden onChange=${(e) => chosen(e)} /><input ref=${tree} type="file" webkitdirectory hidden onChange=${(e) => chosen(e, true)} />
    <${UploadTray} />${dialog}</div>`;
}

// Lets a page accept files dragged in from the computer.
function useDrop(on, take) {
  const [over, setOver] = useState(false), depth = useRef(0);
  const isFiles = (e) => [...e.dataTransfer.types].includes('Files');
  return [over, !on ? {} : {
    onDragEnter: (e) => { if (isFiles(e)) { e.preventDefault(); depth.current++; setOver(true); } },
    onDragLeave: (e) => { if (isFiles(e) && --depth.current <= 0) { depth.current = 0; setOver(false); } },
    onDragOver: (e) => { if (isFiles(e)) e.preventDefault(); },
    onDrop: async (e) => { if (!isFiles(e)) return; e.preventDefault(); depth.current = 0; setOver(false); try { take(await readDrop(e.dataTransfer)); } catch (x) { fail(x); } },
  }];
}

const SORTS = { updated: 'Last updated', name: 'Name', newest: 'Newest' };
const ORDER = { updated: (a, b) => b.updated_at - a.updated_at, name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }), newest: (a, b) => b.created_at - a.created_at };

const SHOW = { active: 'Active', inactive: 'Inactive', all: 'All projects' };

function Home({ setDialog, close, me, newProject, upload, search }) {
  const { data, error, refresh } = useLoad(() => api('/projects'), []);
  const [over, zone] = useDrop(me.edit, upload);
  if (!data) return html`<${Loading} error=${error} />`;
  const first = (me.name || '').split(' ')[0], hour = new Date().getHours();
  const hello = `Good ${hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening'}${first && !['You', 'Owner', 'Someone'].includes(first) ? `, ${first}` : ''}`;
  const sort = SORTS[prefs().sort] ? prefs().sort : 'updated', list = !!prefs().list, some = data.projects.some((p) => p.inactive), show = some && SHOW[prefs().show] ? prefs().show : 'active', projects = data.projects.filter((p) => show === 'all' || !p.inactive === (show === 'active')).sort((a, b) => b.pinned - a.pinned || ORDER[sort](a, b)), autos = scenes(data.projects), looks = new Map(projects.map((p) => [p.id, coverOf(p.look) ?? autos.get(p.id)]));
  const change = (p, body) => patch(`/projects/${p.id}`, body).catch(fail);
  const activate = (p) => patch(`/projects/${p.id}`, { inactive: !p.inactive }).then(() => toast(`“${p.name}” is now ${p.inactive ? 'active' : 'inactive'}`, { label: 'Undo', run: () => change(p, { inactive: p.inactive }) }), fail);
  const menu = (p) => me.edit && html`<${Menu} label=${`Options for ${p.name}`} head="Project" items=${[
    shares && { icon: 'bell', label: 'Notifications', flip: true, on: !p.muted, run: () => change(p, { muted: !p.muted }) },
    { icon: 'pin', label: p.pinned ? 'Unpin' : 'Pin to top', run: () => change(p, { pinned: !p.pinned }) },
    { icon: 'copy', label: 'Duplicate', run: () => post(`/projects/${p.id}/copy`).then((made) => toast(`“${made.name}” made, with the same folders and no files`), fail) },
    { icon: 'archive', label: p.inactive ? 'Mark active' : 'Mark inactive', run: () => activate(p) },
    { icon: 'gear', label: 'Project settings', run: () => setDialog(html`<${ProjectSettings} id=${p.id} onClose=${close} />`) },
    { icon: 'trash', label: 'Move to trash', danger: true, line: true, run: () => trash('project', p, refresh) }]} />`;
  const chips = (p) => [p.pinned && ['pin', 'Pinned to the top'], p.restricted && ['lock', 'Private. Its review links are paused'], p.muted && ['mute', 'Notifications are off'], p.inactive && ['archive', 'Inactive']].filter(Boolean);
  const foot = (p) => (p.due && !p.inactive ? html`<span class=${dueText(p.due).soon ? 'due soon' : 'due'}>${dueText(p.due).text}</span>` : `Updated ${ago(p.updated_at)}`);
  return html`<main class="page home" ...${zone}>
    <div class="hello"><div><h1>${hello}</h1>${data.projects.length > 0 && html`<p>${[plural(projects.length, 'project'), plural(projects.reduce((n, p) => n + p.files, 0), 'file'), me.unseen > 0 && `${me.unseen} new from clients`].filter(Boolean).join(' · ')}</p>`}</div>
      ${data.projects.length > 0 && html`<button class="finder" onClick=${search}><${Icon} i="search" size="15" />Search your vault<kbd>/</kbd></button>${me.edit && html`<button class="btn primary" onClick=${newProject}><${Icon} i="plus" size="16" />New project</button>`}`}</div>
    ${!data.projects.length ? !me.edit ? html`<div class="blank"><h2>Nothing here yet</h2><p>Projects will show up here once they're added.</p></div>` : html`<div class="blank drop"><${Logo} size="44" /><h2>Drop your first video here</h2><p>Or start with an empty project. A project holds the footage, cuts and files for one job.</p><button class="btn primary" onClick=${newProject}>New project</button></div>`
    : html`<section><div class="sub"><h2>Projects</h2><span class="grow"></span>
        ${some && html`<${Menu} label="Which projects to show" cls="sorter" items=${Object.entries(SHOW).map(([k, label]) => ({ label, on: k === show, run: () => setPref('show', k) }))}><${Icon} i="archive" size="15" /><span>${SHOW[show]}</span><//>`}
        <${Menu} label="Sort projects" cls="sorter" items=${Object.entries(SORTS).map(([k, label]) => ({ label, on: k === sort, run: () => setPref('sort', k) }))}><${Icon} i="sort" size="15" /><span>${SORTS[sort]}</span><//>
        <div class="choice mini-choice" role="group" aria-label="View">${[[false, 'grid', 'Grid'], [true, 'list', 'List']].map(([v, i, t]) => html`<button aria-pressed=${list === v} aria-label=${t} title=${t} onClick=${() => setPref('list', v)}><${Icon} i=${i} size="15" /></button>`)}</div></div>
      ${!projects.length ? html`<div class="blank"><h2>${show === 'active' ? 'No active projects' : 'No inactive projects'}</h2><p>${show === 'active' ? 'Your finished ones are under Inactive.' : ''}</p></div>` : list ? html`<ul class="lines projects">${projects.map((p) => html`<li key=${p.id}><${Link} href="/p/${p.id}" class="card-link" aria-label=${p.name} /><span class="mini-art">${pictureOf(p) ? html`<img class="cover-pic" src=${pictureOf(p)} alt="" />` : html`<${Art} still look=${looks.get(p.id)} />`}</span><b>${chips(p).map(([i, t]) => html`<span title=${t}><${Icon} i=${i} size="14" /></span>`)}${p.name}</b><small>${plural(p.files, 'file')}</small><small>${bytes(p.bytes)}</small><small>${p.due && !p.inactive ? foot(p) : ago(p.updated_at)}</small>${menu(p)}</li>`)}</ul>`
      : html`<div class="grid tiles projects">${projects.map((p) => html`<${Tile} key=${p.id} id=${p.id} look=${looks.get(p.id)} picture=${pictureOf(p)} name=${p.name} sub=${p.files ? `${plural(p.files, 'file')} · ${bytes(p.bytes)}` : 'Empty'} cls=${p.inactive ? 'faded' : ''} foot=${foot(p)} href="/p/${p.id}" chips=${chips(p)} menu=${menu(p)} />`)}</div>`}</section>`}
    ${over && html`<div class="overlay">Drop to upload</div>`}</main>`;
}

const trash = async (type, x, refresh, after) => {
  try {
    await api(`/trash/${type}/${x.id}`, { method: 'POST' }); // leave the page before anything reloads it
    after?.(); refresh?.(); dispatchEvent(new Event('data'));
    toast(`“${x.name}” moved to trash`, { label: 'Undo', run: () => post(`/trash/${type}/${x.id}/restore`).then(() => { refresh?.(); if (after) go(`/a/${x.id}`); }, fail) });
  } catch (e) { fail(e); }
};

function Library({ id, folder, setDialog, close, me, upload, pick }) {
  const { data, error, refresh } = useLoad(() => api(`/projects/${id}/contents${folder ? `?folder=${folder}` : ''}`), [id, folder]);
  const [over, zone] = useDrop(me.edit, upload), latest = useRef();
  latest.current = refresh;
  const [, look] = useState(0);
  useEffect(() => { const f = () => look((n) => n + 1); addEventListener('uploads', f); return () => removeEventListener('uploads', f); }, []);
  const pending = data?.assets.some((a) => ['queued', 'running'].includes(a.version.proc));
  useEffect(() => { if (pending) { const t = setInterval(() => latest.current(), 4000); return () => clearInterval(t); } }, [pending]);
  if (!data) return html`<${Loading} error=${error} />`;
  const at = (f) => (f ? `/p/${id}/f/${f}` : `/p/${id}`);
  const move = (item, to) => patch(`/${item.type === 'asset' ? 'assets' : 'folders'}/${item.id}`, { [item.type === 'asset' ? 'folder_id' : 'parent_id']: to }).then(refresh, fail);
  const dragItem = (type, x) => me.edit && ({ draggable: true, onDragStart: (e) => e.dataTransfer.setData('text/x-item', JSON.stringify({ type, id: x.id })) });
  const dropOn = (f) => ({
    onDragOver: (e) => { if ([...e.dataTransfer.types].includes('text/x-item')) { e.preventDefault(); e.currentTarget.classList.add('target'); } }, onDragLeave: (e) => e.currentTarget.classList.remove('target'),
    onDrop: (e) => { const d = e.dataTransfer.getData('text/x-item'); if (!d) return; e.preventDefault(); e.currentTarget.classList.remove('target'); const it = JSON.parse(d); if (it.id !== f.id) move(it, f.id); },
  });
  const rename = (type, x) => setDialog(html`<${NameDialog} title="Rename" label="Name" value=${x.name} action="Rename" onClose=${close} onSave=${(name) => patch(`/${type}/${x.id}`, { name }).then(refresh)} />`);
  const settings = (tab) => setDialog(html`<${ProjectSettings} id=${id} tab=${tab} onClose=${close} />`);
  const share = (target) => setDialog(html`<${ShareDialog} project=${data.project} settings=${() => settings('share')} target=${target} onClose=${close} />`);
  const items = (type, x) => [
    shares && { icon: 'link', label: 'Share for review', run: () => share({ [`${type}_id`]: x.id }) },
    { icon: 'pen', label: 'Rename', run: () => rename(type === 'asset' ? 'assets' : 'folders', x) },
    { icon: 'move', label: 'Move', run: () => setDialog(html`<${MoveDialog} projectId=${id} root=${data.project.name} item=${{ type, ...x }} onMove=${(to) => move({ type, id: x.id }, to)} onClose=${close} />`) },
    type === 'asset' && { icon: 'down', label: 'Download', run: () => download('', x.version).catch(fail) },
    { icon: 'trash', label: 'Move to trash', danger: true, line: true, run: () => trash(type, x, refresh) }];
  const empty = !data.folders.length && !data.assets.length && !uploading(id, folder);
  return html`<main class="page library ${over ? 'over' : ''}" ...${zone}>
    <nav class="crumbs" aria-label="Location"><${Link} href="/">Home<//>${folder && html`<${Link} href=${at()}>${data.project.name}<//>`}${data.crumbs.slice(0, -1).map((c) => html`<${Link} href=${at(c.id)}>${c.name}<//>`)}</nav>
    <div class="page-head"><h1>${data.crumbs.at(-1)?.name ?? data.project.name}</h1><span class="grow"></span>
      ${me.edit && html`<button class="btn" onClick=${() => setDialog(html`<${NameDialog} title="New folder" label="Folder name" action="Create folder" onClose=${close} onSave=${(name) => post('/folders', { project_id: id, parent_id: folder, name }).then(refresh)} />`)}><${Icon} i="folder" size="18" />New folder</button>
      ${folder ? shares && html`<button class="btn" onClick=${() => share({ folder_id: folder })}><${Icon} i="link" size="18" />Share folder</button>` : html`<button class="btn" onClick=${() => settings('about')}><${Icon} i="gear" size="18" />Settings</button>`}`}</div>
    ${!folder && (data.project.note || data.project.due || data.project.restricted) && html`<p class="about">${data.project.restricted && html`<span class="tag"><${Icon} i="lock" size="14" />Private</span>`}${data.project.due && html`<span class="tag ${dueText(data.project.due).soon ? 'soon' : ''}"><${Icon} i="day" size="14" />${dueText(data.project.due).text}</span>`}${data.project.note}</p>`}
    ${empty && !me.edit ? html`<div class="blank"><h2>Nothing here yet</h2></div>` : empty ? html`<div class="blank drop"><h2>Drop files or folders here</h2><p>${LIMIT_NOTE}</p><button class="btn primary" onClick=${() => pick(false)}>Choose files</button></div>` : ''}
    ${data.folders.length > 0 && html`<div class="grid tiles folders">${data.folders.map((f) => html`<${FolderCard} key=${f.id} f=${f} look=${scenes(data.folders).get(f.id)} href=${at(f.id)} drop=${{ ...dragItem('folder', f), ...dropOn(f) }} menu=${me.edit && html`<${Menu} label=${`Options for ${f.name}`} items=${items('folder', f)} />`} />`)}</div>`}
    ${(data.assets.length > 0 || uploading(id, folder)) && html`<div class="grid"><${Arriving} project=${id} folder=${folder} />${data.assets.map((a) => html`<${AssetCard} key=${a.id} a=${a} base="" href="/a/${a.id}" drag=${dragItem('asset', a)} menu=${me.edit && html`<${Menu} label=${`Options for ${a.name}`} items=${items('asset', a)} />`} />`)}</div>`}
    ${over && html`<div class="overlay">Drop to upload to ${data.crumbs.at(-1)?.name ?? data.project.name}</div>`}</main>`;
}

function MoveDialog({ projectId, root, item, onMove, onClose }) {
  const { data, error } = useLoad(() => api(`/projects/${projectId}/tree`), []);
  if (!data) return html`<${Dialog} title="Move" onClose=${onClose}><${Loading} error=${error} /><//>`;
  const here = item.type === 'asset' ? item.folder_id : item.parent_id;
  const rows = [{ id: null, name: root, d: 0 }];
  const walk = (parent, d) => data.folders.filter((f) => f.parent_id === parent && f.id !== item.id).forEach((f) => { rows.push({ ...f, d }); walk(f.id, d + 1); });
  walk(null, 1);
  return html`<${Dialog} title=${`Move “${item.name}”`} onClose=${onClose}><div class="tree">${rows.map((r) => html`<button disabled=${r.id === here} style=${{ paddingLeft: `${12 + r.d * 20}px` }} onClick=${() => { onMove(r.id); onClose(); }}><${Icon} i="folder" size="18" />${r.name}${r.id === here && html`<small>Current</small>`}</button>`)}</div><//>`;
}

const copy = async (url) => { try { await navigator.clipboard.writeText(url); toast('Link copied'); } catch { toast('Copying was blocked. Select the link and copy it.'); } };
const dateStr = (t) => { const d = new Date(t); return new Date(d - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); };

function ShareDialog({ target, share, project, settings, onClose, onChange }) {
  const first = { ...LINKS, ...project?.links };
  const [s, setS] = useState(share || null), [err, setErr] = useState('');
  const [o, set] = useState({ allow_comments: share?.allow_comments ?? first.comments, allow_approve: share?.allow_approve ?? first.approve, allow_download: share?.allow_download ?? first.download, signin: share?.signin ?? false, usePw: !!share?.has_password, password: '', expires: share?.expires_at ? dateStr(share.expires_at) : '' });
  const tick = (k, label) => html`<label class="check"><input type="checkbox" checked=${o[k]} onChange=${(e) => set({ ...o, [k]: e.target.checked })} />${label}</label>`;
  const save = async (e) => {
    e.preventDefault(); setErr('');
    if (o.usePw && !o.password && !s?.has_password) return setErr('Type a password, or turn that option off.');
    const body = { allow_comments: o.allow_comments, allow_approve: o.allow_approve, allow_download: o.allow_download, ...(google && { signin: o.signin }), expires_at: o.expires ? new Date(`${o.expires}T23:59:59`).getTime() : null };
    if (!o.usePw) body.password = null; else if (o.password) body.password = o.password;
    try {
      if (share) { await patch(`/shares/${share.id}`, body); onChange(); onClose(); toast('Link updated'); } else setS(await post('/shares', { ...target, ...body }));
    } catch (x) { setErr(x.message); }
  };
  if (s && !share) return html`<${Dialog} title="Review link ready" onClose=${onClose}><p>${s.signin ? 'Anyone who continues with a Google account can' : 'Anyone with this link can'} open “${s.title}”${s.has_password ? ' using the password you set' : ''}.</p>
    <div class="copy"><input readonly aria-label="Review link" value=${s.url} onFocus=${(e) => e.target.select()} /><button class="btn primary" onClick=${() => copy(s.url)}>Copy link</button></div>
    <div class="send"><a class="btn" href=${`https://wa.me/?text=${encodeURIComponent(`${s.title}\n${s.url}`)}`} target="_blank" rel="noopener">Send on WhatsApp</a>${navigator.share && html`<button class="btn" onClick=${() => navigator.share({ title: s.title, url: s.url }).catch(() => {})}>More ways to send</button>`}</div>
    ${s.has_password && html`<p class="muted">Send the password in a separate message.</p>`}<//>`;
  if (project?.restricted && !share) return html`<${Dialog} title="This project is private" onClose=${onClose}><p>Nothing in “${project.name}” can be shared while it is private. Turn that off in Project settings first.</p><footer><button class="btn" onClick=${onClose}>Not now</button><button class="btn primary" onClick=${settings}>Open settings</button></footer><//>`;
  return html`<${Dialog} title=${share ? 'Edit review link' : 'Share for review'} onClose=${onClose}><form onSubmit=${save}>
    ${google && html`<div class="kinds" role="radiogroup" aria-label="Kind of link">${[[false, 'Personal link', 'Opens straight to the video. No sign-in.'], [true, 'Project link', 'People continue with Google first, so you see who opened it.']].map(([v, t, d]) => html`<label class=${o.signin === v ? 'on' : ''}><input type="radio" name="kind" checked=${o.signin === v} onChange=${() => set({ ...o, signin: v })} /><span><b>${t}</b><small>${d}</small></span></label>`)}</div>`}
    <fieldset><legend>Clients can</legend>${tick('allow_comments', 'Leave comments')}${tick('allow_approve', 'Approve or request changes')}${tick('allow_download', 'Download original files')}</fieldset>
    <fieldset><legend>Protection</legend>${tick('usePw', 'Require a password')}
      ${o.usePw && html`<label class="field"><span class="sr">Password</span><input type="text" autocomplete="off" placeholder=${share?.has_password ? 'Leave blank to keep the current password' : 'Password for clients'} value=${o.password} onInput=${(e) => set({ ...o, password: e.target.value })} /></label>`}
      <label class="field">Last day the link works (optional)<input type="date" min=${dateStr(Date.now())} value=${o.expires} onInput=${(e) => set({ ...o, expires: e.target.value })} /></label></fieldset>
    ${err && html`<p class="error" role="alert">${err}</p>`}
    <footer><button type="button" class="btn" onClick=${onClose}>Cancel</button><button class="btn primary">${share ? 'Save changes' : 'Create link'}</button></footer></form><//>`;
}

function Links({ setDialog, close }) {
  const { data, error, refresh } = useLoad(() => api('/shares'), []);
  if (!data) return html`<${Loading} error=${error} />`;
  return html`<main class="page"><div class="page-head"><h1>Review links</h1></div>${!data.shares.length ? html`<div class="blank"><h2>No review links yet</h2><p>Open a folder or a file inside a project and choose Share to make a link for a client.</p><${Link} href="/" class="btn">Go to projects<//></div>`
    : html`<ul class="rows">${data.shares.map((s) => { const dead = s.paused || (s.expires_at && s.expires_at < Date.now()), whole = !s.folder_id && !s.asset_id; return html`<li key=${s.id} class=${dead ? 'dead' : ''}><div class="row-main"><b>${s.title}</b><small>${s.title !== s.project ? `${s.project}. ` : ''}${s.views ? `Opened ${plural(s.views, 'time')}, last ${ago(s.last_viewed_at)}` : 'Not opened yet'}</small></div>
      <small class="row-info">${[google && (s.signin ? 'Project link' : 'Personal link'), s.has_password && 'Password', s.allow_download && 'Downloads on', whole && 'Whole project', s.paused ? 'Paused, project is private' : dead ? 'Expired' : s.expires_at && `Until ${new Date(s.expires_at).toLocaleDateString()}`].filter(Boolean).join(', ')}</small>
      <button class="btn small" onClick=${() => copy(s.url)}>Copy link</button>
      <${Menu} label=${`Options for ${s.title}`} items=${[s.people?.length > 0 && { label: 'See who opened it', run: () => setDialog(html`<${Dialog} title="Who opened this link" onClose=${close}><ul class="seen">${s.people.map((p) => html`<li><b>${p.name}</b><small>${p.email}</small><time>${ago(p.last)}</time></li>`)}</ul><//>`) }, { label: 'Open as a client', run: () => open(s.url, '_blank', 'noopener') }, { label: 'Edit', run: () => setDialog(html`<${ShareDialog} share=${s} onChange=${refresh} onClose=${close} />`) },
        { label: 'Turn off link', danger: true, run: () => setDialog(html`<${Confirm} title="Turn off this link?" action="Turn off link" onClose=${close} onYes=${() => del(`/shares/${s.id}`).then(refresh)}>Anyone who has it will lose access right away. Their comments stay on your files.<//>`) }]} /></li>`; })}</ul>`}</main>`;
}

function Trash({ setDialog, close, reloadMe }) {
  const { data, error, refresh } = useLoad(() => api('/trash'), []);
  if (!data) return html`<${Loading} error=${error} />`;
  const what = { project: 'Project', folder: 'Folder', asset: 'File' };
  return html`<main class="page"><div class="page-head"><h1>Trash</h1></div><p class="muted">${data.days > 0 ? `Items are deleted forever after ${data.days} days. ` : ''}Trash still counts toward your storage.</p>
    ${!data.items.length ? html`<div class="blank"><h2>Trash is empty</h2></div>` : html`<ul class="rows">${data.items.map((x) => html`<li key=${x.id}><div class="row-main"><b>${x.name}</b><small>${what[x.type]}${x.project ? ` from ${x.project}` : ''}, deleted ${ago(x.deleted_at)}</small></div>
      <small class="row-info">${x.bytes ? bytes(x.bytes) : ''}</small><button class="btn small" onClick=${() => post(`/trash/${x.type}/${x.id}/restore`).then(() => { refresh(); toast(`“${x.name}” restored`); }, fail)}>Restore</button>
      <button class="btn small danger" onClick=${() => setDialog(html`<${Confirm} title="Delete forever?" action="Delete forever" onClose=${close} onYes=${() => del(`/trash/${x.type}/${x.id}`).then(() => { refresh(); reloadMe(); })}>“${x.name}”${x.type === 'asset' ? ', all its versions and comments' : ' and everything inside it'} will be gone. This can't be undone.<//>`)}>Delete forever</button></li>`)}</ul>`}</main>`;
}

function Asset({ id, setDialog, close, me }) {
  const [back, setBack] = useState({ href: '/', label: 'projects' }), pick = useRef(), target = useRef();
  const owner = ({ a, v, refresh }) => {
    target.current = a;
    const f = a.crumbs.at(-1), href = f ? `/p/${a.project.id}/f/${f.id}` : `/p/${a.project.id}`;
    if (back.href !== href) queueMicrotask(() => setBack({ href, label: f?.name ?? a.project.name }));
    return html`<${Menu} label="Status" cls="btn small" items=${Object.entries(STATUS).map(([k, label]) => ({ label, on: a.status === k, run: () => patch(`/assets/${a.id}`, { status: k }).then(refresh, fail) }))}><${Status} s=${a.status} /><//>
      ${shares && html`<button class="btn small primary" onClick=${() => setDialog(html`<${ShareDialog} project=${a.project} settings=${() => setDialog(html`<${ProjectSettings} id=${a.project.id} tab="share" onClose=${close} />`)} target=${{ asset_id: a.id }} onClose=${close} />`)}><${Icon} i="link" size="17" />Share</button>`}
      <${Menu} label="More" items=${[{ icon: 'up', label: 'Upload new version', run: () => pick.current.click() },
        { icon: 'pen', label: 'Rename', run: () => setDialog(html`<${NameDialog} title="Rename" label="Name" value=${a.name} action="Rename" onClose=${close} onSave=${(name) => patch(`/assets/${a.id}`, { name }).then(refresh)} />`) },
        { icon: 'file', label: 'File details', run: () => setDialog(html`<${Dialog} title="File details" onClose=${close}><dl>${[['Original name', v.filename], ['Size', bytes(v.size)], v.width && ['Picture', `${v.width} × ${v.height}`], v.fps && ['Frame rate', `${v.fps} fps`], ['Uploaded', new Date(v.created_at).toLocaleString()], v.source_size && ['Saved as', `A smaller review copy. The original was ${bytes(v.source_size)} and stays on your computer.`], !hosted && v.kind === 'video' && ['Browser copy', v.proxy ? '1080p, made automatically' : 'Not needed or not ready']].filter(Boolean).map(([k, x]) => html`<dt>${k}</dt><dd>${x}</dd>`)}</dl><//>`) },
        { icon: 'trash', label: 'Move to trash', danger: true, line: true, run: () => trash('asset', a, null, () => go(href)) }]} />`;
  };
  return html`<${Viewer} id=${id} base="" perms=${{ owner: me.edit, known: true, private: me.write, comments: me.write, approve: me.write, download: true }} hrefFor=${(x) => `/a/${x}`} back=${back} owner=${me.edit && owner} />
    <input ref=${pick} class="new-version" type="file" hidden onChange=${(e) => { const a = target.current; if (e.target.files[0]) addFiles([e.target.files[0]], { project_id: a.project.id, folder_id: a.folder_id, asset_id: a.id }); e.target.value = ''; }} />`;
}
