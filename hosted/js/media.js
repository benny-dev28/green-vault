// Gets a file ready for storage that has a size limit for each file: reads its details, makes a thumbnail,
// and turns large or unusual video into an MP4 review copy, all inside the browser.
export class Refused extends Error {}

let LIMIT, TARGET, ANY, KEEP; // set from the platform's limits
const mbs = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1024 ** 2)} MB`);
const TEXT = { csv: 'text/csv', md: 'text/markdown', json: 'application/json', txt: 'text/plain', srt: 'text/plain', vtt: 'text/plain' };
const IMAGE = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
const VIDEO = ['mp4', 'm4v', 'mov', 'mkv', 'webm', 'ts', 'mts', 'm2ts', 'avi', 'mxf', 'wmv', 'mpg', 'mpeg', '3gp'], AUDIO = ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus'];
const extOf = (n) => (/\.([a-z0-9]+)$/i.exec(n)?.[1] || '').toLowerCase();
let lib;
const mb = () => (lib ??= import('../vendor/mediabunny.js').catch((e) => { lib = null; throw e; }));

export const warm = () => mb().catch(() => {}); // fetched ahead of time, so the first upload doesn't wait for it

const canvasOf = (w, h) => Object.assign(document.createElement('canvas'), { width: Math.round(w), height: Math.round(h) });
const CARD = 560; // the longest side of a picture on a card
const jpeg = (c, q) => new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('no picture'))), 'image/jpeg', q));
function shrink(src, w, h, max, q) {
  const k = Math.min(1, max / Math.max(w, h)), c = canvasOf(w * k, h * k), g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(src, 0, 0, c.width, c.height);
  return jpeg(c, q);
}

function videoThumb(blob, duration) {
  return new Promise((ok) => {
    const v = document.createElement('video'), url = URL.createObjectURL(blob);
    const end = (x) => { clearTimeout(t); URL.revokeObjectURL(url); v.removeAttribute('src'); ok(x); };
    const t = setTimeout(() => end(null), 6000);
    v.muted = v.playsInline = true; v.preload = 'auto';
    v.onloadeddata = () => { v.currentTime = Math.min((duration || v.duration || 0) * 0.1, 10) || 0.01; };
    v.onseeked = () => (v.videoWidth ? shrink(v, v.videoWidth, v.videoHeight, CARD, 0.74) : Promise.resolve(null)).then(end, () => end(null));
    v.onerror = () => end(null);
    v.src = url;
  });
}

async function image(file, ext) {
  const pic = await createImageBitmap(file).catch(() => null);
  if (!pic) throw new Refused(`Your browser can't open .${ext} images. Save it as JPG or PNG and add it again.`);
  const { width, height } = pic, direct = IMAGE[ext] && file.size <= LIMIT;
  const blob = direct ? file : await shrink(pic, width, height, 5000, 0.9);
  return { kind: 'image', blob, type: direct ? IMAGE[ext] : 'image/jpeg', ext: direct ? null : 'jpg', copy: !direct, width, height, thumb: await shrink(pic, width, height, CARD, 0.78).catch(() => null) };
}

const common = [23.976, 24, 25, 29.97, 30, 47.952, 48, 50, 59.94, 60];
const tidyRate = (r) => { const n = common.reduce((a, b) => (Math.abs(b - r) < Math.abs(a - r) ? b : a)); return Math.abs(n - r) < 0.08 ? n : Math.round(r * 1000) / 1000; };

// Videos start instantly only when their index sits at the front of the file.
async function startsFast(file) {
  for (let at = 0, n = 0; at + 16 <= file.size && n < 12; n++) {
    const d = new DataView(await file.slice(at, at + 16).arrayBuffer()), type = d.getUint32(4);
    if (type === 0x6d6f6f76) return true; // moov
    if (type === 0x6d646174) return false; // mdat
    const size = d.getUint32(0) === 1 ? Number(d.getBigUint64(8)) : d.getUint32(0);
    if (size < 8) return true;
    at += size;
  }
  return true;
}

