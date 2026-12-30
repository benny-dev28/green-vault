// Preact's html, with the wording of every element put into the chosen language on its way to the page.
// Names people typed themselves sit in elements marked translate="no", and are left alone.
import htm from '../vendor/htm.js';
import { h } from '../vendor/preact.js';
import { tr, speaking } from './lang.js';
export * from '../vendor/preact.js';

const SAID = ['title', 'aria-label', 'placeholder', 'alt'], plain = (x) => typeof x === 'string' || typeof x === 'number';
function draw(type, props, ...kids) {
  this[0] = 3; // tells htm not to keep finished pieces for next time, as the language may have changed by then
  if (typeof type !== 'string' || !speaking() || props?.translate === 'no') return h(type, props, ...kids);
  if (props) for (const k of SAID) if (typeof props[k] === 'string') { const to = tr(props[k]); if (to !== props[k]) props = { ...props, [k]: to }; }
  // Wording next to each other is one sentence, whatever it was put together from.
  const out = []; let text = null;
  const end = () => { if (text !== null) { out.push(tr(text)); text = null; } };
  for (const k of kids.flatMap((x) => (Array.isArray(x) && x.every(plain) ? x : [x]))) if (plain(k)) text = (text ?? '') + k; else { end(); out.push(k); }
  end();
  return h(type, props, ...out);
}
export const html = htm.bind(draw);
