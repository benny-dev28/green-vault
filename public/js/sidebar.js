// The sidebar and the places it leads to: search, notifications, settings and upload.
import { html, api, useState, useEffect, useRef, useLoad, Icon, Link, Loading, Menu, Dialog, NameDialog, Status, bytes, ago, clock, plural, fail, toast, go, hosted, fileUrl, Logo, Wordmark, prefs, setPref, account, claudeTags, shares } from './ui.js';
import { addTree } from './upload.js';

const TINTS = ['#2fc87a', '#5aa9f8', '#f2a65a', '#c792ea', '#f2788f', '#4fc7c7', '#d9c24f'];
const tint = (s) => TINTS[[...s].reduce((n, c) => (n * 31 + c.codePointAt(0)) >>> 0, 7) % TINTS.length];
export const Badge = ({ name, id, round }) => html`<span class="badge ${round ? 'round' : ''}" style=${{ '--tint': tint(id || name) }} aria-hidden="true">${([...name.trim()][0] || '?').toUpperCase()}</span>`;

export function Sidebar({ path, me, newProject, search, pick }) {
  const [kind, id] = path;
  const { data } = useLoad(() => api('/projects'), []);
  const item = (href, icon, label, on, extra) => html`<${Link} href=${href} class="side-item" title=${label} aria-current=${on ? 'page' : undefined}><${Icon} i=${icon} /><span>${label}</span>${extra}<//>`;
  const full = me.max ? Math.min(100, (me.used / me.max) * 100) : 0;
  return html`<aside class="side" aria-label="Main menu">
    <div class="side-head"><${Link} href="/" class="brand" aria-label="Green Vault home"><${Logo} /><${Wordmark} /><//>
      <button class="icon-btn fold" aria-label=${prefs().rail ? 'Widen the sidebar' : 'Narrow the sidebar'} onClick=${() => setPref('rail', !prefs().rail)}><${Icon} i="panel" /></button></div>
    ${me.edit && html`<${Menu} label="Upload" cls="btn primary side-up" items=${[{ label: 'Files', run: () => pick(false) }, { label: 'A whole folder', run: () => pick(true) }]}><${Icon} i="up" size="18" /><span>Upload</span><//>`}
    <nav class="side-main">
      ${item('/', 'home', 'Home', !kind)}
      <button class="side-item find" title="Search" onClick=${search}><${Icon} i="search" /><span>Search</span><kbd>/</kbd></button>
      ${item('/notifications', 'bell', 'Notifications', kind === 'notifications', me.unseen > 0 && html`<b class="pill" aria-label=${`${me.unseen} new`}>${Math.min(99, me.unseen)}</b>`)}
      ${shares && item('/links', 'link', 'Review links', kind === 'links')}
      ${item('/settings', 'gear', 'Settings', kind === 'settings')}
    </nav>
    <div class="side-projects"><header><h2>Projects</h2>${me.edit && html`<button class="icon-btn" aria-label="New project" onClick=${newProject}><${Icon} i="plus" size="18" /></button>`}</header>
      <nav>${data?.projects.filter((p) => !p.inactive).map((p) => html`<${Link} key=${p.id} href="/p/${p.id}" class="side-item" title=${p.name} aria-current=${kind === 'p' && id === p.id ? 'page' : undefined}><${Badge} name=${p.name} id=${p.id} /><span>${p.name}</span><//>`)}
        ${data && !data.projects.length && html`<p class="muted">No projects yet</p>`}</nav></div>
    <div class="side-foot">
      ${me.edit && item('/trash', 'trash', 'Trash', kind === 'trash')}
      <${Link} href="/settings" class="side-item me" title=${me.name || 'Settings'}><${Badge} name=${me.name || 'You'} id="me" /><span>${me.name || 'You'}</span><//>
      ${me.edit && html`<${Link} href="/settings" class="meter" title="Storage">${me.max ? html`<i><b style=${{ width: `${full}%` }}></b></i>` : ''}<small>${bytes(me.used)} ${me.max ? `of ${bytes(me.max)} used` : 'stored'}</small><//>`}
      ${claudeTags && html`<div class="side-people"><claude-people></claude-people><claude-share hidden><button class="btn small"><${Icon} i="link" size="17" /><span>Share vault</span></button></claude-share></div>`}
    </div></aside>`;
}

// ---- search
export function Search({ onClose }) {
  const [q, setQ] = useState(''), [res, setRes] = useState(null), [at, setAt] = useState(0), [err, setErr] = useState('');
  const ref = useRef(), input = useRef(), turn = useRef(0);
  useEffect(() => { ref.current.showModal(); input.current.focus(); }, []);
  useEffect(() => {
    const me = ++turn.current;
    const t = setTimeout(async () => {
      try {
        const r = q.trim() ? await api(`/search?q=${encodeURIComponent(q.trim())}`) : { projects: [], folders: [], comments: [], assets: (await api('/recent')).assets };
        if (me === turn.current) { setRes({ ...r, q: q.trim() }); setAt(0); setErr(''); }
      } catch (e) { if (me === turn.current) setErr(e.message); }
    }, q ? 140 : 0);
    return () => clearTimeout(t);
  }, [q]);
  const groups = !res ? [] : [
    ['Projects', res.projects.map((p) => ({ href: `/p/${p.id}`, art: html`<${Badge} name=${p.name} id=${p.id} />`, name: p.name, note: plural(p.files, 'file') }))],
    ['Folders', res.folders.map((f) => ({ href: `/p/${f.project_id}/f/${f.id}`, art: html`<${Icon} i="folder" />`, name: f.name, note: f.project }))],
    [res.q ? 'Files' : 'Recent files', res.assets.map((a) => ({ href: `/a/${a.id}`, art: html`<${Mini} v=${a.version} />`, name: a.name, note: [a.project, a.version.duration && clock(a.version.duration)].filter(Boolean).join(', ') }))],
    ['Comments', res.comments.map((c) => ({ href: `/a/${c.asset_id}`, art: html`<${Icon} i="comment" />`, name: c.body, note: `${c.author} on ${c.asset}` }))],
  ].filter(([, list]) => list.length);
  const flat = groups.flatMap(([, list]) => list);
  const open = (x) => { onClose(); go(x.href); };
  const key = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (flat.length) { const n = (at + (e.key === 'ArrowDown' ? 1 : -1) + flat.length) % flat.length; setAt(n); ref.current.querySelectorAll('.hit')[n]?.scrollIntoView({ block: 'nearest' }); } }
    if (e.key === 'Enter' && flat[at]) { e.preventDefault(); open(flat[at]); }
  };
  let n = -1;
  return html`<dialog ref=${ref} class="dialog search" aria-label="Search" onCancel=${(e) => { e.preventDefault(); onClose(); }} onMouseDown=${(e) => { if (e.target === ref.current) onClose(); }}>
    <div class="search-box"><${Icon} i="search" /><input ref=${input} id="search" type="search" autocomplete="off" placeholder="Search projects, files and comments" aria-label="Search" value=${q} onInput=${(e) => setQ(e.target.value)} onKeyDown=${key} /><button class="btn small" onClick=${onClose}>Close</button></div>
    <div class="hits">${err ? html`<p class="error">${err}</p>` : res && !flat.length ? html`<p class="muted">${res.q ? `Nothing found for “${res.q}”.` : 'Your newest files will show up here.'}</p>` : ''}
      ${groups.map(([title, list]) => html`<section key=${title}><h3>${title}</h3>${list.map((x) => { const i = ++n; return html`<button class="hit ${i === at ? 'on' : ''}" onMouseMove=${() => i !== at && setAt(i)} onClick=${() => open(x)}><span class="art">${x.art}</span><span class="what"><b>${x.name}</b><small>${x.note}</small></span></button>`; })}</section>`)}</div></dialog>`;
}
const Mini = ({ v }) => (v?.thumb && fileUrl('', 'thumb', v) ? html`<img class="mini" src=${fileUrl('', 'thumb', v)} alt="" loading="lazy" />` : html`<${Icon} i=${v?.kind === 'audio' ? 'audio' : 'file'} />`);

// ---- notifications
export function Notifications({ reloadMe }) {
  const fresh = useRef(new Set()), [show, setShow] = useState('all');
  const keyOf = (e) => `${e.type}${e.asset_id}${e.created_at}`;
  const { data, error } = useLoad(async () => {
    const d = await api('/activity');
    const news = d.events.filter((e) => e.unseen);
    news.forEach((e) => fresh.current.add(keyOf(e)));
    if (news.length) { await api('/activity/seen', { method: 'POST' }); reloadMe(); }
    return d;
  }, []);
  if (!data) return html`<${Loading} error=${error} />`;
  const verb = { comment: 'commented on', approved: 'approved', changes: 'requested changes to' };
  const list = data.events.filter((e) => show === 'all' || (show === 'comments') === (e.type === 'comment'));
  const today = new Date().toDateString();
  const groups = [['Today', list.filter((e) => new Date(e.created_at).toDateString() === today)], ['Earlier', list.filter((e) => new Date(e.created_at).toDateString() !== today)]].filter(([, l]) => l.length);
  return html`<main class="page slim"><div class="page-head"><h1>Notifications</h1></div>
    ${!data.events.length ? html`<div class="blank"><${Icon} i="bell" size="36" /><h2>You're all caught up</h2><p>When someone comments, approves a file or asks for changes, you'll see it here.</p></div>` : html`
      <${Choice} label="Show" value=${show} onPick=${setShow} options=${[['all', 'All'], ['comments', 'Comments'], ['decisions', 'Approvals']]} />
      ${!list.length && html`<p class="muted gap">Nothing of this kind yet.</p>`}
      ${groups.map(([title, l]) => html`<section class="news" key=${title}><h2>${title}</h2>${l.map((e) => html`<${Link} key=${keyOf(e)} href="/a/${e.asset_id}" class=${fresh.current.has(keyOf(e)) ? 'new' : ''}><${Badge} name=${e.actor} round />
        <span class="what"><span><b>${e.actor}</b> ${verb[e.type]} <b>${e.asset}</b></span>${e.detail && html`<q>${e.detail}</q>`}<small>${e.project}, ${ago(e.created_at)}</small></span><${Mini} v=${e.version} /><//>`)}</section>`)}`}</main>`;
}

const Choice = ({ label, value, options, onPick }) => html`<div class="choice" role="group" aria-label=${label}>${options.map(([k, text]) => html`<button aria-pressed=${value === k} onClick=${() => onPick(k)}>${text}</button>`)}</div>`;
const Switch = ({ k, label, note }) => html`<label class="set"><span><b>${label}</b>${note && html`<small>${note}</small>`}</span><input type="checkbox" role="switch" class="switch" id=${`set-${k}`} checked=${!!prefs()[k]} onChange=${(e) => setPref(k, e.target.checked)} /></label>`;

// ---- settings
export function Settings({ me, reloadMe, signOut }) {
  const [name, setName] = useState(me.name || ''), full = me.max ? Math.min(100, (me.used / me.max) * 100) : 0;
  const saveName = async (e) => { e.preventDefault(); try { await api('/settings', { method: 'PATCH', body: { name } }); reloadMe(); toast('Name saved'); } catch (x) { fail(x); } };
  const keys = [['Search', ['/']], ['Play or pause', ['Space']], ['One frame back or forward', ['←', '→']], ['One second back or forward', ['Shift', '← →']], ['Back 5 seconds, pause, play faster', ['J', 'K', 'L']], ['Mute', ['M']], ['Full screen', ['F']], ['Write a comment', ['C']], ['Send a comment', ['Ctrl or ⌘', 'Enter']]];
  return html`<main class="page slim"><div class="page-head"><h1>Settings</h1></div>
    <section class="panel"><h2>You</h2>${claudeTags ? html`<div class="set"><span class="who-am"><${Badge} name=${me.name || 'You'} round /><span><b>${me.name || 'You'}</b><small>${me.edit ? 'You manage this vault' : me.write ? 'You can comment and approve' : 'You can view this vault'}</small></span></span></div>`
      : html`<form class="set" onSubmit=${saveName}><label class="field" for="my-name">${account ? 'Your name' : 'Name clients see'}<input id="my-name" value=${name} maxlength="60" onInput=${(e) => setName(e.target.value)} /></label><button class="btn" disabled=${!name.trim() || name.trim() === me.name}>Save</button></form>`}</section>
    ${me.edit && html`<section class="panel"><h2>Storage</h2><div class="set"><span><b>${bytes(me.used)}${me.max ? ` of ${bytes(me.max)}` : ''} used</b><small>${plural(me.files, 'file')}, including anything in the trash</small></span><${Link} href="/trash" class="btn">Open trash<//></div>${me.max && html`<div class="meter big"><i><b style=${{ width: `${full}%` }}></b></i></div>`}</section>`}
    <section class="panel"><h2>Display</h2><div class="set"><span><b>File size on screen</b><small>How big files look in projects</small></span><${Choice} label="File size on screen" value=${prefs().small ? 's' : 'l'} onPick=${(k) => setPref('small', k === 's')} options=${[['l', 'Large'], ['s', 'Small']]} /></div>
      <${Switch} k="rail" label="Narrow sidebar" note="Show icons only" /><${Switch} k="loop" label="Repeat videos" note="Start again when a video ends" />${account && html`<${Switch} k="keep" label="Keep full quality" note="Very large videos upload slower and may pause on phones" />`}<${Switch} k="resolved" label="Show resolved comments" note="Keep finished comments in the list" />
      <small class="foot">These are remembered in this browser.</small></section>
    ${claudeTags && html`<section class="panel"><h2>People</h2><div class="set"><span><b>Share this vault</b><small>Everyone you add can see every project in it</small></span><claude-share hidden><button class="btn">Share vault</button></claude-share></div></section>`}
    ${account && html`<${Mail} email=${me.email} /><${Phone} /><section class="panel"><h2>Clients</h2><div class="set"><span><b>Review links</b><small>See, edit or turn off links you sent to clients</small></span><${Link} href="/links" class="btn">Open links<//></div></section><${MyAccount} me=${me} signOut=${signOut} />`}
    ${!hosted && html`<section class="panel"><h2>Account</h2><div class="set"><span><b>Review links</b><small>See, edit or turn off links you sent to clients</small></span><${Link} href="/links" class="btn">Open links<//></div><div class="set"><span><b>Sign out</b><small>You'll need your password to come back</small></span><button class="btn" onClick=${signOut}>Sign out</button></div></section>`}
    <section class="panel keys"><h2>Keyboard shortcuts</h2>${keys.map(([what, k]) => html`<div class="set"><span>${what}</span><span>${k.map((x) => html`<kbd>${x}</kbd>`)}</span></div>`)}</section></main>`;
}

// Email alerts for client feedback, and for clients when they get a reply.
function Mail({ email }) {
  const [on, setOn] = useState(true), [ready, setReady] = useState(null), [busy, setBusy] = useState(false);
  useEffect(() => { account.mailOn().then(setOn); account.mail('status').then((r) => setReady(r.ready), () => setReady(false)); }, []);
  const flip = async (e) => { const v = e.target.checked; setOn(v); try { await account.setMail(v); } catch (x) { setOn(!v); fail(x); } };
  const test = async () => { setBusy(true); try { await account.mail('test'); toast(`Test email sent to ${email}`); } catch (x) { fail(x); } setBusy(false); };
  return html`<section class="panel"><h2>Email alerts</h2><label class="set"><span><b>Email me about client feedback</b><small>${ready === false ? 'Waiting for a mailbox to send from' : `Sent to ${email}`}</small></span><input type="checkbox" role="switch" class="switch" checked=${on} disabled=${ready === false} onChange=${flip} /></label>
    <div class="set"><span><b>Clients hear back too</b><small>If they leave an email, they're told when you reply</small></span>${ready && html`<button class="btn" disabled=${busy} onClick=${test}>${busy ? 'Sending…' : 'Send a test'}</button>`}</div></section>`;
}
function Phone() {
  const { done, ask, apple } = account.install;
  return html`<section class="panel"><h2>On your phone and computer</h2><div class="set"><span><b>${done ? 'Green Vault is installed here' : 'Install Green Vault as an app'}</b><small>${done ? 'You are using the app right now' : ask ? 'Adds an icon and opens in its own window'
    : apple ? 'In Safari, tap Share, then Add to Home Screen' : "In your browser's menu, choose Install app or Add to Home screen"}</small></span>${!done && ask && html`<button class="btn primary" onClick=${ask}>Install</button>`}</div></section>`;
}
function MyAccount({ me, signOut }) {
  const [pw, setPw] = useState(''), [busy, setBusy] = useState(false);
  const save = async (e) => { e.preventDefault(); setBusy(true); try { if (pw.length < 10) throw new Error('Use at least 10 characters for your password.'); await account.setPassword(pw); setPw(''); toast('Password changed'); } catch (x) { fail(x); } setBusy(false); };
  return html`<section class="panel"><h2>Account</h2><div class="set"><span><b>${me.email}</b><small>The email you log in with</small></span><button class="btn" onClick=${signOut}>Log out</button></div>
    <form class="set" onSubmit=${save}><label class="field" for="new-password">New password<input id="new-password" type="password" autocomplete="new-password" maxlength="72" value=${pw} onInput=${(e) => setPw(e.target.value)} /></label><button class="btn" disabled=${!pw || busy}>Change password</button></form></section>`;
}

// ---- upload from anywhere: files are chosen first, then where they go
export function WhereTo({ list, onClose }) {
  const { data, error } = useLoad(() => api('/projects'), []);
  const [making, setMaking] = useState(false);
  const send = async (project) => { onClose(); try { go(`/p/${project.id}`); await addTree(list, project.id, null); dispatchEvent(new Event('data')); } catch (e) { fail(e); } };
  if (making || (data && !data.projects.length)) return html`<${NameDialog} title="New project for these files" label="Project name" action="Create and upload" onClose=${() => {}} onSave=${async (name) => { const p = await api('/projects', { method: 'POST', body: { name } }); dispatchEvent(new Event('data')); await send(p); }} cancel=${onClose} />`;
  return html`<${Dialog} title=${`Upload ${plural(list.length, 'file')} to`} onClose=${onClose}>${!data ? html`<${Loading} error=${error} />` : html`<div class="tree">${data.projects.map((p) => html`<button onClick=${() => send(p)}><${Badge} name=${p.name} id=${p.id} />${p.name}</button>`)}<button onClick=${() => setMaking(true)}><span class="badge plus"><${Icon} i="plus" size="16" /></span>New project</button></div>`}<//>`;
}
