// Turns the tables in scripts/words-*.txt into one file for each language, in public/js/lang.
// Each row is the English wording, then es, fr, pt, de, ar, hi, zh, ru and ja, with | between them.
import fs from 'node:fs';
import path from 'node:path';

const here = import.meta.dirname, out = path.join(here, '../public/js/lang'), codes = ['es', 'fr', 'pt', 'de', 'ar', 'hi', 'zh', 'ru', 'ja'];
const rows = fs.readdirSync(here).filter((f) => /^words-\d+\.txt$/.test(f)).sort().flatMap((f) => fs.readFileSync(path.join(here, f), 'utf8').split('\n').filter(Boolean).map((l) => l.split('|')));
const holes = (s) => (s.match(/\{[nxt]\}/g) || []).sort().join();
for (const r of rows) if (r.length !== 10 || r.some((x) => !x) || r.some((x) => holes(x) !== holes(r[0]))) throw new Error(`This row doesn't line up: ${r[0]} ${r.map((x, i) => (holes(x) !== holes(r[0]) ? codes[i - 1] : '')).filter(Boolean)}`);
fs.mkdirSync(out, { recursive: true });
codes.forEach((c, i) => fs.writeFileSync(path.join(out, `${c}.js`), `export default ${JSON.stringify(Object.fromEntries(rows.map((r) => [r[0], r[i + 1]])), null, 0).replaceAll('","', '",\n"')};\n`));
console.log(`${rows.length} pieces of wording in ${codes.length + 1} languages`);