// Phones and cameras can record several sound tracks, some in formats browsers don't know.
// Take the first one that can be used.
async function pickSound(input) {
  const tracks = await input.getAudioTracks();
  for (const t of tracks) { const codec = await t.getCodec(); if (['aac', 'mp3'].includes(codec) || (codec && await t.canDecode())) return { track: t, codec, first: t === tracks[0], any: true }; }
  return { track: null, codec: null, first: false, any: tracks.length > 0 };
}
// AAC plays everywhere, iPhones included. Where the browser can't make it, a built-in encoder does.
// Windows only accepts these exact rates, and drops the sound without a word for any other.
const RATES = [96_000, 128_000, 160_000, 192_000];
async function aacReady(M, track, bitrate) {
  const want = { bitrate, numberOfChannels: Math.min(2, await track.getNumberOfChannels()), sampleRate: await track.getSampleRate() };
  if (await M.canEncodeAudio('aac', want)) return;
  try { (await import('../vendor/aac.js')).registerAacEncoder(); } catch { /* checked after converting */ }
}

// Where a finished video goes: into memory when it is small, or straight into storage while it is still being made.
function outlet(M, type, bytes, open) {
  const way = open && bytes > 12e6 ? open(type, bytes) : null;
  const output = new M.Output({ format: type === 'video/webm' ? new M.WebMOutputFormat() : new M.Mp4OutputFormat({ fastStart: way ? false : 'in-memory' }), target: way ? new M.StreamTarget(way.writable) : new M.BufferTarget() });
  return { output, get error() { return way?.error; }, drop: () => way?.drop(), take: async () => (way ? { sent: await way.done() } : { blob: new Blob([output.target.buffer], { type }) }) };
}

