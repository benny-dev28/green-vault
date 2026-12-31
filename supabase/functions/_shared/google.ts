// Checks a Google sign-in: that Google really signed it, for this site, just now, and for the page that asked.
const plain = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const parse = (s: string) => JSON.parse(new TextDecoder().decode(plain(s)));
// deno-lint-ignore no-explicit-any
let keys: { at: number; list: any[] } = { at: 0, list: [] };
export async function fromGoogle(jwt: string, site: string, secret: string) {
  const [h, p, s] = jwt.split('.');
  if (!s || jwt.length > 6000 || !/^[a-f0-9]{64}$/.test(secret)) return null;
  try {
    const head = parse(h), body = parse(p), now = Date.now() / 1000;
    if (Date.now() - keys.at > 3_600_000 || !keys.list.some((k) => k.kid === head.kid)) {
      if (Date.now() - keys.at < 10_000) return null;
      keys = { at: Date.now(), list: (await (await fetch(Deno.env.get('GOOGLE_CERTS') || 'https://www.googleapis.com/oauth2/v3/certs')).json()).keys };
    }
    const jwk = keys.list.find((k) => k.kid === head.kid);
    if (head.alg !== 'RS256' || !jwk) return null;
    const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    // The browser made up a secret and showed Google only its fingerprint, so a sign-in copied from elsewhere is useless here.
    const print = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret))), (b) => b.toString(16).padStart(2, '0')).join('');
    if (!(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, plain(s), new TextEncoder().encode(`${h}.${p}`))) || body.aud !== site || body.nonce !== print
      || !['https://accounts.google.com', 'accounts.google.com'].includes(body.iss) || body.exp < now - 30 || body.iat > now + 300 || body.email_verified !== true) return null;
    const email = String(body.email).trim().toLowerCase();
    // Google only vouches for who owns an address today when it runs the mailbox: Gmail, or a company's Google Workspace.
    return { email, name: String(body.name || email.split('@')[0]).replace(/\s+/g, ' ').trim().slice(0, 60), sure: email.endsWith('@gmail.com') || !!body.hd };
  } catch { return null; }
}
