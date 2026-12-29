// Sign up, log in and forgotten passwords, for the version that runs as its own website.
import { html, useState, useEffect, account, Logo, Wordmark, Icon } from './ui.js';

const SAY = {
  signup: ['Create your vault', 'One private place for your footage, on every device you use.', 'Create account'],
  login: ['Welcome back', 'Log in to open your vault.', 'Log in'],
  forgot: ['Reset your password', "Enter your email and we'll send you a link.", 'Send link'],
  fresh: ['Choose a new password', 'Use at least 10 characters.', 'Save password'],
};

export function Auth({ onDone }) {
  const [mode, setMode] = useState(account.recovering ? 'fresh' : null), [open, setOpen] = useState(false);
  const [f, set] = useState({ name: '', email: '', password: '' }), [err, setErr] = useState(''), [note, setNote] = useState(''), [busy, setBusy] = useState(false), [see, setSee] = useState(false);
  const check = async () => { setErr(''); try { const o = await account.isOpen(); setOpen(o); setMode((m) => m ?? (o ? 'signup' : 'login')); } catch (e) { setErr(e.message); } };
  useEffect(() => { check(); }, []);
  const to = (m) => { setMode(m); setErr(''); setNote(''); };
  const field = (k, label, type, auto, hint) => html`<label class="field" for=${`auth-${k}`}>${label}<span class="with"><input id=${`auth-${k}`} type=${k === 'password' && see ? 'text' : type} autocomplete=${auto} required value=${f[k]} maxlength=${k === 'password' ? 72 : 254} autocapitalize=${k === 'name' ? 'words' : 'none'} onInput=${(e) => set({ ...f, [k]: e.target.value })} />
    ${k === 'password' && html`<button type="button" class="text" onClick=${() => setSee(!see)}>${see ? 'Hide' : 'Show'}</button>`}</span>${hint && html`<small>${hint}</small>`}</label>`;
  const send = async (e) => {
    e.preventDefault(); setErr(''); setNote('');
    if (['signup', 'fresh'].includes(mode) && f.password.length < 10) return setErr('Use at least 10 characters for your password.');
    setBusy(true);
    try {
      if (mode === 'forgot') { await account.forgot(f.email); setNote('If that email has an account, a reset link is on its way. Check spam too.'); } else {
        if (mode === 'signup') await account.signUp(f);
        if (mode === 'login') await account.logIn(f);
        if (mode === 'fresh') { await account.setPassword(f.password); account.done = true; }
        await onDone(); return;
      }
    } catch (x) { setErr(x.message); if (x.status === 403) { setOpen(false); setMode('login'); } }
    setBusy(false);
  };
  const [title, sub, action] = SAY[mode] || ['Green Vault', err ? '' : 'Opening…', ''];
  return html`<main class="auth"><section class="auth-art" aria-hidden="true"><${Dial} /><p>Your footage, locked away safely and ready to review.</p></section>
    <section class="auth-form"><div class="brand"><${Logo} size="34" /><${Wordmark} /></div>
      <form onSubmit=${send}><div><h1>${title}</h1><p class="muted">${sub}</p></div>
        ${mode === 'signup' && field('name', 'Your name', 'text', 'name')}
        ${mode && mode !== 'fresh' && field('email', 'Email', 'email', 'email')}
        ${['signup', 'login', 'fresh'].includes(mode) && field('password', mode === 'fresh' ? 'New password' : 'Password', 'password', mode === 'login' ? 'current-password' : 'new-password', mode === 'signup' && 'At least 10 characters')}
        ${err && html`<p class="error" role="alert">${err}</p>`}${note && html`<p class="good" role="status">${note}</p>`}
        ${mode ? html`<button class="btn primary" disabled=${busy}>${busy ? 'One moment…' : action}</button>` : err && html`<button type="button" class="btn" onClick=${check}>Try again</button>`}
        ${mode === 'login' && html`<button type="button" class="text" onClick=${() => to('forgot')}>Forgot your password?</button>`}
        ${mode === 'forgot' && html`<button type="button" class="text" onClick=${() => to('login')}>Back to log in</button>`}
        ${open && mode === 'login' && html`<p class="swap">New here? <button type="button" onClick=${() => to('signup')}>Create an account</button></p>`}
        ${mode === 'signup' && html`<p class="swap">Already have an account? <button type="button" onClick=${() => to('login')}>Log in</button></p>`}</form></section></main>`;
}

// A vault door, drawn large.
const Dial = () => { const spin = (n, f) => Array.from({ length: n }, (_, i) => f((i * 360) / n, i)); return html`<svg viewBox="-200 -200 400 400"><circle r="192" fill="#0f5a37" /><circle r="172" fill="#13693f" />
  ${spin(12, (a) => html`<circle cx="0" cy="-182" r="4.5" fill="#0b3d26" transform=${`rotate(${a})`} />`)}<circle r="128" fill="#0f5a37" /><circle r="118" fill="#0b2e1e" />
  ${spin(60, (a, i) => html`<path d=${`M0-112V${i % 5 ? -104 : -96}`} stroke="#4fd691" stroke-width=${i % 5 ? 1.5 : 3} transform=${`rotate(${a})`} />`)}
  <g class="wheel" fill="none" stroke="#2fc87a" stroke-width="13" stroke-linecap="round"><circle r="58" />${spin(3, (a) => html`<path d="M0-14V-78" transform=${`rotate(${a})`} />`)}<circle r="13" fill="#2fc87a" /></g></svg>`; };
