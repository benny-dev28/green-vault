// Sends email through the owner's own mailbox (Gmail by default) over an encrypted connection.
// Needs two secrets: MAIL_USER, the address, and MAIL_PASS, an app password made for this site. With a mail service and an
// address of your own, MAIL_SERVER is the service, MAIL_USER the name it gave you and MAIL_FROM the address people see.
const USER = (Deno.env.get('MAIL_USER') || '').trim(), PASS = (Deno.env.get('MAIL_PASS') || '').replace(/\s/g, '');
const [HOST, PORT] = (Deno.env.get('MAIL_SERVER') || 'smtp.gmail.com:465').split(':');
const FROM = (Deno.env.get('MAIL_FROM') || USER).trim();
const CA = Deno.env.get('MAIL_CA'); // only for a mail server with its own certificate
export const SITE = Deno.env.get('SITE_URL') || 'https://greenvault27.github.io/';
export const mailReady = () => !!(USER && PASS);
export const isEmail = (s: unknown): s is string => typeof s === 'string' && s.length <= 254 && /^[^\s@<>"(),:;\\]+@[^\s@<>"(),:;\\]+\.[^\s@<>"(),:;\\]+$/.test(s);

const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (s: string) => { let t = ''; for (const b of enc.encode(s)) t += String.fromCharCode(b); return btoa(t); };
// Ordinary letters stay readable on the way (quoted-printable), because spam filters distrust mail that is all code.
const readable = (s: string) => s.replace(/\r\n/g, '\n').split('\n').map((text) => {
  const bytes = enc.encode(text); let out = '', row = '';
  bytes.forEach((b, i) => {
    const plain = (b > 32 && b < 127 && b !== 61) || (b === 32 && i < bytes.length - 1), coded = `=${b.toString(16).toUpperCase().padStart(2, '0')}`;
    if (row.length > 71) { out += `${row}=\r\n`; row = ''; }
    row += plain && !(b === 46 && !row) ? String.fromCharCode(b) : coded; // a line may not start with a dot
  });
  return out + row;
}).join('\r\n');
const line = (s: string, max = 120) => s.replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);
const header = (s: string) => (/^[\x20-\x7e]*$/.test(s) && !s.includes('=?') ? s : `=?UTF-8?B?${b64(s)}?=`);
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function write({ to, subject, heading, quote, text, button, href, foot }: Record<string, string>) {
  if (!isEmail(to) || !isEmail(FROM)) throw new Error('bad address');
  const plain = [heading, quote && `"${quote}"`, text, button && `${button}: ${href}`, foot].filter(Boolean).join('\n\n');
  // Codes and short notices look like a note from a person, because that is what spam filters trust most.
  const note = `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.6;color:#222">${text ? `<p>${esc(text)}</p>` : ''}<p style="font-size:22px"><b>${esc(heading)}</b></p>${foot ? `<p>${esc(foot)}</p>` : ''}<p>Green Vault</p></div>`;
  const page = !button && !quote ? note : `<!doctype html><html><body style="margin:0;padding:28px 14px;background:#f2f5f3;font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#16211b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center"><table role="presentation" width="100%" style="max-width:520px;background:#fff;border-radius:14px" cellpadding="0" cellspacing="0"><tr><td style="padding:28px 30px 30px">
<p style="margin:0 0 22px;font-size:16px;font-weight:700">Green <span style="color:#12824a">Vault</span></p>
<h1 style="margin:0 0 14px;font-size:20px;line-height:1.35">${esc(heading)}</h1>
${quote ? `<p style="margin:0 0 16px;padding:12px 16px;background:#f2f5f3;border-radius:10px;font-size:16px;line-height:1.5;white-space:pre-wrap">${esc(quote)}</p>` : ''}
${text ? `<p style="margin:0 0 16px;font-size:15px;line-height:1.5;color:#4d5a53">${esc(text)}</p>` : ''}
${button ? `<a href="${esc(href)}" style="display:inline-block;margin-top:6px;padding:12px 20px;background:#2fc87a;color:#06170d;border-radius:9px;font-size:15px;font-weight:600;text-decoration:none">${esc(button)}</a>` : ''}
</td></tr></table><p style="max-width:460px;margin:16px auto 0;font-size:12px;line-height:1.5;color:#77837c">${esc(foot || '')}</p></td></tr></table></body></html>`;
  const mark = crypto.randomUUID();
  const message = [
    `From: ${header('Green Vault')} <${FROM}>`, `To: <${to}>`, `Subject: ${header(line(subject))}`, `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`, // the mail server adds the Message-ID: one it didn't make itself looks forged
    'MIME-Version: 1.0', 'Auto-Submitted: auto-generated', `Content-Type: multipart/alternative; boundary="${mark}"`, '',
    `--${mark}`, 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable', '', readable(plain),
    `--${mark}`, 'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable', '', readable(page), `--${mark}--`, '',
  ].join('\r\n');

  return message;
}

// Logs in to the mailbox. Opening it early means a letter can leave the moment it is written.
export async function openMail() {
  if (!mailReady()) throw new Error('mail is not set up');
  const c = await Deno.connectTls({ hostname: HOST, port: Number(PORT), ...(CA && { caCerts: [CA] }) });
  let left = '', shut = false;
  const close = () => { if (!shut) { shut = true; clearTimeout(stop); try { c.close(); } catch { /* already closed */ } } }, stop = setTimeout(close, 20_000);
  const answer = async (want: string) => { // reads one whole reply, which may run over several lines
    for (;;) {
      const m = left.match(/^(?:\d{3}-[^\n]*\n)*(\d{3})(?: [^\n]*)?\n/);
      if (m) { left = left.slice(m[0].length); if (!m[1].startsWith(want)) throw new Error(`mail server said ${m[1]}`); return; }
      const b = new Uint8Array(4096), n = await c.read(b);
      if (n === null) throw new Error('mail server hung up');
      left += dec.decode(b.subarray(0, n)).replace(/\r/g, '');
    }
  };
  const tell = async (s: string) => { const b = enc.encode(s + '\r\n'); for (let at = 0; at < b.length;) at += await c.write(b.subarray(at)); };
  try {
    await answer('220');
    await tell(`EHLO ${new URL(SITE).hostname}`); await answer('250');
    await tell(`AUTH PLAIN ${b64(`\0${USER}\0${PASS}`)}`); await answer('235');
  } catch (e) { close(); throw e; }
  return {
    close,
    async send(letter: Record<string, string>) {
      try {
        const message = write(letter);
        await tell(`MAIL FROM:<${FROM}>\r\nRCPT TO:<${letter.to}>\r\nDATA`); // asked in one go, answered one by one
        await answer('250'); await answer('25'); await answer('354');
        await tell(message + '\r\n.'); await answer('250');
        await tell('QUIT').catch(() => {});
      } finally { close(); }
    },
  };
}
export const sendMail = async (letter: Record<string, string>) => { if (!isEmail(letter.to)) throw new Error('bad address'); await (await openMail()).send(letter); };