async function media(file, ext, stage, item) {
  stage('Reading the file');
  const M = await mb();
  const input = new M.Input({ source: new M.BlobSource(file), formats: M.ALL_FORMATS });
  // The picture for the card comes from the original where possible, so it shows up straight away.
  const early = /^video\//.test(file.type) || VIDEO.includes(ext) ? videoThumb(file, 0).then((t) => { if (t) item.show?.(t); return t; }) : null;
  try {
    if (!(await input.canRead())) throw new Refused(`This .${ext} file can't be read in a browser. Export it as an H.264 MP4 and add it again.`);
    const video = await input.getPrimaryVideoTrack(), sound = await pickSound(input), audio = sound.track;
    const duration = await input.computeDuration();
    if (!video && !audio) throw new Refused('There is no picture or sound in this file that a browser can read.');
    const about = { kind: video ? 'video' : 'audio', duration, silent: sound.any && !audio };
    if (video) {
      about.width = await video.getDisplayWidth(); about.height = await video.getDisplayHeight();
      about.fps = tidyRate((await video.computePacketStats(120)).averagePacketRate);
    }
    const vcodec = await video?.getCodec(), acodec = sound.codec, easySound = !audio ? !sound.any : sound.first && ['aac', 'mp3'].includes(acodec);
    const rate = (file.size * 8) / duration, heavy = !KEEP && rate > 20e6; // too much data to stream smoothly on a phone
    const mp4 = ['mp4', 'm4v'].includes(ext) && vcodec === 'avc' && easySound, web = ext === 'webm' && ['vp8', 'vp9', 'av1'].includes(vcodec);
    const poster = async (blob) => (video ? (await early) || videoThumb(blob, duration) : null);
    if (video && file.size <= LIMIT && !heavy && (web || (mp4 && await startsFast(file)))) return { ...about, blob: file, type: web ? 'video/webm' : 'video/mp4', thumb: await poster(file) };
    if (video && !(await video.canDecode())) throw new Refused(`Your browser can't read this video's format${vcodec ? ` (${vcodec})` : ', such as ProRes'}. Export it as an H.264 MP4 and add it again.`);

    // A small file that only has the wrong wrapper is re-wrapped without touching the picture.
    const rewrap = video && vcodec === 'avc' && !heavy && file.size <= LIMIT * 0.95;
    for (let squeeze = 1, again = 0; ; squeeze *= 0.7) {
      const most = video ? (duration > 300 ? 96_000 : 128_000) : Math.min(192_000, (TARGET * 8) / duration);
      const audioRate = RATES.filter((r) => r <= most).pop();
      if (!video && !audioRate) throw new Refused('This recording is too long to fit here. Split it into parts.');
      const copySound = !!audio && ['aac', 'mp3'].includes(acodec) && duration <= 300 && !again;
      const talk = audio ? (copySound ? 260_000 : audioRate) : 0;
      const room = Math.min(about.fps > 40 ? 8e6 : 5.5e6, (TARGET * 8 * squeeze) / duration - talk);
      if (video && !rewrap && room < 300_000) throw new Refused(`This video is ${Math.round(duration / 60)} minutes long, too long to fit here. Trim or split it into parts under ${Math.floor((TARGET * 8) / 364_000 / 60)} minutes.`);
      const short = room > 2.6e6 ? 1080 : room > 1e6 ? 720 : room > 5e5 ? 540 : 360;
      const side = Math.min(short, about.width || 0, about.height || 0), even = side - (side % 2), k = even / Math.min(about.width || 1, about.height || 1);
      const shape = { width: 2 * Math.round(((about.width || 0) * k) / 2), height: 2 * Math.round(((about.height || 0) * k) / 2), bitrate: Math.round(room) };
      const codec = video && !rewrap && await M.getFirstEncodableVideoCodec(['avc', 'vp9', 'av1', 'vp8'], shape);
      if (video && !rewrap && !codec) throw new Refused(`This browser can't convert video. Try Chrome, Edge or Safari, or add an MP4 under ${mbs(LIMIT)}.`);
      const webm = ['vp8', 'vp9'].includes(codec);
      // The graphics chip converts video several times faster than the processor.
      const chip = codec && await M.canEncodeVideo(codec, { ...shape, hardwareAcceleration: 'prefer-hardware' });
      if (audio && !copySound && !webm) await aacReady(M, audio, audioRate);
      const soundPlan = (t) => (t !== audio ? { discard: true } : webm ? { codec: 'opus', bitrate: audioRate, numberOfChannels: Math.min(2, chans) } : copySound ? {} : { codec: 'aac', bitrate: audioRate, numberOfChannels: Math.min(2, chans), forceTranscode: true });
      const chans = audio ? await audio.getNumberOfChannels() : 0;
      const type = webm ? 'video/webm' : 'video/mp4', out = outlet(M, type, 0), { output } = out;
      const run = await M.Conversion.init({
        input, output, showWarnings: false, audio: soundPlan,
        video: rewrap ? {} : { ...(about.width >= about.height ? { height: even } : { width: even }), bitrate: shape.bitrate, codec, forceTranscode: true, ...(chip && { hardwareAcceleration: 'prefer-hardware' }) },
      });
      if (!run.isValid || (video && run.discardedTracks.some((d) => d.track === video))) out.drop();
      if (!run.isValid || (video && run.discardedTracks.some((d) => d.track === video))) throw new Refused(`Your browser can't convert this file. Export it as an H.264 MP4 under ${mbs(LIMIT)} and add it again.`);
      // Never lose the sound quietly: if it would be left out, try the built-in encoder, then say so.
      if (audio && run.discardedTracks.some((d) => d.track === audio)) {
        await run.cancel().catch(() => {}); out.drop();
        if (again++) { about.silent = true; sound.track = null; throw new Refused("The sound in this video couldn't be converted. Export it as an H.264 MP4 with AAC sound and add it again."); }
        squeeze /= 0.7;
        try { (await import('../vendor/aac.js')).registerAacEncoder(); } catch { /* the next round reports it */ }
        continue;
      }
      const label = rewrap ? 'Getting it ready' : video ? `Making a ${side}p copy` : 'Converting the sound';
      run.onProgress = (p) => { try { stage(`${label}, ${Math.round(p * 100)}%`, p * 0.7); } catch { run.cancel(); } };
      item.stop = () => run.cancel();
      stage(label);
      let made;
      try { await run.execute(); made = await out.take(); } catch (e) { out.drop(); if (item.state !== 'uploading') throw new Error('Cancelled'); if (out.error?.code) throw out.error; throw new Refused(`This file couldn't be converted. Export it as an H.264 MP4 and add it again.`); }
      if (made.blob?.size > LIMIT) { if (squeeze > 0.4 && !rewrap) continue; throw new Refused("This couldn't be made small enough to fit. Split it into shorter parts."); }
      return { ...about, ...made, type, ext: webm ? 'webm' : 'mp4', copy: !rewrap, ...(video && !rewrap && { short: side }), thumb: await poster(made.blob ?? file) };
    }
  } finally { input.dispose?.(); }
}

