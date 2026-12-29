// Rules shared by the owner's side and the client's side.
import { bad, missing, newId, inlineType, disposition, text } from './lib.js';

export const STATUSES = ['review', 'changes', 'approved'];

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
        id: a.id, name: a.name, status: a.status, folder_id: a.folder_id, project_id: a.project_id, updated_at: a.updated_at,
        version: m.versionJson(v),
        comments: v ? db.get(`SELECT count(*) c FROM comments WHERE version_id = ? AND resolved_at IS NULL AND parent_id IS NULL ${forClient ? 'AND internal = 0' : ''}`, v.id).c : 0,
      };
    },
    contents(projectId, folderId, forClient) {
      const folders = db.all('SELECT * FROM folders WHERE project_id = ? AND parent_id IS ? AND deleted_at IS NULL ORDER BY name COLLATE NOCASE', projectId, folderId);
      return {
        folders: folders.map((f) => ({
          id: f.id, name: f.name, parent_id: f.parent_id, updated_at: Math.max(f.created_at, db.get('SELECT max(updated_at) t FROM assets WHERE folder_id = ? AND deleted_at IS NULL', f.id).t ?? 0),
          items: db.get('SELECT (SELECT count(*) FROM assets WHERE folder_id = @id AND deleted_at IS NULL) + (SELECT count(*) FROM folders WHERE parent_id = @id AND deleted_at IS NULL) c', { id: f.id }).c,
        })),
        assets: db.all('SELECT * FROM assets WHERE project_id = ? AND folder_id IS ? AND deleted_at IS NULL ORDER BY name COLLATE NOCASE', projectId, folderId)
          .map((a) => m.assetCard(a, forClient)),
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
    play(res, v) {
      const name = v.proxy_key || v.filename, type = inlineType(name);
      if (!type) throw missing('This file has no preview.');
      return m.send(res, v.proxy_key || v.key, { type });
    },
    thumb(res, v) {
      if (!v.thumb_key) throw missing('No thumbnail');
      return m.send(res, v.thumb_key, { type: 'image/jpeg' });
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
        await storage.remove(vs.flatMap((v) => [v.key, v.proxy_key, v.thumb_key]).filter(Boolean));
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
