import type { RowDataPacket } from 'mysql2/promise';
import type { ImageType } from '../domain/image.js';
import type { Db } from './events.repository.js';

export interface MediaRow {
  id: string;
  mime: ImageType;
  status: 'pending' | 'ready';
  width: number | null;
}

export async function insertPendingMedia(
  db: Db,
  media: { id: string; venueId: string; mime: ImageType; bytes: number; by: string },
): Promise<void> {
  await db.query(
    "INSERT INTO media (id, venue_id, mime, bytes, status, created_by) VALUES (?, ?, ?, ?, 'pending', ?)",
    [media.id, media.venueId, media.mime, media.bytes, media.by],
  );
}

/** The media of the venue, locked until the transaction ends, or null. */
export async function lockMedia(db: Db, venueId: string, id: string): Promise<MediaRow | null> {
  const [rows] = await db.query<RowDataPacket[]>(
    'SELECT id, mime, status, width FROM media WHERE id = ? AND venue_id = ? FOR UPDATE',
    [id, venueId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    id: String(row['id']),
    mime: String(row['mime']) as ImageType,
    status: String(row['status']) as MediaRow['status'],
    width: row['width'] === null ? null : Number(row['width']),
  };
}

export async function markMediaReady(db: Db, id: string, size: { width: number; height: number; bytes: number }) {
  await db.query("UPDATE media SET status = 'ready', width = ?, height = ?, bytes = ? WHERE id = ?", [
    size.width,
    size.height,
    size.bytes,
    id,
  ]);
}

/** The ids of the uploads that were asked for before the given time and never confirmed. */
export async function listStaleUploads(db: Db, before: Date): Promise<string[]> {
  const [rows] = await db.query<RowDataPacket[]>(
    "SELECT id FROM media WHERE status = 'pending' AND created_at < ?",
    [before],
  );
  return rows.map((row) => String(row['id']));
}

export async function deleteMedia(db: Db, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await db.query('DELETE FROM media WHERE id IN (?)', [ids]);
}
