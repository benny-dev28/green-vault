// The big storage: a private Cloudflare R2 bucket (any S3-compatible one works). Browsers send and fetch files directly,
// through links signed here that allow one thing, for a short time. Needs three secrets: R2_URL, R2_KEY and R2_SECRET.
const read = (k: string) => (Deno.env.get(k) || '').trim();
const BASE = (() => { try { return new URL(/^https?:/.test(read('R2_URL')) ? read('R2_URL') : `https://${read('R2_URL')}`).origin; } catch { return ''; } })();
const KEY = read('R2_KEY'), SECRET = read('R2_SECRET'), BUCKET = read('R2_BUCKET') || 'green-vault', REGION = read('R2_REGION') || 'auto';
export const bigReady = () => !!(BASE && KEY && SECRET);
export const isBig = (id: unknown): id is string => typeof id === 'string' && /^r-[a-f0-9]{32}$/.test(id); // how these files are told from the older ones

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (n) => n.toString(16).padStart(2, '0')).join('');
const strict = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
async function hmac(key: ArrayBuffer | Uint8Array, s: string) {
  return crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', key as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), enc.encode(s));
}
let today = { day: '', key: new ArrayBuffer(0) };
async function keyFor(day: string) {
  if (today.day !== day) { let k: ArrayBuffer | Uint8Array = enc.encode(`AWS4${SECRET}`); for (const part of [day, REGION, 's3', 'aws4_request']) k = await hmac(k, part); today = { day, key: k as ArrayBuffer }; }
  return today.key;
}
// A signed link (AWS Signature Version 4). Links for watching stay the same for an hour, so browsers can reuse what they have.
export async function link(method: string, path: string, seconds: number, { headers = {}, query = {}, steady = false }: { headers?: Record<string, string>; query?: Record<string, string>; steady?: boolean } = {}) {
  const now = Date.now(), at = steady ? now - (now % 3_600_000) : now, time = new Date(at).toISOString().replace(/[-:]|\.\d+/g, ''), day = time.slice(0, 8);
  const url = new URL(BASE), all: Record<string, string> = { ...headers, host: url.host }, names = Object.keys(all).sort(), scope = `${day}/${REGION}/s3/aws4_request`;
  const q = Object.entries({ ...query, 'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': `${KEY}/${scope}`, 'X-Amz-Date': time, 'X-Amz-Expires': String(seconds + (steady ? 3600 : 0)), 'X-Amz-SignedHeaders': names.join(';') })
    .map(([k, v]) => [strict(k), strict(v)]).sort(([a], [b]) => (a < b ? -1 : 1)).map((p) => p.join('=')).join('&');
  const where = `/${BUCKET}/${path.split('/').map(strict).join('/')}`;
  const asked = [method, where, q, ...names.map((n) => `${n}:${all[n]}`), '', names.join(';'), 'UNSIGNED-PAYLOAD'].join('\n');
  const mark = hex(await hmac(await keyFor(day), ['AWS4-HMAC-SHA256', time, scope, hex(await crypto.subtle.digest('SHA-256', enc.encode(asked)))].join('\n')));
  return `${BASE}${where}?${q}&X-Amz-Signature=${mark}`;
}
export const watch = (path: string, seconds: number) => link('GET', path, seconds, { steady: true });
export const download = (path: string, name: string) => link('GET', path, 300, { query: { 'response-content-disposition': `attachment; filename*=UTF-8''${strict(name)}` } });
export async function sizeOf(path: string) {
  const r = await fetch(await link('HEAD', path, 60), { method: 'HEAD', headers: { 'Accept-Encoding': 'identity' } });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`storage answered ${r.status}`);
  return Number(r.headers.get('content-length'));
}
export async function remove(path: string) {
  const r = await fetch(await link('DELETE', path, 60), { method: 'DELETE' });
  await r.body?.cancel();
  if (!r.ok && r.status !== 404) throw new Error(`storage answered ${r.status}`);
}
