import { html, render, api, useState, useEffect, Toasts, Loading, APP, currentPath, navEvent, account } from './ui.js';
import { Auth } from './auth.js';
import { Owner, Login } from './owner.js';
import { Client } from './client.js';
import { speak, lang } from './lang.js';

const parts = () => currentPath().split('/').filter(Boolean);
function App() {
  const [path, setPath] = useState(parts()), [me, setMe] = useState(undefined), [error, setError] = useState(null), [turn, again] = useState(0);
  const client = path[0] === 's' && path[1];
  const loadMe = () => api('/me').then((m) => { setMe(m); setError(null); }, (e) => (e.status === 401 ? setMe(null) : setError(e)));
  useEffect(() => {
    const on = () => { setPath(parts()); if (parts()[0] !== 's') document.title = APP; };
    const out = () => setMe(null);
    const redraw = () => again((n) => n + 1); addEventListener('language', redraw); if (client) addEventListener('prefs', redraw);
    addEventListener(navEvent, on); addEventListener('route', on); addEventListener('signed-out', out); addEventListener('data', () => { if (!client) loadMe(); });
    if (!client) { loadMe(); addEventListener('online', loadMe); }
    const t = setInterval(() => { if (!client && !document.hidden) api('/me').then(setMe, () => {}); }, 60_000);
    return () => clearInterval(t);
  }, []);
  return html`<${Fragment} key=${lang()}>${client ? html`<${Client} token=${path[1]} path=${path.slice(2)} />` : me === undefined ? html`<${Loading} error=${error} />` : me === null ? html`<${account ? Auth : Login} onDone=${loadMe} />` : html`<${Owner} path=${path} me=${me} reloadMe=${loadMe} />`}<//><${Toasts} />`;
}
const Fragment = ({ children }) => children;
if (lang() !== 'en') await speak(lang()).catch(() => { document.documentElement.dir = 'ltr'; document.documentElement.lang = 'en'; }); // English is always there
render(html`<${App} />`, document.getElementById('app'));
