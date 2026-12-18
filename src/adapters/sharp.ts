import sharp from 'sharp';
import type { ImageResizer } from '../ports/image-storage.js';
import { IMAGE_WIDTH } from '../domain/image.js';

/** Resizes uploads with sharp to WebP. It never makes an image bigger, and it drops the EXIF data. */
export function createSharpResizer(): ImageResizer {
  return {
    async resize(bytes) {
      try {
        const { data, info } = await sharp(bytes)
          .rotate()
          .resize({ width: IMAGE_WIDTH, withoutEnlargement: true })
          .webp()
          .toBuffer({ resolveWithObject: true });
        return { bytes: data, width: info.width, height: info.height };
      } catch {
        return null;
      }
    },
  };
}
