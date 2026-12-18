import type { ImageType } from '../domain/image.js';

/** Where the images live: an S3 bucket in the platform. */
export interface ImageStorage {
  /** A URL that takes one PUT of a file of this type and size until the seconds pass. */
  signUpload(key: string, type: ImageType, bytes: number, seconds: number): Promise<string>;
  /** The bytes of a file, or null when there is no such file. */
  read(key: string): Promise<Buffer | null>;
  write(key: string, bytes: Buffer, type: string): Promise<void>;
  /** Removes the files. A file that does not exist is not an error. */
  remove(keys: string[]): Promise<void>;
}

export interface ResizedImage {
  bytes: Buffer;
  width: number;
  height: number;
}

/** Turns an upload into the WebP copy the public site shows, without the metadata of the original. */
export interface ImageResizer {
  /** Null when the bytes are not an image that can be decoded. */
  resize(bytes: Buffer): Promise<ResizedImage | null>;
}
