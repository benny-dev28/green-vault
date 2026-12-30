// Writes ZIP files. The browser uses it for folders on the website, and the server for its own.
// Videos don't get smaller by compressing, so files are stored as they are.
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1; return n >>> 0; });
export function crc32(bytes, crc = 0) {
  crc = ~crc;
  for (let i = 0; i < bytes.length; i++) crc = TABLE[(crc ^ bytes[i]) & 255] ^ (crc >>> 8);
  return ~crc >>> 0;
}
const FULL = 0xffffffff, BIG = 0xf0000000; // sizes from here on need the larger number format
const pack = (...fields) => {
  const b = new Uint8Array(fields.reduce((n, [size]) => n + size, 0)), d = new DataView(b.buffer);
  let at = 0;
  for (const [size, v] of fields) { if (size === 8) d.setBigUint64(at, BigInt(v), true); else if (size === 4) d.setUint32(at, v, true); else d.setUint16(at, v, true); at += size; }
  return b;
};
const join = (...parts) => { const b = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { b.set(p, at); at += p.length; } return b; };
const stamp = (t) => { const d = new Date(t), y = Math.min(127, Math.max(0, d.getFullYear() - 1980)); return [(d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), (y << 9) | ((d.getMonth() + 1) << 5) | d.getDate()]; };

// open() gives what goes before a file, close() what goes after it, and end() what finishes the ZIP.
// When the checksum isn't known beforehand, leave out `crc`, send the file as raw deflate, and give close() what was sent.
export function zipper() {
  const files = []; let at = 0, now;
  const put = (b) => { at += b.length; return b; };
  return {
    open({ name, date, size, crc }) {
      const n = new TextEncoder().encode(name), later = crc === undefined, big = size >= BIG, [time, day] = stamp(date);
      now = { n, later, big, time, day, size, sent: size, crc, at };
      files.push(now);
      const len = big ? FULL : later ? 0 : size;
      return put(join(pack([4, 0x04034b50], [2, big ? 45 : 20], [2, later ? 0x808 : 0x800], [2, later ? 8 : 0], [2, time], [2, day], [4, later ? 0 : crc], [4, len], [4, len], [2, n.length], [2, big ? 20 : 0]), n, big ? pack([2, 1], [2, 16], [8, later ? 0 : size], [8, later ? 0 : size]) : new Uint8Array()));
    },
    close({ crc, size, sent } = {}) {
      at += sent ?? now.size;
      if (!now.later) return new Uint8Array();
      Object.assign(now, { crc, size, sent });
      const w = now.big ? 8 : 4;
      return put(pack([4, 0x08074b50], [4, crc], [w, sent], [w, size]));
    },
    end() {
      const start = at;
      const list = files.map((f) => {
        const far = f.at >= BIG, wide = f.big || far, extra = wide ? pack([2, 1], [2, 24], [8, f.size], [8, f.sent], [8, f.at]) : new Uint8Array();
        return put(join(pack([4, 0x02014b50], [2, 0x32d], [2, wide ? 45 : 20], [2, f.later ? 0x808 : 0x800], [2, f.later ? 8 : 0], [2, f.time], [2, f.day], [4, f.crc], [4, wide ? FULL : f.sent], [4, wide ? FULL : f.size], [2, f.n.length], [2, extra.length], [2, 0], [2, 0], [2, 0], [2, 0], [2, 0o100644], [4, wide ? FULL : f.at]), f.n, extra));
      });
      const size = at - start, count = files.length, wide = count > 65_000 || at >= BIG;
      const more = wide ? pack([4, 0x06064b50], [8, 44], [2, 45], [2, 45], [4, 0], [4, 0], [8, count], [8, count], [8, size], [8, start], [4, 0x07064b50], [4, 0], [8, at], [4, 1]) : new Uint8Array();
      return join(...list, more, pack([4, 0x06054b50], [2, 0], [2, 0], [2, wide ? 0xffff : count], [2, wide ? 0xffff : count], [4, wide ? FULL : size], [4, wide ? FULL : start], [2, 0]));
    },
  };
}

// A name every computer accepts, that can't point outside the folder it is unpacked in.
export const safeName = (s) => String(s).replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, '-').replace(/^\.+|[. ]+$/g, '').slice(0, 180) || 'Untitled';
const endOf = (s) => /\.([a-z0-9]{1,8})$/i.exec(s)?.[1] ?? '';
// The name shown in the vault, with the right ending for what the file really is.
function withEnding({ name, filename, saved_ext }) {
  const had = endOf(filename), end = saved_ext || had;
  if (!end || endOf(name).toLowerCase() === end.toLowerCase()) return name;
  return `${had && endOf(name).toLowerCase() === had.toLowerCase() ? name.slice(0, -had.length - 1) : name}.${end}`;
}
// Gives each file its place in the ZIP. Two with the same name in one folder get a number.
export function arrange(files) {
  const taken = new Set();
  return files.map((f) => {
    const folder = f.path.map((p) => `${safeName(p)}/`).join(''), name = safeName(withEnding(f)), end = endOf(name), stem = end ? name.slice(0, -end.length - 1) : name;
    let to = folder + name;
    for (let n = 2; taken.has(to.toLowerCase()); n++) to = `${folder}${stem} (${n})${end && `.${end}`}`;
    taken.add(to.toLowerCase());
    return { ...f, to };
  });
}

// "Cut.mp4" becomes "Cut copy.mp4", then "Cut copy 2.mp4". A name nobody has is kept.
export function freeName(name, others, isFile) {
  const taken = new Set([...others].map((n) => n.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  const end = isFile && endOf(name) ? `.${endOf(name)}` : '', stem = name.slice(0, name.length - end.length).replace(/ copy( \d+)?$/i, '').slice(0, 180);
  for (let n = 1; ; n++) { const x = `${stem} copy${n > 1 ? ` ${n}` : ''}${end}`; if (!taken.has(x.toLowerCase())) return x; }
}
