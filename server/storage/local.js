// Files on this machine's disk. Good for trying the app out or running on your own server.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { bad, newId } from '../lib.js';

export function localStorage(root) {
  const file = (key) => path.join(root, 'files', key);
  const dir = (id) => path.join(root, 'incoming', id);
  fs.mkdirSync(path.join(root, 'files'), { recursive: true });
  fs.mkdirSync(path.join(root, 'incoming'), { recursive: true });

  return {
    type: 'local',
    origin: null,
    async createUpload() {
      const id = newId(16);
      await fsp.mkdir(dir(id));
      await fsp.writeFile(path.join(dir(id), 'data'), '');
      return id;
    },
    // Each part is written at its final offset, so finishing a 500 GB upload is just a rename.
    async writePart(id, n, stream, offset, expected) {
      let got = 0;
      const guard = new Transform({
        transform(chunk, _e, cb) { got += chunk.length; cb(got > expected ? bad('Part is larger than expected') : null, chunk); },
      });
      await pipeline(stream, guard, fs.createWriteStream(path.join(dir(id), 'data'), { flags: 'r+', start: offset }));
      if (got !== expected) throw bad('Part arrived incomplete');
      await fsp.writeFile(path.join(dir(id), String(n)), String(got));
    },
    async listParts(_key, id) {
      const names = (await fsp.readdir(dir(id))).filter((f) => /^\d+$/.test(f));
      return Promise.all(names.map(async (f) => ({ n: Number(f), size: Number(await fsp.readFile(path.join(dir(id), f), 'utf8')) })));
    },
    async completeUpload(key, id) {
      await fsp.mkdir(path.dirname(file(key)), { recursive: true });
      await fsp.rename(path.join(dir(id), 'data'), file(key));
      await fsp.rm(dir(id), { recursive: true, force: true });
    },
    async abortUpload(_key, id) { await fsp.rm(dir(id), { recursive: true, force: true }); },
    async putFile(key, src) {
      await fsp.mkdir(path.dirname(file(key)), { recursive: true });
      await fsp.copyFile(src, file(key));
    },
    async remove(keys) { for (const k of keys) await fsp.rm(file(k), { force: true }); },
    input: async (key) => file(key),
    path: file,
  };
}
