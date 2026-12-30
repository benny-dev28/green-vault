// The interface in other languages. The code is written in English, and every piece of wording is looked up just
// before it is drawn. {n} stands for a number, {x} for a name that stays as it is, {t} for wording that is looked up too.
export const LANGS = [['en', 'English'], ['es', 'Español'], ['fr', 'Français'], ['pt', 'Português'], ['de', 'Deutsch'], ['ar', 'العربية'], ['hi', 'हिन्दी'], ['zh', '中文'], ['ru', 'Русский'], ['ja', '日本語']];
let words = null, shapes = [];
const memo = new Map(), page = document.documentElement;
export const lang = () => page.lang || 'en';
export const speaking = () => !!words;

export async function speak(code) {
  let next = null;
  if (code !== 'en') next = (await import(`./lang/${code}.js`)).default;
  words = next; memo.clear();
  shapes = !words ? [] : Object.entries(words).filter(([k]) => /\{[xt]\}/.test(k)).map(([k, to]) => ({
    to, kinds: [...k.matchAll(/\{([nxt])\}/g)].map((m) => m[1]), size: k.replace(/\{.\}/g, '').length,
    re: new RegExp(`^${k.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{n\}/g, '([\\d][\\d.,:]*)').replace(/\{[xt]\}/g, '([^]+?)')}$`),
  })).sort((a, b) => b.size - a.size);
  page.lang = code; page.dir = code === 'ar' ? 'rtl' : 'ltr';
}
const fill = (to, kinds, got) => { const bin = { n: [], x: [], t: [] }; kinds.forEach((k, i) => bin[k].push(k === 't' ? tr(got[i]) : got[i])); return to.replace(/\{([nxt])\}/g, (_, k) => bin[k].shift() ?? ''); };
function look(s) {
  if (Object.hasOwn(words, s)) return words[s];
  const nums = [], k = s.replace(/\d[\d.,:]*\d|\d/g, (m) => { nums.push(m); return '{n}'; });
  if (nums.length && Object.hasOwn(words, k)) return fill(words[k], nums.map(() => 'n'), nums);
  for (const p of shapes) { const m = p.re.exec(s); if (m) return fill(p.to, p.kinds, m.slice(1)); }
  return null;
}
// Longer wording is often made of smaller pieces, so it is taken apart when the whole isn't known.
function pieces(s) {
  for (const [cut, glue, all] of [['\n', '\n'], [' · ', ' · '], [/(?<=[.!?…]) /, ' ', true], [', ', ', ', true]]) {
    const list = s.split(cut); if (list.length < 2) continue;
    const done = list.map((x) => (/[A-Za-z]{2}/.test(x) ? look(x) : x));
    if (all ? done.every((x) => x !== null) : done.some((x) => x !== null)) return done.map((x, i) => x ?? pieces(list[i]) ?? list[i]).join(glue);
  }
  return null;
}
export function tr(s) {
  if (!words || typeof s !== 'string' || !/[A-Za-z]{2}/.test(s)) return s;
  if (memo.has(s)) return memo.get(s);
  const [, before, core, after] = /^(\s*)([^]*?)(\s*)$/.exec(s), got = look(core) ?? pieces(core);
  if (got === null) globalThis.unknownWords?.add(core); // only listened to while testing
  if (memo.size > 6000) memo.clear();
  const out = got === null ? s : before + got + after;
  memo.set(s, out);
  return out;
}
