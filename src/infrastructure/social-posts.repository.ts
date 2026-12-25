import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { Db } from './events.repository.js';

export interface SocialPost {
  id: string;
  provider: 'instagram';
  kind: 'daily_dish';
  caption: string;
  image_id: string;
  scheduled_at: string;
  published_at: string | null;
  status: 'scheduled' | 'published' | 'failed';
  last_error: string | null;
  archived_at: string | null;
}

function toPost(row: RowDataPacket): SocialPost {
  return {
    id: String(row['id']),
    provider: 'instagram',
    kind: 'daily_dish',
    caption: String(row['caption']),
    image_id: String(row['image_id']),
    scheduled_at: (row['scheduled_at'] as Date).toISOString(),
    published_at: (row['published_at'] as Date | null)?.toISOString() ?? null,
    status: row['status'] === 'publishing' ? 'scheduled' : (row['status'] as SocialPost['status']),
    last_error: row['last_error'] as string | null,
    archived_at: (row['archived_at'] as Date | null)?.toISOString() ?? null,
  };
}

export async function listPosts(db: Db, venueId: string): Promise<SocialPost[]> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT * FROM social_posts WHERE venue_id = ? AND archived_at IS NULL
      ORDER BY scheduled_at DESC, id LIMIT 100`,
    [venueId],
  );
  return rows.map(toPost);
}

/** The archived posts of the venue, the last archived first. */
export async function listArchivedPosts(db: Db, venueId: string): Promise<SocialPost[]> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT * FROM social_posts WHERE venue_id = ? AND archived_at IS NOT NULL
      ORDER BY archived_at DESC, id LIMIT 100`,
    [venueId],
  );
  return rows.map(toPost);
}

export async function readPost(db: Db, id: string): Promise<SocialPost> {
  const [rows] = await db.query<RowDataPacket[]>('SELECT * FROM social_posts WHERE id = ?', [id]);
  return toPost(rows[0] as RowDataPacket);
}

export async function insertPost(
  db: Db,
  post: { id: string; venueId: string; caption: string; imageId: string; scheduledAt: Date; by: string },
): Promise<void> {
  await db.query(
    'INSERT INTO social_posts (id, venue_id, caption, image_id, scheduled_at, created_by) VALUES (?, ?, ?, ?, ?, ?)',
    [post.id, post.venueId, post.caption, post.imageId, post.scheduledAt, post.by],
  );
}

/** Deletes a post that is waiting or failed. False when there is no such post. */
export async function deletePost(db: Db, venueId: string, id: string): Promise<boolean> {
  const [result] = await db.query<ResultSetHeader>(
    "DELETE FROM social_posts WHERE venue_id = ? AND id = ? AND status IN ('scheduled', 'failed')",
    [venueId, id],
  );
  return result.affectedRows > 0;
}

/** Archives a published post. False when there is no such post or it is archived already. */
export async function archivePost(db: Db, venueId: string, id: string, at: Date): Promise<boolean> {
  const [result] = await db.query<ResultSetHeader>(
    `UPDATE social_posts SET archived_at = ?
      WHERE venue_id = ? AND id = ? AND status = 'published' AND archived_at IS NULL`,
    [at, venueId, id],
  );
  return result.affectedRows > 0;
}

/** Schedules a failed post again. False when there is no such post. */
export async function rescheduleFailed(db: Db, venueId: string, id: string, at: Date): Promise<boolean> {
  const [result] = await db.query<ResultSetHeader>(
    `UPDATE social_posts SET status = 'scheduled', scheduled_at = ?, last_error = NULL
      WHERE venue_id = ? AND id = ? AND status = 'failed'`,
    [at, venueId, id],
  );
  return result.affectedRows > 0;
}

/** Takes the posts whose time has come, so no other worker publishes them. */
export async function claimDuePosts(tx: PoolConnection, now: Date): Promise<SocialPost[]> {
  const [rows] = await tx.query<RowDataPacket[]>(
    "SELECT * FROM social_posts WHERE status = 'scheduled' AND scheduled_at <= ? LIMIT 10 FOR UPDATE SKIP LOCKED",
    [now],
  );
  if (rows.length > 0) {
    await tx.query("UPDATE social_posts SET status = 'publishing', started_at = ? WHERE id IN (?)", [
      now,
      rows.map((row) => row['id']),
    ]);
  }
  return rows.map(toPost);
}

export async function markPublished(db: Db, id: string, at: Date): Promise<void> {
  await db.query("UPDATE social_posts SET status = 'published', published_at = ? WHERE id = ?", [at, id]);
}

export async function markFailed(db: Db, id: string, error: string): Promise<void> {
  await db.query("UPDATE social_posts SET status = 'failed', last_error = ? WHERE id = ?", [error, id]);
}

/** A stop in the middle leaves a post half done. Staff looks at Instagram and decides, so it never goes out twice. */
export async function failInterrupted(db: Db, startedBefore: Date): Promise<void> {
  await db.query(
    "UPDATE social_posts SET status = 'failed', last_error = 'interrupted' WHERE status = 'publishing' AND started_at < ?",
    [startedBefore],
  );
}
