// What clients see when they open a review link.
import { html, api, useState, useEffect, useLoad, Link, Loading, AssetCard, FolderCard, plural, Logo, Wordmark } from './ui.js';
import { Viewer } from './viewer.js';

export function Client({ token, path }) {
  const base = `/s/${token}`;
  const { data: s, error, refresh } = useLoad(() => api(base), [token]);
  useEffect(() => { if (s?.title) document.title = s.title; }, [s]);
  if (!s) return html`<main class="gate"><${Loading} error=${error} /></main>`;
  if (s.locked) return html`<${Unlock} base=${base} done=${refresh} />`;
  const [kind, id] = path;
  const asset = s.asset_id || (kind === 'a' && id);
  if (asset) {
    return html`<div class="shell viewing client"><${Viewer} id=${asset} base=${base} perms=${{ mail: s.mail, comments: s.allow_comments, approve: s.allow_approve, download: s.allow_download }} hrefFor=${(x) => `${base}/a/${x}`} back=${{ href: base, label: s.title }} /></div>`;
  }
  return html`<${Browse} s=${s} base=${base} folder=${kind === 'f' ? id : null} />`;
}

function Unlock({ base, done }) {
  const [pw, set] = useState(''), [err, setErr] = useState('');
  return html`<main class="gate"><form onSubmit=${async (e) => { e.preventDefault(); try { await api(`${base}/unlock`, { method: 'POST', body: { password: pw } }); done(); } catch (x) { setErr(x.message); } }}>
    <${Logo} size="44" /><h1>This review is private</h1><p class="muted">Enter the password you were given.</p>
    <label class="field">Password<input type="password" autofocus value=${pw} onInput=${(e) => set(e.target.value)} /></label>
    ${err && html`<p class="error" role="alert">${err}</p>`}<button class="btn primary" disabled=${!pw}>Open review</button></form></main>`;
}

function Browse({ s, base, folder }) {
  const { data, error } = useLoad(() => api(`${base}/contents${folder ? `?folder=${folder}` : ''}`), [folder]);
  if (!data) return html`<${Loading} error=${error} />`;
  const n = data.assets.length, ok = data.assets.filter((a) => a.status === 'approved').length;
  return html`<div class="shell client"><header class="top"><span class="brand"><${Logo} /><${Wordmark} /></span><span class="grow"></span><span class="used">Shared by ${s.from}</span></header>
    <main class="page">${folder && html`<nav class="crumbs" aria-label="Location"><${Link} href=${base}>${s.title}<//>${data.crumbs.slice(0, -1).map((c) => html`<${Link} href="${base}/f/${c.id}">${c.name}<//>`)}</nav>`}
      <div class="page-head"><h1>${data.crumbs.at(-1)?.name ?? s.title}</h1></div>${n > 0 && html`<p class="muted">${s.allow_approve ? `${ok} of ${plural(n, 'file')} approved` : plural(n, 'file')}</p>`}
      ${!n && !data.folders.length && html`<div class="blank"><h2>Nothing here yet</h2><p>${s.from} hasn't added files to this review.</p></div>`}
      ${data.folders.length > 0 && html`<div class="grid folders">${data.folders.map((f) => html`<${FolderCard} key=${f.id} f=${f} href="${base}/f/${f.id}" />`)}</div>`}
      <div class="grid">${data.assets.map((a) => html`<${AssetCard} key=${a.id} a=${a} base=${base} href="${base}/a/${a.id}" />`)}</div></main></div>`;
}
