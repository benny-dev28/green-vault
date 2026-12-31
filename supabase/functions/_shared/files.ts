// The big storage: a private Backblaze B2 bucket. Browsers send and fetch files directly, through links signed here that
// allow one thing, for a short time. Needs two secrets, B2_KEY_ID and B2_KEY, from a key that can read and write all buckets
// of an account used only for this. The bucket itself is made here.
import { SITE } from './mail.ts';
const KEY = (Deno.env.get('B2_KEY_ID') || '').trim(), SECRET = (Deno.env.get('B2_KEY') || '').trim();
const API = Deno.env.get('B2_API') || 'https://api.backblazeb2.com';
type Place = { key: string; base: string; bucket: string; region: string };
let place: Place | null = null, trying: Place | null = null;
export const isBig = (id: unknown): id is string => typeof id === 'string' && /^r-[a-f0-9]{32}$/.test(id); // how these files are told from the older ones

const URL_ = Deno.env.get('SUPABASE_URL')!;
const ADMIN = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}').default;
async function remember(found?: Place): Promise<Place | null> {
  const r = await fetch(`${URL_}/rest/v1/rpc/big_place`, { method: 'POST', headers: { apikey: ADMIN, Authorization: `Bearer ${ADMIN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(found ? { spot: found } : {}) });
  if (!r.ok) throw new Error(`big_place answered ${r.status}`);
  return JSON.parse((await r.text()) || 'null');
}
// Only a bucket that passed every step of setUp below is ever used.
export async function bigReady() {
  if (!KEY || !SECRET) return false;
  if (!place) { const p = await remember(); if (p?.key === KEY) place = p; }
  return !!place;
}
export const hasKeys = () => !!(KEY && SECRET);

// Finds or makes the bucket, gives it its rules, then tries it out the way a browser will. Says which step failed, if any.
export async function setUp(): Promise<{ works: boolean; step?: string }> {
  let step = 'key';
  try {
    const hello = await fetch(`${API}/b2api/v4/b2_authorize_account`, { headers: { Authorization: `Basic ${btoa(`${KEY}:${SECRET}`)}` } });
    if (!hello.ok) throw new Error(`answered ${hello.status}`);
    const me = await hello.json(), at = me.apiInfo.storageApi, may: string[] = at.allowed?.capabilities || [];
    const ask = async (name: string, body: Record<string, unknown>) => {
      const r = await fetch(`${at.apiUrl}/b2api/v4/${name}`, { method: 'POST', headers: { Authorization: me.authorizationToken }, body: JSON.stringify({ accountId: me.accountId, ...body }) });
      if (!r.ok) throw new Error(`${name} answered ${r.status} ${(await r.text()).slice(0, 200)}`);
      return r.json();
    };
    step = 'read and write'; if (!['listBuckets', 'readFiles', 'writeFiles', 'deleteFiles', 'writeBuckets'].every((x) => may.includes(x))) throw new Error(`the key may only ${may.join(', ')}`);
    step = 'bucket';
    const rules = {
      bucketType: 'allPrivate',
      corsRules: [{ corsRuleName: 'green-vault-site', allowedOrigins: [new URL(SITE).origin], allowedHeaders: ['*'], allowedOperations: ['s3_get', 's3_head', 's3_put'], exposeHeaders: ['etag'], maxAgeSeconds: 3600 }],
      lifecycleRules: [{ fileNamePrefix: '', daysFromHidingToDeleting: 1, daysFromUploadingToHiding: null }], // what is deleted is really gone a day later
    };
    const mine = (await ask('b2_list_buckets', {})).buckets.find((b: { bucketName: string }) => b.bucketName.startsWith('green-vault'));
    // Bucket names are shared by everyone on Backblaze, so ours ends in something nobody else has.
    const bucket = mine ? (await ask('b2_update_bucket', { bucketId: mine.bucketId, ...rules }), mine.bucketName) : (await ask('b2_create_bucket', { bucketName: `green-vault-${crypto.randomUUID().slice(-12)}`, ...rules })).bucketName;
    const base = new URL(at.s3ApiUrl).origin, found = { key: KEY, base, bucket, region: /^https?:\/\/s3\.([\w-]+)\./.exec(base)?.[1] || 'us-east-1' };
    trying = found;
    const name = `check/${crypto.randomUUID()}`, headers = { 'content-type': 'text/plain', 'cache-control': 'private, max-age=31536000' }, body = 'green vault';
    step = 'sending'; const put = await fetch(await link('PUT', name, 60, { headers: { ...headers, 'content-length': String(body.length) } }), { method: 'PUT', headers, body });
    if (!put.ok) throw new Error(`answered ${put.status} ${(await put.text()).slice(0, 200)}`);
    step = 'size'; if (await sizeOf(name) !== body.length) throw new Error('wrong size');
    step = 'reading'; const got = await fetch(await download(name, 'a (1).txt'));
    if (await got.text() !== body) throw new Error(`answered ${got.status}`);
    step = 'file names'; if (!/a%20%281%29\.txt/.test(got.headers.get('content-disposition') || '')) throw new Error(`said ${got.headers.get('content-disposition')}`);
    step = 'deleting'; await remove(name); if (await sizeOf(name) !== null) throw new Error('still there');
    step = 'parts';
    const upload = await begin(name, 'text/plain'), sent = await fetch(await part(name, upload, 1, body.length), { method: 'PUT', headers: { Origin: new URL(SITE).origin }, body });
    if (!sent.ok) throw new Error(`answered ${sent.status} ${(await sent.text()).slice(0, 200)}`);
    if (!/etag/i.test(sent.headers.get('access-control-expose-headers') || '')) throw new Error(`browsers may only see ${sent.headers.get('access-control-expose-headers')}`);
    await finish(name, upload, [[1, (sent.headers.get('etag') || '').replaceAll('"', '')]]);
    if (await sizeOf(name) !== body.length) throw new Error('wrong size');
    await remove(name); await abandon(name, await begin(name, 'text/plain'));
    step = 'remembering'; await remember(found); place = found;
    return { works: true };
  } catch (e) {
    console.error(`big storage, ${step}:`, (e as Error).message);
    return { works: false, step };
  } finally { trying = null; }
}

const enc = new TextEncoder();
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (n) => n.toString(16).padStart(2, '0')).join('');
const strict = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
async function hmac(key: ArrayBuffer | Uint8Array, s: string) {
  return crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', key as BufferSource, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), enc.encode(s));
}
let today = { day: '', key: new ArrayBuffer(0) };
async function keyFor(day: string, region: string) {
  if (today.day !== day + region) { let k: ArrayBuffer | Uint8Array = enc.encode(`AWS4${SECRET}`); for (const part of [day, region, 's3', 'aws4_request']) k = await hmac(k, part); today = { day: day + region, key: k as ArrayBuffer }; }
  return today.key;
}
// A signed link (AWS Signature Version 4). Links for watching stay the same for an hour, so browsers can reuse what they have.
export async function link(method: string, path: string, seconds: number, { headers = {}, query = {}, steady = false }: { headers?: Record<string, string>; query?: Record<string, string>; steady?: boolean } = {}) {
  if (!trying && !(await bigReady())) throw new Error('the big storage is not set up');
  const { base, bucket, region } = (trying ?? place)!, now = Date.now(), at = steady ? now - (now % 3_600_000) : now, time = new Date(at).toISOString().replace(/[-:]|\.\d+/g, ''), day = time.slice(0, 8);
  const url = new URL(base), all: Record<string, string> = { ...headers, host: url.host }, names = Object.keys(all).sort(), scope = `${day}/${region}/s3/aws4_request`;
  const q = Object.entries({ ...query, 'X-Amz-Algorithm': 'AWS4-HMAC-SHA256', 'X-Amz-Credential': `${KEY}/${scope}`, 'X-Amz-Date': time, 'X-Amz-Expires': String(seconds + (steady ? 3600 : 0)), 'X-Amz-SignedHeaders': names.join(';') })
    .map(([k, v]) => [strict(k), strict(v)]).sort(([a], [b]) => (a < b ? -1 : 1)).map((p) => p.join('=')).join('&');
  const where = `/${bucket}/${path.split('/').map(strict).join('/')}`;
  const asked = [method, where, q, ...names.map((n) => `${n}:${all[n]}`), '', names.join(';'), 'UNSIGNED-PAYLOAD'].join('\n');
  const mark = hex(await hmac(await keyFor(day, region), ['AWS4-HMAC-SHA256', time, scope, hex(await crypto.subtle.digest('SHA-256', enc.encode(asked)))].join('\n')));
  return `${base}${where}?${q}&X-Amz-Signature=${mark}`;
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

// ---- large files travel in parts, several at once
const inside = (xml: string, name: string) => (new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1] ?? '').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
async function talk(method: string, path: string, query: Record<string, string>, headers: Record<string, string> = {}, body?: string) {
  const r = await fetch(await link(method, path, 60, { headers, query }), { method, headers, body }), t = await r.text();
  if (!r.ok || /<Error>/.test(t)) throw new Error(`storage answered ${r.status} ${inside(t, 'Code')}`);
  return t;
}
export async function begin(path: string, type: string) {
  const upload = inside(await talk('POST', path, { uploads: '' }, { 'content-type': type, 'cache-control': 'private, max-age=31536000' }), 'UploadId');
  if (!upload) throw new Error('storage gave no upload');
  return upload;
}
export const part = (path: string, upload: string, n: number, bytes: number) => link('PUT', path, 3600, { headers: { 'content-length': String(bytes) }, query: { partNumber: String(n), uploadId: upload } });
export const finish = (path: string, upload: string, tags: [number, string][]) => talk('POST', path, { uploadId: upload }, {},
  `<CompleteMultipartUpload xmlns="http://s3.amazonaws.com/doc/2006-03-01/">${tags.map(([n, tag]) => `<Part><PartNumber>${n}</PartNumber><ETag>&quot;${tag}&quot;</ETag></Part>`).join('')}</CompleteMultipartUpload>`);
export const abandon = (path: string, upload: string) => talk('DELETE', path, { uploadId: upload }).catch((e) => { if (!/ 404 /.test(`${e.message} `)) throw e; });
