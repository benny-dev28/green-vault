// After an upload finishes: read its details, make a thumbnail, and, when a browser couldn't
// play the original smoothly (ProRes, HEVC, MXF, 4K...), make a 1080p copy for watching.
// Originals are never changed; downloads always return the original.
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import { disposition, extOf, HttpError, inlineType } from './lib.js';

const run = promisify(execFile);
// Limits what ffmpeg will open, so a playlist disguised as a video can't make it fetch other addresses.
const SAFE = ['-protocol_whitelist', 'file,http,https,tcp,tls,crypto', '-format_whitelist',
  'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mxf,mpegts,mpeg,asf,flv,wav,mp3,aac,flac,ogg,aiff,image2,png_pipe,jpeg_pipe,tiff_pipe,bmp_pipe,webp_pipe,gif,psd_pipe,dpx_pipe,exr_pipe'];

async function probe(input) {
  const { stdout } = await run('ffprobe', ['-v', 'error', ...SAFE, '-print_format', 'json', '-show_format', '-show_streams', input],
    { timeout: 120_000, maxBuffer: 8e6 });
  const j = JSON.parse(stdout);
  const v = j.streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const a = j.streams.find((s) => s.codec_type === 'audio');
  const rot = Math.abs(Number(v?.side_data_list?.find((d) => d.rotation !== undefined)?.rotation || 0)) % 180 === 90;
  const [num, den] = (v?.avg_frame_rate || '0/1').split('/').map(Number);
  return {
    duration: Number(j.format.duration) || null,
    bitrate: Number(j.format.bit_rate) || 0,
    width: v ? (rot ? v.height : v.width) : null,
    height: v ? (rot ? v.width : v.height) : null,
    fps: den && num ? Math.round((num / den) * 1000) / 1000 : null,
    vcodec: v?.codec_name, pix: v?.pix_fmt, acodec: a?.codec_name, hasVideo: !!v, vindex: v?.index,
  };
}

// Sends a smaller MP4 of a video while it is being made. A couple at a time, and it stops when nobody is waiting for it.
let making = 0;
export async function sendSmaller(res, input, v, { short, bitrate }) {
  const side = [2160, 1440, 1080, 720, 540, 360].find((x) => x === Number(short)), rate = Math.min(16e6, Math.max(200_000, Number(bitrate) || 0));
  if (!side || v.kind !== 'video') throw new HttpError(400, "That size can't be made.");
  if (making >= 2) throw new HttpError(429, 'Two other videos are being made smaller right now. Try again in a minute.');
  making++;
  const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', ...SAFE, '-i', input, '-map', '0:v:0', '-map', '0:a:0?', '-vf', `scale='if(gt(iw,ih),-2,min(${side},iw))':'if(gt(iw,ih),min(${side},ih),-2)',scale=trunc(iw/2)*2:trunc(ih/2)*2`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-b:v', String(Math.round(rate)), '-maxrate', String(Math.round(rate * 1.4)), '-bufsize', String(Math.round(rate * 2)), '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-movflags', 'frag_keyframe+empty_moov+default_base_moof', '-f', 'mp4', 'pipe:1'], { stdio: ['ignore', 'pipe', 'ignore'] });
  res.set({ 'Content-Type': 'video/mp4', 'Content-Disposition': disposition(`${v.filename.replace(/\.[^.]+$/, '')} ${side}p.mp4`), 'Cache-Control': 'private, no-store' });
  await new Promise((ok) => {
    const end = () => { p.kill('SIGKILL'); ok(); };
    p.stdout.pipe(res, { end: false }); res.on('close', end); p.on('error', () => { res.destroy(); ok(); });
    p.on('close', (code) => { if (code === 0) res.end(); else res.destroy(); ok(); });
  }).finally(() => { making--; });
}

export function needsProxy(kind, filename, m) {
  const ext = extOf(filename);
  if (kind === 'image') return !inlineType(filename);
  if (kind === 'audio') return !['mp3', 'wav', 'm4a', 'flac', 'ogg', 'opus', 'aac'].includes(ext) || m.acodec === 'alac';
  if (kind !== 'video') return false;
  const small = Math.min(m.width, m.height) <= 1088 && m.bitrate <= 16e6;
  const audioOk = !m.acodec || ['aac', 'mp3', 'opus', 'vorbis'].includes(m.acodec);
  const mp4 = ['mp4', 'm4v', 'mov'].includes(ext) && m.vcodec === 'h264' && ['yuv420p', 'yuvj420p'].includes(m.pix);
  const webm = ext === 'webm' && ['vp8', 'vp9', 'av1'].includes(m.vcodec);
  return !(small && audioOk && (mp4 || webm));
}

