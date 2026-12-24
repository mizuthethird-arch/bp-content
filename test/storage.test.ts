import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createS3Storage } from '../src/adapters/s3.js';
import { startFakeS3, type FakeS3 } from './support/fake-s3.js';
import { createMemoryStorage } from './support/memory-storage.js';
import { storageContract } from './support/storage-contract.js';

const putTo = async (url: string, bytes: Buffer, type: string): Promise<number> =>
  (await fetch(url, { method: 'PUT', headers: { 'content-type': type }, body: bytes })).status;

storageContract('memory bucket', () => {
  const storage = createMemoryStorage();
  return {
    storage,
    async upload(url, bytes) {
      storage.files.set(decodeURIComponent(new URL(url).pathname.replace('/bp-media/', '')), bytes);
      return 200;
    },
  };
});

describe('S3 storage on a fake S3 server', () => {
  let fake: FakeS3;
  beforeAll(async () => {
    fake = await startFakeS3('bp-media');
  });
  afterAll(async () => {
    await fake.stop();
  });

  const settings = () => ({
    endpoint: fake.url,
    publicEndpoint: fake.url,
    bucket: 'bp-media',
    accessKeyId: 'bp-content',
    secretAccessKey: 'secret',
  });

  storageContract('S3 adapter on a fake server', () => ({
    storage: createS3Storage(settings()),
    upload: (url, bytes, type) => putTo(fake.url + url, bytes, type),
  }));

  it('signs the upload as a path of the host the panel is on, for 10 minutes, with the content type', async () => {
    const storage = createS3Storage({ ...settings(), publicEndpoint: 'https://media.bp.localhost' });
    const signed = await storage.signUpload('content/m/original', 'image/jpeg', 1234, 600);
    expect(signed.startsWith('/bp-media/')).toBe(true);
    const url = new URL(signed, 'https://any.test');
    expect(url.pathname).toBe('/bp-media/content/m/original');
    expect(url.searchParams.get('X-Amz-Expires')).toBe('600');
    expect(url.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/);
    expect(url.searchParams.get('X-Amz-SignedHeaders')).toContain('content-type');
  });

  it('passes on an error that is not a missing file', async () => {
    const broken = createS3Storage({ ...settings(), endpoint: 'http://127.0.0.1:1' });
    await expect(broken.read('content/m/original')).rejects.toThrow();
  });
});
