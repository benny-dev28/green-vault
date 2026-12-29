import crypto from 'node:crypto';

export const newId = (bytes = 9) => crypto.randomBytes(bytes).toString('base64url');
export const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const hmac = (secret, s) => crypto.createHmac('sha256', secret).update(s).digest('hex');
export const same = (a, b) => crypto.timingSafeEqual(Buffer.from(sha(String(a))), Buffer.from(sha(String(b))));

export class HttpError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; }
}
export const bad = (m) => new HttpError(400, m);
export const missing = (m = 'Not found') => new HttpError(404, m);

export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return `${salt.toString('hex')}:${crypto.scryptSync(pw, salt, 32).toString('hex')}`;
}
export function checkPassword(pw, stored) {
  const [salt, h] = stored.split(':');
  return crypto.timingSafeEqual(crypto.scryptSync(String(pw), Buffer.from(salt, 'hex'), 32), Buffer.from(h, 'hex'));
}

export function text(v, label, max = 200) {
  const s = typeof v === 'string' ? v.trim() : '';
  if (!s) throw bad(`${label} can't be empty.`);
  if (s.length > max) throw bad(`${label} is too long (${max} characters at most).`);
  return s;
}

export function cookies(req) {
  const out = {};
  for (const p of (req.headers.cookie || '').split(';')) {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = p.slice(i + 1).trim();
  }
  return out;
}

// Counts failures only, so normal use is never slowed down.
export function limiter(max, windowMs) {
  const hits = new Map();
  setInterval(() => { const now = Date.now(); for (const [k, h] of hits) if (h.until < now) hits.delete(k); }, windowMs).unref();
  return {
    check(k) {
      const h = hits.get(k);
      if (h && h.until > Date.now() && h.n >= max) throw new HttpError(429, 'Too many attempts. Wait a few minutes, then try again.');
    },
    fail(k) {
      const h = hits.get(k);
      if (!h || h.until < Date.now()) hits.set(k, { n: 1, until: Date.now() + windowMs });
      else h.n++;
    },
    clear: (k) => hits.delete(k),
  };
}

const EXT = {
  video: 'mp4 m4v mov mkv webm avi mxf mts m2ts ts mpg mpeg wmv flv 3gp',
  audio: 'mp3 wav m4a aac flac ogg opus aif aiff wma',
  image: 'jpg jpeg png gif webp avif tif tiff bmp psd dpx exr',
  pdf: 'pdf',
};
const KIND = Object.fromEntries(Object.entries(EXT).flatMap(([k, v]) => v.split(' ').map((e) => [e, k])));
export const extOf = (name) => (/\.([a-z0-9]{1,8})$/i.exec(name)?.[1] || '').toLowerCase();
export const kindOf = (name) => KIND[extOf(name)] || 'file';

// Only these types may be displayed in the page. Everything else is download-only, so an
// uploaded .html or .svg can never run as part of this site.
const INLINE = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4', webm: 'video/webm', mkv: 'video/webm',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', ogg: 'audio/ogg', opus: 'audio/ogg',
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', bmp: 'image/bmp',
  pdf: 'application/pdf',
};
export const inlineType = (name) => INLINE[extOf(name)];

export function disposition(filename) {
  const ascii = filename.replace(/[^\x20-\x7e]|["\\%]/g, '_');
  const enc = encodeURIComponent(filename).replace(/['()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  return `attachment; filename="${ascii}"; filename*=UTF-8''${enc}`;
}
