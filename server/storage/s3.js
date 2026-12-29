// Any S3-compatible bucket: Cloudflare R2, Backblaze B2, Amazon S3, Wasabi, MinIO.
// Browsers upload to and stream from the bucket directly using short-lived signed links.
import fs from 'node:fs';
import {
  S3Client, CreateMultipartUploadCommand, UploadPartCommand, ListPartsCommand, CompleteMultipartUploadCommand,
  AbortMultipartUploadCommand, GetObjectCommand, PutObjectCommand, DeleteObjectCommand, ListObjectsV2Command,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

export async function s3Storage(cfg) {
  const Bucket = cfg.bucket;
  const s3 = new S3Client({
    region: cfg.region, endpoint: cfg.endpoint, forcePathStyle: cfg.forcePathStyle,
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
    // R2 and B2 reject the SDK's newer default checksums on some calls.
    requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
  });
  const sign = (cmd, expiresIn) => getSignedUrl(s3, cmd, { expiresIn });

  async function parts(Key, UploadId) {
    const out = [];
    let PartNumberMarker;
    do {
      const r = await s3.send(new ListPartsCommand({ Bucket, Key, UploadId, PartNumberMarker }));
      out.push(...(r.Parts || []));
      PartNumberMarker = r.IsTruncated ? r.NextPartNumberMarker : undefined;
    } while (PartNumberMarker);
    return out;
  }

  return {
    type: 's3',
    client: s3,
    bucket: Bucket,
    origin: new URL(await sign(new GetObjectCommand({ Bucket, Key: 'x' }), 60)).origin,
    async createUpload(Key) {
      return (await s3.send(new CreateMultipartUploadCommand({ Bucket, Key, ContentType: 'application/octet-stream' }))).UploadId;
    },
    partUrl: (Key, UploadId, PartNumber) => sign(new UploadPartCommand({ Bucket, Key, UploadId, PartNumber }), 6 * 3600),
    async listParts(key, id) { return (await parts(key, id)).map((p) => ({ n: p.PartNumber, size: p.Size })); },
    async completeUpload(Key, UploadId) {
      const Parts = (await parts(Key, UploadId)).map(({ PartNumber, ETag }) => ({ PartNumber, ETag }));
      await s3.send(new CompleteMultipartUploadCommand({ Bucket, Key, UploadId, MultipartUpload: { Parts } }));
    },
    async abortUpload(Key, UploadId) {
      await s3.send(new AbortMultipartUploadCommand({ Bucket, Key, UploadId })).catch((e) => { if (e.name !== 'NoSuchUpload') throw e; });
    },
    async putFile(Key, src, ContentType) {
      await s3.send(new PutObjectCommand({
        Bucket, Key, ContentType, ContentLength: fs.statSync(src).size, Body: fs.createReadStream(src),
      }));
    },
    async remove(keys) { for (const Key of keys) await s3.send(new DeleteObjectCommand({ Bucket, Key })); },
    async list(Prefix) { return ((await s3.send(new ListObjectsV2Command({ Bucket, Prefix }))).Contents || []).map((o) => o.Key).sort(); },
    url: (Key, { type, disposition, expires = 6 * 3600 }) => sign(new GetObjectCommand({
      Bucket, Key, ResponseContentType: type, ResponseContentDisposition: disposition,
    }), expires),
    input: (Key) => sign(new GetObjectCommand({ Bucket, Key }), 24 * 3600),
  };
}