function ffmpeg(args, onChild) {
  return new Promise((resolve, reject) => {
    const p = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
    onChild(p);
    let err = '';
    p.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err.trim() || `ffmpeg stopped (${code})`))));
  });
}

export function mediaWorker({ db, storage, config, log }) {
  const tmp = path.join(config.dataDir, 'tmp');
  let busy = false, stopped = false, child = null, idle = [];
  const track = (p) => { child = p; };

  async function process(v) {
    const set = (cols) => {
      const k = Object.keys(cols);
      db.raw.prepare(`UPDATE versions SET ${k.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(cols), v.id);
    };
    if (!['video', 'audio', 'image'].includes(v.kind)) return set({ proc: 'done' });
    set({ proc: 'running' });
    await fs.mkdir(tmp, { recursive: true });
    const files = [];
    const save = async (name, type) => {
      const src = path.join(tmp, name), key = `derived/${v.id}/${name.split('-').pop()}`;
      await storage.putFile(key, src, type);
      return { key, size: (await fs.stat(src)).size };
    };
    const out = (suffix) => { const f = `${v.id}-${suffix}`; files.push(path.join(tmp, f)); return f; };
    try {
      const input = await storage.input(v.key);
      const m = await probe(input);
      set({ duration: v.kind === 'image' ? null : m.duration, width: m.width, height: m.height, fps: v.kind === 'video' ? m.fps : null });
      let extra = 0;

      if (m.hasVideo && v.kind !== 'audio') {
        const f = out('thumb.jpg');
        const at = v.kind === 'video' ? ['-ss', String(Math.min((m.duration || 0) * 0.1, 10))] : [];
        await ffmpeg([...at, ...SAFE, '-i', input, '-map', `0:${m.vindex}`, '-frames:v', '1',
          '-vf', "scale='min(720,iw)':'min(720,ih)':force_original_aspect_ratio=decrease", '-q:v', '4', path.join(tmp, f)], track);
        const t = await save(f, 'image/jpeg');
        extra += t.size;
        set({ thumb_key: t.key, extra_size: extra });
      }

      if (config.transcode && needsProxy(v.kind, v.filename, m)) {
        let f, type, args;
        if (v.kind === 'video') {
          f = out('proxy.mp4'); type = 'video/mp4';
          args = ['-map', `0:${m.vindex}`, '-map', '0:a:0?',
            '-vf', "scale='if(gt(iw,ih),-2,min(1080,iw))':'if(gt(iw,ih),min(1080,ih),-2)',scale=trunc(iw/2)*2:trunc(ih/2)*2",
            '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-maxrate', '10M', '-bufsize', '20M', '-pix_fmt', 'yuv420p', '-g', '48',
            '-c:a', 'aac', '-b:a', '192k', '-ac', '2', '-movflags', '+faststart'];
        } else if (v.kind === 'audio') {
          f = out('proxy.m4a'); type = 'audio/mp4';
          args = ['-map', '0:a:0', '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart'];
        } else {
          f = out('proxy.jpg'); type = 'image/jpeg';
          args = ['-frames:v', '1', '-vf', "scale='min(3840,iw)':'min(3840,ih)':force_original_aspect_ratio=decrease", '-q:v', '2'];
        }
        await ffmpeg([...SAFE, '-i', input, ...args, path.join(tmp, f)], track);
        const p = await save(f, type);
        set({ proxy_key: p.key, extra_size: extra + p.size });
      }
      set({ proc: 'done' });
      // The file may have been deleted forever while this was running.
      if (!db.get('SELECT 1 FROM versions WHERE id = ?', v.id)) await storage.remove([`derived/${v.id}/thumb.jpg`, `derived/${v.id}/proxy.mp4`, `derived/${v.id}/proxy.m4a`, `derived/${v.id}/proxy.jpg`]);
    } finally {
      await Promise.all(files.map((f) => fs.rm(f, { force: true })));
    }
  }

  async function pump() {
    if (busy) return;
    busy = true;
    try {
      let v;
      while (!stopped && (v = db.get("SELECT * FROM versions WHERE proc = 'queued' ORDER BY created_at LIMIT 1"))) {
        try { await process(v); } catch (e) {
          if (stopped) break;
          log(`Could not process ${v.id}: ${e.message}`);
          db.run("UPDATE versions SET proc = 'failed' WHERE id = ?", v.id);
        }
      }
    } finally {
      busy = false;
      idle.splice(0).forEach((f) => f());
    }
  }

  db.run("UPDATE versions SET proc = 'queued' WHERE proc = 'running'");
  return {
    kick: () => { pump(); },
    whenIdle: () => (busy ? new Promise((r) => idle.push(r)) : Promise.resolve()),
    async stop() { stopped = true; child?.kill('SIGKILL'); if (busy) await new Promise((r) => idle.push(r)); },
  };
}
