// The card a share link is made and changed in. Clients who get one need no account.
import { html, api, useState, useEffect, useRef, useLoad, Icon, Dialog, Picture, Mark, toast, google, copyText, lang } from './ui.js';
import { changed } from './actions.js';

const dateStr = (t) => { const d = new Date(t); return new Date(d - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10); };

// What the link shows, with the watermark drawn on it as clients will see it.
function Look({ target, mark }) {
  const { data } = useLoad(() => (target.asset_id ? api(`/assets/${target.asset_id}`).then((a) => [a.version]) : api(`/projects/${target.project_id}/contents?folder=${target.folder_id}`).then((c) => [...c.assets.map((a) => a.version), ...c.folders.flatMap((f) => (f.peek || []).map((x) => x.version).filter(Boolean))])).catch(() => []), []);
  const pics = (data || []).filter((v) => v.thumb).slice(0, target.asset_id ? 1 : 3);
  return html`<div class="share-look n${pics.length}">${pics.length ? pics.map((v) => html`<${Picture} key=${v.id} v=${v} base="" style=${pics.length === 1 && v.width ? { aspectRatio: `${v.width}/${v.height}` } : undefined}>${mark && html`<${Mark} name=${mark} />`}<//>`) : html`<${Icon} i=${target.asset_id ? 'file' : 'folder'} size="34" />${mark && html`<${Mark} name=${mark} />`}`}</div>`;
}

