// Gets a file ready for storage that has a size limit for each file: reads its details, makes a thumbnail,
// and turns large or unusual video into an MP4 review copy, all inside the browser.
export class Refused extends Error {}

let LIMIT, TARGET, ANY, KEEP; // set from the platform's limits
const mbs = (n) => `${Math.round(n / 1024 ** 2)} MB`;
const TEXT = { csv: 'text/csv', md: 'text/markdown', json: 'application/json', txt: 'text/plain', srt: 'text/plain', vtt: 'text/plain' };
const IMAGE = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
const VIDEO = ['mp4', 'm4v', 'mov', 'mkv', 'webm', 'ts', 'mts', 'm2ts', 'avi', 'mxf', 'wmv', 'mpg', 'mpeg', '3gp'], AUDIO = ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus'];
const extOf = (n) => (/\.([a-z0-9]+)$/i.exec(n)?.[1] || '').toLowerCase();
let lib;
const mb = () => (lib ??= import('../vendor/mediabunny.js').catch((e) => { lib = null; throw e; }));

const canvasOf = (w, h) => Object.assign(document.createElement('canvas'), { width: Math.round(w), height: Math.round(h) });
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
    v.onseeked = () => (v.videoWidth ? shrink(v, v.videoWidth, v.videoHeight, 720, 0.8) : Promise.resolve(null)).then(end, () => end(null));
    v.onerror = () => end(null);
    v.src = url;
  });
}

async function image(file, ext) {
  const pic = await createImageBitmap(file).catch(() => null);
  if (!pic) throw new Refused(`Your browser can't open .${ext} images. Save it as JPG or PNG and add it again.`);
  const { width, height } = pic, direct = IMAGE[ext] && file.size <= LIMIT;
  const blob = direct ? file : await shrink(pic, width, height, 5000, 0.9);
  return { kind: 'image', blob, type: direct ? IMAGE[ext] : 'image/jpeg', ext: direct ? null : 'jpg', copy: !direct, width, height, thumb: await shrink(pic, width, height, 720, 0.82).catch(() => null) };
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
      const room = Math.min(about.fps > 40 ? 8e6 : 5.5e6, (TARGET * 8 * squeeze) / duration - (audio ? (copySound ? 260_000 : audioRate) : 0));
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
      const output = new M.Output({ format: webm ? new M.WebMOutputFormat() : new M.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new M.BufferTarget() });
      const run = await M.Conversion.init({
        input, output, showWarnings: false, audio: soundPlan,
        video: rewrap ? {} : { ...(about.width >= about.height ? { height: even } : { width: even }), bitrate: shape.bitrate, codec, forceTranscode: true, ...(chip && { hardwareAcceleration: 'prefer-hardware' }) },
      });
      if (!run.isValid || (video && run.discardedTracks.some((d) => d.track === video))) throw new Refused(`Your browser can't convert this file. Export it as an H.264 MP4 under ${mbs(LIMIT)} and add it again.`);
      // Never lose the sound quietly: if it would be left out, try the built-in encoder, then say so.
      if (audio && run.discardedTracks.some((d) => d.track === audio)) {
        await run.cancel().catch(() => {});
        if (again++) { about.silent = true; sound.track = null; throw new Refused("The sound in this video couldn't be converted. Export it as an H.264 MP4 with AAC sound and add it again."); }
        squeeze /= 0.7;
        try { (await import('../vendor/aac.js')).registerAacEncoder(); } catch { /* the next round reports it */ }
        continue;
      }
      const label = rewrap ? 'Getting it ready' : video ? `Making a ${side}p copy` : 'Converting the sound';
      run.onProgress = (p) => { try { stage(`${label}, ${Math.round(p * 100)}%`, p * 0.7); } catch { run.cancel(); } };
      item.stop = () => run.cancel();
      stage(label);
      try { await run.execute(); } catch (e) { if (item.state !== 'uploading') throw new Error('Cancelled'); throw new Refused(`This file couldn't be converted. Export it as an H.264 MP4 and add it again.`); }
      const type = webm ? 'video/webm' : 'video/mp4', blob = new Blob([output.target.buffer], { type });
      if (blob.size > LIMIT) { if (squeeze > 0.4 && !rewrap) continue; throw new Refused("This couldn't be made small enough to fit. Split it into shorter parts."); }
      return { ...about, blob, type, ext: webm ? 'webm' : 'mp4', copy: !rewrap, thumb: await poster(blob) };
    }
  } finally { input.dispose?.(); }
}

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
