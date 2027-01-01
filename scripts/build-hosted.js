// Gathers the files for the versions that need no server of their own. The website's code is packed into a
// few small files, so a visitor waits for one trip instead of thirty.
//   dist/        the page hosted on claude.ai
//   dist-cloud/  the website that uses Supabase (settings in cloud/config.js, or SUPABASE_URL and SUPABASE_KEY)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { buildSync, transformSync } from 'esbuild';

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
fs.renameSync(path.join(cloud, 'archivo.woff2'), path.join(cloud, 'vendor/archivo.woff2')); // the same font, with only the weights and widths used here
// Spaces and long names go, what the code does stays. The video tools and the languages are still fetched when needed.
const small = (f, loader, more) => transformSync(fs.readFileSync(path.join(cloud, f), 'utf8'), { loader, minify: true, target: 'es2022', legalComments: 'none', ...more }).code.trim();
const packed = path.join(cloud, 'js-packed');
buildSync({ entryPoints: ['main', 'platform', 'backend'].map((f) => path.join(cloud, 'js', `${f}.js`)), outdir: packed, bundle: true, splitting: true, format: 'esm', minify: true, target: 'es2022', legalComments: 'none', chunkNames: '[name]-[hash]', external: ['../config.js', '../vendor/mediabunny.js', '../vendor/aac.js', './lang/*'] });
fs.mkdirSync(path.join(packed, 'lang'));
for (const f of fs.readdirSync(path.join(cloud, 'js/lang'))) fs.writeFileSync(path.join(packed, 'lang', f), small(`js/lang/${f}`, 'js', { format: 'esm' }));
// The look and the theme sit in the page itself, so the first screen shows as soon as the page arrives.
const look = small('style.css', 'css'), theme = small('js/theme.js', 'js');
fs.rmSync(path.join(cloud, 'js'), { recursive: true }); fs.renameSync(packed, path.join(cloud, 'js'));
for (const f of ['style.css', 'vendor/preact.js', 'vendor/htm.js']) fs.rmSync(path.join(cloud, f));
fs.writeFileSync(path.join(cloud, '.nojekyll'), '');
let config = fs.readFileSync(path.join(cloud, 'config.js'), 'utf8');
for (const k of ['SUPABASE_URL', 'SUPABASE_KEY', 'GOOGLE_CLIENT_ID']) if (process.env[k]) config = config.replace(new RegExp(`${k} = '[^']*'`), `${k} = '${process.env[k]}'`);
fs.writeFileSync(path.join(cloud, 'config.js'), config);
const url = /SUPABASE_URL = '([^']*)'/.exec(config)[1];
const page = path.join(cloud, 'index.html');
fs.writeFileSync(page, fs.readFileSync(page, 'utf8').replaceAll('{{SUPABASE_WS}}', url.replace(/^http/, 'ws')).replaceAll('{{STORAGE}}', url.replace(/^https:\/\/([a-z0-9]+)\.supabase\.co$/, 'https://$1.storage.supabase.co')).replaceAll('{{FILES}}', process.env.FILES_URL || 'https://s3.eu-central-003.backblazeb2.com').replaceAll('{{SUPABASE}}', url));

// What the first screen needs is fetched at once instead of being discovered step by step; each build has its own version.
const js = (f) => fs.readFileSync(path.join(cloud, 'js', f), 'utf8'), needs = (f, seen = new Set()) => { if (!seen.has(f)) { seen.add(f); for (const [, x] of js(f).matchAll(/(?:from|import)\s*"\.\/([\w.-]+\.js)"/g)) needs(x, seen); } return seen; };
const mods = fs.readdirSync(path.join(cloud, 'js')).filter((f) => f.endsWith('.js')).map((f) => `js/${f}`), door = [...needs('main.js')].map((f) => `js/${f}`);
const ahead = [...[...door, 'config.js'].map((f) => `<link rel="modulepreload" href="${f}">`), '<link rel="preload" href="vendor/supabase.js" as="script">', '<link rel="preload" href="vendor/archivo.woff2" as="font" type="font/woff2" crossorigin>', `<link rel="preconnect" href="${url}" crossorigin>`, `<link rel="preconnect" href="${process.env.FILES_URL || 'https://s3.eu-central-003.backblazeb2.com'}">`].join('\n');
let whole = fs.readFileSync(page, 'utf8');
const put = (a, b) => { if (!whole.includes(a)) throw new Error(`cloud/index.html no longer has ${a}`); whole = whole.replace(a, () => b); };
put('<script src="js/theme.js"></script>', `<script>${theme}</script>`);
put('<link rel="stylesheet" href="style.css">', `<style>${look}</style>`);
put("script-src 'self'", `script-src 'self' 'sha256-${crypto.createHash('sha256').update(theme).digest('base64')}'`);
put('<!--AHEAD-->', ahead);
fs.writeFileSync(page, whole);
const shell = ['./', 'config.js', 'icon.svg', 'manifest.webmanifest', 'icons/192.png', ...fs.readdirSync(path.join(cloud, 'covers')).map((f) => `covers/${f}`), ...mods, 'vendor/supabase.js', 'vendor/archivo.woff2'];
const hash = crypto.createHash('sha256');
for (const f of [...shell, 'vendor/mediabunny.js', 'vendor/aac.js', ...fs.readdirSync(path.join(cloud, 'js/lang')).map((f) => `js/lang/${f}`)]) hash.update(fs.readFileSync(path.join(cloud, f === './' ? 'index.html' : f)));
const sw = path.join(cloud, 'sw.js');
fs.writeFileSync(sw, fs.readFileSync(sw, 'utf8').replace('{{VERSION}}', hash.digest('hex').slice(0, 12)).replace('/*FILES*/', shell.map((f) => `'${f}'`).join(', ')));
