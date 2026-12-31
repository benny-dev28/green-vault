// Gathers the files for the versions that need no server of their own. Nothing is bundled.
//   dist/        the page hosted on claude.ai
//   dist-cloud/  the website that uses Supabase (settings in cloud/config.js, or SUPABASE_URL and SUPABASE_KEY)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const root = path.join(import.meta.dirname, '..'), at = (...p) => path.join(root, ...p);
const vendor = {
  'preact.js': 'htm/preact/standalone.module.js', 'htm.js': 'htm/dist/htm.module.js', 'archivo.woff2': '@fontsource-variable/archivo/files/archivo-latin-standard-normal.woff2', 'mediabunny.js': 'mediabunny/dist/bundles/mediabunny.min.mjs', 'aac.js': '@mediabunny/aac-encoder/dist/bundles/mediabunny-aac-encoder.min.mjs',
};
function build(out, layers, libs) {
  const dist = at(out);
  fs.rmSync(dist, { recursive: true, force: true });
  fs.mkdirSync(path.join(dist, 'vendor'), { recursive: true });
  fs.cpSync(at('public/js'), path.join(dist, 'js'), { recursive: true });
  fs.cpSync(at('public/covers'), path.join(dist, 'covers'), { recursive: true });
  fs.copyFileSync(at('public/style.css'), path.join(dist, 'style.css'));
  for (const l of layers) fs.cpSync(at(l), dist, { recursive: true });
  for (const [to, from] of Object.entries(libs)) fs.copyFileSync(at('node_modules', from), path.join(dist, 'vendor', to));
  // The sound encoder looks for its parent library by name; point it at the copy beside it.
  const aac = path.join(dist, 'vendor/aac.js');
  fs.writeFileSync(aac, fs.readFileSync(aac, 'utf8').replace(/from\s*(['"])mediabunny\1/g, 'from"./mediabunny.js"'));
  return dist;
}
build('dist', ['hosted'], vendor);

const cloud = build('dist-cloud', ['hosted', 'cloud'], { ...vendor, 'supabase.js': '@supabase/supabase-js/dist/umd/supabase.js' });
fs.copyFileSync(at('public/icon.svg'), path.join(cloud, 'icon.svg'));
fs.writeFileSync(path.join(cloud, '.nojekyll'), '');
let config = fs.readFileSync(path.join(cloud, 'config.js'), 'utf8');
for (const k of ['SUPABASE_URL', 'SUPABASE_KEY', 'GOOGLE_CLIENT_ID']) if (process.env[k]) config = config.replace(new RegExp(`${k} = '[^']*'`), `${k} = '${process.env[k]}'`);
fs.writeFileSync(path.join(cloud, 'config.js'), config);
const url = /SUPABASE_URL = '([^']*)'/.exec(config)[1];
const page = path.join(cloud, 'index.html');
fs.writeFileSync(page, fs.readFileSync(page, 'utf8').replaceAll('{{SUPABASE_WS}}', url.replace(/^http/, 'ws')).replaceAll('{{STORAGE}}', url.replace(/^https:\/\/([a-z0-9]+)\.supabase\.co$/, 'https://$1.storage.supabase.co')).replaceAll('{{FILES}}', process.env.FILES_URL || 'https://s3.eu-central-003.backblazeb2.com').replaceAll('{{SUPABASE}}', url));

// Fetch every module at once instead of discovering them one after another, and give each build its own version.
const mods = fs.readdirSync(path.join(cloud, 'js')).filter((f) => f.endsWith('.js') && !['media.js', 'theme.js'].includes(f)).map((f) => `js/${f}`);
const ahead = [...mods, 'config.js', 'vendor/preact.js', 'vendor/htm.js'].map((f) => `<link rel="modulepreload" href="${f}">`).join('\n');
fs.writeFileSync(page, fs.readFileSync(page, 'utf8').replace('<!--AHEAD-->', `${ahead}\n<link rel="preconnect" href="${url}" crossorigin>`));
const shell = ['./', 'config.js', 'style.css', 'icon.svg', 'manifest.webmanifest', 'icons/192.png', ...fs.readdirSync(path.join(cloud, 'covers')).map((f) => `covers/${f}`), 'js/theme.js', 'js/media.js', ...mods, 'vendor/preact.js', 'vendor/htm.js', 'vendor/supabase.js', 'vendor/archivo.woff2'];
const hash = crypto.createHash('sha256');
for (const f of [...shell, 'vendor/mediabunny.js', 'vendor/aac.js', ...fs.readdirSync(path.join(cloud, 'js/lang')).map((f) => `js/lang/${f}`)]) hash.update(fs.readFileSync(path.join(cloud, f === './' ? 'index.html' : f)));
const sw = path.join(cloud, 'sw.js');
fs.writeFileSync(sw, fs.readFileSync(sw, 'utf8').replace('{{VERSION}}', hash.digest('hex').slice(0, 12)).replace('/*FILES*/', shell.map((f) => `'${f}'`).join(', ')));
