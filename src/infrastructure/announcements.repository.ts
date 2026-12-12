import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { Db } from './events.repository.js';

export interface AnnouncementData {
  text_es: string;
  text_gl: string;
  active: boolean;
  ends_at: string | null;
}

export interface Announcement extends AnnouncementData {
  id: string;
  updated_by: string;
  updated_at: string;
}

const iso = (value: unknown): string | null => (value === null ? null : (value as Date).toISOString());

function toAnnouncement(row: RowDataPacket): Announcement {
  return {
    id: String(row['id']),
    text_es: String(row['text_es']),
    text_gl: String(row['text_gl']),
    active: Boolean(row['active']),
    ends_at: iso(row['ends_at']),
    updated_by: String(row['updated_by']),
    updated_at: String(iso(row['updated_at'])),
  };
}

const values = (data: AnnouncementData, by: string) => [
  data.text_es,
  data.text_gl,
  data.active,
  data.ends_at === null ? null : new Date(data.ends_at),
  by,
];

export async function insertAnnouncement(db: Db, venueId: string, id: string, data: AnnouncementData, by: string) {
  await db.query(
    'INSERT INTO announcements (id, venue_id, text_es, text_gl, active, ends_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [id, venueId, ...values(data, by)],
  );
}

export async function updateAnnouncement(db: Db, venueId: string, id: string, data: AnnouncementData, by: string) {
  await db.query(
    `UPDATE announcements SET text_es = ?, text_gl = ?, active = ?, ends_at = ?, updated_by = ?,
       updated_at = CURRENT_TIMESTAMP(3) WHERE venue_id = ? AND id = ?`,
    [...values(data, by), venueId, id],
  );
}

export async function readAnnouncement(db: Db, venueId: string, id: string): Promise<Announcement | null> {
  const [rows] = await db.query<RowDataPacket[]>('SELECT * FROM announcements WHERE venue_id = ? AND id = ?', [
    venueId,
    id,
  ]);
  return rows[0] ? toAnnouncement(rows[0]) : null;
}

export async function deleteAnnouncement(db: Db, venueId: string, id: string): Promise<boolean> {
  const [result] = await db.query<ResultSetHeader>('DELETE FROM announcements WHERE venue_id = ? AND id = ?', [
    venueId,
    id,
  ]);
  return result.affectedRows > 0;
}

/** Every announcement of the venue, or only the active ones that have not ended at a moment, newest first. */
export async function listAnnouncements(db: Db, venueId: string, liveAt?: Date): Promise<Announcement[]> {
  const live = liveAt ? ' AND active = TRUE AND (ends_at IS NULL OR ends_at > ?)' : '';
  const params: (string | Date)[] = liveAt ? [venueId, liveAt] : [venueId];
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT * FROM announcements WHERE venue_id = ?${live} ORDER BY updated_at DESC, id ASC`,
    params,
  );
  return rows.map(toAnnouncement);
}
