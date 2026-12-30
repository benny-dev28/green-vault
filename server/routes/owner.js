import { Router } from 'express';
import { bad, missing, newId, text, sha, hmac, same, cookies, limiter, hashPassword, kindOf } from '../lib.js';
import { STATUSES } from '../model.js';

const DAY = 86_400_000, MB = 1024 ** 2;

export function ownerRoutes({ db, storage, model, worker, config }) {
  const r = Router();
  const secure = config.appUrl.startsWith('https');
  const tries = limiter(10, 15 * 60_000);
  // Changing ADMIN_PASSWORD changes this value, which signs out every existing session.
  const pwMark = hmac(db.kv('secret'), config.adminPassword);

  r.post('/login', (req, res) => {
    tries.check(req.ip);
    if (!same(req.body.password ?? '', config.adminPassword)) { tries.fail(req.ip); throw Object.assign(bad('That password is not right.'), { status: 401 }); }
    tries.clear(req.ip);
    const token = newId(32);
    db.run('DELETE FROM sessions WHERE expires_at < ?', Date.now());
    db.insert('sessions', { hash: sha(token), pw: pwMark, expires_at: Date.now() + 30 * DAY });
    res.cookie('sid', token, { httpOnly: true, sameSite: 'lax', secure, maxAge: 30 * DAY, path: '/' }).json({ ok: true });
  });

  r.use((req, _res, next) => {
    const sid = cookies(req).sid;
    const s = sid && db.get('SELECT * FROM sessions WHERE hash = ? AND expires_at > ?', sha(sid), Date.now());
    if (!s || s.pw !== pwMark) throw Object.assign(bad('Please sign in.'), { status: 401 });
    next();
  });

  r.post('/logout', (req, res) => {
    db.run('DELETE FROM sessions WHERE hash = ?', sha(cookies(req).sid));
    res.clearCookie('sid', { path: '/' }).json({ ok: true });
  });

  r.get('/me', (_req, res) => {
    const u = db.get('SELECT count(*) files, (SELECT coalesce(sum(b), 0) FROM (SELECT max(size + extra_size) b FROM versions GROUP BY key)) bytes FROM assets'); // copies share one stored file
    const seen = Number(db.kv('activity_seen') || 0);
    res.json({ edit: true, write: true, name: model.ownerName(), storage: storage.type, used: u.bytes, files: u.files, unseen: db.get("SELECT count(*) c FROM events e JOIN projects p ON p.id = e.project_id WHERE e.id > ? AND coalesce(json_extract(p.extra, '$.muted'), 0) = 0", seen).c });
  });

  r.get('/activity', (_req, res) => {
    const seen = Number(db.kv('activity_seen') || 0);
    const events = db.all(`SELECT e.*, a.name asset, p.name project FROM events e JOIN assets a ON a.id = e.asset_id JOIN projects p ON p.id = e.project_id
      WHERE a.deleted_at IS NULL AND p.deleted_at IS NULL ORDER BY e.id DESC LIMIT 60`).map((e) => ({ ...e, unseen: e.id > seen, version: model.versionJson(model.latest(e.asset_id)) }));
    res.json({ events });
  });
  r.post('/activity/seen', (_req, res) => { db.kv('activity_seen', db.get('SELECT coalesce(max(id), 0) m FROM events').m); res.json({ ok: true }); });

  // How client pages look, and what new share links start with.
  const LINKS = ['allow_comments', 'allow_approve', 'allow_download', 'watermark', 'password'], brand = () => JSON.parse(db.kv('brand') || '{}');
  r.get('/brand', (_req, res) => { res.json(brand()); });
  r.patch('/brand', (req, res) => {
    const b = req.body, o = brand(), picture = (v, most) => { if (v && (v.length > most || !/^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(v))) throw bad("That picture can't be used here."); return v || null; };
    if ('logo' in b) o.logo = picture(b.logo, 45_000);
    if ('header' in b) o.header = picture(b.header, 130_000);
    if ('accent' in b) o.accent = /^#[0-9a-f]{6}$/i.test(b.accent) ? b.accent.toLowerCase() : null;
    if ('links' in b) o.links = { ...Object.fromEntries(LINKS.map((k) => [k, !!b.links?.[k]])), days: [7, 14, 30, 90].includes(b.links?.days) ? b.links.days : null };
    db.kv('brand', JSON.stringify(o)); res.json({ ok: true });
  });
  r.get('/usage', (_req, res) => {
    const live = `WITH RECURSIVE t(id) AS (SELECT f.id FROM folders f JOIN projects p ON p.id = f.project_id WHERE f.parent_id IS NULL AND f.deleted_at IS NULL AND p.deleted_at IS NULL UNION SELECT x.id FROM folders x JOIN t ON x.parent_id = t.id WHERE x.deleted_at IS NULL),
      a AS (SELECT a.*, p.name project, (SELECT sum(size + extra_size) FROM versions v WHERE v.asset_id = a.id) bytes, (SELECT kind FROM versions v WHERE v.asset_id = a.id ORDER BY n DESC LIMIT 1) kind, (SELECT duration FROM versions v WHERE v.asset_id = a.id ORDER BY n DESC LIMIT 1) duration
        FROM assets a JOIN projects p ON p.id = a.project_id WHERE a.deleted_at IS NULL AND p.deleted_at IS NULL AND (a.folder_id IS NULL OR a.folder_id IN t))`;
    const all = db.get('SELECT count(*) files, coalesce(sum((SELECT sum(size + extra_size) FROM versions v WHERE v.asset_id = a.id)), 0) bytes FROM assets a'), now = db.get(`${live} SELECT count(*) files, coalesce(sum(bytes), 0) bytes, coalesce(sum(duration), 0) seconds, coalesce(sum(status = 'approved'), 0) approved FROM a`), one = (q) => db.get(q).c;
    res.json({
      kinds: Object.fromEntries(db.all(`${live} SELECT kind, count(*) files, sum(bytes) bytes FROM a GROUP BY kind`).map(({ kind, ...x }) => [kind, x])), projects: db.all(`${live} SELECT project_id id, project name, count(*) files, sum(bytes) bytes FROM a GROUP BY project_id ORDER BY bytes DESC`),
      biggest: db.all(`${live} SELECT id, name, bytes, project FROM a ORDER BY bytes DESC LIMIT 6`), trash: { files: all.files - now.files, bytes: all.bytes - now.bytes },
      counts: { projects: one('SELECT count(*) c FROM projects WHERE deleted_at IS NULL'), folders: one(`${live} SELECT count(*) c FROM t`), files: now.files, seconds: now.seconds, approved: now.approved, comments: one('SELECT count(*) c FROM comments'), links: one('SELECT count(*) c FROM shares'), views: one('SELECT coalesce(sum(views), 0) c FROM shares') },
    });
  });

  r.patch('/settings', (req, res) => { db.kv('owner_name', text(req.body.name, 'Your name', 60)); res.json({ ok: true }); });

  // Finding things. Anything in the trash, or inside something in the trash, is left out.
  const found = (rows, limit, look) => { const out = []; for (const x of rows) { try { out.push(look(x)); } catch { continue; } if (out.length === limit) break; } return out; };
  const withProject = (a) => { const live = model.asset(a.id); return { ...model.assetCard(live), project: model.project(live.project_id).name }; };
  r.get('/recent', (_req, res) => { res.json({ assets: found(db.all('SELECT id FROM assets WHERE deleted_at IS NULL ORDER BY updated_at DESC LIMIT 200'), 10, withProject) }); });
  r.get('/search', (req, res) => {
    const like = `%${text(req.query.q, 'The search', 100).replace(/[\\%_]/g, '\\$&')}%`;
    const by = (table) => db.all(`SELECT * FROM ${table} WHERE deleted_at IS NULL AND name LIKE ? ESCAPE '\\' ORDER BY name COLLATE NOCASE LIMIT 200`, like);
    res.json({
      projects: found(by('projects'), 6, (p) => ({ id: p.id, name: p.name, files: db.get('SELECT count(*) c FROM assets WHERE project_id = ? AND deleted_at IS NULL', p.id).c })),
      folders: found(by('folders'), 6, (f) => ({ id: model.folder(f.id).id, name: f.name, project_id: f.project_id, project: model.project(f.project_id).name })),
      assets: found(by('assets'), 12, withProject),
      comments: found(db.all("SELECT c.*, v.asset_id FROM comments c JOIN versions v ON v.id = c.version_id WHERE c.body LIKE ? ESCAPE '\\' ORDER BY c.created_at DESC LIMIT 200", like), 6, (c) => ({ asset_id: c.asset_id, asset: model.asset(c.asset_id).name, body: c.body.slice(0, 140), author: c.author })),
    });
  });

  // Projects. Settings that are never searched on live together in one column.
  const extra = (p) => JSON.parse(p.extra);
  const projectInfo = (p) => { return { id: p.id, name: p.name, restricted: !!extra(p).restricted }; };
  const projectExtra = (b) => {
    const o = {};
    for (const k of ['muted', 'inactive', 'restricted']) if (b[k] !== undefined) o[k] = !!b[k];
    if (b.art !== undefined) { if (b.art && (b.art.length > 130_000 || !/^data:image\/(webp|jpeg);base64,[A-Za-z0-9+/=]+$/.test(b.art))) throw bad("That picture can't be used as a cover."); o.art = b.art || null; }
    if (b.look !== undefined && b.look !== 'art') o.art = null; // a picture that is no longer the cover isn't kept
    return o;
  };
  r.get('/projects', (_req, res) => {
    res.json({ projects: db.all('SELECT * FROM projects WHERE deleted_at IS NULL ORDER BY created_at DESC').map((p) => ({
      ...projectInfo(p), created_at: p.created_at, pinned: !!p.pinned, muted: !!extra(p).muted, inactive: !!extra(p).inactive, look: p.look, art: extra(p).art ?? null,
      updated_at: Math.max(p.created_at, db.get('SELECT max(updated_at) t FROM assets WHERE project_id = ? AND deleted_at IS NULL', p.id).t ?? 0),
      live: db.get('SELECT count(*) c FROM shares WHERE project_id = ? AND (expires_at IS NULL OR expires_at > ?)', p.id, Date.now()).c,
      ...db.get('SELECT count(DISTINCT a.id) files, coalesce(sum(v.size + v.extra_size), 0) bytes FROM assets a JOIN versions v ON v.asset_id = a.id WHERE a.project_id = ? AND a.deleted_at IS NULL', p.id),
      cover: db.get('SELECT v.id FROM versions v JOIN assets a ON a.id = v.asset_id WHERE a.project_id = ? AND a.deleted_at IS NULL AND v.thumb_key IS NOT NULL ORDER BY v.created_at DESC LIMIT 1', p.id)?.id ?? null,
    })) });
  });
  r.post('/projects', (req, res) => {
    res.json(db.insert('projects', { id: newId(), name: text(req.body.name, 'The project name'), created_at: Date.now(), deleted_at: null }));
  });
  r.patch('/projects/:id', (req, res) => {
    const p = model.project(req.params.id);
    if (req.body.name !== undefined) db.run('UPDATE projects SET name = ? WHERE id = ?', text(req.body.name, 'The project name'), p.id);
    if (req.body.pinned !== undefined) db.run('UPDATE projects SET pinned = ? WHERE id = ?', req.body.pinned ? 1 : 0, p.id);
    if (req.body.look !== undefined) db.run('UPDATE projects SET look = ? WHERE id = ?', /^(picture|art|glass|photos|play|silk)$/.test(req.body.look) ? req.body.look : null, p.id);
    db.run('UPDATE projects SET extra = ? WHERE id = ?', JSON.stringify({ ...extra(p), ...projectExtra(req.body) }), p.id);
    res.json({ ok: true });
  });
  // A copy starts with the same folders and settings, and no files.
  r.post('/projects/:id/copy', (req, res) => {
    const p = model.project(req.params.id), id = newId(), name = `${p.name} copy`.slice(0, 200);
    db.tx(() => {
      db.insert('projects', { id, name, created_at: Date.now(), deleted_at: null, look: p.look, extra: JSON.stringify({ ...extra(p), inactive: false }) });
      const copy = (from, to) => { for (const f of db.all('SELECT * FROM folders WHERE project_id = ? AND parent_id IS ? AND deleted_at IS NULL', p.id, from)) { const made = newId(); db.insert('folders', { ...f, id: made, project_id: id, parent_id: to, created_at: Date.now() }); copy(f.id, made); } };
      copy(null, null);
    });
    res.json({ id, name });
  });
  r.get('/projects/:id/contents', (req, res) => {
    const p = model.project(req.params.id);
    const f = req.query.folder ? model.folder(String(req.query.folder)) : null;
    if (f && f.project_id !== p.id) throw missing();
    res.json({ project: projectInfo(p), crumbs: f ? model.folderChain(f.id).reverse().map(({ id, name }) => ({ id, name })) : [], ...model.contents(p.id, f?.id ?? null, false, !!req.query.deep) });
  });
  r.get('/projects/:id/tree', (req, res) => {
    model.project(req.params.id);
    const live = `WITH RECURSIVE t(id) AS (SELECT id FROM folders WHERE project_id = @p AND parent_id IS NULL AND deleted_at IS NULL UNION SELECT x.id FROM folders x JOIN t ON x.parent_id = t.id WHERE x.deleted_at IS NULL)`;
    const kinds = Object.fromEntries(db.all(`${live} SELECT kind, count(*) c FROM (SELECT (SELECT kind FROM versions v WHERE v.asset_id = a.id ORDER BY n DESC LIMIT 1) kind FROM assets a WHERE a.project_id = @p AND a.deleted_at IS NULL AND (a.folder_id IS NULL OR a.folder_id IN t)) GROUP BY kind`, { p: req.params.id }).map((x) => [x.kind, x.c]));
    res.json({ folders: db.all(`${live} SELECT id, parent_id, name, (SELECT count(*) FROM assets a WHERE a.folder_id = f.id AND a.deleted_at IS NULL) files FROM folders f WHERE id IN t ORDER BY name COLLATE NOCASE`, { p: req.params.id }), files: Object.values(kinds).reduce((a, b) => a + b, 0), kinds });
  });

  // Folders
  const place = (projectId, folderId) => {
    model.project(projectId);
    if (!folderId) return null;
    const f = model.folder(folderId);
    if (f.project_id !== projectId) throw bad('That folder belongs to another project.');
    return f.id;
  };
  const addFolder = (project_id, parent_id, name) => db.insert('folders', { id: newId(), project_id, parent_id, name: text(name, 'The folder name'), created_at: Date.now(), deleted_at: null });
  r.post('/folders', (req, res) => {
    const { project_id, parent_id, name } = req.body;
    res.json(addFolder(project_id, place(project_id, parent_id), name));
  });
  // Used when a whole folder is dropped in: finds or creates each level of the path.
  r.post('/folders/ensure', (req, res) => {
    const { project_id, parent_id, path } = req.body;
    let at = place(project_id, parent_id);
    if (!Array.isArray(path) || path.length > 30) throw bad('That folder path is not valid.');
    db.tx(() => {
      for (const name of path) {
        at = (db.get('SELECT id FROM folders WHERE project_id = ? AND parent_id IS ? AND name = ? AND deleted_at IS NULL', project_id, at, String(name).trim()) || addFolder(project_id, at, name)).id;
      }
    });
    res.json({ id: at });
  });
  r.patch('/folders/:id', (req, res) => {
    const f = model.folder(req.params.id);
    if ('name' in req.body) db.run('UPDATE folders SET name = ? WHERE id = ?', text(req.body.name, 'The folder name'), f.id);
    if ('parent_id' in req.body) {
      const to = place(f.project_id, req.body.parent_id);
      if (model.folderChain(to).some((x) => x.id === f.id)) throw bad("A folder can't be moved inside itself.");
      db.run('UPDATE folders SET parent_id = ? WHERE id = ?', to, f.id);
    }
    res.json({ ok: true });
  });

  // Copies go next to the original, or to the project and folder that are given.
  r.post('/copy/:type/:id', (req, res) => {
    const { type, id } = req.params, b = req.body, isFolder = type === 'folder', x = isFolder ? model.folder(id) : model.asset(id);
    const to = b.project_id ?? x.project_id, at = place(to, 'folder_id' in b ? b.folder_id : isFolder ? x.parent_id : x.folder_id);
    const made = db.tx(() => (isFolder ? model.copyFolder(x, to, at) : model.copyAsset(x, to, at)));
    worker.kick();
    res.json(made);
  });
  // With check=1 it only says whether there is anything to pack.
  r.get('/zip', (req, res) => {
    const ids = (k) => String(req.query[k] || '').split(',').filter(Boolean), list = model.gather(ids('folders'), ids('assets'));
    if (req.query.check) return res.json({ files: list.length });
    return model.sendZip(res, String(req.query.name || 'Green Vault'), list);
  });

  // Files
  r.get('/assets/:id', (req, res) => {
    const a = model.asset(req.params.id);
    res.json({
      ...model.assetCard(a), project: projectInfo(model.project(a.project_id)),
      crumbs: model.folderChain(a.folder_id).reverse().map(({ id, name }) => ({ id, name })),
      versions: db.all('SELECT * FROM versions WHERE asset_id = ? ORDER BY n DESC', a.id).map(model.versionJson),
      siblings: db.all('SELECT id FROM assets WHERE project_id = ? AND folder_id IS ? AND deleted_at IS NULL ORDER BY name COLLATE NOCASE', a.project_id, a.folder_id).map((x) => x.id),
    });
  });
  r.patch('/assets/:id', (req, res) => {
    const a = model.asset(req.params.id), b = req.body;
    if ('name' in b) db.run('UPDATE assets SET name = ? WHERE id = ?', text(b.name, 'The file name'), a.id);
    if ('status' in b) {
      if (!STATUSES.includes(b.status)) throw bad('Unknown status.');
      db.run('UPDATE assets SET status = ? WHERE id = ?', b.status, a.id);
    }
    if ('folder_id' in b) db.run('UPDATE assets SET folder_id = ? WHERE id = ?', place(a.project_id, b.folder_id), a.id);
    res.json({ ok: true });
  });
  r.get('/media/:id', (req, res) => model.play(res, model.version(req.params.id)));
  r.get('/thumb/:id', (req, res) => model.thumb(res, model.version(req.params.id)));
  r.get('/download/:id', (req, res) => { const v = model.version(req.params.id); return model.download(res, v, req.query); });

  // Comments
  r.get('/versions/:id/comments', (req, res) => { res.json({ comments: model.comments(model.version(req.params.id).id) }); });
  r.post('/versions/:id/comments', (req, res) => {
    model.addComment(model.version(req.params.id), req.body, { name: model.ownerName(), is_owner: true });
    res.json({ ok: true });
  });
  const comment = (id) => { const c = db.get('SELECT * FROM comments WHERE id = ?', id); if (!c) throw missing('That comment was already deleted.'); return c; };
  r.patch('/comments/:id', (req, res) => {
    db.run('UPDATE comments SET resolved_at = ? WHERE id = ?', req.body.resolved ? Date.now() : null, comment(req.params.id).id);
    res.json({ ok: true });
  });
  r.delete('/comments/:id', (req, res) => { db.run('DELETE FROM comments WHERE id = ?', comment(req.params.id).id); res.json({ ok: true }); });

  // Uploads: the browser asks for a place, sends the file in parts, then says it is finished.
  const upload = (id) => { const u = db.get('SELECT * FROM uploads WHERE id = ?', id); if (!u) throw missing('That upload has expired. Add the file again.'); return u; };
  const partCount = (u) => Math.ceil(u.size / u.part_size);
  const partLen = (u, n) => (n === partCount(u) ? u.size - (n - 1) * u.part_size : u.part_size);
  r.post('/uploads', async (req, res) => {
    const { project_id, size, last_modified } = req.body;
    const filename = text(req.body.filename, 'The file name', 255);
    if (!Number.isSafeInteger(size) || size <= 0) throw bad(`${filename} is empty.`);
    if (size > 5e12) throw bad(`${filename} is over the 5 TB limit for one file.`);
    const folder_id = place(project_id, req.body.folder_id);
    const asset_id = req.body.asset_id ? model.asset(req.body.asset_id).id : null;
    const modified = Number.isSafeInteger(last_modified) ? last_modified : null;
    let u = db.get(`SELECT * FROM uploads WHERE project_id = ? AND folder_id IS ? AND asset_id IS ? AND filename = ? AND size = ? AND last_modified IS ?`,
      project_id, folder_id, asset_id, filename, size, modified);
    let done = [];
    if (u) {
      try { done = await storage.listParts(u.key, u.storage_id); } catch { db.run('DELETE FROM uploads WHERE id = ?', u.id); u = null; }
    }
    if (!u) {
      const id = newId(16), key = `originals/${id}`;
      u = db.insert('uploads', {
        id, project_id, folder_id, asset_id, filename, size, last_modified: modified, key, storage_id: await storage.createUpload(key),
        part_size: Math.max(16, Math.ceil(size / 9000 / MB)) * MB, created_at: Date.now(), touched_at: Date.now(),
      });
    }
    res.json({ id: u.id, part_size: u.part_size, parts: partCount(u), done: done.filter((p) => p.size === partLen(u, p.n)).map((p) => p.n) });
  });
  r.post('/uploads/:id/urls', async (req, res) => {
    const u = upload(req.params.id), ns = req.body.parts;
    if (!Array.isArray(ns) || ns.length > 50 || ns.some((n) => !Number.isInteger(n) || n < 1 || n > partCount(u))) throw bad('Unknown part.');
    db.run('UPDATE uploads SET touched_at = ? WHERE id = ?', Date.now(), u.id);
    const urls = {};
    for (const n of ns) urls[n] = storage.type === 's3' ? await storage.partUrl(u.key, u.storage_id, n) : `/api/uploads/${u.id}/parts/${n}`;
    res.json({ urls });
  });
  r.put('/uploads/:id/parts/:n', async (req, res) => {
    const u = upload(req.params.id), n = Number(req.params.n);
    if (storage.type !== 'local' || !Number.isInteger(n) || n < 1 || n > partCount(u)) throw bad('Unknown part.');
    await storage.writePart(u.storage_id, n, req, (n - 1) * u.part_size, partLen(u, n));
    db.run('UPDATE uploads SET touched_at = ? WHERE id = ?', Date.now(), u.id);
    res.json({ ok: true });
  });
  const finishing = new Set();
  r.post('/uploads/:id/complete', async (req, res) => {
    const u = upload(req.params.id);
    if (finishing.has(u.id)) throw bad('This upload is already being finished.');
    finishing.add(u.id);
    try {
      const have = new Map((await storage.listParts(u.key, u.storage_id)).map((p) => [p.n, p.size]));
      const need = [];
      for (let n = 1; n <= partCount(u); n++) if (have.get(n) !== partLen(u, n)) need.push(n);
      if (need.length) return res.status(409).json({ error: 'Some parts are missing.', missing: need.slice(0, 1000) });
      if (u.asset_id) model.asset(u.asset_id); else place(u.project_id, u.folder_id);
      await storage.completeUpload(u.key, u.storage_id);
      const now = Date.now();
      const assetId = db.tx(() => {
        let id = u.asset_id;
        if (id) db.run("UPDATE assets SET status = CASE WHEN status IN ('approved', 'changes') THEN 'review' ELSE status END, updated_at = ? WHERE id = ?", now, id);
        else {
          id = newId();
          db.insert('assets', { id, project_id: u.project_id, folder_id: u.folder_id, name: u.filename, status: 'none', created_at: now, updated_at: now, deleted_at: null });
        }
        db.insert('versions', { id: newId(), asset_id: id, n: (model.latest(id)?.n ?? 0) + 1, filename: u.filename, size: u.size, kind: kindOf(u.filename), key: u.key, created_at: now });
        db.run('DELETE FROM uploads WHERE id = ?', u.id);
        return id;
      });
      worker.kick();
      res.json({ asset_id: assetId });
    } finally { finishing.delete(u.id); }
  });
  r.delete('/uploads/:id', async (req, res) => {
    const u = upload(req.params.id);
    await storage.abortUpload(u.key, u.storage_id);
    db.run('DELETE FROM uploads WHERE id = ?', u.id);
    res.json({ ok: true });
  });

  // Share links
  const shareJson = (s) => ({
    id: s.id, token: s.token, title: s.title, url: `${config.appUrl}/s/${s.token}`, project_id: s.project_id, folder_id: s.folder_id, asset_id: s.asset_id,
    has_password: !!s.password_hash, expires_at: s.expires_at, allow_download: !!s.allow_download, allow_comments: !!s.allow_comments, allow_approve: !!s.allow_approve, watermark: !!s.watermark,
    views: s.views, last_viewed_at: s.last_viewed_at, created_at: s.created_at,
  });
  const shareFields = (b) => {
    const o = {};
    if ('title' in b) o.title = text(b.title, 'The link title');
    if ('password' in b) o.password_hash = b.password ? hashPassword(text(b.password, 'The password')) : null;
    if ('expires_at' in b) {
      if (b.expires_at !== null && !Number.isSafeInteger(b.expires_at)) throw bad('That date is not valid.');
      o.expires_at = b.expires_at;
    }
    for (const k of ['allow_download', 'allow_comments', 'allow_approve', 'watermark']) if (k in b) o[k] = b[k] ? 1 : 0;
    return o;
  };
  r.get('/shares', (_req, res) => {
    res.json({ shares: db.all('SELECT s.*, p.name project, p.extra FROM shares s JOIN projects p ON p.id = s.project_id WHERE p.deleted_at IS NULL ORDER BY s.created_at DESC').map((s) => ({ ...shareJson(s), project: s.project, paused: !!JSON.parse(s.extra).restricted })) });
  });
  r.post('/shares', (req, res) => {
    const b = req.body;
    const a = b.asset_id ? model.asset(b.asset_id) : null, f = !a && b.folder_id ? model.folder(b.folder_id) : null;
    const project = model.project(a?.project_id ?? f?.project_id ?? b.project_id);
    if (!a && !f) throw bad("A whole project can't be shared. Share a folder or a file inside it.");
    if (extra(project).restricted) throw bad('This project is locked. Unlock it in Project settings to share from it.');
    res.json(shareJson(db.insert('shares', {
      id: newId(), token: newId(18), title: (a ?? f).name, project_id: project.id, folder_id: f?.id ?? null, asset_id: a?.id ?? null,
      password_hash: null, expires_at: null, allow_download: 0, allow_comments: 1, allow_approve: 1, views: 0, last_viewed_at: null, created_at: Date.now(), ...shareFields(b),
    })));
  });
  r.patch('/shares/:id', (req, res) => {
    if (!db.get('SELECT 1 FROM shares WHERE id = ?', req.params.id)) throw missing('That link was already deleted.');
    const o = shareFields(req.body), k = Object.keys(o);
    if (k.length) db.run(`UPDATE shares SET ${k.map((c) => `${c} = ?`)} WHERE id = ?`, ...Object.values(o), req.params.id);
    res.json(shareJson(db.get('SELECT * FROM shares WHERE id = ?', req.params.id)));
  });
  r.delete('/shares/:id', (req, res) => { db.run('DELETE FROM shares WHERE id = ?', req.params.id); res.json({ ok: true }); });

  // Trash
  const TABLE = { project: 'projects', folder: 'folders', asset: 'assets' };
  const table = (t) => { if (!Object.hasOwn(TABLE, t)) throw missing(); return TABLE[t]; };
  r.post('/trash/:type/:id', (req, res) => {
    db.run(`UPDATE ${table(req.params.type)} SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL`, Date.now(), req.params.id);
    res.json({ ok: true });
  });
  r.post('/trash/:type/:id/restore', (req, res) => {
    const { type, id } = req.params;
    const row = db.get(`SELECT * FROM ${table(type)} WHERE id = ?`, id);
    if (!row) throw missing('That was already deleted forever.');
    if (type !== 'project') {
      const up = type === 'asset' ? row.folder_id : row.parent_id;
      const p = db.get('SELECT * FROM projects WHERE id = ?', row.project_id);
      const blocked = p.deleted_at ? p : model.folderChain(up).find((f) => f.deleted_at);
      if (blocked) throw bad(`Restore “${blocked.name}” first. This was inside it.`);
    }
    db.run(`UPDATE ${table(type)} SET deleted_at = NULL WHERE id = ?`, id);
    res.json({ ok: true });
  });
  r.delete('/trash/:type/:id', async (req, res) => {
    const { type, id } = req.params;
    if (!db.get(`SELECT 1 FROM ${table(type)} WHERE id = ? AND deleted_at IS NOT NULL`, id)) throw missing('That is not in the trash.');
    await model.purge(type, id);
    res.json({ ok: true });
  });
  r.get('/trash', (_req, res) => {
    const q = (type, t, cols) => db.all(`SELECT '${type}' type, id, name, deleted_at, ${cols} FROM ${t} x WHERE deleted_at IS NOT NULL`);
    const inP = '(SELECT name FROM projects p WHERE p.id = x.project_id) project';
    res.json({ days: config.trashDays, items: [
      ...q('project', 'projects', 'NULL project'), ...q('folder', 'folders', inP),
      ...q('asset', 'assets', `${inP}, (SELECT sum(size + extra_size) FROM versions v WHERE v.asset_id = x.id) bytes`),
    ].sort((a, b) => b.deleted_at - a.deleted_at) });
  });

  return r;
}
