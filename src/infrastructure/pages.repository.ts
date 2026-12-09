import type { RowDataPacket } from 'mysql2/promise';
import type { Db } from './events.repository.js';

export interface PageVersion {
  locale: string;
  draft_md: string;
  published_md: string | null;
  published_at: string | null;
  updated_by: string;
  updated_at: string;
}

const iso = (value: unknown): string | null => (value === null ? null : (value as Date).toISOString());

function toVersion(row: RowDataPacket): PageVersion {
  return {
    locale: String(row['locale']),
    draft_md: String(row['draft_md']),
    published_md: row['published_md'] as string | null,
    published_at: iso(row['published_at']),
    updated_by: String(row['updated_by']),
    updated_at: String(iso(row['updated_at'])),
  };
}

/** Every locale of one page, es first. */
export async function listVersions(db: Db, venueId: string, slug: string): Promise<PageVersion[]> {
  const [rows] = await db.query<RowDataPacket[]>(
    'SELECT * FROM pages WHERE venue_id = ? AND slug = ? ORDER BY locale ASC',
    [venueId, slug],
  );
  return rows.map(toVersion);
}

/** Saves the draft of one locale, and copies it to the published text when publish is set. */
export async function saveVersion(
  db: Db,
  key: { venueId: string; slug: string; locale: string },
  page: { body: string; publish: boolean; by: string; at: Date },
): Promise<void> {
  const published = page.publish ? page.body : null;
  const at = page.publish ? page.at : null;
  await db.query(
    `INSERT INTO pages (venue_id, slug, locale, draft_md, published_md, published_at, updated_by)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE draft_md = VALUES(draft_md), updated_by = VALUES(updated_by),
       published_md = IF(?, VALUES(published_md), published_md),
       published_at = IF(?, VALUES(published_at), published_at)`,
    [key.venueId, key.slug, key.locale, page.body, published, at, page.by, page.publish, page.publish],
  );
}
