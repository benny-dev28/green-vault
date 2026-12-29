import { html, api, useState, useEffect, useRef, useLoad, APP, Icon, Link, Loading, Menu, Dialog, NameDialog, Confirm, AssetCard, FolderCard, Status, STATUS, bytes, ago, plural, fail, toast, go, hosted, fileUrl, download, LIMIT_NOTE, Logo, Wordmark } from './ui.js';
import { addFiles, addTree, readDrop, uploadDone, UploadTray } from './upload.js';
import { Viewer } from './viewer.js';

const post = (p, body) => api(p, { method: 'POST', body });
const patch = (p, body) => api(p, { method: 'PATCH', body });
const del = (p) => api(p, { method: 'DELETE' });

export function Login({ onDone }) {
  const [pw, set] = useState(''), [err, setErr] = useState('');
  return html`<main class="gate"><form onSubmit=${async (e) => { e.preventDefault(); try { await post('/login', { password: pw }); onDone(); } catch (x) { setErr(x.message); } }}>
    <${Logo} size="48" /><h1><${Wordmark} /></h1>
    <label class="field">Password<input type="password" autocomplete="current-password" autofocus value=${pw} onInput=${(e) => set(e.target.value)} /></label>
    ${err && html`<p class="error" role="alert">${err}</p>`}<button class="btn primary" disabled=${!pw}>Sign in</button></form></main>`;
}

export function Owner({ path, me, reloadMe }) {
  const [dialog, setDialog] = useState(null);
  const close = () => setDialog(null);
  const [kind, id, , folder] = path;
  const ctx = { setDialog, close, reloadMe, me };
  let page;
  if (!kind) page = html`<${Projects} ...${ctx} />`;
  else if (kind === 'p' && id) page = html`<${Library} key=${id} id=${id} folder=${folder || null} ...${ctx} />`;
  else if (kind === 'a' && id) page = html`<${Asset} id=${id} ...${ctx} />`;
  else if (kind === 'links') page = html`<${Links} ...${ctx} />`;
  else if (kind === 'trash') page = html`<${Trash} ...${ctx} />`;
  else page = html`<div class="state"><p>That page doesn't exist.</p><${Link} href="/" class="btn">Go to projects<//></div>`;
  const tab = (href, label, on) => html`<${Link} href=${href} aria-current=${on ? 'page' : undefined}>${label}<//>`;
  return html`<div class="shell ${kind === 'a' ? 'viewing' : ''}">
    <header class="top"><${Link} href="/" class="brand"><${Logo} /><${Wordmark} /><//>
      <nav>${tab('/', 'Projects', !kind || kind === 'p')}${!hosted && tab('/links', 'Review links', kind === 'links')}${me.edit && tab('/trash', 'Trash', kind === 'trash')}</nav>
      <span class="grow"></span>${me.edit && html`<span class="used" title=${plural(me.files, 'file')}>${bytes(me.used)}${me.max ? ` of ${bytes(me.max)}` : ' stored'}</span>`}
      <button class="icon-btn bell" aria-label=${me.unseen ? `Activity, ${me.unseen} new` : 'Activity'} onClick=${() => setDialog(html`<${Activity} onClose=${() => { close(); reloadMe(); }} />`)}><${Icon} i="bell" />${me.unseen > 0 && html`<i>${Math.min(99, me.unseen)}</i>`}</button>
      ${hosted ? html`<claude-people></claude-people><claude-share hidden><button class="btn small"><${Icon} i="link" size="17" />Share</button></claude-share>` : html`<${Menu} label="Account" items=${[{ label: 'Sign out', run: () => post('/logout').then(() => location.assign('/')) }]} />`}
    </header>${page}<${UploadTray} />${dialog}</div>`;
}

