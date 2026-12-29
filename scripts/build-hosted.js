// Gathers the files for the version hosted on claude.ai into dist/. Nothing is bundled.
import fs from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..'), dist = path.join(root, 'dist');
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(path.join(dist, 'vendor'), { recursive: true });
fs.cpSync(path.join(root, 'public/js'), path.join(dist, 'js'), { recursive: true });
fs.copyFileSync(path.join(root, 'public/style.css'), path.join(dist, 'style.css'));
fs.cpSync(path.join(root, 'hosted'), dist, { recursive: true });
for (const [to, from] of Object.entries({
  'preact.js': 'htm/preact/standalone.module.js', 'archivo.woff2': '@fontsource-variable/archivo/files/archivo-latin-standard-normal.woff2', 'mediabunny.js': 'mediabunny/dist/bundles/mediabunny.min.mjs',
})) fs.copyFileSync(path.join(root, 'node_modules', from), path.join(dist, 'vendor', to));
