// Runs the whole app over HTTP. Uses local disk by default; set S3_BUCKET etc. to run on a bucket.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { loadConfig } from '../server/config.js';
import { createApp } from '../server/app.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'green-vault-'));
let s, server, url;
const ff = (...a) => execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...a]);

function client() {
  const jar = {};
  const c = async (method, p, body, headers = {}) => {
    const r = await fetch(url + p, { method, redirect: 'manual', headers: { 'X-Green-Vault': '1', cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; '), ...(body && { 'Content-Type': 'application/json' }), ...headers }, body: body && JSON.stringify(body) });
    for (const x of r.headers.getSetCookie()) { const [k, v] = x.split(';')[0].split('='); jar[k] = v; }
    const json = r.headers.get('content-type')?.includes('json') ? await r.json() : null;
    return { status: r.status, json, r };
  };
  c.fetch = async (p, headers = {}) => { // follow a storage redirect the way a browser would
    const { r } = await c('GET', p, null, headers);
    return r.status === 302 ? fetch(r.headers.get('location'), { headers }) : r;
  };
  return c;
}
const owner = client(), guest = client();
const sum = (b) => crypto.createHash('sha256').update(b).digest('hex');

async function putParts(up, data, ns) {
  const { json } = await owner('POST', `/api/uploads/${up.id}/urls`, { parts: ns });
  for (const n of ns) {
    const u = json.urls[n], body = data.subarray((n - 1) * up.part_size, n * up.part_size);
    const r = await fetch(u.startsWith('/') ? url + u : u, { method: 'PUT', body, headers: u.startsWith('/') ? { 'X-Green-Vault': '1', cookie: `sid=${sid}` } : {} });
    assert.ok(r.ok, `part ${n}: ${r.status}`);
  }
}
let sid;
async function upload(file, where) {
  const data = fs.readFileSync(file), body = { ...where, filename: path.basename(file), size: data.length, last_modified: 1 };
  const { json: up } = await owner('POST', '/api/uploads', body);
  await putParts(up, data, Array.from({ length: up.parts }, (_, i) => i + 1));
  const done = await owner('POST', `/api/uploads/${up.id}/complete`, {});
  assert.equal(done.status, 200, JSON.stringify(done.json));
  return done.json.asset_id;
}
const settle = async () => { s.worker.kick(); await s.worker.whenIdle(); };

let project, folder, sub, clip, prores;
before(async () => {
  s = await createApp(loadConfig({ adminPassword: 'correct horse battery', dataDir: path.join(dir, 'data'), ownerName: 'Ojo' }), () => {});
  server = s.app.listen(0); await new Promise((r) => server.once('listening', r));
  url = `http://127.0.0.1:${server.address().port}`;
  ff('-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=24:d=3', '-f', 'lavfi', '-i', 'sine=d=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', `${dir}/clip.mp4`);
  ff('-f', 'lavfi', '-i', 'testsrc2=s=2160x3840:r=25:d=1', '-c:v', 'prores_ks', `${dir}/tall.mov`);
  ff('-f', 'lavfi', '-i', 'testsrc2=s=800x600:d=1', '-frames:v', '1', `${dir}/still.tif`);
  fs.writeFileSync(`${dir}/big.bin`, crypto.randomBytes(40 * 1024 * 1024));
  fs.writeFileSync(`${dir}/evil.html`, '<script>alert(1)</script>');
  fs.writeFileSync(`${dir}/fake.mp4`, '#EXTM3U\n#EXTINF:1,\nhttp://127.0.0.1:9/x.ts\n');
});
after(async () => { server.close(); server.closeAllConnections(); await s.close(); fs.rmSync(dir, { recursive: true }); });

test('sign in is required and checked', async () => {
  assert.equal((await owner('GET', '/api/projects')).status, 401);
  assert.equal((await owner('POST', '/api/login', { password: 'nope' })).status, 401);
  const r = await owner('POST', '/api/login', { password: 'correct horse battery' });
  assert.equal(r.status, 200);
  sid = r.r.headers.getSetCookie()[0].split(';')[0].split('=')[1];
  assert.equal((await owner('POST', '/api/projects', { name: 'x' }, { 'X-Green-Vault': '' })).status, 403);
});

test('projects, nested folders and moves', async () => {
  project = (await owner('POST', '/api/projects', { name: 'Harbour film' })).json;
  folder = (await owner('POST', '/api/folders/ensure', { project_id: project.id, parent_id: null, path: ['Cuts'] })).json;
  sub = (await owner('POST', '/api/folders/ensure', { project_id: project.id, parent_id: null, path: ['Cuts', 'Day 1'] })).json;
  // A project can be pinned and given its own cover without touching its name.
  const seen = async () => (await owner('GET', '/api/projects')).json.projects.find((p) => p.id === project.id), before = await seen();
  assert.equal(before.pinned, false); assert.equal(before.look, null);
  await owner('PATCH', `/api/projects/${project.id}`, { pinned: true, look: 'silk' });
  assert.deepEqual([(await seen()).pinned, (await seen()).look, (await seen()).name], [true, 'silk', before.name]);
  // Whole projects are never shared; a locked project closes its links; a copy brings folders and settings, not files.
  assert.equal((await owner('POST', '/api/shares', { project_id: project.id })).status, 400);
  assert.equal((await owner('PATCH', `/api/projects/${project.id}`, { art: 'data:text/html;base64,AAAA' })).status, 400);
  const made = (await owner('POST', `/api/projects/${project.id}/copy`)).json, copied = (await owner('GET', `/api/projects/${made.id}/contents`)).json;
  assert.ok(copied.folders.length > 0);
  assert.equal((await owner('GET', '/api/projects')).json.projects.find((p) => p.id === made.id).files, 0);
  await owner('POST', `/api/trash/project/${made.id}`); await owner('DELETE', `/api/trash/project/${made.id}`);
  await owner('PATCH', `/api/projects/${project.id}`, { muted: false });
  await owner('PATCH', `/api/projects/${project.id}`, { pinned: false, look: '<b>' });
  assert.deepEqual([(await seen()).pinned, (await seen()).look], [false, null]);
  assert.equal((await owner('GET', `/api/projects/${project.id}/contents`)).json.folders[0].items, 1);
  assert.equal((await owner('PATCH', `/api/folders/${folder.id}`, { parent_id: sub.id })).status, 400);
  assert.equal((await owner('POST', '/api/folders', { name: 'no project' })).status, 404);
  assert.equal((await owner('POST', '/api/projects', { name: '   ' })).status, 400);
});

test('an interrupted upload resumes and arrives intact', async () => {
  const data = fs.readFileSync(`${dir}/big.bin`);
  const body = { project_id: project.id, folder_id: null, filename: 'big.bin', size: data.length, last_modified: 5 };
  const a = (await owner('POST', '/api/uploads', body)).json;
  assert.equal(a.parts, 3);
  await putParts(a, data, [2]);
  const early = await owner('POST', `/api/uploads/${a.id}/complete`, {});
  assert.equal(early.status, 409); assert.deepEqual(early.json.missing, [1, 3]);
  const b = (await owner('POST', '/api/uploads', body)).json;
  assert.equal(b.id, a.id); assert.deepEqual(b.done, [2]);
  await putParts(b, data, [3, 1]);
  const id = (await owner('POST', `/api/uploads/${b.id}/complete`, {})).json.asset_id;
  const v = (await owner('GET', `/api/assets/${id}`)).json.version;
  const r = await owner.fetch(`/api/download/${v.id}`);
  assert.match(r.headers.get('content-disposition'), /attachment.*big\.bin/);
  assert.equal(sum(Buffer.from(await r.arrayBuffer())), sum(data));
});

test('media is read, thumbnailed and converted only when needed', async () => {
  clip = await upload(`${dir}/clip.mp4`, { project_id: project.id, folder_id: sub.id });
  prores = await upload(`${dir}/tall.mov`, { project_id: project.id, folder_id: sub.id });
  const still = await upload(`${dir}/still.tif`, { project_id: project.id });
  const evil = await upload(`${dir}/evil.html`, { project_id: project.id });
  const fake = await upload(`${dir}/fake.mp4`, { project_id: project.id });
  await settle();
  const get = async (id) => (await owner('GET', `/api/assets/${id}`)).json.version;
  const c = await get(clip);
  assert.deepEqual([c.proc, c.width, c.height, c.fps, c.thumb, c.proxy], ['done', 1280, 720, 24, true, false]);
  const p = await get(prores);
  assert.deepEqual([p.proc, p.width, p.height, p.proxy, p.playable], ['done', 2160, 3840, true, true]);
  const media = await owner.fetch(`/api/media/${p.id}`);
  fs.writeFileSync(`${dir}/proxy.mp4`, Buffer.from(await media.arrayBuffer()));
  assert.equal(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=codec_name,width,height', '-of', 'csv=p=0', `${dir}/proxy.mp4`]).toString().trim(), 'h264,1080,1920');
  const range = await owner.fetch(`/api/media/${c.id}`, { Range: 'bytes=100-199' });
  assert.equal(range.status, 206); assert.equal((await range.arrayBuffer()).byteLength, 100);
  assert.equal((await owner.fetch(`/api/media/${(await get(still)).id}`)).headers.get('content-type'), 'image/jpeg');
  assert.equal((await owner('GET', `/api/media/${(await get(evil)).id}`)).status, 404, 'html is never shown inline');
  assert.equal((await get(fake)).proc, 'failed', 'a playlist posing as a video is refused');
});

test('a client link reaches only what was shared', async () => {
  const v = (await owner('GET', `/api/assets/${clip}`)).json.version;
  const root = (await owner('GET', `/api/projects/${project.id}/contents`)).json.assets[0];
  const share = (await owner('POST', '/api/shares', { folder_id: folder.id, project_id: project.id, password: 'client-pw', allow_download: false })).json;
  const b = `/api/s/${share.token}`;
  assert.deepEqual((await guest('GET', b)).json, { locked: true });
  assert.equal((await guest('GET', `${b}/contents`)).status, 401);
  assert.equal((await guest('GET', `${b}/media/${v.id}`)).status, 401);
  assert.equal((await guest('POST', `${b}/unlock`, { password: 'wrong' })).status, 401);
  assert.equal((await guest('POST', `${b}/unlock`, { password: 'client-pw' })).status, 200);
  const top = (await guest('GET', `${b}/contents`)).json;
  assert.deepEqual(top.folders.map((f) => f.name), ['Day 1']); assert.deepEqual(top.crumbs, []);
  const inner = (await guest('GET', `${b}/contents?folder=${sub.id}`)).json;
  assert.equal(inner.assets.length, 2); assert.deepEqual(inner.crumbs.map((c) => c.name), ['Day 1']);
  assert.equal((await guest('GET', `${b}/assets/${root.id}`)).status, 404, 'files outside the folder stay hidden');
  assert.equal((await guest('GET', `${b}/thumb/${root.version.id}`)).status, 404);
  assert.equal((await guest('GET', `${b}/download/${v.id}`)).status, 403);
  assert.equal((await guest('GET', '/api/projects')).status, 401);

  await owner('POST', `/api/versions/${v.id}/comments`, { body: 'private note', internal: true, t: 1 });
  const note = (await owner('GET', `/api/versions/${v.id}/comments`)).json.comments[0];
  assert.equal((await guest('POST', `${b}/versions/${v.id}/comments`, { body: 'hi', name: 'Mara', parent_id: note.id })).status, 400);
  assert.equal((await guest('POST', `${b}/versions/${v.id}/comments`, { body: 'Trim this', name: 'Mara', t: 1.5, internal: true, drawing: [[[0.1, 0.2], [5, 'x']]] })).status, 200);
  const seen = (await guest('GET', `${b}/versions/${v.id}/comments`)).json.comments;
  assert.equal(seen.length, 1); assert.equal(seen[0].mine, true); assert.deepEqual(seen[0].drawing, [[[0.1, 0.2], [1, 0]]]);
  const other = client();
  await other('POST', `${b}/unlock`, { password: 'client-pw' }); await other('GET', b);
  assert.equal((await other('DELETE', `${b}/comments/${seen[0].id}`)).status, 404, "one client can't delete another's comment");

  assert.equal((await guest('POST', `${b}/assets/${clip}/decision`, { status: 'approved', name: 'Mara' })).status, 200);
  assert.equal((await owner('GET', `/api/assets/${clip}`)).json.status, 'approved');
  assert.equal((await owner('GET', '/api/me')).json.unseen, 2);
  // Statuses are the owner's own; clients only ever see their verdicts. Folders say what they hold.
  await owner('PATCH', `/api/assets/${clip}`, { status: 'overdue' });
  assert.equal((await owner('GET', `/api/assets/${clip}`)).json.status, 'overdue');
  assert.equal((await guest('GET', `${b}/contents`)).json.assets.find((x) => x.id === clip)?.status ?? 'review', 'review', 'clients never see a private status');
  assert.equal((await owner('PATCH', `/api/assets/${clip}`, { status: 'nonsense' })).status, 400);
  await owner('PATCH', `/api/assets/${clip}`, { status: 'approved' });
  const flat = (await owner('GET', `/api/projects/${project.id}/contents`)).json, deep = (await owner('GET', `/api/projects/${project.id}/contents?deep=1`)).json;
  assert.ok(deep.assets.length >= flat.assets.length && deep.assets.every((x) => x.bytes > 0)); assert.ok(flat.folders.every((f) => Array.isArray(f.peek) && f.peek.length <= 3 && f.bytes >= 0));
  const set = (b) => owner('PATCH', `/api/projects/${project.id}`, b);
  await set({ muted: true }); assert.equal((await owner('GET', '/api/me')).json.unseen, 0, 'a muted project stays quiet'); await set({ muted: false });
  await set({ restricted: true });
  for (const at of ['', '/contents', `/assets/${clip}`]) assert.equal((await guest('GET', b + at)).status, 404, 'a private project closes its links');
  assert.equal((await owner('POST', '/api/shares', { asset_id: clip })).status, 400);
  await set({ restricted: false }); assert.equal((await guest('GET', `${b}/contents`)).status, 200, 'and opens them again');

  await owner('PATCH', `/api/shares/${share.id}`, { password: 'changed' });
  assert.equal((await guest('GET', `${b}/contents`)).status, 401, 'changing the password locks people out');
  await owner('PATCH', `/api/shares/${share.id}`, { password: null, expires_at: Date.now() - 1 });
  assert.equal((await guest('GET', b)).status, 404);
});

test('new versions replace what clients see', async () => {
  const share = (await owner('POST', '/api/shares', { asset_id: clip, project_id: project.id })).json, b = `/api/s/${share.token}`;
  const old = (await owner('GET', `/api/assets/${clip}`)).json.version;
  await upload(`${dir}/clip.mp4`, { project_id: project.id, folder_id: sub.id, asset_id: clip });
  const a = (await owner('GET', `/api/assets/${clip}`)).json;
  assert.equal(a.versions.length, 2); assert.equal(a.status, 'review', 'a new version needs a new look');
  await guest('GET', b);
  assert.equal((await guest('GET', `${b}/media/${old.id}`)).status, 404);
  assert.ok((await guest.fetch(`${b}/media/${a.version.id}`)).ok);
  assert.equal((await guest('GET', `${b}/assets/${prores}`)).status, 404);
  await owner('DELETE', `/api/shares/${share.id}`);
  assert.equal((await guest('GET', b)).status, 404);
  await settle();
});

// Unpacks a ZIP with a different program than the one that made it.
const unzip = async (r) => {
  const f = path.join(dir, `${crypto.randomUUID()}.zip`), to = f.replace('.zip', '');
  fs.writeFileSync(f, Buffer.from(await r.arrayBuffer()));
  execFileSync('python3', ['-I', '-c', 'import sys, zipfile; z = zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; z.extractall(sys.argv[2])', f, to]);
  return fs.readdirSync(to, { recursive: true, withFileTypes: true }).filter((x) => x.isFile()).map((x) => path.relative(to, path.join(x.parentPath, x.name))).sort();
};

test('copies share storage with the original and outlive it', async () => {
  const p = (await owner('POST', '/api/projects', { name: 'Copies' })).json, a = (await owner('POST', '/api/folders', { project_id: p.id, name: 'Raw' })).json, inner = (await owner('POST', '/api/folders', { project_id: p.id, parent_id: a.id, name: 'Day 1' })).json;
  const file = await upload(`${dir}/clip.mp4`, { project_id: p.id, folder_id: inner.id }); await settle();
  const used = async () => (await owner('GET', '/api/me')).json.used, before = await used(), names = async (f) => { const c = (await owner('GET', `/api/projects/${p.id}/contents${f ? `?folder=${f}` : ''}`)).json; return [...c.folders, ...c.assets].map((x) => x.name); };
  const one = (await owner('POST', `/api/copy/asset/${file}`)).json;
  assert.equal(one.name, 'clip copy.mp4'); assert.equal((await owner('POST', `/api/copy/asset/${one.id}`)).json.name, 'clip copy 2.mp4');
  assert.deepEqual(await names(inner.id), ['clip copy 2.mp4', 'clip copy.mp4', 'clip.mp4']);
  assert.equal((await owner('POST', `/api/copy/folder/${a.id}`)).json.name, 'Raw copy');
  const within = (await owner('POST', `/api/copy/folder/${a.id}`, { project_id: p.id, folder_id: inner.id })).json;
  assert.deepEqual(await names(within.id), ['Day 1'], 'a folder copied into itself is copied once');
  const elsewhere = (await owner('POST', `/api/copy/asset/${file}`, { project_id: project.id, folder_id: null })).json;
  assert.equal((await owner('GET', `/api/assets/${elsewhere.id}`)).json.project.id, project.id);
  assert.equal((await owner('POST', `/api/copy/asset/${file}`, { project_id: project.id, folder_id: a.id })).status, 400, 'the folder has to be in that project');
  assert.equal((await guest('POST', `/api/copy/asset/${file}`)).status, 401);
  assert.equal(await used(), before, 'copies take no extra room');

  await owner('POST', `/api/trash/project/${p.id}`); await owner('DELETE', `/api/trash/project/${p.id}`);
  const v = (await owner('GET', `/api/assets/${elsewhere.id}`)).json.version;
  assert.equal(sum(Buffer.from(await (await owner.fetch(`/api/download/${v.id}`)).arrayBuffer())), sum(fs.readFileSync(`${dir}/clip.mp4`)));
  assert.ok((await owner.fetch(`/api/thumb/${v.id}`)).ok);
  const { key } = s.db.get('SELECT key FROM versions WHERE id = ?', v.id);
  await owner('POST', `/api/trash/asset/${elsewhere.id}`); await owner('DELETE', `/api/trash/asset/${elsewhere.id}`);
  if (s.storage.type === 'local') assert.ok(!fs.existsSync(s.storage.path(key)), 'the last copy frees the space');
});

test('folders download as a ZIP, and only what a link allows', async () => {
  const list = await unzip(await owner.fetch(`/api/zip?folders=${folder.id}&name=Raw`));
  assert.ok(list.length >= 2 && list.every((f) => f.startsWith('Day 1/')), list.join());
  assert.ok((await unzip(await owner.fetch(`/api/zip?folders=${folder.id}&assets=${clip}&name=Both`))).includes('clip.mp4'));
  const empty = (await owner('POST', '/api/folders', { project_id: project.id, name: 'Empty' })).json;
  assert.equal((await owner('GET', `/api/zip?folders=${empty.id}&check=1`)).status, 400);
  const share = (await owner('POST', '/api/shares', { folder_id: sub.id, watermark: true })).json, b = `/api/s/${share.token}`;
  assert.equal((await guest('GET', b)).json.watermark, true);
  assert.equal((await guest('GET', `${b}/zip`)).status, 403);
  await owner('PATCH', `/api/shares/${share.id}`, { allow_download: true });
  assert.deepEqual(await unzip(await guest.fetch(`${b}/zip`)), list.map((f) => f.replace('Day 1/', '')));
  for (const f of [folder.id, empty.id]) assert.equal((await guest('GET', `${b}/zip?folder=${f}`)).status, 404, 'nothing outside the shared folder');
  assert.equal((await guest('GET', `/api/zip?folders=${sub.id}`)).status, 401);
  for (const [t, x] of [['folder', empty.id]]) { await owner('POST', `/api/trash/${t}/${x}`); await owner('DELETE', `/api/trash/${t}/${x}`); }
  await owner('DELETE', `/api/shares/${share.id}`);
});

test('the side area knows every folder and what kind of files there are', async () => {
  const p = (await owner('POST', '/api/projects', { name: 'Tree' })).json, mk = async (name, parent_id) => (await owner('POST', '/api/folders', { project_id: p.id, parent_id, name })).json;
  const a = await mk('A'), b = await mk('B', a.id), gone = await mk('Gone', a.id); await mk('Inside', gone.id);
  await upload(`${dir}/clip.mp4`, { project_id: p.id, folder_id: b.id }); await upload(`${dir}/still.tif`, { project_id: p.id, folder_id: gone.id }); await settle();
  await owner('POST', `/api/trash/folder/${gone.id}`);
  const t = (await owner('GET', `/api/projects/${p.id}/tree`)).json;
  assert.deepEqual(t.folders.map((f) => [f.name, f.parent_id, f.files]), [['A', null, 0], ['B', a.id, 1]], 'nothing from inside a trashed folder');
  assert.deepEqual([t.files, t.kinds], [1, { video: 1 }]);
  await owner('POST', `/api/trash/project/${p.id}`); await owner('DELETE', `/api/trash/project/${p.id}`);
});

test('a cover picture is only kept while it is the cover', async () => {
  const p = (await owner('POST', '/api/projects', { name: 'Cover' })).json, art = `data:image/webp;base64,${'A'.repeat(90_000)}`, now = async () => (await owner('GET', '/api/projects')).json.projects.find((x) => x.id === p.id);
  await owner('PATCH', `/api/projects/${p.id}`, { look: 'art', art }); assert.equal((await now()).art, art);
  await owner('PATCH', `/api/projects/${p.id}`, { name: 'Cover 2' }); assert.equal((await now()).art, art, 'renaming keeps it');
  await owner('PATCH', `/api/projects/${p.id}`, { look: 'photos' }); assert.equal((await now()).art, null);
  assert.equal((await owner('PATCH', `/api/projects/${p.id}`, { look: 'art', art: `data:image/webp;base64,${'A'.repeat(140_000)}` })).status, 400);
  await owner('POST', `/api/trash/project/${p.id}`); await owner('DELETE', `/api/trash/project/${p.id}`);
});

test('videos can be downloaded smaller', async () => {
  const p = (await owner('POST', '/api/projects', { name: 'Sizes' })).json, id = await upload(`${dir}/clip.mp4`, { project_id: p.id }); await settle();
  const v = (await owner('GET', `/api/assets/${id}`)).json.version, r = await owner.fetch(`/api/download/${v.id}?short=360&bitrate=600000`);
  assert.equal(r.status, 200); assert.match(r.headers.get('content-disposition'), /clip 360p\.mp4/);
  fs.writeFileSync(`${dir}/small.mp4`, Buffer.from(await r.arrayBuffer()));
  const made = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', `${dir}/small.mp4`]));
  assert.deepEqual(made.streams.map((x) => [x.codec_name, x.width]), [['h264', 640], ['aac', undefined]]); assert.ok(Math.abs(Number(made.format.duration) - 3) < 0.3);
  assert.equal((await owner('GET', `/api/download/${v.id}?short=9999`)).status, 400);
  const share = (await owner('POST', '/api/shares', { asset_id: id })).json; await guest('GET', `/api/s/${share.token}`);
  assert.equal((await guest('GET', `/api/s/${share.token}/download/${v.id}?short=360`)).status, 403, 'only when the link allows downloads');
  await owner('POST', `/api/trash/project/${p.id}`); await owner('DELETE', `/api/trash/project/${p.id}`);
});

test('branding shows on client pages, and usage adds up', async () => {
  const logo = `data:image/webp;base64,${'A'.repeat(400)}`, all = (await owner('GET', '/api/usage')).json;
  assert.equal(all.counts.files, Object.values(all.kinds).reduce((n, x) => n + x.files, 0)); assert.equal(all.projects.reduce((n, x) => n + x.bytes, 0), Object.values(all.kinds).reduce((n, x) => n + x.bytes, 0));
  assert.equal((await owner('PATCH', '/api/brand', { logo, accent: '#8B5CF6', links: { allow_download: true, days: 14, extra: 1 } })).status, 200);
  assert.deepEqual((await owner('GET', '/api/brand')).json, { logo, accent: '#8b5cf6', links: { allow_comments: false, allow_approve: false, allow_download: true, watermark: false, password: false, days: 14 } });
  const share = (await owner('POST', '/api/shares', { folder_id: sub.id })).json;
  assert.deepEqual((await guest('GET', `/api/s/${share.token}`)).json.brand, { logo, accent: '#8b5cf6' }, 'clients get the look, not the settings');
  for (const bad of ['data:image/svg+xml;base64,AAAA', 'https://example.com/a.png', `data:image/png;base64,${'A'.repeat(50_000)}`]) assert.equal((await owner('PATCH', '/api/brand', { logo: bad })).status, 400);
  await owner('PATCH', '/api/brand', { accent: 'red;}' }); assert.equal((await owner('GET', '/api/brand')).json.accent, null);
  assert.equal((await guest('GET', '/api/brand')).status, 401); assert.equal((await guest('PATCH', '/api/brand', { logo: null })).status, 401);
  await owner('PATCH', '/api/brand', { logo: null, links: null }); await owner('DELETE', `/api/shares/${share.id}`);
});

test('every language has every piece of wording', async () => {
  const at = path.join(import.meta.dirname, '../public/js/lang'), books = await Promise.all(fs.readdirSync(at).map(async (f) => [f, (await import(path.join(at, f))).default])), keys = Object.keys(books[0][1]);
  assert.equal(books.length, 9);
  for (const [f, words] of books) { assert.deepEqual(Object.keys(words), keys, f); for (const [k, v] of Object.entries(words)) assert.equal((v.match(/\{[nxt]\}/g) || []).sort().join(), (k.match(/\{[nxt]\}/g) || []).sort().join(), `${f}: ${k}`); }
});

test('search, recent files and settings', async () => {
  const find = async (q) => (await owner('GET', `/api/search?q=${encodeURIComponent(q)}`)).json;
  const a = await find('CLIP');
  assert.deepEqual(a.assets.map((x) => [x.name, x.project]), [['clip.mp4', 'Harbour film']]);
  assert.deepEqual((await find('harb')).projects.map((p) => p.name), ['Harbour film']);
  assert.deepEqual((await find('day')).folders.map((f) => f.id), [sub.id]);
  assert.equal((await find('trim this')).comments[0].author, 'Mara');
  assert.equal((await find('%')).assets.length, 0, 'wildcards are taken literally');
  assert.equal((await owner('GET', '/api/search?q=')).status, 400);
  assert.equal((await owner('GET', '/api/recent')).json.assets[0].name, 'clip.mp4');
  assert.ok((await owner('GET', '/api/activity')).json.events[0].version.id);
  assert.equal((await client()('GET', '/api/search?q=clip')).status, 401);
  assert.equal((await owner('PATCH', '/api/settings', { name: '  ' })).status, 400);
  await owner('PATCH', '/api/settings', { name: 'Benny' });
  assert.equal((await owner('GET', '/api/me')).json.name, 'Benny');
  await owner('POST', `/api/trash/folder/${folder.id}`);
  assert.equal((await find('clip')).assets.length, 0, 'things inside a trashed folder are not found');
  assert.ok((await owner('GET', '/api/recent')).json.assets.every((x) => x.name !== 'clip.mp4'));
  await owner('POST', `/api/trash/folder/${folder.id}/restore`);
});

test('trash hides, restores and finally frees storage', async () => {
  const v = (await owner('GET', `/api/assets/${clip}`)).json.version;
  const share = (await owner('POST', '/api/shares', { asset_id: clip, project_id: project.id })).json;
  await owner('POST', `/api/trash/folder/${folder.id}`);
  assert.equal((await owner('GET', `/api/media/${v.id}`)).status, 404);
  assert.equal((await guest('GET', `/api/s/${share.token}`)).status, 404);
  await owner('POST', `/api/trash/folder/${folder.id}/restore`);
  assert.ok((await owner.fetch(`/api/media/${v.id}`)).ok);
  assert.equal((await owner('DELETE', `/api/trash/folder/${folder.id}`)).status, 404, 'only trashed things can be deleted forever');
  const key = s.db.get('SELECT key FROM versions WHERE id = ?', v.id).key;
  const before = (await owner('GET', '/api/me')).json.used;
  await owner('POST', `/api/trash/folder/${folder.id}`);
  assert.equal((await owner('DELETE', `/api/trash/folder/${folder.id}`)).status, 200);
  assert.ok((await owner('GET', '/api/me')).json.used < before);
  if (s.storage.type === 'local') assert.equal(fs.existsSync(s.storage.path(key)), false);
  else assert.equal((await fetch(await s.storage.url(key, {}))).status, 404);
});

test('housekeeping backs up the database and clears old trash and uploads', async () => {
  const p = (await owner('POST', '/api/projects', { name: 'Old' })).json;
  await owner('POST', '/api/uploads', { project_id: p.id, filename: 'a.bin', size: 10 });
  s.db.run('UPDATE uploads SET touched_at = 0'); s.db.run('UPDATE projects SET deleted_at = 1 WHERE id = ?', p.id);
  const { maintenance } = await import('../server/maintenance.js');
  const logs = [], m = maintenance({ ...s, log: (x) => logs.push(x) }); await m.once(); m.stop();
  assert.deepEqual(logs, []);
  assert.equal(s.db.get('SELECT count(*) c FROM uploads').c, 0);
  assert.equal(s.db.get('SELECT count(*) c FROM projects WHERE id = ?', p.id).c, 0);
  assert.ok(s.db.kv('last_backup'));
});

test('guessing passwords gets blocked', async () => {
  const x = client(); let last;
  for (let i = 0; i < 12; i++) last = await x('POST', '/api/login', { password: 'guess' + i });
  assert.equal(last.status, 429);
});
