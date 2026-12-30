// What a client can reach with a review link. Every request re-checks that the link is still
// valid and that the thing asked for is inside what was shared.
import { Router } from 'express';
import { bad, HttpError, missing, newId, text, hmac, same, cookies, limiter, checkPassword } from '../lib.js';

export function shareRoutes({ db, model, config }) {
  const r = Router();
  const secure = config.appUrl.startsWith('https');
  const tries = limiter(10, 15 * 60_000);
  const posts = limiter(60, 5 * 60_000);
  const grant = (s) => hmac(db.kv('secret'), `${s.id}|${s.password_hash}`);

  r.param('token', (req, _res, next, token) => {
    const s = db.get('SELECT * FROM shares WHERE token = ?', token);
    if (!s || (s.expires_at && s.expires_at < Date.now())) throw missing('This review link has expired or been turned off. Ask the person who sent it for a new one.');
    if (s.asset_id) model.asset(s.asset_id); else if (s.folder_id) model.folder(s.folder_id); else model.project(s.project_id);
    if (JSON.parse(model.project(s.project_id).extra).restricted) throw missing('This review is paused for now. Ask the person who sent it.');
    req.share = s;
    req.client = /^[\w-]{20,40}$/.test(cookies(req).cid || '') ? cookies(req).cid : null;
    next();
  });
  const open = (req) => !req.share.password_hash || same(cookies(req)[`s_${req.share.id}`] || '', grant(req.share));

  r.get('/:token', (req, res) => {
    const s = req.share;
    if (!req.client) res.cookie('cid', newId(18), { httpOnly: true, sameSite: 'lax', secure, maxAge: 400 * 86_400_000, path: '/api/s' });
    if (!open(req)) return res.json({ locked: true });
    db.run('UPDATE shares SET views = views + 1, last_viewed_at = ? WHERE id = ?', Date.now(), s.id);
    res.json({
      title: s.title, from: model.ownerName(), asset_id: s.asset_id, root: s.folder_id,
      allow_download: !!s.allow_download, allow_comments: !!s.allow_comments, allow_approve: !!s.allow_approve, watermark: !!s.watermark, brand: (({ logo, header, accent }) => ({ logo, header, accent }))(JSON.parse(db.kv('brand') || '{}')),
    });
  });
  r.post('/:token/unlock', (req, res) => {
    const s = req.share, k = `${req.ip}|${s.id}`;
    tries.check(k);
    if (s.password_hash && !checkPassword(req.body.password ?? '', s.password_hash)) { tries.fail(k); throw new HttpError(401, 'That password is not right.'); }
    tries.clear(k);
    res.cookie(`s_${s.id}`, grant(s), { httpOnly: true, sameSite: 'lax', secure, maxAge: 30 * 86_400_000, path: '/api/s' }).json({ ok: true });
  });

  r.use('/:token', (req, _res, next) => { if (!open(req)) throw new HttpError(401, 'This link needs a password.'); next(); });

  const inScope = (s, projectId, folderId) => projectId === s.project_id && (!s.folder_id || model.folderChain(folderId).some((f) => f.id === s.folder_id));
  const asset = (req, id) => {
    const a = model.asset(id), s = req.share;
    if (s.asset_id ? a.id !== s.asset_id : !inScope(s, a.project_id, a.folder_id)) throw missing();
    return a;
  };
  // Clients see the newest version only; earlier cuts stay private.
  const version = (req, id) => {
    const v = model.version(id);
    asset(req, v.asset_id);
    if (model.latest(v.asset_id).id !== v.id) throw missing('A newer version of this has been uploaded. Refresh the page to see it.');
    return v;
  };

  r.get('/:token/contents', (req, res) => {
    const s = req.share;
    if (s.asset_id) return res.json({ crumbs: [], folders: [], assets: [model.assetCard(model.asset(s.asset_id), true)] });
    const f = req.query.folder ? model.folder(String(req.query.folder)) : null;
    if (f && !inScope(s, f.project_id, f.id)) throw missing();
    const at = f?.id ?? s.folder_id;
    const chain = model.folderChain(at).reverse();
    const crumbs = chain.slice(s.folder_id ? chain.findIndex((x) => x.id === s.folder_id) + 1 : 0);
    res.json({ crumbs: crumbs.map(({ id, name }) => ({ id, name })), ...model.contents(s.project_id, at, true) });
  });
  r.get('/:token/assets/:id', (req, res) => {
    const a = asset(req, req.params.id), card = model.assetCard(a, true);
    const siblings = req.share.asset_id ? [a.id]
      : db.all('SELECT id FROM assets WHERE project_id = ? AND folder_id IS ? AND deleted_at IS NULL ORDER BY name COLLATE NOCASE', a.project_id, a.folder_id).map((x) => x.id);
    res.json({ ...card, versions: [card.version], siblings });
  });
  r.post('/:token/assets/:id/decision', (req, res) => {
    const a = asset(req, req.params.id), { status } = req.body, name = text(req.body.name, 'Your name', 60);
    if (!req.share.allow_approve) throw new HttpError(403, "This link doesn't allow approvals.");
    if (!['approved', 'changes'].includes(status)) throw bad('Unknown decision.');
    if (a.status !== status) {
      db.run('UPDATE assets SET status = ? WHERE id = ?', status, a.id);
      model.event(status, a.id, name, null);
    }
    res.json({ ok: true });
  });
  r.get('/:token/media/:id', (req, res) => model.play(res, version(req, req.params.id)));
  r.get('/:token/thumb/:id', (req, res) => model.thumb(res, version(req, req.params.id)));
  r.get('/:token/download/:id', (req, res) => {
    const v = version(req, req.params.id);
    if (!req.share.allow_download) throw new HttpError(403, "This link doesn't allow downloads.");
    return model.download(res, v, req.query);
  });
  r.get('/:token/zip', (req, res) => {
    const s = req.share;
    if (!s.allow_download) throw new HttpError(403, "This link doesn't allow downloads.");
    if (s.asset_id) throw missing();
    const f = model.folder(String(req.query.folder || s.folder_id));
    if (!inScope(s, f.project_id, f.id)) throw missing();
    const list = model.gather([f.id], []);
    if (req.query.check) return res.json({ files: list.length });
    return model.sendZip(res, f.name, list);
  });
  r.get('/:token/versions/:id/comments', (req, res) => { res.json({ comments: model.comments(version(req, req.params.id).id, { client: req.client }) }); });
  r.post('/:token/versions/:id/comments', (req, res) => {
    const v = version(req, req.params.id);
    if (!req.share.allow_comments) throw new HttpError(403, "This link doesn't allow comments.");
    if (!req.client) throw bad('Cookies need to be on to leave a comment. Turn them on and refresh.');
    posts.check(req.ip); posts.fail(req.ip);
    model.addComment(v, req.body, { name: text(req.body.name, 'Your name', 60), is_owner: false, client_id: req.client, share_id: req.share.id });
    res.json({ ok: true });
  });
  r.delete('/:token/comments/:id', (req, res) => {
    const c = db.get('SELECT * FROM comments WHERE id = ? AND client_id = ? AND share_id = ?', req.params.id, req.client, req.share.id);
    if (!c) throw missing();
    version(req, c.version_id);
    if (db.get('SELECT 1 FROM comments WHERE parent_id = ?', c.id)) throw bad("This comment has replies, so it can't be deleted.");
    db.run('DELETE FROM comments WHERE id = ?', c.id);
    res.json({ ok: true });
  });
  return r;
}