// Starts from what was chosen for new links in Settings.
export function ShareDialog(props) {
  const { data } = useLoad(() => (props.share ? Promise.resolve({}) : api('/brand').catch(() => ({}))), []);
  if (!data) return null;
  return html`<${Card} ...${props} usual=${data.links || {}} />`;
}
function Card({ target, share, project, name, me, settings, onClose, onChange, usual }) {
  const [s, setS] = useState(share || null), [err, setErr] = useState(''), [open, setOpen] = useState(false), [renaming, rename] = useState(false), [busy, setBusy] = useState(false);
  const [o, put] = useState({
    title: share?.title ?? name ?? '', allow_comments: share?.allow_comments ?? usual.allow_comments ?? true, allow_approve: share?.allow_approve ?? usual.allow_approve ?? true, allow_download: share?.allow_download ?? usual.allow_download ?? false, watermark: share?.watermark ?? usual.watermark ?? false, signin: share?.signin ?? false,
    usePw: share ? !!share.has_password : !!usual.password, password: '', expires: share?.expires_at ? dateStr(share.expires_at) : !share && usual.days ? dateStr(Date.now() + usual.days * 86_400_000) : '',
  });
  const sent = useRef(''), queue = useRef(Promise.resolve());
  const bodyOf = (x) => ({
    title: x.title.trim() || name || share?.title, allow_comments: x.allow_comments, allow_approve: x.allow_approve, allow_download: x.allow_download, watermark: x.watermark, ...(google && { signin: x.signin }),
    expires_at: x.expires ? new Date(`${x.expires}T23:59:59`).getTime() : null, ...(!x.usePw ? { password: null } : x.password && { password: x.password }),
  });
  if (!sent.current && share) sent.current = JSON.stringify(bodyOf(o));
  // Once the link exists, every change is saved as it is made.
  const save = (x) => {
    const body = bodyOf(x), text = JSON.stringify(body);
    if (!s || text === sent.current) return queue.current;
    sent.current = text;
    return (queue.current = queue.current.catch(() => {}).then(() => api(`/shares/${s.id}`, { method: 'PATCH', body })).then((now) => { setS(now); setErr(''); onChange?.(); return true; }, (e) => { sent.current = 'again'; setErr(e.message); return false; }));
  };
  const set = (x, wait) => { const next = { ...o, ...x }; put(next); setErr(''); if (!wait) save(next); };
  const missing = o.usePw && !o.password && !s?.has_password && 'Type a password, or turn that option off.';
  const make = async () => {
    if (missing) { setOpen(true); return setErr(missing); }
    setBusy(true);
    try { const made = await api('/shares', { method: 'POST', body: { ...target, ...bodyOf(o) } }); sent.current = JSON.stringify(bodyOf(o)); setS(made); setOpen(false); changed(); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  // Leaving waits for the last change, such as a password that was just typed.
  const settled = async () => { if (!s) return true; if (missing) { setOpen(true); setErr(missing); return false; } return (await save(o)) !== false; };
  const done = async () => { if (await settled()) onClose(); };
  if (project?.restricted && !share) return html`<${Dialog} title="This project is locked" onClose=${onClose}><p>Nothing in “${project.name}” can be shared while it is locked. Unlock it in Project settings first.</p><footer><button class="btn" onClick=${onClose}>Not now</button><button class="btn primary" onClick=${settings}>Open settings</button></footer><//>`;

  const row = (k, icon, label, small) => html`<label class="opt"><${Icon} i=${icon} size="17" /><span>${label}${small && html`<small>${small}</small>`}</span><input type="checkbox" class="switch" role="switch" checked=${o[k]} onChange=${(e) => set({ [k]: e.target.checked }, k === 'usePw' && e.target.checked)} /></label>`;
  const facts = [o.signin ? 'Anyone with a Google account can view it' : 'Anyone with the link can view it', o.allow_comments && 'Comments', o.allow_approve && 'Approvals', o.allow_download && 'Downloads', o.usePw && 'Password', o.expires && `Until ${new Date(`${o.expires}T12:00`).toLocaleDateString(lang(), { day: 'numeric', month: 'short' })}`].filter(Boolean).join(' · ');
  const at = target ?? { asset_id: share.asset_id, folder_id: share.folder_id, project_id: share.project_id }, letter = me?.name || 'G';
  const heading = renaming ? html`<input class="share-name" aria-label="Link name" value=${o.title} maxlength="200" ref=${(el) => { if (el && !el.dataset.on) { el.dataset.on = 1; el.focus(); el.select(); } }} onInput=${(e) => set({ title: e.target.value }, true)} onBlur=${() => { rename(false); save(o); }} onKeyDown=${(e) => { if (e.key === 'Enter' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); e.target.blur(); } }} />`
    : html`<button class="share-title" title="Rename this link" onClick=${() => rename(true)}><h2 translate="no">${o.title.trim() || name}</h2><${Icon} i="pen" size="15" /></button>`;
  return html`<${Dialog} title=${share ? 'Edit share link' : 'Create share link'} cls="share-dialog" top=${heading} onClose=${s ? done : onClose}>
    ${s && html`<div class="copy share-url"><${Icon} i="link" size="16" /><input readonly aria-label="Share link" value=${s.url} onFocus=${(e) => e.target.select()} />
      <a class="icon-btn" aria-label="Send on WhatsApp" title="Send on WhatsApp" href=${`https://wa.me/?text=${encodeURIComponent(`${s.title}\n${s.url}`)}`} target="_blank" rel="noopener"><${Icon} i="chat" size="18" /></a>
      ${navigator.share && html`<button class="icon-btn" aria-label="More ways to send" title="More ways to send" onClick=${() => navigator.share({ title: s.title, url: s.url }).catch(() => {})}><${Icon} i="send" size="18" /></button>`}</div>`}
    ${(at.asset_id || at.folder_id) && html`<${Look} target=${at} mark=${o.watermark && letter} />`}
    <div class="opts">
      <label class="opt mark-row"><span class="mark-dot"><${Mark} name=${letter} /></span><span>Watermark<small>${o.watermark && o.allow_download ? 'Shows while watching. Downloads come without it.' : 'Your initial, in the top right corner.'}</small></span><input type="checkbox" class="switch" role="switch" checked=${o.watermark} onChange=${(e) => set({ watermark: e.target.checked })} /></label>
      <button class="opt more" aria-expanded=${open} onClick=${() => setOpen(!open)}><${Icon} i="view" size="17" /><span>Settings<small>${facts}</small></span><${Icon} i="right" size="16" /></button>
      ${open && html`<div class="opts-in">${row('allow_comments', 'comment', 'Comments')}${row('allow_approve', 'check', 'Approve or ask for changes')}${row('allow_download', 'down', 'Downloads')}${google && row('signin', 'eye', 'Ask who they are', 'They continue with Google first.')}${row('usePw', 'lock', 'Password')}
        ${o.usePw && html`<input class="pw" type="text" autocomplete="off" aria-label="Password" placeholder=${s?.has_password ? 'Set. Type here to change it' : 'Choose a password'} value=${o.password} onInput=${(e) => set({ password: e.target.value }, true)} onBlur=${() => o.password && save(o)} />`}
        <label class="opt"><${Icon} i="clock" size="17" /><span>Works until</span>${o.expires && html`<button type="button" class="text" onClick=${(e) => { e.preventDefault(); set({ expires: '' }); }}>Clear</button>`}<input type="date" aria-label="Last day the link works" min=${dateStr(Date.now())} value=${o.expires} onChange=${(e) => set({ expires: e.target.value })} /></label></div>`}</div>
    ${err && html`<p class="error" role="alert">${err}</p>`}
    <footer>${s ? html`<button class="btn" onClick=${done}>Done</button><button class="btn primary" onClick=${() => { copyText(s.url, 'Share link copied'); settled(); }}><${Icon} i="copy" size="16" />Copy share link</button>` : html`<button class="btn" onClick=${onClose}>Cancel</button><button class="btn primary" disabled=${busy} onClick=${make}>Create link</button>`}</footer><//>`;
}
