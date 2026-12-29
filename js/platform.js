// What the page gets from Supabase when it runs as its own website: accounts, saved data and files.
// It offers the same small set of tools claude.ai gives the hosted version, so the rest is shared.
import { SUPABASE_URL, SUPABASE_KEY } from '../config.js';

export const claudeTags = false;
export const limits = { file: 50 * 1024 ** 2, target: 44e6, any: true, note: 'Any type of file up to 50 MB.' };
export const signedOut = 'Please log in.';
const QUOTA = 1e9, DAY = 86_400;

const recovering = /type=recovery/.test(location.hash);
const sb = globalThis.supabase.createClient(SUPABASE_URL || 'https://not-set-up.invalid', SUPABASE_KEY || 'none', { auth: { flowType: 'implicit', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true } });
const session = async () => (await sb.auth.getSession()).data.session;
const say = (m, status) => Object.assign(new Error(m), { status });
const OFFLINE = "Can't reach your vault. Check your connection and try again.";
const lost = (e) => /fetch|network|load failed/i.test(e?.message || '') || e?.status === 0;

sb.auth.onAuthStateChange((event) => { if (event === 'SIGNED_OUT') { location.hash = ''; location.reload(); } });

// ---- accounts
export const account = {
  recovering,
  async isOpen() { const { data, error } = await sb.rpc('vault_is_open'); if (error) throw say(OFFLINE); return data; },
  async signUp({ name, email, password }) {
    const r = await fetch(`${SUPABASE_URL}/functions/v1/signup`, { method: 'POST', headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ name, email, password }) }).catch(() => { throw say(OFFLINE); });
    const b = await r.json().catch(() => ({}));
    if (!r.ok) throw say(b.error || "Couldn't create the account. Try again.", r.status);
    await account.logIn({ email, password });
  },
  async logIn({ email, password }) {
    const { error } = await sb.auth.signInWithPassword({ email: email.trim(), password });
    if (error) throw say(lost(error) ? OFFLINE : error.status === 429 ? 'Too many tries. Wait a few minutes, then try again.' : 'That email and password don\'t match.');
  },
  async forgot(email) {
    const { error } = await sb.auth.resetPasswordForEmail(email.trim(), { redirectTo: location.origin + location.pathname });
    if (error) throw say(error.status === 429 ? 'An email was sent a moment ago. Wait a while before asking again.' : lost(error) ? OFFLINE : "Couldn't send the email. Try again later.");
  },
  async setPassword(password) {
    const { error } = await sb.auth.updateUser({ password });
    if (error) throw say(error.code === 'same_password' ? 'Choose a password you haven\'t used here before.' : error.code === 'reauthentication_needed' ? 'Log out, log in again, then change your password.' : lost(error) ? OFFLINE : error.message);
  },
  async setName(name) { const { error } = await sb.auth.updateUser({ data: { name } }); if (error) throw say(OFFLINE); },
  async email() { return (await session())?.user.email; },
  signOut: () => sb.auth.signOut({ scope: 'local' }),
};

// ---- saved data: every list is loaded once, then kept up to date across your devices
const LISTS = ['projects', 'folders', 'files', 'decisions', 'comments', 'mine', 'shares', 'visits'];
const store = Object.fromEntries(LISTS.map((k) => [k, new Map()])), hear = Object.fromEntries(LISTS.map((k) => [k, new Set()]));
let uid = null, loading = null, lastLoad = 0;
const snap = (kind) => ({ docs: [...store[kind]].map(([id, data]) => ({ id, exists: true, data: () => data })), metadata: { fromCache: false, hasPendingWrites: false } });
async function tell(kind) { if (kind === 'files') await sign().catch(() => {}); hear[kind].forEach((f) => f(snap(kind))); }
const code = (c, m) => Object.assign(new Error(m || c), { code: c });
const fault = (e) => (lost(e) ? code('unavailable') : /jwt|token/i.test(e.message || '') || e.status === 401 ? code('upstream_auth') : code('invalid_argument', e.message));

async function load() {
  const next = Object.fromEntries(LISTS.map((k) => [k, new Map()]));
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('items').select('kind,id,data').order('kind').order('id').range(from, from + 999);
    if (error) throw fault(error);
    for (const r of data) next[r.kind].set(r.id, r.data);
    if (data.length < 1000) break;
  }
  Object.assign(store, next); lastLoad = Date.now();
  await Promise.all(LISTS.map(tell));
}
function live() {
  sb.channel('items').on('postgres_changes', { event: '*', schema: 'public', table: 'items' }, ({ eventType, new: now, old }) => {
    const r = eventType === 'DELETE' ? old : now;
    if (!store[r.kind] || r.owner !== uid) return;
    if (eventType === 'DELETE') store[r.kind].delete(r.id); else if (now.data) store[r.kind].set(r.id, now.data); else return void load().catch(() => {});
    tell(r.kind);
  }).subscribe();
  // Phones pause pages in the background, so catch up when you come back.
  const back = () => { if (!document.hidden && Date.now() - lastLoad > 15_000) load().catch(() => {}); };
  document.addEventListener('visibilitychange', back); addEventListener('online', back);
  setInterval(() => { if (!document.hidden) sign(true).catch(() => {}); }, 600_000);
}
const parse = (path) => (path.startsWith('data/users/') ? ['mine', path.split('/')[3]] : path.split('/'));
const db = {
  collection: (path) => { const [kind] = parse(path); const c = { limit: () => c, onSnapshot(next, fail) { hear[kind].add(next); (loading ??= load().catch((e) => { loading = null; throw e; })).then(() => next(snap(kind)), fail); } }; return c; },
  doc: (path) => {
    const [kind, id] = parse(path);
    return {
      async set(data) { const { error } = await sb.from('items').upsert({ kind, id, data, updated_at: new Date().toISOString() }, { onConflict: 'owner,kind,id' }); if (error) throw fault(error); store[kind].set(id, data); tell(kind); },
      async delete() { const { error } = await sb.from('items').delete().eq('kind', kind).eq('id', id); if (error) throw fault(error); store[kind].delete(id); tell(kind); },
    };
  },
};

