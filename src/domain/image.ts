export const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

export type ImageType = (typeof IMAGE_TYPES)[number];

/** The biggest image the owner can upload, in bytes. */
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/** How long a signed upload URL works, in seconds. */
export const UPLOAD_URL_SECONDS = 600;

/** The width of the copy the public site shows. */
export const IMAGE_WIDTH = 1600;

/** An upload that was never confirmed is removed after this many hours. */
export const UNCONFIRMED_HOURS = 24;

const SIGNATURES: Record<ImageType, (bytes: Buffer) => boolean> = {
  'image/jpeg': (bytes) => bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])),
  'image/png': (bytes) => bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': (bytes) =>
    bytes.subarray(0, 4).equals(Buffer.from('RIFF')) && bytes.subarray(8, 12).equals(Buffer.from('WEBP')),
};

/** True when the first bytes are the signature of the type the upload claims, so no file is read as another type. */
export const matchesImageType = (type: ImageType, bytes: Buffer): boolean => SIGNATURES[type](bytes);

/** The key of the file the browser uploads and of the copy the public site shows. */
export const originalKey = (id: string): string => `content/${id}/original`;
export const imageKey = (id: string): string => `content/${id}/${IMAGE_WIDTH}.webp`;

/** The public address of a file in the bucket. Caddy serves /media from the bucket. */
export const mediaUrl = (key: string): string => `/media/${key}`;
