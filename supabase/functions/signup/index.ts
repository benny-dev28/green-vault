// Accounts. An address only becomes an account once the code sent to it comes back, and forgotten passwords work the
// same way. The password itself never passes through here: the browser sets it after the code was right.
import { isEmail, mailReady, openMail, SITE } from '../_shared/mail.ts';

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
      return token ? say(200, { token, type: what === 'forgot' ? 'recovery' : 'signup' }) : say(400, { error: "That code isn't right, or it is too old. Check it, or ask for a new one." });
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
