// Hands signed-in people links to their own files in the big storage, and keeps count so nobody uses more than their share.
import { bigReady, download, hasKeys, isBig, link, remove, setUp, sizeOf, watch } from '../_shared/files.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const URL_ = Deno.env.get('SUPABASE_URL')!;
const SECRET = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}').default;
const MOST = 50 * 1024 ** 2, DAYS = 2 * 86_400;
const say = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
async function rpc(name: string, args: unknown) {
  const r = await fetch(`${URL_}/rest/v1/rpc/${name}`, { method: 'POST', headers: { apikey: SECRET, Authorization: `Bearer ${SECRET}`, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
  if (!r.ok) throw new Error(`${name} answered ${r.status}`);
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
// Uploads that were started but never finished give their space back.
async function sweep() {
  for (const { owner, id } of await rpc('blob_stale', {})) { await remove(`${owner}/${id}`); await rpc('blob_drop', { who: owner, blob: id }); }
}
// deno-lint-ignore no-explicit-any
const later = (p: Promise<unknown>) => { const q = p.catch((e) => console.error('files:', e.message)); (globalThis as any).EdgeRuntime?.waitUntil(q); };

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return say(405, { error: 'Not allowed' });
  try {
    const b = await req.json().catch(() => ({}));
    if (!(await bigReady())) {
      // Freshly added keys are tried out once somebody asks. Until they work, files keep going where they went before.
      if (!hasKeys() || !(await rpc('review_allow', { key: 'files:setup', most: 20, seconds: 3600 }))) return say(200, { ready: false });
      const tried = await setUp();
      if (!tried.works) return say(200, { ready: false, step: tried.step });
    }
    if (b.action === 'status') return say(200, { ready: true });
    const who = await fetch(`${URL_}/auth/v1/user`, { headers: { apikey: SECRET, Authorization: req.headers.get('authorization') || '' } });
    if (!who.ok) return say(401, { error: 'Please log in again.' });
    const me = (await who.json()).id, at = (id: string) => `${me}/${id}`; // everything below stays inside this person's own folder
    if (b.action === 'room') return say(200, { ready: true, ...await rpc('blob_space', { who: me }) });
    if (b.action === 'put') {
      const size = Number(b.size), type = /^[\w.+-]+\/[\w.+-]+$/.test(String(b.type)) ? String(b.type) : 'application/octet-stream';
      if (!Number.isSafeInteger(size) || size < 0) return say(400, { error: 'Unknown size.' });
      if (size > MOST) return say(413, { error: 'This file is over 50 MB.' });
      if (!(await rpc('review_allow', { key: `put:${me}`, most: 1500, seconds: 3600 }))) return say(429, { error: 'Too many uploads at once.' });
      const id = `r-${crypto.randomUUID().replaceAll('-', '')}`;
      if (!(await rpc('blob_reserve', { who: me, blob: id, bytes: size }))) return say(507, { error: 'There is no room left.' });
      later(sweep());
      const headers = { 'content-type': type, 'cache-control': 'private, max-age=31536000' };
      return say(200, { id, headers, url: await link('PUT', at(id), 600, { headers: { ...headers, 'content-length': String(size) } }) });
    }
    if (b.action === 'links') {
      const ids = (Array.isArray(b.ids) ? b.ids : []).filter(isBig).slice(0, 200);
      return say(200, { seconds: DAYS, urls: await Promise.all(ids.map(async (id: string) => [id, await watch(at(id), DAYS)])) });
    }
    if (!isBig(b.id)) return say(400, { error: 'Unknown file.' });
    if (b.action === 'done') {
      const size = await sizeOf(at(b.id));
      if (size === null) return say(409, { error: "The file didn't arrive." });
      if (await rpc('blob_keep', { who: me, blob: b.id, bytes: size })) return say(200, { size });
      await remove(at(b.id)); await rpc('blob_drop', { who: me, blob: b.id });
      return say(409, { error: "The file didn't arrive in one piece." });
    }
    if (b.action === 'download') return say(200, { url: await download(at(b.id), String(b.name || 'file').slice(0, 200)) });
    if (b.action === 'delete') { await remove(at(b.id)); await rpc('blob_drop', { who: me, blob: b.id }); return say(200, { deleted: true }); }
    return say(400, { error: 'Unknown request.' });
  } catch (e) {
    console.error('files:', (e as Error).message);
    return say(500, { error: 'Something went wrong. Try again.' });
  }
});