// Looks at a video without converting it: how long it is, and how much its full-quality upload will weigh.
export async function sizeUp(file, limits) {
  const ext = extOf(file.name);
  if (!VIDEO.includes(ext) && !/^video\//.test(file.type)) return null;
  const M = await mb(), input = new M.Input({ source: new M.BlobSource(file), formats: M.ALL_FORMATS });
  try {
    if (!(await input.canRead())) return null;
    const video = await input.getPrimaryVideoTrack();
    if (!video || !(await video.canDecode())) return null;
    const duration = await input.computeDuration(), rate = (file.size * 8) / duration, avc = (await video.getCodec()) === 'avc';
    const asIs = avc && file.size <= limits.file * 0.95 && (limits.keep || rate <= 20e6);
    return { duration, full: asIs ? file.size : (Math.min(5.7e6, (limits.target * 8) / duration) * duration) / 8 };
  } catch { return null; } finally { input.dispose?.(); }
}

// The fast way to light copies: the encoder shrinks each picture itself, which is about twice as quick as drawing every
// frame first, and the video is read only once however many sizes are made. Sound that is already AAC is carried over.
async function shrinkFast(M, input, video, audio, shapes, { fps, onProgress, item, whole, open }) {
  if (await video.hasHighDynamicRange()) return null; // needs its colours converted, which the other way does
  const turn = await video.getRotation(), every = fps > 32 && !whole ? 2 : 1, copy = audio && (await audio.getCodec()) === 'aac', lanes = [];
  for (const { width, height, bitrate, weight } of shapes) {
    const flat = turn % 180 ? { width: height, height: width } : { width, height }, work = width * height * (fps / every);
    const plain = { codec: work > 250e6 ? 'avc1.640034' : work > 64e6 ? 'avc1.640033' : work > 28e6 ? 'avc1.4d402a' : 'avc1.4d401f', ...flat, bitrate, framerate: fps / every, avc: { format: 'avc' } };
    let config = null;
    for (const c of [{ ...plain, hardwareAcceleration: 'prefer-hardware' }, plain]) if ((await VideoEncoder.isConfigSupported(c).catch(() => null))?.supported) { config = c; break; }
    if (!config) return null;
    lanes.push({ config, weight });
  }
  let wrong = null, wake = () => {};
  const quit = () => { wrong ??= new Error('stopped'); wake(); };
  if (item) item.stop = quit;
  try {
    for (const l of lanes) {
      l.out = outlet(M, 'video/mp4', l.weight ?? 0, open); l.chain = Promise.resolve();
      l.pictures = new M.EncodedVideoPacketSource('avc'); l.out.output.addVideoTrack(l.pictures, { rotation: turn });
      if (audio) { l.voice = copy ? new M.EncodedAudioPacketSource('aac') : new M.AudioSampleSource({ codec: 'aac', bitrate: 96_000 }); l.out.output.addAudioTrack(l.voice); }
      await l.out.output.start();
      l.enc = new VideoEncoder({ output: (chunk, meta) => { l.chain = l.chain.then(() => l.pictures.add(M.EncodedPacket.fromEncodedChunk(chunk), meta)).catch((e) => { wrong ??= e; }); }, error: (e) => { wrong ??= e; wake(); } });
      l.enc.addEventListener('dequeue', () => wake());
      l.enc.configure(l.config);
    }
    const duration = await video.computeDuration(), start = await video.getFirstTimestamp();
    const draw = async () => {
      let n = 0;
      for await (const s of new M.VideoSampleSink(video).samples()) {
        if (wrong) { s.close(); throw wrong; }
        if (n % every === 0) { const f = s.toVideoFrame(); for (const l of lanes) l.enc.encode(f, { keyFrame: (n / every) % 60 === 0 }); f.close(); }
        if (n % 15 === 0) onProgress?.(Math.min(1, (s.timestamp - start) / (duration - start)));
        s.close(); n++;
        // Waiting for the encoders themselves, not for a clock: clocks nearly stop when the tab is in the background.
        while (lanes.some((l) => l.enc.encodeQueueSize > 8) && !wrong) await new Promise((ok) => { wake = ok; setTimeout(ok, 1000); });
        for (const l of lanes) await l.chain;
      }
      await Promise.all(lanes.map(async (l) => { await l.enc.flush(); await l.chain; l.pictures.close(); }));
      if (wrong) throw wrong;
    };
    const speak = async () => {
      if (!audio) return;
      if (copy) { const meta = { decoderConfig: await audio.getDecoderConfig() }; for await (const p of new M.EncodedPacketSink(audio).packets()) { if (wrong) return; await Promise.all(lanes.map((l) => l.voice.add(p, meta))); } }
      else for await (const s of new M.AudioSampleSink(audio).samples()) { if (wrong) { s.close(); return; } for (const l of lanes) await l.voice.add(s); s.close(); }
      for (const l of lanes) l.voice.close();
    };
    await Promise.all([draw(), speak()]);
    return await Promise.all(lanes.map(async (l) => { await l.out.output.finalize(); return l.out.take(); }));
  } catch (e) {
    wrong ??= e;
    const why = lanes.map((l) => l.out?.error).find((x) => x?.code);
    for (const l of lanes) { await l.out?.output.cancel().catch(() => {}); l.out?.drop(); }
    if (item && item.state !== 'uploading') throw e;
    if (why) throw why; // the connection or the space, not the video
    return null; // the usual way gets its turn
  } finally { for (const l of lanes) if (l.enc && l.enc.state !== 'closed') l.enc.close(); }
}

// ---- where there is room, the original is kept exactly as it is, and lighter copies are made for watching
const SIZES = [[1080, 5e6, 7.5e6], [720, 2.5e6, 3.8e6], [360, 7e5, 1e6]], TALK = 128_000; // short side, data a second, and for 50 or 60 frames
const RAW = { mov: 'video/quicktime', mkv: 'video/x-matroska', webm: 'video/webm', mp4: 'video/mp4', m4v: 'video/mp4' };
// What kind of video this is. Gives null for anything else, or for a video this browser can't read.
export async function look(file) {
  const ext = extOf(file.name);
  if (!VIDEO.includes(ext) && !/^video\//.test(file.type)) return null;
  const M = await mb(), input = new M.Input({ source: new M.BlobSource(file), formats: M.ALL_FORMATS });
  try {
    if (!(await input.canRead())) return null;
    const video = await input.getPrimaryVideoTrack();
    if (!video) return null;
    const sound = await pickSound(input), duration = await input.computeDuration(), codec = await video.getCodec(), easy = !sound.track ? !sound.any : sound.first && ['aac', 'mp3'].includes(sound.codec);
    return {
      kind: 'video', duration, width: await video.getDisplayWidth(), height: await video.getDisplayHeight(), fps: tidyRate((await video.computePacketStats(120)).averagePacketRate), silent: sound.any && !sound.track,
      // Whether every browser can play the original itself.
      raw: (['mp4', 'm4v'].includes(ext) && codec === 'avc' && easy) || (ext === 'webm' && ['vp8', 'vp9', 'av1'].includes(codec)),
      decodes: await video.canDecode(), type: RAW[ext] || file.type || 'application/octet-stream',
    };
  } catch { return null; } finally { input.dispose?.(); }
}
// Which copies are worth making: none larger than the original, none that saves too little, and no more than fits.
export function copiesFor({ duration, width, height, fps, raw, decodes }, bytes, left) {
  if (!decodes || !(duration > 0)) return [];
  const own = Math.min(width, height), rate = (bytes * 8) / duration, phone = /Android|iPhone|iPad/.test(navigator.userAgent), list = [];
  const add = (short, most) => { const k = short / own, bitrate = Math.round(Math.min(most, Math.max(3e5, rate * k ** 1.3 * 1.3))); list.push({ short, bitrate, width: 2 * Math.round((width * k) / 2), height: 2 * Math.round((height * k) / 2), size: ((bitrate + TALK) * duration) / 8 }); };
  for (const [short, b, fast] of SIZES) {
    if (short > own * 1.02 || (phone && short > 720 && own > 720)) continue;
    const top = !list.length;
    if (top && raw && rate < 14e6 && own < short * 1.3) continue; // the original does this job itself
    add(Math.min(short, own), fps > 40 ? fast : b);
  }
  if (!raw && !list.length) add(own, 2.5e6);
  const fit = list.filter((x) => !raw || x.size < bytes * 0.7);
  while (fit.length && fit.reduce((n, x) => n + x.size, 0) > left) fit.shift();
  return fit;
}
export async function copies(file, list, { item, open, onProgress, each }) {
  const M = await mb(), input = new M.Input({ source: new M.BlobSource(file), formats: M.ALL_FORMATS });
  try {
    const video = await input.getPrimaryVideoTrack(), { track: audio } = await pickSound(input), fps = tidyRate((await video.computePacketStats(120)).averagePacketRate);
    if (await M.canEncodeVideo('avc', { width: list[0].width, height: list[0].height, bitrate: list[0].bitrate })) {
      if (audio) await aacReady(M, audio, 96_000);
      const made = await shrinkFast(M, input, video, audio, list.map((x) => ({ ...x, weight: x.size })), { fps, item, whole: true, open, onProgress });
      if (made) { await Promise.all(made.map((m, i) => each(list[i], { ...m, type: 'video/mp4', ext: 'mp4' }))); return; }
    }
  } finally { input.dispose?.(); }
  // One after another, the smallest first, for computers that can't do them together.
  for (const [n, x] of [...list].reverse().entries()) {
    const made = await lighter(file, { short: x.short, bitrate: x.bitrate, sound: true, whole: true, weight: x.size, open, item, onProgress: (p) => onProgress?.((n + p) / list.length) });
    if (made) await each(x, made);
  }
}
// A picture for the card, from the video itself.
export async function still(file, duration) {
  const M = await mb(), input = new M.Input({ source: new M.BlobSource(file), formats: M.ALL_FORMATS });
  try {
    const video = await input.getPrimaryVideoTrack();
    if (await video.canDecode()) { const s = await new M.VideoSampleSink(video).getSample(Math.min(duration * 0.1, 10)); if (s) { const c = canvasOf(s.displayWidth, s.displayHeight); s.draw(c.getContext('2d'), 0, 0, c.width, c.height); s.close(); return await shrink(c, c.width, c.height, CARD, 0.74); } }
  } catch { /* the browser's own player gets a try */ } finally { input.dispose?.(); }
  return videoThumb(file, duration);
}

// Makes a light version of a video, or of a few seconds of it. Gives null when this browser can't.
export async function lighter(file, { short, bitrate, sound: wantSound, start = 0, length, onProgress, item, whole, weight = 0, open }) {
  const M = await mb(), input = new M.Input({ source: new M.BlobSource(file), formats: M.ALL_FORMATS });
  try {
    if (!(await input.canRead())) return null;
    const video = await input.getPrimaryVideoTrack();
    if (!video || !(await video.canDecode())) return null;
    const picked = await pickSound(input), audio = wantSound ? picked.track : null;
    const duration = await input.computeDuration(), w = await video.getDisplayWidth(), h = await video.getDisplayHeight(), fps = tidyRate((await video.computePacketStats(120)).averagePacketRate);
    const k = Math.min(1, short / Math.min(w, h)), shape = { width: 2 * Math.round((w * k) / 2), height: 2 * Math.round((h * k) / 2), bitrate };
    const codec = await M.getFirstEncodableVideoCodec(['avc', 'vp9', 'vp8'], shape);
    if (!codec) return null;
    const webm = codec !== 'avc', chip = await M.canEncodeVideo(codec, { ...shape, hardwareAcceleration: 'prefer-hardware' });
    if (audio && !webm) await aacReady(M, audio, 96_000);
    const about = { kind: 'video', duration, width: w, height: h, fps, silent: picked.any && !picked.track };
    if (!webm && !length) {
      const made = (await shrinkFast(M, input, video, audio, [{ ...shape, weight }], { fps, onProgress, item, whole, open }))?.[0];
      if (made) return { ...about, ...made, type: 'video/mp4', ext: 'mp4', thumb: whole ? null : await videoThumb(made.blob, duration) };
    }
    const channels = audio ? Math.min(2, await audio.getNumberOfChannels()) : 0;
    const type = webm ? 'video/webm' : 'video/mp4', out = outlet(M, type, weight, open), { output } = out;
    const run = await M.Conversion.init({
      input, output, showWarnings: false, ...(length && { trim: { start, end: Math.min(duration, start + length) } }),
      video: { width: shape.width, height: shape.height, fit: 'fill', bitrate, codec, forceTranscode: true, ...(fps > 32 && !whole && { frameRate: fps / 2 }), ...(chip && { hardwareAcceleration: 'prefer-hardware' }) },
      audio: (t) => (t !== audio ? { discard: true } : { codec: webm ? 'opus' : 'aac', bitrate: 96_000, numberOfChannels: channels, forceTranscode: true }),
    });
    if (!run.isValid || run.discardedTracks.some((d) => d.track === video || d.track === audio)) { out.drop(); return null; }
    run.onProgress = onProgress;
    if (item) item.stop = () => run.cancel();
    let made;
    try { await run.execute(); made = await out.take(); } catch (e) { out.drop(); throw out.error?.code ? out.error : e; }
    return { ...about, ...made, type, ext: webm ? 'webm' : 'mp4', thumb: whole ? null : await videoThumb(made.blob, duration) };
  } catch (e) { if ((item && item.state !== 'uploading') || e?.code === 'store_unavailable' || e?.code === 'quota_or_state') throw e; return null; } finally { input.dispose?.(); }
}
// A smaller copy to download: every picture is kept, with its sound.
export const smaller = (file, o) => lighter(file, { ...o, sound: true, whole: true });
// Three seconds from a quarter of the way in, small and silent, for playing on a card.
export const preview = (file, duration) => (duration > 0 ? lighter(file, { short: 270, bitrate: 420_000, start: Math.max(0, Math.min(duration * 0.25, duration - 3)), length: 3 }) : null);

const SOUND = { mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', ogg: 'audio/ogg', opus: 'audio/ogg' };
const kindOf = (ext) => (VIDEO.includes(ext) ? 'video' : AUDIO.includes(ext) ? 'audio' : IMAGE[ext] ? 'image' : 'file');

export async function prepare(file, stage, item, limits) {
  LIMIT = limits.file; TARGET = limits.target; ANY = limits.any; KEEP = !!limits.keep;
  try { return await sort(file, stage, item); } catch (e) {
    // Where any file may be kept, one that can't be previewed is still stored exactly as it is.
    if (e instanceof Refused && ANY && file.size && file.size <= LIMIT) return { kind: kindOf(extOf(file.name)), blind: true, blob: file, type: 'application/octet-stream' };
    throw e;
  }
}

async function sort(file, stage, item) {
  const ext = extOf(file.name);
  if (!file.size) throw new Refused('This file is empty.');
  if (ANY && SOUND[ext] && file.size <= LIMIT) {
    stage('Reading the file');
    const M = await mb(), input = new M.Input({ source: new M.BlobSource(file), formats: M.ALL_FORMATS });
    try { return { kind: 'audio', blob: file, type: SOUND[ext], duration: await input.computeDuration() }; } catch { throw new Refused("This sound file can't be read."); } finally { input.dispose?.(); }
  }
  if (VIDEO.includes(ext) || AUDIO.includes(ext) || /^(video|audio)\//.test(file.type)) return media(file, ext, stage, item);
  if (ext !== 'svg' && (IMAGE[ext] || /^image\//.test(file.type))) { stage('Reading the picture'); return image(file, ext); }
  if (file.size > LIMIT) throw new Refused(`This is over ${mbs(LIMIT)}, the most that can be kept for this type of file.`);
  if (ext === 'pdf') return { kind: 'pdf', blob: file, type: 'application/pdf' };
  if (TEXT[ext]) return { kind: 'file', blob: file, type: TEXT[ext] };
  throw new Refused(`${ext ? `.${ext} files` : 'Files like this'} can't be stored in the web version. It takes video, audio, images, PDF and text.`);
}
