import fs from 'node:fs/promises';
import path from 'node:path';
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import { env } from '../config/env.js';

let s3Client = null;
function getS3Client() {
  if (!s3Client) {
    s3Client = new S3Client({
      region: env.storage.s3Region,
      endpoint: env.storage.s3Endpoint || undefined,
      credentials: {
        accessKeyId: env.storage.s3AccessKeyId,
        secretAccessKey: env.storage.s3SecretAccessKey,
      },
      forcePathStyle: true,
    });
  }
  return s3Client;
}

export async function putEncryptedObject(storageKey, ciphertextBuffer) {
  if (env.storage.driver === 's3') {
    await getS3Client().send(
      new PutObjectCommand({
        Bucket: env.storage.s3Bucket,
        Key: storageKey,
        Body: ciphertextBuffer,
        ContentType: 'application/octet-stream',
      })
    );
    return;
  }

  const targetPath = path.resolve(env.storage.localDir, storageKey);
  if (!targetPath.startsWith(env.storage.localDir)) {
    throw new Error('Invalid storage key path');
  }
  await fs.mkdir(path.dirname(targetPath), { recursive: true });
  await fs.writeFile(targetPath, ciphertextBuffer);
}

export async function getEncryptedObject(storageKey) {
  if (env.storage.driver === 's3') {
    const resp = await getS3Client().send(
      new GetObjectCommand({
        Bucket: env.storage.s3Bucket,
        Key: storageKey,
      })
    );
    const chunks = [];
    for await (const chunk of resp.Body) {
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }

  const targetPath = path.resolve(env.storage.localDir, storageKey);
  if (!targetPath.startsWith(env.storage.localDir)) {
    throw new Error('Invalid storage key path');
  }
  return fs.readFile(targetPath);
}

export async function deleteEncryptedObject(storageKey) {
  if (env.storage.driver === 's3') {
    await getS3Client().send(
      new DeleteObjectCommand({
        Bucket: env.storage.s3Bucket,
        Key: storageKey,
      })
    );
    return;
  }
  const targetPath = path.resolve(env.storage.localDir, storageKey);
  await fs.rm(targetPath, { force: true });
}
