// Creates the one owner account, ready to use straight away. The database refuses a second one.
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const say = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });
const key = () => Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}').default;

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return say(405, { error: 'Not allowed' });
  const b = await req.json().catch(() => ({}));
  const name = String(b.name ?? '').trim().slice(0, 60), email = String(b.email ?? '').trim().toLowerCase(), password = String(b.password ?? '');
  if (!name) return say(400, { error: 'Enter your name.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return say(400, { error: 'Enter a valid email address.' });
  if (password.length < 10 || password.length > 72) return say(400, { error: 'Use a password of 10 to 72 characters.' });

  const url = Deno.env.get('SUPABASE_URL'), secret = key();
  const headers = { apikey: secret, Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' };
  const open = await fetch(`${url}/rest/v1/rpc/vault_is_open`, { method: 'POST', headers, body: '{}' }).then((r) => r.json()).catch(() => null);
  if (open !== true) return say(403, { error: 'This vault already has an owner. Log in instead.' });
  const r = await fetch(`${url}/auth/v1/admin/users`, { method: 'POST', headers, body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { name } }) });
  if (r.ok) return say(200, { ok: true });
  const e = await r.json().catch(() => ({}));
  console.error('signup failed', r.status, e.error_code ?? e.code ?? '');
  return say(r.status === 422 ? 400 : 500, { error: e.error_code === 'weak_password' ? 'That password is too easy to guess. Try a longer one.' : "Couldn't create the account. Try again." });
});
