// Rules shared by the owner's side and the client's side.
import { Readable } from 'node:stream';
import { createReadStream } from 'node:fs';
import { createDeflateRaw, crc32 } from 'node:zlib';
import { arrange, freeName, safeName, zipper } from '../public/js/zip.js';
import { sendSmaller } from './media.js';
import { bad, missing, newId, inlineType, disposition, text } from './lib.js';

// One status per file. Clients can only set the verdicts, and see nothing of the others.
export const VERDICTS = ['approved', 'changes'];
export const STATUSES = ['none', 'pending', 'progress', 'review', ...VERDICTS, 'done', 'hold', 'overdue'];

export function model({ db, storage, ownerName }) {
  const m = {
    ownerName: () => db.kv('owner_name') || ownerName,
    folderChain(id) { // the folder itself first, then each parent
      const out = [];
      while (id) { const f = db.get('SELECT * FROM folders WHERE id = ?', id); if (!f) break; out.push(f); id = f.parent_id; }
      return out;
    },
    project(id) {
      const p = db.get('SELECT * FROM projects WHERE id = ? AND deleted_at IS NULL', String(id));
      if (!p) throw missing('That project no longer exists.');
      return p;
    },
    folder(id) {
      const chain = m.folderChain(String(id));
      if (!chain.length || chain.some((f) => f.deleted_at)) throw missing('That folder no longer exists.');
      m.project(chain[0].project_id);
      return chain[0];
    },
    asset(id) {
      const a = db.get('SELECT * FROM assets WHERE id = ? AND deleted_at IS NULL', String(id));
      if (!a) throw missing('That file no longer exists.');
      if (a.folder_id) m.folder(a.folder_id); else m.project(a.project_id);
      return a;
    },
    version(id) {
      const v = db.get('SELECT * FROM versions WHERE id = ?', id);
      if (!v) throw missing('That file no longer exists.');
      m.asset(v.asset_id);
      return v;
    },
    versionJson: (v) => v && ({
      id: v.id, n: v.n, filename: v.filename, size: v.size, kind: v.kind, duration: v.duration, width: v.width, height: v.height,
      fps: v.fps, proc: v.proc, thumb: !!v.thumb_key, created_at: v.created_at,
      playable: !!(v.proxy_key || inlineType(v.filename)), proxy: !!v.proxy_key,
    }),
    latest: (assetId) => db.get('SELECT * FROM versions WHERE asset_id = ? ORDER BY n DESC LIMIT 1', assetId),
    assetCard(a, forClient) {
      const v = m.latest(a.id);
      return {
        id: a.id, name: a.name, status: forClient && !VERDICTS.includes(a.status) ? 'review' : a.status, folder_id: a.folder_id, project_id: a.project_id, updated_at: a.updated_at,
        version: m.versionJson(v),
        comments: v ? db.get(`SELECT count(*) c FROM comments WHERE version_id = ? AND resolved_at IS NULL AND parent_id IS NULL ${forClient ? 'AND internal = 0' : ''}`, v.id).c : 0,
      };
    },
    // What shows on a folder: how much is in it, and up to three things to picture it by.
    folderCard(f, forClient) {
      const files = db.all('SELECT * FROM assets WHERE folder_id = ? AND deleted_at IS NULL ORDER BY updated_at DESC', f.id).map((a) => m.versionJson(m.latest(a.id))), subs = db.all('SELECT id FROM folders WHERE parent_id = ? AND deleted_at IS NULL', f.id);
      const whole = db.get(`WITH RECURSIVE t(id) AS (SELECT ? UNION SELECT x.id FROM folders x JOIN t ON x.parent_id = t.id WHERE x.deleted_at IS NULL)
        SELECT max(a.updated_at) t, coalesce(sum(v.size + v.extra_size), 0) b FROM assets a JOIN versions v ON v.asset_id = a.id WHERE a.folder_id IN t AND a.deleted_at IS NULL`, f.id);
      return {
        id: f.id, name: f.name, parent_id: f.parent_id, updated_at: Math.max(f.created_at, whole.t ?? 0), items: files.length + subs.length, ...(!forClient && { bytes: whole.b }),
        peek: [...files.sort((a, b) => b.thumb - a.thumb).map((version) => ({ kind: version.kind, version })), ...subs.map(() => ({ kind: 'folder' }))].slice(0, 3),
      };
    },
    contents(projectId, folderId, forClient, deep) {
      const folders = db.all('SELECT * FROM folders WHERE project_id = ? AND parent_id IS ? AND deleted_at IS NULL ORDER BY name COLLATE NOCASE', projectId, folderId);
      return {
        folders: folders.map((f) => m.folderCard(f, forClient)),
        assets: (deep ? db.all(`WITH RECURSIVE t(id) AS (SELECT id FROM folders WHERE project_id = @p AND parent_id IS @f AND deleted_at IS NULL UNION SELECT x.id FROM folders x JOIN t ON x.parent_id = t.id WHERE x.deleted_at IS NULL)
            SELECT * FROM assets WHERE project_id = @p AND (folder_id IS @f OR folder_id IN t) AND deleted_at IS NULL ORDER BY name COLLATE NOCASE`, { p: projectId, f: folderId })
          : db.all('SELECT * FROM assets WHERE project_id = ? AND folder_id IS ? AND deleted_at IS NULL ORDER BY name COLLATE NOCASE', projectId, folderId))
          .map((a) => ({ ...m.assetCard(a, forClient), ...(!forClient && { bytes: db.get('SELECT coalesce(sum(size + extra_size), 0) b FROM versions WHERE asset_id = ?', a.id).b, where: a.folder_id === folderId ? null : db.get('SELECT name FROM folders WHERE id = ?', a.folder_id).name }) })),
      };
    },
    comments(versionId, { client } = {}) {
      return db.all(`SELECT * FROM comments WHERE version_id = ? ${client !== undefined ? 'AND internal = 0' : ''} ORDER BY created_at`, versionId)
        .map((c) => ({
          id: c.id, parent_id: c.parent_id, author: c.author, is_owner: !!c.is_owner, internal: !!c.internal, body: c.body, t: c.t,
          drawing: c.drawing ? JSON.parse(c.drawing) : null, resolved: !!c.resolved_at, created_at: c.created_at,
          mine: client === undefined ? !!c.is_owner : !c.is_owner && c.client_id === client,
        }));
    },
    addComment(v, body, who) {
      let parent = null;
      if (body.parent_id) {
        parent = db.get('SELECT * FROM comments WHERE id = ? AND version_id = ?', String(body.parent_id), v.id);
        if (!parent || parent.parent_id || (parent.internal && !who.is_owner)) throw bad('That comment is no longer there to reply to.');
      }
      const t = Number.isFinite(body.t) && body.t >= 0 && !parent ? body.t : null;
      const c = db.insert('comments', {
        id: newId(), version_id: v.id, parent_id: parent?.id ?? null, share_id: who.share_id ?? null, client_id: who.client_id ?? null,
        author: who.name, is_owner: who.is_owner ? 1 : 0, internal: who.is_owner && (parent ? parent.internal : body.internal) ? 1 : 0,
        body: text(body.body, 'The comment', 5000), t, drawing: parent ? null : cleanDrawing(body.drawing), resolved_at: null, created_at: Date.now(),
      });
      if (!who.is_owner) m.event('comment', v.asset_id, who.name, c.body.slice(0, 200));
      return c;
    },
    event(type, assetId, actor, detail) {
      const a = db.get('SELECT project_id FROM assets WHERE id = ?', assetId);
      db.insert('events', { type, project_id: a.project_id, asset_id: assetId, actor, detail, created_at: Date.now() });
    },
    // Sends media. With a bucket, that means redirecting to a short-lived signed link.
    async send(res, key, { type, filename, download }) {
      res.set('Cache-Control', 'private, no-store');
      const disp = download ? disposition(filename) : 'inline';
      const ct = download ? 'application/octet-stream' : type;
      if (storage.type === 's3') return res.redirect(302, await storage.url(key, { type: ct, disposition: disp }));
      res.set({ 'Content-Type': ct, 'Content-Disposition': disp });
      await new Promise((ok, no) => res.sendFile(storage.path(key), { cacheControl: false, dotfiles: 'allow' }, (e) => {
        if (!e || e.code === 'ECONNABORTED' || res.headersSent) ok(); else no(e);
      }));
    },
    async download(res, v, { short, bitrate }) { return short ? sendSmaller(res, await storage.input(v.key), v, { short, bitrate }) : m.send(res, v.key, { filename: v.filename, download: true }); },
    play(res, v) {
      const name = v.proxy_key || v.filename, type = inlineType(name);
      if (!type) throw missing('This file has no preview.');
      return m.send(res, v.proxy_key || v.key, { type });
    },
    thumb(res, v) {
      if (!v.thumb_key) throw missing('No thumbnail');
      return m.send(res, v.thumb_key, { type: 'image/jpeg' });
    },
    // What goes into a ZIP. One folder on its own is packed without a folder around it.
    gather(folderIds, assetIds) {
      const out = [], add = (a, path) => { const v = m.latest(a.id); out.push({ path, name: a.name, filename: v.filename, size: v.size, date: v.created_at, key: v.key }); };
      const walk = (id, path) => {
        db.all('SELECT * FROM assets WHERE folder_id = ? AND deleted_at IS NULL ORDER BY name COLLATE NOCASE', id).forEach((a) => add(a, path));
        db.all('SELECT * FROM folders WHERE parent_id = ? AND deleted_at IS NULL ORDER BY name COLLATE NOCASE', id).forEach((f) => walk(f.id, [...path, f.name]));
      };
      const folders = folderIds.map(m.folder);
      folders.forEach((f) => walk(f.id, folders.length + assetIds.length > 1 ? [f.name] : []));
      assetIds.map(m.asset).forEach((a) => add(a, []));
      if (!out.length) throw bad('There are no files in here to download yet.');
      return out;
    },
    // Sends a ZIP while it is being made, so nothing has to be stored first, whatever its size.
    async sendZip(res, name, list) {
      res.set({ 'Content-Type': 'application/zip', 'Content-Disposition': disposition(`${safeName(name)}.zip`), 'Cache-Control': 'private, no-store' });
      const make = async function* () {
        const zip = zipper();
        for (const f of arrange(list)) {
          const at = await storage.input(f.key), src = storage.type === 's3' ? Readable.fromWeb((await fetch(at)).body) : createReadStream(at), packed = createDeflateRaw({ level: 0 });
          let crc = 0, size = 0, sent = 0;
          src.on('data', (b) => { crc = crc32(b, crc); size += b.length; }); src.on('error', (e) => packed.destroy(e));
          yield zip.open({ name: f.to, date: f.date, size: f.size });
          for await (const b of src.pipe(packed)) { sent += b.length; yield b; }
          yield zip.close({ crc, size, sent });
        }
        yield zip.end();
      };
      await new Promise((ok) => { const out = Readable.from(make(), { objectMode: false }); out.on('error', () => { res.destroy(); ok(); }); res.on('close', () => { out.destroy(); ok(); }); out.pipe(res); });
    },
    // Copies share the stored file with the original, so they take no extra room.
    copyAsset(a, project_id, folder_id) {
      const id = newId(), now = Date.now(), name = freeName(a.name, db.all('SELECT name FROM assets WHERE project_id = ? AND folder_id IS ? AND deleted_at IS NULL', project_id, folder_id).map((x) => x.name), true);
      db.insert('assets', { ...a, id, project_id, folder_id, name, status: 'none', created_at: now, updated_at: now });
      for (const v of db.all('SELECT * FROM versions WHERE asset_id = ?', a.id)) {
        const ready = ['done', 'failed'].includes(v.proc);
        db.insert('versions', { ...v, id: newId(), asset_id: id, ...(!ready && { proc: 'queued', thumb_key: null, proxy_key: null, extra_size: 0 }) });
      }
      return { id, name };
    },
    copyFolder(f, project_id, parent_id) {
      const read = (x) => ({ name: x.name, files: db.all('SELECT * FROM assets WHERE folder_id = ? AND deleted_at IS NULL', x.id), folders: db.all('SELECT * FROM folders WHERE parent_id = ? AND deleted_at IS NULL', x.id).map(read) });
      const make = (x, up, name) => {
        const id = newId();
        db.insert('folders', { id, project_id, parent_id: up, name, created_at: Date.now(), deleted_at: null });
        x.files.forEach((a) => m.copyAsset(a, project_id, id)); x.folders.forEach((k) => make(k, id, k.name));
        return { id, name };
      };
      const whole = read(f); // read before anything is made, so a folder can be copied into itself
      return make(whole, parent_id, freeName(f.name, db.all('SELECT name FROM folders WHERE project_id = ? AND parent_id IS ? AND deleted_at IS NULL', project_id, parent_id).map((x) => x.name)));
    },
    // Removes files from storage first, then the records, so nothing is left behind costing money.
    async purge(type, id) {
      const folders = [], assets = [];
      const walk = (fid) => { folders.push(fid); db.all('SELECT id FROM folders WHERE parent_id = ?', fid).forEach((f) => walk(f.id)); };
      if (type === 'folder') walk(id);
      if (type === 'asset') assets.push(id);
      if (type === 'project') assets.push(...db.all('SELECT id FROM assets WHERE project_id = ?', id).map((a) => a.id));
      for (const f of folders) assets.push(...db.all('SELECT id FROM assets WHERE folder_id = ?', f).map((a) => a.id));
      for (const a of assets) {
        const vs = db.all('SELECT * FROM versions WHERE asset_id = ?', a);
        const shared = (k) => db.get('SELECT 1 FROM versions WHERE asset_id <> ? AND (key = ? OR proxy_key = ? OR thumb_key = ?)', a, k, k, k); // a copy still uses it
        await storage.remove([...new Set(vs.flatMap((v) => [v.key, v.proxy_key, v.thumb_key]).filter((k) => k && !shared(k)))]);
        db.run('DELETE FROM assets WHERE id = ?', a);
      }
      const ups = type === 'project' ? db.all('SELECT * FROM uploads WHERE project_id = ?', id)
        : db.all('SELECT * FROM uploads').filter((u) => (type === 'folder' ? folders.includes(u.folder_id) : u.asset_id === id));
      for (const u of ups) { await storage.abortUpload(u.key, u.storage_id); db.run('DELETE FROM uploads WHERE id = ?', u.id); }
      if (type !== 'asset') db.run(`DELETE FROM ${type === 'folder' ? 'folders' : 'projects'} WHERE id = ?`, id);
    },
  };
  return m;
}

function cleanDrawing(d) {
  if (!Array.isArray(d) || !d.length) return null;
  const num = (n) => Math.round(Math.min(1, Math.max(0, Number(n) || 0)) * 1e4) / 1e4;
  const out = d.slice(0, 100).map((s) => (Array.isArray(s) ? s.slice(0, 2000).map((p) => [num(p?.[0]), num(p?.[1])]) : [])).filter((s) => s.length);
  const json = JSON.stringify(out);
  if (json.length > 200_000) throw bad('That drawing is too detailed to save. Try fewer strokes.');
  return out.length ? json : null;
}