function Activity({ onClose }) {
  const { data, error } = useLoad(async () => { const d = await api('/activity'); await post('/activity/seen'); return d; }, []);
  const verb = { comment: 'commented on', approved: 'approved', changes: 'requested changes to' };
  return html`<${Dialog} title="Activity" onClose=${onClose}>${!data ? html`<${Loading} error=${error} />` : !data.events.length ? html`<p class="muted">Client comments and approvals will show up here.</p>`
    : html`<ul class="activity">${data.events.map((e) => html`<li class=${e.unseen ? 'new' : ''}><${Link} href="/a/${e.asset_id}" onClick=${(x) => { x.preventDefault(); onClose(); go(`/a/${e.asset_id}`); }}><b>${e.actor}</b> ${verb[e.type]} <b>${e.asset}</b>${e.detail && html`<q>${e.detail}</q>`}<small>${e.project}, ${ago(e.created_at)}</small><//></li>`)}</ul>`}<//>`;
}

function Projects({ setDialog, close, me }) {
  const { data, error, refresh } = useLoad(() => api('/projects'), []);
  useEffect(() => { uploadDone.add(refresh); return () => uploadDone.delete(refresh); }, []);
  if (!data) return html`<${Loading} error=${error} />`;
  const create = () => setDialog(html`<${NameDialog} title="New project" label="Project name" action="Create project" onClose=${close} onSave=${async (name) => { const p = await post('/projects', { name }); go(`/p/${p.id}`); }} />`);
  return html`<main class="page"><div class="page-head"><h1>Projects</h1><span class="grow"></span>${me.edit && data.projects.length > 0 && html`<button class="btn primary" onClick=${create}><${Icon} i="plus" size="18" />New project</button>`}</div>
    ${!data.projects.length ? !me.edit ? html`<div class="blank"><h2>Nothing here yet</h2><p>Projects will show up here once they're added.</p></div>` : html`<div class="blank"><h2>Start your first project</h2><p>A project holds the footage, cuts and files for one job.</p><button class="btn primary" onClick=${create}>New project</button></div>`
    : html`<div class="grid projects">${data.projects.map((p) => html`<article class="card" key=${p.id}><${Link} href="/p/${p.id}" class="card-link" aria-label=${p.name} />
      <div class="thumb">${p.cover ? html`<img src=${fileUrl('', 'thumb', { id: p.cover, thumb: p.cover })} alt="" loading="lazy" />` : html`<span class="ph"><${Icon} i="folder" size="34" /></span>`}</div>
      <div class="card-body"><h3 title=${p.name}>${p.name}</h3>${me.edit && html`<${Menu} label=${`Options for ${p.name}`} items=${[
        { label: 'Rename', run: () => setDialog(html`<${NameDialog} title="Rename project" label="Project name" value=${p.name} action="Rename" onClose=${close} onSave=${(name) => patch(`/projects/${p.id}`, { name }).then(refresh)} />`) },
        !hosted && { label: 'Share for review', run: () => setDialog(html`<${ShareDialog} target=${{ project_id: p.id }} onClose=${close} />`) },
        { label: 'Move to trash', danger: true, run: () => trash('project', p, refresh) }]} />`}
        <p>${plural(p.files, 'file')}<span>${bytes(p.bytes)}</span></p></div></article>`)}</div>`}</main>`;
}

const trash = async (type, x, refresh, after) => {
  try {
    await post(`/trash/${type}/${x.id}`); after?.(); refresh?.();
    toast(`“${x.name}” moved to trash`, { label: 'Undo', run: () => post(`/trash/${type}/${x.id}/restore`).then(() => { refresh?.(); if (after) go(`/a/${x.id}`); }, fail) });
  } catch (e) { fail(e); }
};

function Library({ id, folder, setDialog, close, reloadMe, me }) {
  const { data, error, refresh } = useLoad(() => api(`/projects/${id}/contents${folder ? `?folder=${folder}` : ''}`), [id, folder]);
  const [over, setOver] = useState(false), depth = useRef(0), pick = useRef(), pickDir = useRef(), latest = useRef();
  latest.current = refresh;
  useEffect(() => { const f = () => { latest.current(); reloadMe(); }; uploadDone.add(f); return () => uploadDone.delete(f); }, []);
  const pending = data?.assets.some((a) => ['queued', 'running'].includes(a.version.proc));
  useEffect(() => { if (pending) { const t = setInterval(() => latest.current(), 4000); return () => clearInterval(t); } }, [pending]);
  if (!data) return html`<${Loading} error=${error} />`;
  const at = (f) => (f ? `/p/${id}/f/${f}` : `/p/${id}`);
  const isFiles = (e) => [...e.dataTransfer.types].includes('Files');
  const zone = !me.edit ? {} : {
    onDragEnter: (e) => { if (isFiles(e)) { e.preventDefault(); depth.current++; setOver(true); } },
    onDragLeave: (e) => { if (isFiles(e) && --depth.current <= 0) { depth.current = 0; setOver(false); } },
    onDragOver: (e) => { if (isFiles(e)) e.preventDefault(); },
    onDrop: async (e) => { if (!isFiles(e)) return; e.preventDefault(); depth.current = 0; setOver(false); try { await addTree(await readDrop(e.dataTransfer), id, folder); refresh(); } catch (x) { fail(x); } },
  };
  const move = (item, to) => patch(`/${item.type === 'asset' ? 'assets' : 'folders'}/${item.id}`, { [item.type === 'asset' ? 'folder_id' : 'parent_id']: to }).then(refresh, fail);
  const dragItem = (type, x) => me.edit && ({ draggable: true, onDragStart: (e) => e.dataTransfer.setData('text/x-item', JSON.stringify({ type, id: x.id })) });
  const dropOn = (f) => ({
    onDragOver: (e) => { if ([...e.dataTransfer.types].includes('text/x-item')) { e.preventDefault(); e.currentTarget.classList.add('target'); } }, onDragLeave: (e) => e.currentTarget.classList.remove('target'),
    onDrop: (e) => { const d = e.dataTransfer.getData('text/x-item'); if (!d) return; e.preventDefault(); e.currentTarget.classList.remove('target'); const it = JSON.parse(d); if (it.id !== f.id) move(it, f.id); },
  });
  const rename = (type, x) => setDialog(html`<${NameDialog} title="Rename" label="Name" value=${x.name} action="Rename" onClose=${close} onSave=${(name) => patch(`/${type}/${x.id}`, { name }).then(refresh)} />`);
  const items = (type, x) => [
    !hosted && { label: 'Share for review', run: () => setDialog(html`<${ShareDialog} target=${{ project_id: id, [`${type}_id`]: x.id }} onClose=${close} />`) },
    { label: 'Rename', run: () => rename(type === 'asset' ? 'assets' : 'folders', x) },
    { label: 'Move', run: () => setDialog(html`<${MoveDialog} projectId=${id} root=${data.project.name} item=${{ type, ...x }} onMove=${(to) => move({ type, id: x.id }, to)} onClose=${close} />`) },
    type === 'asset' && { label: 'Download', run: () => download('', x.version).catch(fail) },
    { label: 'Move to trash', danger: true, run: () => trash(type, x, refresh) }];
  const chosen = (e, tree) => {
    const list = [...e.target.files].map((file) => ({ file, path: tree ? file.webkitRelativePath.split('/').slice(0, -1) : [] })).filter((x) => !x.file.name.startsWith('.'));
    e.target.value = ''; addTree(list, id, folder).then(refresh, fail);
  };
  const empty = !data.folders.length && !data.assets.length;
  return html`<main class="page library ${over ? 'over' : ''}" ...${zone}>
    <nav class="crumbs" aria-label="Location"><${Link} href="/">Projects<//>${folder && html`<${Link} href=${at()}>${data.project.name}<//>`}${data.crumbs.slice(0, -1).map((c) => html`<${Link} href=${at(c.id)}>${c.name}<//>`)}</nav>
    <div class="page-head"><h1>${data.crumbs.at(-1)?.name ?? data.project.name}</h1><span class="grow"></span>
      ${me.edit && html`<button class="btn" onClick=${() => setDialog(html`<${NameDialog} title="New folder" label="Folder name" action="Create folder" onClose=${close} onSave=${(name) => post('/folders', { project_id: id, parent_id: folder, name }).then(refresh)} />`)}><${Icon} i="folder" size="18" />New folder</button>
      ${!hosted && html`<button class="btn" onClick=${() => setDialog(html`<${ShareDialog} target=${{ project_id: id, folder_id: folder }} onClose=${close} />`)}><${Icon} i="link" size="18" />Share</button>`}
      <${Menu} label="Upload" cls="btn primary" items=${[{ label: 'Choose files', run: () => pick.current.click() }, { label: 'Choose a folder', run: () => pickDir.current.click() }]}><${Icon} i="up" size="18" />Upload<//>
      <input ref=${pick} type="file" multiple hidden onChange=${(e) => chosen(e)} /><input ref=${pickDir} type="file" webkitdirectory hidden onChange=${(e) => chosen(e, true)} />`}</div>
    ${empty && !me.edit ? html`<div class="blank"><h2>Nothing here yet</h2></div>` : empty ? html`<div class="blank drop"><h2>Drop files or folders here</h2><p>${LIMIT_NOTE}</p><button class="btn primary" onClick=${() => pick.current.click()}>Choose files</button></div>` : ''}
    ${data.folders.length > 0 && html`<div class="grid folders">${data.folders.map((f) => html`<${FolderCard} key=${f.id} f=${f} href=${at(f.id)} drop=${{ ...dragItem('folder', f), ...dropOn(f) }} menu=${me.edit && html`<${Menu} label=${`Options for ${f.name}`} items=${items('folder', f)} />`} />`)}</div>`}
    ${data.assets.length > 0 && html`<div class="grid">${data.assets.map((a) => html`<${AssetCard} key=${a.id} a=${a} base="" href="/a/${a.id}" drag=${dragItem('asset', a)} menu=${me.edit && html`<${Menu} label=${`Options for ${a.name}`} items=${items('asset', a)} />`} />`)}</div>`}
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

