import { describe, expect, it } from 'vitest';
import type { ImageStorage } from '../../src/ports/image-storage.js';

export interface StorageUnderTest {
  storage: ImageStorage;
  /** Sends the bytes to a signed upload URL, as a browser would. */
  upload(url: string, bytes: Buffer, type: string): Promise<number>;
}

/** The behaviour every image storage must have, run against the memory bucket, a fake S3 and SeaweedFS. */
export function storageContract(name: string, start: () => StorageUnderTest | Promise<StorageUnderTest>): void {
  describe(`image storage: ${name}`, () => {
    const key = () => `content/${Math.random().toString(36).slice(2)}/original`;
    const bytes = Buffer.from([1, 2, 3, 250, 0, 7]);

    it('reads back what it wrote', async () => {
      const { storage } = await start();
      const file = key();
      await storage.write(file, bytes, 'image/webp');
      expect((await storage.read(file))?.equals(bytes)).toBe(true);
    });

    it('answers null for a file that does not exist', async () => {
      const { storage } = await start();
      expect(await storage.read(key())).toBeNull();
    });

    it('removes files, ignores missing ones and accepts an empty list', async () => {
      const { storage } = await start();
      const [first, second] = [key(), key()];
      await storage.write(first, bytes, 'image/webp');
      await storage.write(second, bytes, 'image/webp');
      await storage.remove([first, key()]);
      await storage.remove([]);
      expect(await storage.read(first)).toBeNull();
      expect(await storage.read(second)).not.toBeNull();
    });

    it('signs an upload URL that takes the file', async () => {
      const { storage, upload } = await start();
      const file = key();
      const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), bytes]);
      const url = await storage.signUpload(file, 'image/png', png.length, 600);
      expect(await upload(url, png, 'image/png')).toBe(200);
      expect((await storage.read(file))?.equals(png)).toBe(true);
    });
  });
}
