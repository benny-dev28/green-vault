// What clients see when they open a share link.
import { html, api, useState, useEffect, useRef, useLoad, google, fail, toast, Link, Loading, Menu, Icon, AssetCard, FolderCard, plural, Logo, Wordmark, brandLook, navigate } from './ui.js';
import { Viewer } from './viewer.js';
import { Auth } from './auth.js';
import { downloadItems } from './actions.js';
import { Looks } from './sidebar.js';

export function Client({ token, path }) {
  const base = `/s/${token}`;
  const { data: s, error, refresh } = useLoad(() => api(base), [token]);
  useEffect(() => { if (s?.title) document.title = s.title; }, [s]);
  // The video opens first. Then Google offers "Continue as...", so a name and email need no typing.
  const ask = google && s && !s.locked && !s.signin && !s.viewer && (s.allow_comments || s.allow_approve);
  useEffect(() => {
    if (!ask) return;
    const t = setTimeout(() => google.offer((credential) => enter(base, credential).then((w) => { refresh(); toast(`Hi ${w.name.split(' ')[0]}, you can comment now`); }, fail)).catch(() => {}), 900);
    return () => { clearTimeout(t); google.hide(); };
  }, [!!ask]);
  const leave = () => { google.forget(); refresh(); };
  // Your own link leads to the thing itself.
  useEffect(() => { if (s?.yours) { navigate(s.yours, true); location.reload(); } }, [s?.yours]);
  if (!s || s.yours) return html`<main class="gate"><${Loading} error=${error} /></main>`;
  if (s.member && !s.title) return html`<${Auth} onDone=${refresh} note=${`${s.from} shared something with you. Log in to open it.`} />`;
  if (s.signin) return html`<${SignIn} base=${base} from=${s.from} done=${refresh} />`;
  if (s.locked) return html`<${Unlock} base=${base} done=${refresh} />`;
  const [kind, id] = path;
  const asset = s.asset_id || (kind === 'a' && id);
  if (asset) {
    return html`<div class="shell viewing client ${s.brand?.accent ? 'branded' : ''}" style=${brandLook(s.brand?.accent)}><${Viewer} id=${asset} base=${base} perms=${{ viewer: s.viewer, known: !!s.viewer, leave: s.member ? null : leave, askEmail: 'mail' in s, mail: s.mail, from: s.from, comments: s.allow_comments, approve: s.allow_approve, download: s.allow_download, mark: s.watermark && s.from }} hrefFor=${(x) => `${base}/a/${x}`} back=${{ href: base, label: s.title }} /></div>`;
  }
  return html`<${Browse} s=${s} base=${base} folder=${kind === 'f' ? id : null} />`;
}

const enter = (base, credential) => api(`${base}/signin`, { method: 'POST', body: { credential } });
// Project links ask people to say who they are before anything is shown.
function SignIn({ base, from, done }) {
  const spot = useRef(), [err, setErr] = useState('');
  useEffect(() => {
    if (!google) return setErr("Sign-in isn't available right now. Ask for a personal link instead.");
    google.offer((c) => enter(base, c).then(done, (e) => setErr(e.message)), spot.current).catch((e) => setErr(e.message));
    return () => google.hide();
  }, []);
  return html`<main class="gate"><form onSubmit=${(e) => e.preventDefault()}><${Logo} size="44" /><h1>${from} shared a project with you</h1>
    <p class="muted">Continue with your Google account to open it. There is nothing to sign up for.</p><div class="google" ref=${spot}></div>
    ${err && html`<p class="error" role="alert">${err}</p>`}<small>${from} will see your name and email address.</small></form></main>`;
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
  const name = data.crumbs.at(-1)?.name ?? s.title, zip = (f) => downloadItems([{ type: 'folder', id: f?.id ?? folder ?? '', name: f?.name ?? name }], base), any = n > 0 || data.folders.some((f) => f.items);
  return html`<div class="shell client ${s.brand?.accent ? 'branded' : ''}" style=${brandLook(s.brand?.accent)}><header class="top"><span class="brand">${s.brand?.logo ? html`<img class="client-logo" src=${s.brand.logo} alt=${s.from} />` : html`<${Logo} /><${Wordmark} />`}</span><span class="grow"></span><span class="used">Shared by <span translate="no">${s.from}</span></span>${s.member && html`<a class="btn small" href=${location.pathname}>My vault</a>`}<${Looks} /></header>
    ${s.brand?.header && html`<div class="client-head" style=${{ backgroundImage: `url(${s.brand.header})` }}><h2 translate="no">${s.title}</h2></div>`}
    <main class="page library shape-wide"><header class="lib-bar"><nav class="trail" aria-label="Where you are">${folder && html`<${Link} href=${base} class="step" translate="no">${s.title}<//><span class="slash">/</span>${data.crumbs.slice(0, -1).map((c) => html`<${Link} key=${c.id} href="${base}/f/${c.id}" class="step" translate="no">${c.name}<//><span class="slash">/</span>`)}`}<h1 class="step now" translate="no">${name}</h1></nav><span class="grow"></span>${s.allow_download && any && html`<button class="btn" onClick=${() => zip()}><${Icon} i="down" size="17" /><span>Download all</span></button>`}</header>${n > 0 && html`<p class="muted">${s.allow_approve ? `${ok} of ${plural(n, 'file')} approved` : plural(n, 'file')}</p>`}
      ${!n && !data.folders.length && html`<div class="blank"><h2>Nothing here yet</h2><p>${s.from} hasn't added files to this review.</p></div>`}
      ${data.folders.length > 0 && html`<div class="grid folders">${data.folders.map((f) => html`<${FolderCard} key=${f.id} f=${f} base=${base} href="${base}/f/${f.id}" menu=${s.allow_download && f.items > 0 && html`<${Menu} label=${`Options for ${f.name}`} items=${[{ icon: 'down', label: 'Download as ZIP', run: () => zip(f) }]} />`} />`)}</div>`}
      <div class="grid cards">${data.assets.map((a) => html`<${AssetCard} key=${a.id} a=${a} base=${base} href="${base}/a/${a.id}" mark=${s.watermark && s.from} />`)}</div></main></div>`;
}