function ShareDialog({ target, share, onClose, onChange }) {
  const [s, setS] = useState(share || null), [err, setErr] = useState('');
  const [o, set] = useState({ allow_comments: share?.allow_comments ?? true, allow_approve: share?.allow_approve ?? true, allow_download: share?.allow_download ?? false, usePw: !!share?.has_password, password: '', expires: share?.expires_at ? dateStr(share.expires_at) : '' });
  const tick = (k, label) => html`<label class="check"><input type="checkbox" checked=${o[k]} onChange=${(e) => set({ ...o, [k]: e.target.checked })} />${label}</label>`;
  const save = async (e) => {
    e.preventDefault(); setErr('');
    if (o.usePw && !o.password && !s?.has_password) return setErr('Type a password, or turn that option off.');
    const body = { allow_comments: o.allow_comments, allow_approve: o.allow_approve, allow_download: o.allow_download, expires_at: o.expires ? new Date(`${o.expires}T23:59:59`).getTime() : null };
    if (!o.usePw) body.password = null; else if (o.password) body.password = o.password;
    try {
      if (share) { await patch(`/shares/${share.id}`, body); onChange(); onClose(); toast('Link updated'); } else setS(await post('/shares', { ...target, ...body }));
    } catch (x) { setErr(x.message); }
  };
  if (s && !share) return html`<${Dialog} title="Review link ready" onClose=${onClose}><p>Anyone with this link can open “${s.title}”${s.has_password ? ' using the password you set' : ''}.</p>
    <div class="copy"><input readonly aria-label="Review link" value=${s.url} onFocus=${(e) => e.target.select()} /><button class="btn primary" onClick=${() => copy(s.url)}>Copy link</button></div><//>`;
  return html`<${Dialog} title=${share ? 'Edit review link' : 'Share for review'} onClose=${onClose}><form onSubmit=${save}>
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
  return html`<main class="page"><div class="page-head"><h1>Review links</h1></div>${!data.shares.length ? html`<div class="blank"><h2>No review links yet</h2><p>Open a project and choose Share to make a link for a client.</p><${Link} href="/" class="btn">Go to projects<//></div>`
    : html`<ul class="rows">${data.shares.map((s) => { const dead = s.expires_at && s.expires_at < Date.now(); return html`<li key=${s.id} class=${dead ? 'dead' : ''}><div class="row-main"><b>${s.title}</b><small>${s.title !== s.project ? `${s.project}. ` : ''}${s.views ? `Opened ${plural(s.views, 'time')}, last ${ago(s.last_viewed_at)}` : 'Not opened yet'}</small></div>
      <small class="row-info">${[s.has_password && 'Password', s.allow_download && 'Downloads on', dead ? 'Expired' : s.expires_at && `Until ${new Date(s.expires_at).toLocaleDateString()}`].filter(Boolean).join(', ')}</small>
      <button class="btn small" onClick=${() => copy(s.url)}>Copy link</button>
      <${Menu} label=${`Options for ${s.title}`} items=${[{ label: 'Open as a client', run: () => open(s.url, '_blank', 'noopener') }, { label: 'Edit', run: () => setDialog(html`<${ShareDialog} share=${s} onChange=${refresh} onClose=${close} />`) },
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

function Asset({ id, setDialog, close, reloadMe, me }) {
  const [back, setBack] = useState({ href: '/', label: 'projects' }), refreshRef = useRef(), pick = useRef(), target = useRef();
  useEffect(() => { const f = (i) => { if (i.where.asset_id) refreshRef.current?.(); reloadMe(); }; uploadDone.add(f); return () => uploadDone.delete(f); }, []);
  const owner = ({ a, v, refresh }) => {
    refreshRef.current = refresh; target.current = a;
    const f = a.crumbs.at(-1), href = f ? `/p/${a.project.id}/f/${f.id}` : `/p/${a.project.id}`;
    if (back.href !== href) queueMicrotask(() => setBack({ href, label: f?.name ?? a.project.name }));
    return html`<${Menu} label="Status" cls="btn small" items=${Object.entries(STATUS).map(([k, label]) => ({ label, on: a.status === k, run: () => patch(`/assets/${a.id}`, { status: k }).then(refresh, fail) }))}><${Status} s=${a.status} /><//>
      ${!hosted && html`<button class="btn small primary" onClick=${() => setDialog(html`<${ShareDialog} target=${{ project_id: a.project.id, asset_id: a.id }} onClose=${close} />`)}><${Icon} i="link" size="17" />Share</button>`}
      <${Menu} label="More" items=${[{ label: 'Upload new version', run: () => pick.current.click() },
        { label: 'Rename', run: () => setDialog(html`<${NameDialog} title="Rename" label="Name" value=${a.name} action="Rename" onClose=${close} onSave=${(name) => patch(`/assets/${a.id}`, { name }).then(refresh)} />`) },
        { label: 'File details', run: () => setDialog(html`<${Dialog} title="File details" onClose=${close}><dl>${[['Original name', v.filename], ['Size', bytes(v.size)], v.width && ['Picture', `${v.width} × ${v.height}`], v.fps && ['Frame rate', `${v.fps} fps`], ['Uploaded', new Date(v.created_at).toLocaleString()], v.source_size && ['Saved as', `A smaller review copy. The original was ${bytes(v.source_size)} and stays on your computer.`], !hosted && v.kind === 'video' && ['Browser copy', v.proxy ? '1080p, made automatically' : 'Not needed or not ready']].filter(Boolean).map(([k, x]) => html`<dt>${k}</dt><dd>${x}</dd>`)}</dl><//>`) },
        { label: 'Move to trash', danger: true, run: () => trash('asset', a, null, () => go(href)) }]} />`;
  };
  return html`<${Viewer} id=${id} base="" perms=${{ owner: me.edit, known: true, private: me.write, comments: me.write, approve: me.write, download: true }} hrefFor=${(x) => `/a/${x}`} back=${back} owner=${me.edit && owner} />
    <input ref=${pick} type="file" hidden onChange=${(e) => { const a = target.current; if (e.target.files[0]) addFiles([e.target.files[0]], { project_id: a.project.id, folder_id: a.folder_id, asset_id: a.id }); e.target.value = ''; }} />`;
}
