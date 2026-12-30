// The side area of an open project: its folders as a tree, then everything in it grouped by type.
import { html, api, useEffect, useRef, useLoad, useState, Icon, Link, Menu, Art, scenes, coverOf, plural, bytes, go, prefs, setPref, shares } from './ui.js';
import { toolsFor, GROUPS, groupOf } from './library.js';
import { pictureOf } from './project.js';

export function Pane({ id, folder, group, slim, shut, me, setDialog, close, openShare, openSettings, pick }) {
  const { data: tree } = useLoad(() => api(`/projects/${id}/tree`), [id]), { data: all } = useLoad(() => api('/projects'), []), wide = prefs().tree || {}, here = useRef(), kept = useRef();
  if (tree) kept.current = tree;
  const data = tree ?? kept.current, p = all?.projects.find((x) => x.id === id);
  const kids = (up) => data.folders.filter((f) => (f.parent_id ?? null) === up), upOf = (f) => { const out = []; for (let x = f; x && out.length < 60;) { x = data.folders.find((y) => y.id === x)?.parent_id; if (x) out.push(x); } return out; };
  // Choosing a folder opens it, and the way down to it.
  useEffect(() => { if (data && folder) { const shutNow = [folder, ...upOf(folder)].filter((f) => !wide[f]); if (shutNow.length) setPref('tree', { ...wide, ...Object.fromEntries(shutNow.map((f) => [f, true])) }); } }, [folder, !!data]);
  useEffect(() => { here.current?.scrollIntoView?.({ block: 'nearest' }); }, [folder, !!data]);
  const spin = (f, on) => setPref('tree', { ...wide, [f]: on });
  if (!data || !p) return html`<aside class="pane" aria-label="Folders"></aside>`;
  const tools = toolsFor({ project: p, me, setDialog, close, openShare }), at = (f) => (f ? `/p/${id}/f/${f}` : `/p/${id}`), kinds = {};
  for (const [k, n] of Object.entries(data.kinds)) kinds[groupOf(k)] = (kinds[groupOf(k)] || 0) + n;
  const look = coverOf(p.look) ?? scenes(all.projects).get(id), others = all.projects.filter((x) => x.id !== id && !x.inactive);
  const branch = (up, depth) => kids(up).map((f) => {
    const more = kids(f.id).length > 0, on = f.id === folder, open = more && !!wide[f.id], x = { type: 'folder', ...f }, gone = () => (on || upOf(folder).includes(f.id)) && go(at(f.parent_id));
    return html`<li key=${f.id}><div class="twig ${on ? 'on' : ''}" ref=${on ? here : undefined} style=${{ '--deep': depth }} ...${tools.dropTo(f.id)}
        onContextMenu=${(e) => { const b = e.currentTarget.querySelector('.menu > button'); if (b && !e.target.closest('.menu-list')) { e.preventDefault(); if (b.getAttribute('aria-expanded') !== 'true') b.click(); } }}>
        <${Link} href=${at(f.id)} class="card-link" aria-label=${f.name} aria-current=${on ? 'page' : undefined} />
        ${more ? html`<button class="turn" aria-label=${`${open ? 'Close' : 'Open'} ${f.name}`} aria-expanded=${open} onClick=${() => spin(f.id, !open)}><${Icon} i="right" size="13" /></button>` : html`<span class="turn"></span>`}
        <${Icon} i="folder" size="17" /><span class="name" title=${f.name} translate="no">${f.name}</span>${f.files > 0 && html`<small>${f.files}</small>`}
        ${me.edit && html`<${Menu} label=${`Folder options for ${f.name}`} items=${[{ icon: 'addfolder', label: 'New folder inside', run: () => { spin(f.id, true); tools.newFolder(f.id); } }, ...tools.items(x, gone).map((i, n) => (n === 0 && i ? { ...i, line: true } : i))]} />`}</div>
      ${open && html`<ul style=${{ '--deep': depth }}>${branch(f.id, depth + 1)}</ul>`}</li>`;
  });
  const row = (href, icon, name, count, on) => html`<div class="twig ${on ? 'on' : ''}" style=${{ '--deep': 0 }}><${Link} href=${href} class="card-link" aria-label=${name} aria-current=${on ? 'page' : undefined} /><${Icon} i=${icon} size="17" /><span class="name">${name}</span>${count > 0 && html`<small>${count}</small>`}</div>`;
  const head = html`<span class="mini-art">${pictureOf(p) ? html`<img class="cover-pic" src=${pictureOf(p)} alt="" />` : html`<${Art} still look=${look} />`}</span><span class="pane-name"><b title=${p.name} translate="no">${p.name}</b><small>${p.files ? `${plural(p.files, 'file')} · ${bytes(p.bytes)}` : 'Empty'}</small></span>`;
  return html`${slim && html`<button class="pane-veil" aria-label="Close the folder list" onClick=${shut}></button>`}<aside class="pane ${slim ? 'slides' : ''}" aria-label="Folders">
    <header>${others.length ? html`<${Menu} label="Switch project" cls="pane-head" head="Go to another project" items=${others.map((x) => ({ icon: 'folder', label: x.name, own: true, run: () => go(`/p/${x.id}`) }))}>${head}<${Icon} i="swap" size="15" /><//>` : html`<div class="pane-head">${head}</div>`}</header>
    <div class="pane-body"><section><div class="twig root ${!folder && !group ? 'on' : ''}" ...${tools.dropTo(null)}><${Link} href=${at()} class="card-link" aria-label="All folders" aria-current=${!folder && !group ? 'page' : undefined} /><${Icon} i="archive" size="17" /><span class="name">Folders</span>
        ${me.edit && html`<${Menu} label="Add to this project" icon="plus" items=${[{ icon: 'addfolder', label: 'New folder', run: () => tools.newFolder(null) }, { icon: 'up', label: 'Upload files', line: true, run: () => pick(false) }, { icon: 'folder', label: 'Upload a folder', run: () => pick(true) }]} />`}</div>
        ${data.folders.length ? html`<ul class="tree-top">${branch(null, 1)}</ul>` : html`<p class="pane-none">No folders yet</p>`}</section>
      ${data.files > 0 && html`<section><h2>By type</h2>${Object.entries(GROUPS).filter(([k]) => kinds[k]).map(([k, [name, icon]]) => row(`/p/${id}/k/${k}`, icon, name, kinds[k], group === k))}</section>`}
      <section><h2>More</h2>${shares && row('/links', 'link', 'Share links', p.live)}${me.edit && html`${row('/trash', 'trash', 'Trash')}<div class="twig" style=${{ '--deep': 0 }}><button class="card-link" aria-label="Project settings" onClick=${() => openSettings(id)}></button><${Icon} i="gear" size="17" /><span class="name">Project settings</span></div>`}</section></div></aside>`;
}
