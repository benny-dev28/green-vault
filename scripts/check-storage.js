// Checks the bucket settings end to end and sets the browser-upload (CORS) rule.
import { PutBucketCorsCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { loadConfig } from '../server/config.js';
import { s3Storage } from '../server/storage/s3.js';

const c = loadConfig();
if (c.storage !== 's3') { console.log('Storage is set to local disk, so there is no bucket to check.'); process.exit(0); }
const origin = new URL(c.appUrl).origin;
const rules = [{ AllowedOrigins: [origin], AllowedMethods: ['PUT', 'GET', 'HEAD'], AllowedHeaders: ['*'], MaxAgeSeconds: 3600 }];
const s = await s3Storage(c.s3);
const key = `check-${Date.now()}`;
const step = async (name, fn) => { try { await fn(); console.log(`ok    ${name}`); } catch (e) { console.log(`FAIL  ${name}: ${e.name} ${e.message}`); throw e; } };
try {
  await step('write a file', () => s.client.send(new PutObjectCommand({ Bucket: s.bucket, Key: key, Body: 'hello' })));
  await step('read it back with a signed link', async () => { const r = await fetch(await s.url(key, {})); if (!r.ok || (await r.text()) !== 'hello') throw new Error(`status ${r.status}`); });
  await step('refuse the public without a link', async () => {
    const r = await fetch((await s.url(key, {})).split('?')[0]);
    if (r.ok) throw new Error('This bucket is public. Turn public access off before using it.');
  });
  await step('delete it', () => s.remove([key]));
} catch { process.exit(1); }
try {
  await s.client.send(new PutBucketCorsCommand({ Bucket: s.bucket, CORSConfiguration: { CORSRules: rules } }));
  console.log(`ok    allow browser uploads from ${origin}`);
} catch (e) {
  console.log(`\nCould not set the browser upload rule automatically (${e.name}). In your bucket's CORS settings, paste:\n${JSON.stringify(rules, null, 2)}`);
}