// ---- files: private, shown through links that stop working after a day
const links = new Map(), path = (id) => `${uid}/${id}`;
async function sign(soon) {
  const want = [...store.files.values()].flatMap((f) => f.versions.flatMap((v) => [v.id, v.thumb])).filter((id) => id && (!links.has(id) || (soon && links.get(id).until < Date.now() + 6 * 3600_000)));
  for (let i = 0; i < want.length; i += 100) await signSome(want.slice(i, i + 100));
}
async function signSome(ids) {
  const { data, error } = await sb.storage.from('vault').createSignedUrls(ids.map(path), DAY);
  if (error) throw fault(error);
  data.forEach((d, i) => { if (d.signedUrl) links.set(ids[i], { url: d.signedUrl, until: Date.now() + DAY * 1000 }); });
}
export const blobUrl = (id) => links.get(id)?.url ?? 'data:,';
export async function saveBlob(id, filename) {
  const { data, error } = await sb.storage.from('vault').createSignedUrl(path(id), 300, { download: filename });
  if (error) throw say(lost(error) ? OFFLINE : "Couldn't fetch that file. Refresh and try again.");
  location.assign(data.signedUrl);
}
const assets = {
  async upload(blob, { type, progress, started } = {}) {
    if (blob.size > limits.file) throw code('too_large', 'This file is over 50 MB.');
    const { usage } = await assets.list();
    if (usage.bytes + blob.size > QUOTA) throw code('quota_or_state');
    const id = crypto.randomUUID().replaceAll('-', ''), s = await session();
    if (!s) throw code('upstream_auth');
    await new Promise((ok, no) => {
      const x = new XMLHttpRequest();
      x.open('POST', `${SUPABASE_URL}/storage/v1/object/vault/${path(id)}`);
      for (const [k, v] of Object.entries({ apikey: SUPABASE_KEY, Authorization: `Bearer ${s.access_token}`, 'Content-Type': type || 'application/octet-stream', 'Cache-Control': 'max-age=31536000' })) x.setRequestHeader(k, v);
      x.upload.onprogress = (e) => progress?.(e.loaded / e.total);
      x.onloadend = () => (x.status >= 200 && x.status < 300 ? ok() : no(code(!x.status ? 'store_unavailable' : x.status === 401 ? 'upstream_auth' : x.status === 413 ? 'too_large' : 'upstream_error', 'The file was refused.')));
      started?.(() => x.abort());
      x.send(blob);
    });
    await signSome([id]).catch(() => {});
    return { id, sizeBytes: blob.size, contentType: type };
  },
  async list() { const { data, error } = await sb.rpc('vault_bytes'); if (error) throw fault(error); return { usage: { bytes: Number(data), maxBytes: QUOTA } }; },
  async delete(id) { const { error } = await sb.storage.from('vault').remove([path(id)]); if (error) throw fault(error); links.delete(id); return { deleted: true }; },
};

const user = {
  id: async () => uid, canEdit: async () => true, can: async () => true,
  profiles: async () => ({ [uid]: { name: (await session())?.user.user_metadata.name || '' } }),
};
export async function use(name) {
  const s = await session();
  if (!s || (recovering && !account.done)) return null;
  if (!uid) { uid = s.user.id; live(); }
  return { db, assets, user }[name] ?? null;
}

// ---- review links: clients have no account, so the "review" function answers for them
export const shares = true;
const keep = (k, v) => { try { if (v === undefined) return localStorage.getItem(k) || ''; localStorage.setItem(k, v); } catch { /* storage is off */ } return v ?? ''; };
let guest = keep('guest');
if (!guest) { guest = Array.from(crypto.getRandomValues(new Uint8Array(20)), (n) => n.toString(16).padStart(2, '0')).join(''); keep('guest', guest); }
const grants = new Map();
export async function askReview(url, method, body) {
  const [, token, rest] = /^\/s\/([^/?]+)(.*)$/.exec(url), pass = `review:${token}`;
  const r = await fetch(`${SUPABASE_URL}/functions/v1/review`, {
    method: 'POST', headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, client: guest, grant: grants.get(token) || keep(pass), method, path: rest || '/', body }),
  }).catch(() => { throw say("Can't reach this review. Check your connection and try again."); });
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw say(b.error || 'Something went wrong. Try again.', r.status);
  if (b.grant) { grants.set(token, b.grant); keep(pass, b.grant); }
  // A video keeps the address it started with for two hours, so it isn't reloaded while someone watches.
  const until = Date.now() + 2 * 3600_000, add = (id, u) => { if (id && u && !(links.get(id)?.until > Date.now())) links.set(id, { url: SUPABASE_URL + u, until }); };
  for (const a of [...(b.assets || []), ...(b.version ? [b] : [])]) { add(a.version.id, a.version.url); add(a.version.thumb, a.version.thumb_url); }
  if (rest.startsWith('/download/')) b.url = SUPABASE_URL + b.url;
  return b;
}

// ---- lets phones and computers install the site like an app
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
let prompt = null;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); prompt = e; dispatchEvent(new Event('prefs')); });
addEventListener('appinstalled', () => { prompt = null; dispatchEvent(new Event('prefs')); });
export const install = {
  get done() { return matchMedia('(display-mode: standalone)').matches || navigator.standalone === true; },
  get ask() { return prompt && (() => prompt.prompt()); },
  get apple() { return /iPhone|iPad/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); },
};
account.install = install;
