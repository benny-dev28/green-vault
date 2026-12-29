// Hourly housekeeping: abandoned uploads, old trash, and a daily copy of the database.
import path from 'node:path';
import fs from 'node:fs/promises';

const DAY = 86_400_000;

export function maintenance({ db, storage, model, config, log }) {
  async function tidy() {
    for (const u of db.all('SELECT * FROM uploads WHERE touched_at < ?', Date.now() - 7 * DAY)) {
      await storage.abortUpload(u.key, u.storage_id);
      db.run('DELETE FROM uploads WHERE id = ?', u.id);
    }
    if (config.trashDays > 0) {
      const cut = Date.now() - config.trashDays * DAY;
      for (const [type, table] of [['project', 'projects'], ['folder', 'folders'], ['asset', 'assets']]) {
        for (const x of db.all(`SELECT id FROM ${table} WHERE deleted_at < ?`, cut)) await model.purge(type, x.id);
      }
    }
  }
  // Comments, folders and links live in the database, so keep copies of it in the bucket too.
  async function backup() {
    const day = new Date().toISOString().slice(0, 10);
    if (db.kv('last_backup') === day) return;
    const file = path.join(config.dataDir, `backup-${day}.db`);
    await fs.rm(file, { force: true });
    db.raw.prepare('VACUUM INTO ?').run(file);
    try {
      if (storage.type === 's3') {
        await storage.putFile(`backups/green-vault-${day}.db`, file, 'application/octet-stream');
        const old = (await storage.list('backups/')).slice(0, -14);
        await storage.remove(old);
      } else {
        await fs.mkdir(path.join(config.dataDir, 'backups'), { recursive: true });
        await fs.copyFile(file, path.join(config.dataDir, 'backups', `green-vault-${day}.db`));
        const all = (await fs.readdir(path.join(config.dataDir, 'backups'))).sort();
        for (const f of all.slice(0, -14)) await fs.rm(path.join(config.dataDir, 'backups', f));
      }
      db.kv('last_backup', day);
    } finally { await fs.rm(file, { force: true }); }
  }
  let running = Promise.resolve();
  const once = async () => {
    for (const job of [tidy, backup]) await job().catch((e) => log(`Housekeeping (${job.name}) failed: ${e.message}`));
  };
  const timer = setInterval(() => { running = once(); }, 3_600_000);
  timer.unref();
  return { stop: () => clearInterval(timer), once, get running() { return running; } };
}
