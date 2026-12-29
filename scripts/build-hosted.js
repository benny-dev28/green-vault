// Gathers the files for the versions that need no server of their own. Nothing is bundled.
//   dist/        the page hosted on claude.ai
//   dist-cloud/  the website that uses Supabase (settings in cloud/config.js, or SUPABASE_URL and SUPABASE_KEY)
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..'), at = (...p) => path.join(root, ...p);
const vendor = {
  'preact.js': 'htm/preact/standalone.module.js', 'archivo.woff2': '@fontsource-variable/archivo/files/archivo-latin-standard-normal.woff2', 'mediabunny.js': 'mediabunny/dist/bundles/mediabunny.min.mjs',
};
function build(out, layers, libs) {
  const dist = at(out);
  fs.rmSync(dist, { recursive: true, force: true });
  fs.mkdirSync(path.join(dist, 'vendor'), { recursive: true });
  fs.cpSync(at('public/js'), path.join(dist, 'js'), { recursive: true });
  fs.copyFileSync(at('public/style.css'), path.join(dist, 'style.css'));
  for (const l of layers) fs.cpSync(at(l), dist, { recursive: true });
  for (const [to, from] of Object.entries(libs)) fs.copyFileSync(at('node_modules', from), path.join(dist, 'vendor', to));
  return dist;
}
build('dist', ['hosted'], vendor);

const cloud = build('dist-cloud', ['hosted', 'cloud'], { ...vendor, 'supabase.js': '@supabase/supabase-js/dist/umd/supabase.js' });
fs.copyFileSync(at('public/icon.svg'), path.join(cloud, 'icon.svg'));
fs.writeFileSync(path.join(cloud, '.nojekyll'), '');
let config = fs.readFileSync(path.join(cloud, 'config.js'), 'utf8');
for (const k of ['SUPABASE_URL', 'SUPABASE_KEY']) if (process.env[k]) config = config.replace(new RegExp(`${k} = '[^']*'`), `${k} = '${process.env[k]}'`);
fs.writeFileSync(path.join(cloud, 'config.js'), config);
const url = /SUPABASE_URL = '([^']*)'/.exec(config)[1];
const page = path.join(cloud, 'index.html');
fs.writeFileSync(page, fs.readFileSync(page, 'utf8').replaceAll('{{SUPABASE_WS}}', url.replace(/^http/, 'ws')).replaceAll('{{SUPABASE}}', url));
