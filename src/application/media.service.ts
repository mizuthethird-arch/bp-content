import { randomUUID } from 'node:crypto';
import { withTransaction, type DbPool } from '@barpraza/service-kit';
import {
  IMAGE_WIDTH,
  MAX_IMAGE_BYTES,
  UNCONFIRMED_HOURS,
  UPLOAD_URL_SECONDS,
  imageKey,
  matchesImageType,
  mediaUrl,
  originalKey,
  type ImageType,
} from '../domain/image.js';
import {
  deleteMedia,
  insertPendingMedia,
  listStaleUploads,
  lockMedia,
  markMediaReady,
} from '../infrastructure/media.repository.js';
import type { ImageResizer, ImageStorage } from '../ports/image-storage.js';
import { audit, type Actor } from './actor.js';

export interface UploadTicket {
  media_id: string;
  upload_url: string;
  expires_at: string;
}

export interface Image {
  id: string;
  url: string;
  content_type: 'image/webp';
}

export type ConfirmResult = Image | { invalid: string } | null;

export interface MediaService {
  requestUpload(actor: Actor, type: ImageType, bytes: number): Promise<UploadTicket>;
  confirm(actor: Actor, id: string): Promise<ConfirmResult>;
  /** Deletes the uploads that were never confirmed within 24 hours. Answers how many it removed. */
  removeUnconfirmed(): Promise<number>;
}

const viewOf = (id: string): Image => ({ id, url: mediaUrl(imageKey(id)), content_type: 'image/webp' });

/**
 * Images for events and pages go straight from the browser to the bucket with a signed URL. Confirming checks the
 * file, makes the 1600 px WebP copy without metadata and removes the original.
 */
export function createMediaService(deps: {
  pool: DbPool;
  storage: ImageStorage;
  resizer: ImageResizer;
  now?: () => Date;
}): MediaService {
  const { pool, storage, resizer } = deps;
  const now = deps.now ?? (() => new Date());

  return {
    async requestUpload(actor, type, bytes) {
      const id = randomUUID();
      await insertPendingMedia(pool, { id, venueId: actor.venueId, mime: type, bytes, by: actor.name });
      const uploadUrl = await storage.signUpload(originalKey(id), type, bytes, UPLOAD_URL_SECONDS);
      const expiresAt = new Date(now().getTime() + UPLOAD_URL_SECONDS * 1000).toISOString();
      return { media_id: id, upload_url: uploadUrl, expires_at: expiresAt };
    },

    async confirm(actor, id) {
      const media = await withTransaction(pool, (tx) => lockMedia(tx, actor.venueId, id));
      if (media === null) return null;
      if (media.status === 'ready') return viewOf(id);
      const original = await storage.read(originalKey(id));
      if (original === null) return { invalid: 'The image was not uploaded' };
      if (original.length > MAX_IMAGE_BYTES) return { invalid: 'The image is bigger than 8 MB' };
      if (!matchesImageType(media.mime, original)) return { invalid: 'The file is not an image of the type it claims' };
      const image = await resizer.resize(original);
      if (image === null) return { invalid: 'The file is not an image of the type it claims' };
      await storage.write(imageKey(id), image.bytes, 'image/webp');
      await withTransaction(pool, async (tx) => {
        await markMediaReady(tx, id, { width: image.width, height: image.height, bytes: image.bytes.length });
        await audit(tx, actor, {
          action: 'content.image_uploaded',
          entity: 'media',
          entityId: id,
          data: { width: String(Math.min(image.width, IMAGE_WIDTH)) },
        });
      });
      await storage.remove([originalKey(id)]);
      return viewOf(id);
    },

    async removeUnconfirmed() {
      const before = new Date(now().getTime() - UNCONFIRMED_HOURS * 3600 * 1000);
      const stale = await listStaleUploads(pool, before);
      await storage.remove(stale.map(originalKey));
      await deleteMedia(pool, stale);
      return stale.length;
    },
  };
}
