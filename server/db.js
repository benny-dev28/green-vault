import Database from 'better-sqlite3';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';

const MIGRATIONS = [`
CREATE TABLE kv (k TEXT PRIMARY KEY, v TEXT NOT NULL);
CREATE TABLE sessions (hash TEXT PRIMARY KEY, pw TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE projects (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL, deleted_at INTEGER);
CREATE TABLE folders (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  parent_id TEXT REFERENCES folders(id) ON DELETE CASCADE,
  name TEXT NOT NULL, created_at INTEGER NOT NULL, deleted_at INTEGER);
CREATE INDEX folders_parent ON folders(project_id, parent_id);
CREATE TABLE assets (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  folder_id TEXT REFERENCES folders(id) ON DELETE CASCADE,
  name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'review',
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, deleted_at INTEGER);
CREATE INDEX assets_folder ON assets(project_id, folder_id);
CREATE TABLE versions (
  id TEXT PRIMARY KEY, asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  n INTEGER NOT NULL, filename TEXT NOT NULL, size INTEGER NOT NULL, kind TEXT NOT NULL,
  key TEXT NOT NULL, proxy_key TEXT, thumb_key TEXT, extra_size INTEGER NOT NULL DEFAULT 0,
  duration REAL, width INTEGER, height INTEGER, fps REAL,
  proc TEXT NOT NULL DEFAULT 'queued', created_at INTEGER NOT NULL,
  UNIQUE(asset_id, n));
CREATE TABLE uploads (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  folder_id TEXT, asset_id TEXT, filename TEXT NOT NULL, size INTEGER NOT NULL,
  last_modified INTEGER, key TEXT NOT NULL, storage_id TEXT NOT NULL,
  part_size INTEGER NOT NULL, created_at INTEGER NOT NULL, touched_at INTEGER NOT NULL);
CREATE TABLE shares (
  id TEXT PRIMARY KEY, token TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  folder_id TEXT REFERENCES folders(id) ON DELETE CASCADE,
  asset_id TEXT REFERENCES assets(id) ON DELETE CASCADE,
  password_hash TEXT, expires_at INTEGER,
  allow_download INTEGER NOT NULL, allow_comments INTEGER NOT NULL, allow_approve INTEGER NOT NULL,
  views INTEGER NOT NULL DEFAULT 0, last_viewed_at INTEGER, created_at INTEGER NOT NULL);
CREATE TABLE comments (
  id TEXT PRIMARY KEY, version_id TEXT NOT NULL REFERENCES versions(id) ON DELETE CASCADE,
  parent_id TEXT REFERENCES comments(id) ON DELETE CASCADE,
  share_id TEXT, client_id TEXT, author TEXT NOT NULL, is_owner INTEGER NOT NULL,
  internal INTEGER NOT NULL DEFAULT 0, body TEXT NOT NULL, t REAL, drawing TEXT,
  resolved_at INTEGER, created_at INTEGER NOT NULL);
CREATE INDEX comments_version ON comments(version_id, created_at);
CREATE TABLE events (
  id INTEGER PRIMARY KEY, type TEXT NOT NULL,
  project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
  asset_id TEXT REFERENCES assets(id) ON DELETE CASCADE,
  actor TEXT NOT NULL, detail TEXT, created_at INTEGER NOT NULL);
`, `
ALTER TABLE projects ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
ALTER TABLE projects ADD COLUMN look TEXT;
`, `
ALTER TABLE projects ADD COLUMN extra TEXT NOT NULL DEFAULT '{}';
`, `
UPDATE assets SET status = 'none' WHERE status = 'review';
`, `
ALTER TABLE shares ADD COLUMN watermark INTEGER NOT NULL DEFAULT 0;
`, `
UPDATE projects SET extra = json_remove(extra, '$.art') WHERE coalesce(look, '') <> 'art';
`];

export function openDb(dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new Database(path.join(dataDir, 'green-vault.db'));
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  for (let v = db.pragma('user_version', { simple: true }); v < MIGRATIONS.length; v++) {
    db.transaction(() => { db.exec(MIGRATIONS[v]); db.pragma(`user_version = ${v + 1}`); })();
  }
  // Prepared statements are cached so callers can write plain SQL.
  const cache = new Map();
  const st = (sql) => cache.get(sql) || (cache.set(sql, db.prepare(sql)), cache.get(sql));
  const api = {
    raw: db,
    get: (sql, ...a) => st(sql).get(...a),
    all: (sql, ...a) => st(sql).all(...a),
    run: (sql, ...a) => st(sql).run(...a),
    tx: (fn) => db.transaction(fn)(),
    insert(table, row) {
      const k = Object.keys(row);
      st(`INSERT INTO ${table} (${k}) VALUES (${k.map(() => '?')})`).run(...Object.values(row));
      return row;
    },
    kv(k, v) {
      if (v !== undefined) api.run('INSERT INTO kv VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v = excluded.v', k, String(v));
      return api.get('SELECT v FROM kv WHERE k = ?', k)?.v;
    },
  };
  if (!api.kv('secret')) api.kv('secret', crypto.randomBytes(32).toString('hex'));
  return api;
}
