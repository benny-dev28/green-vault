// Accounts. An address only becomes an account once the code sent to it comes back, and forgotten passwords work the
// same way: the browser sets the password after the code was right. Changing a password while logged in happens here, after
// checking the current one, or through a link sent by email.
import { fromGoogle } from '../_shared/google.ts';
import { isEmail, mailReady, openMail, sendMail, SITE } from '../_shared/mail.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const URL_ = Deno.env.get('SUPABASE_URL')!;
const SECRET = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}').default;
const say = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
const post = (path: string, body: unknown) => fetch(URL_ + path, { method: 'POST', headers: { apikey: SECRET, Authorization: `Bearer ${SECRET}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
async function call(path: string, body: unknown) {
  const r = await post(path, body);
  if (!r.ok) throw new Error(`${path} answered ${r.status}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
const rpc = (name: string, args: unknown) => call(`/rest/v1/rpc/${name}`, args);
const allow = (key: string, most: number, seconds: number) => rpc('review_allow', { key, most, seconds });
// Work that can finish after the answer has gone out.
// deno-lint-ignore no-explicit-any
const later = (p: Promise<unknown>) => { const q = p.catch((e) => console.error('signup:', e.message)); (globalThis as any).EdgeRuntime?.waitUntil(q); };
const spaced = (code: string) => `${code.slice(0, 3)} ${code.slice(3)}`;
// Always six digits, whatever length the project is set to use.
function sixDigits() {
  const n = new Uint32Array(1);
  do crypto.getRandomValues(n); while (n[0] >= 4_294_000_000); // keeps every code equally likely
  return String(n[0] % 1_000_000).padStart(6, '0');
}
async function markOf(email: string, what: string, code: string) {
  const enc = new TextEncoder(), k = await crypto.subtle.importKey('raw', enc.encode(SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(`code|${what}|${email}|${code}`))), (b) => b.toString(16).padStart(2, '0')).join('');
}

const LENGTH = 'Use a password of 10 to 72 characters.', fits = (s: string) => s.length >= 10 && new TextEncoder().encode(s).length <= 72;
// Saves a new password, logs out every other device and tells the owner of the address.
async function newPassword(email: string, password: string, keep: string | null) {
  const id = await rpc('password_permit', { address: email });
  if (!id) throw new Error('no such account');
  const r = await fetch(`${URL_}/auth/v1/admin/users/${id}`, { method: 'PUT', headers: { apikey: SECRET, Authorization: `Bearer ${SECRET}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
  if (!r.ok) { const b = await r.json().catch(() => ({})); return b.error_code === 'weak_password' ? String(b.msg) : "The password couldn't be saved. Try again."; }
  await rpc('log_out_others', { person: id, keep });
  later(sendMail({ to: email, subject: 'Your Green Vault password was changed', heading: 'Your password was changed', quote: '', text: 'Your other devices were logged out. If this was you, there is nothing to do.', button: '', href: '', foot: "If this wasn't you, open Green Vault, choose \"Forgot your password?\" and set a new one right away." }));
  return null;
}
const strange = (s: unknown) => String(s ?? '').slice(0, 200);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return say(405, { error: 'Not allowed' });
  try {
    const b = await req.json().catch(() => ({})), action = String(b.action || 'start');
    const name = String(b.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60), email = String(b.email ?? '').trim().toLowerCase(), ip = (req.headers.get('x-forwarded-for') || 'unknown').split(',')[0].trim();
    if (action === 'status') return say(200, { ready: mailReady() });
    if (action === 'confirm') {
      const what = b.what === 'forgot' ? 'forgot' : 'start', code = String(b.code ?? '').replace(/\D/g, '');
      if (!(await allow(`try:ip:${ip}`, 60, 3600))) return say(429, { error: 'Too many tries. Wait a few minutes, then try again.' });
      const token = isEmail(email) && code.length === 6 ? await rpc('signup_code_try', { address: email, what, code_mark: await markOf(email, what, code) }) : null;
      if (token) await rpc('password_permit', { address: email }); // whoever has the code may set the password
      return token ? say(200, { token, type: what === 'forgot' ? 'recovery' : 'signup' }) : say(400, { error: "That code isn't right, or it is too old. Check it, or ask for a new one." });
    }
    // ---- with Google: no code to send, because Google already knows the address is theirs
    if (action === 'google') {
      if (!(await allow(`google:ip:${ip}`, 40, 900))) return say(429, { error: 'Too many tries. Wait a few minutes, then try again.' });
      const site = await rpc('review_setting', { name: 'google_client_id' }), who = site ? await fromGoogle(String(b.credential ?? ''), site, String(b.secret ?? '')) : null;
      if (!who || !isEmail(who.email)) return say(401, { error: "Google sign-in didn't work. Try again." });
      if (!who.sure) return say(403, { error: 'This Google account uses an address from another company. Use the email code instead.' });
      const known = (await rpc('signup_admit', { address: who.email })) === 'known';
      const link = await call('/auth/v1/admin/generate_link', known ? { type: 'magiclink', email: who.email } : { type: 'signup', email: who.email, password: `${crypto.randomUUID()}${crypto.randomUUID()}`.slice(0, 64), data: { name: who.name } });
      const token = String(link.hashed_token ?? link.properties?.hashed_token ?? '');
      if (!token) throw new Error('no token was made');
      return say(200, { token, type: known ? 'magiclink' : 'signup', ...(!known && { name: who.name }) });
    }
    // ---- a new password with the link from an email
    if (action === 'reset') {
      const password = strange(b.password), secret = String(b.secret ?? '');
      if (!(await allow(`try:ip:${ip}`, 60, 3600))) return say(429, { error: 'Too many tries. Wait a few minutes, then try again.' });
      if (!fits(password)) return say(400, { error: LENGTH });
      const who = /^[a-f0-9]{64}$/.test(secret) ? await rpc('signup_link_take', { code_mark: await markOf('', 'link', secret) }) : null;
      if (!who) return say(410, { error: 'This link is too old or was already used. Ask for a new one.' });
      const wrong = await newPassword(who, password, null);
      return wrong ? say(400, { error: wrong }) : say(200, { email: who });
    }
    // ---- for someone who is logged in
    if (['change', 'link', 'others'].includes(action)) {
      const auth = req.headers.get('authorization') || '', u = await fetch(`${URL_}/auth/v1/user`, { headers: { apikey: SECRET, Authorization: auth } });
      if (!u.ok) return say(401, { error: 'Please log in again.' });
      const me = await u.json(), here = JSON.parse(atob(auth.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).session_id ?? null;
      if (action === 'others') { await rpc('log_out_others', { person: me.id, keep: here }); return say(200, { ok: true }); }
      if (action === 'change') {
        const current = strange(b.current), password = strange(b.password);
        if (!fits(password)) return say(400, { error: LENGTH });
        if (!(await allow(`change:${me.id}`, 8, 900))) return say(429, { error: 'Too many tries. Wait 15 minutes, then try again.' });
        if (!(await rpc('password_is', { person: me.id, guess: current }))) return say(400, { error: "That's not your current password." });
        if (current === password) return say(400, { error: 'Your new password is the same as the old one.' });
        const wrong = await newPassword(me.email, password, here);
        return wrong ? say(400, { error: wrong }) : say(200, { ok: true });
      }
      if (!mailReady()) return say(503, { error: "Password emails aren't set up yet. Please come back soon." });
      if (!(await allow(`code:to:${me.email}`, 8, 3600)) || !(await allow('code:all', 300, 86_400))) return say(429, { error: 'Too many emails were sent. Wait an hour, then try again.' });
      const secret = Array.from(crypto.getRandomValues(new Uint8Array(32)), (n) => n.toString(16).padStart(2, '0')).join('');
      await rpc('signup_code_put', { address: me.email, what: 'link', code_mark: await markOf('', 'link', secret), real_token: '-' });
      await sendMail({ to: me.email, subject: 'Reset your Green Vault password', heading: 'Choose a new password', quote: '', text: 'Use this link to choose a new password. It works once, for 5 minutes.', button: 'Choose a new password', href: `${SITE}#reset-${secret}`, foot: "If you didn't ask for this, you can ignore this email. Your password stays the same." });
      return say(200, { sent: true });
    }
    if (!['start', 'forgot'].includes(action)) return say(400, { error: 'Unknown request.' });
    if (action === 'start' && !name) return say(400, { error: 'Enter your name.' });
    if (!isEmail(email)) return say(400, { error: 'Enter a valid email address.' });

    if (!mailReady()) {
      // A brand new vault has no mailbox yet, so its very first account is made straight away.
      if (action !== 'start' || (await rpc('vault_is_open', {})) !== true) return say(503, { error: action === 'start' ? "Sign-up isn't open yet. Please come back soon." : "Password emails aren't set up yet. Please come back soon." });
      const password = String(b.password ?? '');
      if (password.length < 10 || password.length > 72) return say(400, { error: 'Use a password of 10 to 72 characters.' });
      await rpc('signup_admit', { address: email });
      const r = await post('/auth/v1/admin/users', { email, password, email_confirm: true, user_metadata: { name } });
      return r.ok ? say(200, { ready: true }) : say(400, { error: "Couldn't create the account. Try again." });
    }

    // Everything that can happen at the same time does, so the code leaves as soon as possible.
    const early = openMail(); early.catch(() => {});
    const drop = () => { early.then((m) => m.close(), () => {}); };
    try {
      const [is, ...fine] = await Promise.all([rpc('signup_admit', { address: email }), allow(`code:ip:${ip}`, 30, 3600), allow(`code:to:${email}`, 8, 3600), allow('code:all', 300, 86_400)]);
      if (fine.includes(false)) { drop(); return say(429, { error: 'Too many codes were sent. Wait an hour, then try again.' }); }
      // The answer is the same whether or not the address has an account, so nobody can find out by asking.
      if (action === 'forgot' && is === 'new') { await early; drop(); return say(200, { sent: true }); }
      if (action === 'start' && is === 'known') {
        await (await early).send({ to: email, subject: 'You already have a Green Vault account', heading: 'You already have an account', quote: '', text: 'Someone, probably you, tried to sign up with this address. Log in with your password, or choose a new one if you forgot it.', button: 'Log in', href: SITE, foot: "If this wasn't you, you can ignore this email. Nothing has changed." });
        return say(200, { sent: true });
      }
      const code = sixDigits(), [link, mark] = await Promise.all([call('/auth/v1/admin/generate_link', action === 'start' ? { type: 'signup', email, password: `${crypto.randomUUID()}${crypto.randomUUID()}`.slice(0, 64), data: { name } } : { type: 'recovery', email }), markOf(email, action, code)]);
      const token = String(link.hashed_token ?? link.properties?.hashed_token ?? '');
      if (!token) throw new Error('no token was made');
      await Promise.all([rpc('signup_code_put', { address: email, what: action, code_mark: mark, real_token: token }), early.then((m) => m.send(action === 'start'
        ? { to: email, subject: `${spaced(code)} is your Green Vault code`, heading: `Your code is ${spaced(code)}`, quote: '', text: `Hi ${name}, enter this code on the sign-up page to open your vault. It works for 5 minutes.`, button: '', href: '', foot: "If you didn't ask for this, you can ignore this email. No account is made without the code." }
        : { to: email, subject: `${spaced(code)} is your Green Vault code`, heading: `Your code is ${spaced(code)}`, quote: '', text: 'Enter this code to choose a new password. It works for 5 minutes.', button: '', href: '', foot: "If you didn't ask for this, you can ignore this email. Your password stays the same. Never share this code." }))]);
    } catch (e) { drop(); throw e; }
    return say(200, { sent: true });
  } catch (e) {
    console.error('signup:', (e as Error).message);
    return say(500, { error: "The code couldn't be sent. Try again in a moment." });
  }
});
