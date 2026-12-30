// The sizes a video can be downloaded in: what is stored, then smaller MP4 copies made when they are asked for.
const STEPS = [[2160, 16e6], [1440, 9e6], [1080, 5.5e6], [720, 2.8e6], [540, 1.6e6], [360, 0.8e6]], SOUND = 128_000;
export const NAMES = { 2160: '4K', 1440: '2K', 1080: 'Full HD', 720: 'HD', 540: 'Small', 360: 'Smallest' };
const even = (n) => 2 * Math.round(n / 2);

// Videos that were made smaller while uploading are stored at 1080p or less, whatever they were filmed in.
export function storedAs(v) {
  const short = Math.min(v.width, v.height), rate = (v.size * 8) / v.duration;
  const kept = !v.source_size ? short : v.saved_short ?? (rate > 2.6e6 ? 1080 : rate > 1e6 ? 720 : rate > 5e5 ? 540 : 360), k = Math.min(1, kept / short);
  return { short: Math.min(short, kept), width: k < 1 ? even(v.width * k) : v.width, height: k < 1 ? even(v.height * k) : v.height };
}
export function sizesOf(v) {
  if (v.kind !== 'video' || !v.width || !v.height || !(v.duration > 0) || !v.playable) return null;
  const own = storedAs(v), rate = (v.size * 8) / v.duration - SOUND, copies = [];
  for (const [short, most] of STEPS) {
    if (short > own.short * 1.02 || (short === 1440 && own.short > 1500)) continue;
    const k = short / own.short, bitrate = Math.round(Math.min(most, Math.max(200_000, rate * k ** 1.5 * 0.8))), size = ((bitrate + SOUND) * v.duration) / 8;
    if (size < v.size * 0.85) copies.push({ short, bitrate, size, width: even(own.width * k), height: even(own.height * k) });
  }
  return { own, copies };
}
