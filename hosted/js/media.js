// Gets a file ready for storage that has a size limit for each file: reads its details, makes a thumbnail,
// and turns large or unusual video into an MP4 review copy, all inside the browser.
export class Refused extends Error {}

let LIMIT, TARGET, ANY; // set from the platform's limits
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
    const t = setTimeout(() => end(null), 10_000);
    v.muted = v.playsInline = true; v.preload = 'auto';
    v.onloadeddata = () => { v.currentTime = Math.min((duration || 0) * 0.1, 10) || 0.01; };
    v.onseeked = () => shrink(v, v.videoWidth, v.videoHeight, 720, 0.8).then(end, () => end(null));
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

async function media(file, ext, stage, item) {
  stage('Reading the file');
  const M = await mb();
  const input = new M.Input({ source: new M.BlobSource(file), formats: M.ALL_FORMATS });
  try {
    if (!(await input.canRead())) throw new Refused(`This .${ext} file can't be read in a browser. Export it as an H.264 MP4 and add it again.`);
    const video = await input.getPrimaryVideoTrack(), audio = await input.getPrimaryAudioTrack();
    const duration = await input.computeDuration();
    if (!video && !audio) throw new Refused('There is no picture or sound in this file.');
    const about = { kind: video ? 'video' : 'audio', duration };
    if (video) {
      about.width = await video.getDisplayWidth(); about.height = await video.getDisplayHeight();
      about.fps = tidyRate((await video.computePacketStats(120)).averagePacketRate);
    }
    const vcodec = await video?.getCodec(), acodec = await audio?.getCodec();
    const asIs = video && file.size <= LIMIT && ((['mp4', 'm4v'].includes(ext) && vcodec === 'avc' && (!audio || ['aac', 'mp3'].includes(acodec))) || (ext === 'webm' && ['vp8', 'vp9', 'av1'].includes(vcodec)));
    if (asIs) return { ...about, blob: file, type: ext === 'webm' ? 'video/webm' : 'video/mp4', thumb: await videoThumb(file, duration) };
    if (video && !(await video.canDecode())) throw new Refused(`Your browser can't read this video's format${vcodec ? ` (${vcodec})` : ', such as ProRes'}. Export it as an H.264 MP4 and add it again.`);

    // A small file that only has the wrong wrapper is re-wrapped without touching the picture.
    const rewrap = video && vcodec === 'avc' && file.size <= LIMIT * 0.95;
    const sound = audio && await M.getFirstEncodableAudioCodec(['aac', 'opus'], { bitrate: 128_000 });
    for (let squeeze = 1; ; squeeze *= 0.7) {
      const audioRate = video ? (duration > 300 ? 64_000 : 112_000) : Math.min(192_000, (TARGET * 8) / duration);
      const room = Math.min(8e6, (TARGET * 8 * squeeze) / duration - (audio ? audioRate : 0));
      if (video && !rewrap && room < 300_000) throw new Refused(`This video is ${Math.round(duration / 60)} minutes long, too long to fit here. Trim or split it into parts under ${Math.floor((TARGET * 8) / 364_000 / 60)} minutes.`);
      if (!video && audioRate < 48_000) throw new Refused('This recording is too long to fit here. Split it into parts.');
      const short = room > 2.6e6 ? 1080 : room > 1e6 ? 720 : room > 5e5 ? 540 : 360;
      const side = Math.min(short, about.width || 0, about.height || 0), even = side - (side % 2);
      const codec = video && !rewrap && await M.getFirstEncodableVideoCodec(['avc', 'vp9', 'av1', 'vp8'], { width: 1280, height: 720, bitrate: Math.round(room) });
      if (video && !rewrap && !codec) throw new Refused(`This browser can't convert video. Try Chrome, Edge or Safari, or add an MP4 under ${mbs(LIMIT)}.`);
      const webm = ['vp8', 'vp9'].includes(codec);
      const output = new M.Output({ format: webm ? new M.WebMOutputFormat() : new M.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new M.BufferTarget() });
      const run = await M.Conversion.init({
        input, output, showWarnings: false,
        video: rewrap ? {} : { ...(about.width >= about.height ? { height: even } : { width: even }), bitrate: Math.round(room), codec, forceTranscode: true },
        audio: audio ? (rewrap && ['aac', 'mp3'].includes(acodec) ? {} : sound ? { codec: webm ? 'opus' : sound, bitrate: Math.round(audioRate) } : { discard: true }) : {},
      });
      if (!run.isValid || (video && run.discardedTracks.some((d) => d.track === video))) throw new Refused(`Your browser can't convert this file. Export it as an H.264 MP4 under ${mbs(LIMIT)} and add it again.`);
      const label = rewrap ? 'Getting it ready' : video ? `Making a ${side}p review copy` : 'Converting the sound';
      run.onProgress = (p) => { try { stage(`${label}, ${Math.round(p * 100)}%`, p * 0.9); } catch { run.cancel(); } };
      item.stop = () => run.cancel();
      stage(label);
      try { await run.execute(); } catch (e) { if (item.state !== 'uploading') throw new Error('Cancelled'); throw new Refused(`This file couldn't be converted. Export it as an H.264 MP4 and add it again.`); }
      const type = webm ? 'video/webm' : 'video/mp4', blob = new Blob([output.target.buffer], { type });
      if (blob.size > LIMIT) { if (squeeze > 0.4 && !rewrap) continue; throw new Refused("This couldn't be made small enough to fit. Split it into shorter parts."); }
      return { ...about, blob, type, ext: webm ? 'webm' : 'mp4', copy: !rewrap, thumb: video ? await videoThumb(blob, duration) : null };
    }
  } finally { input.dispose?.(); }
}

const SOUND = { mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac', ogg: 'audio/ogg', opus: 'audio/ogg' };
const kindOf = (ext) => (VIDEO.includes(ext) ? 'video' : AUDIO.includes(ext) ? 'audio' : IMAGE[ext] ? 'image' : 'file');

export async function prepare(file, stage, item, limits) {
  LIMIT = limits.file; TARGET = limits.target; ANY = limits.any;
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
