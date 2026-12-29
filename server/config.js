import path from 'node:path';
import fs from 'node:fs';

if (fs.existsSync('.env')) process.loadEnvFile('.env');
const env = process.env;
const bool = (v, d) => (v === undefined || v === '' ? d : /^(1|true|yes|on)$/i.test(v));

export function loadConfig(over = {}) {
  const c = {
    port: Number(env.PORT || 3000),
    appUrl: (env.APP_URL || `http://localhost:${env.PORT || 3000}`).replace(/\/$/, ''),
    appName: env.APP_NAME || 'Green Vault',
    ownerName: env.OWNER_NAME || 'Owner',
    adminPassword: env.ADMIN_PASSWORD || '',
    dataDir: path.resolve(env.DATA_DIR || './data'),
    trustProxy: bool(env.TRUST_PROXY, false),
    storage: env.STORAGE || (env.S3_BUCKET ? 's3' : 'local'),
    transcode: bool(env.TRANSCODE, true),
    trashDays: Number(env.TRASH_DAYS || 30),
    s3: {
      endpoint: env.S3_ENDPOINT || undefined,
      region: env.S3_REGION || 'auto',
      bucket: env.S3_BUCKET,
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      forcePathStyle: bool(env.S3_FORCE_PATH_STYLE, false),
    },
    ...over,
  };
  if (c.adminPassword.length < 10) {
    throw new Error('Set ADMIN_PASSWORD to at least 10 characters before starting (see .env.example).');
  }
  if (c.storage === 's3') {
    for (const k of ['bucket', 'accessKeyId', 'secretAccessKey']) {
      if (!c.s3[k]) throw new Error(`Storage is set to s3 but the ${k} setting is missing (see .env.example).`);
    }
  }
  return c;
}
