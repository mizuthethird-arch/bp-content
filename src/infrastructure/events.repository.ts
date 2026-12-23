import type { DbPool } from '@barpraza/service-kit';
import type { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import type { Category, Status } from '../domain/event.js';

export type Db = DbPool | PoolConnection;

export interface EventData {
  title: string;
  category: Category;
  description: string;
  starts_at: string;
  ends_at: string | null;
  location: string | null;
  capacity: number | null;
  image_url: string | null;
  featured: boolean;
  rsvp_enabled: boolean;
  status: Status;
  publish_at: string | null;
}

export interface EventRow extends EventData {
  id: string;
  published_at: string | null;
  updated_at: string;
}

export interface EventFilter {
  category?: Category | undefined;
  status?: Status | undefined;
}

const iso = (value: unknown): string | null => (value === null ? null : (value as Date).toISOString());
const date = (value: string | null): Date | null => (value === null ? null : new Date(value));

function toEvent(row: RowDataPacket): EventRow {
  return {
    id: String(row['id']),
    title: String(row['title']),
    category: row['category'] as Category,
    description: String(row['description']),
    starts_at: String(iso(row['starts_at'])),
    ends_at: iso(row['ends_at']),
    location: row['location'] as string | null,
    capacity: row['capacity'] as number | null,
    image_url: row['image_url'] as string | null,
    featured: Boolean(row['featured']),
    rsvp_enabled: Boolean(row['rsvp_enabled']),
    status: row['status'] as Status,
    publish_at: iso(row['publish_at']),
    published_at: iso(row['published_at']),
    updated_at: String(iso(row['updated_at'])),
  };
}

/** The fields of an event that a change may set. */
export function editable(row: EventRow): EventData {
  return {
    title: row.title,
    category: row.category,
    description: row.description,
    starts_at: row.starts_at,
    ends_at: row.ends_at,
    location: row.location,
    capacity: row.capacity,
    image_url: row.image_url,
    featured: row.featured,
    rsvp_enabled: row.rsvp_enabled,
    status: row.status,
    publish_at: row.publish_at,
  };
}

function values(data: EventData) {
  return [
    data.title,
    data.category,
    data.description,
    date(data.starts_at),
    date(data.ends_at),
    data.location,
    data.capacity,
    data.image_url,
    data.featured,
    data.rsvp_enabled,
    data.status,
    date(data.publish_at),
  ];
}

const COLUMNS =
  'title, category, description, starts_at, ends_at, location, capacity, image_url, featured, rsvp_enabled, status, publish_at';

export async function insertEvent(db: Db, venueId: string, id: string, data: EventData, publishedAt: Date | null) {
  await db.query(
    `INSERT INTO events (id, venue_id, ${COLUMNS}, published_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, venueId, ...values(data), publishedAt],
  );
}

/** Remembers that a source was drafted. False when it already was. */
export async function insertDraftedSource(db: Db, venueId: string, sourceRef: string): Promise<boolean> {
  const [result] = await db.query<ResultSetHeader>(
    'INSERT IGNORE INTO drafted_sources (venue_id, source_ref) VALUES (?, ?)',
    [venueId, sourceRef],
  );
  return result.affectedRows > 0;
}

export async function updateEvent(db: Db, venueId: string, id: string, data: EventData, publishedAt: Date | null) {
  const sets = COLUMNS.split(', ')
    .map((column) => `${column} = ?`)
    .join(', ');
  await db.query(`UPDATE events SET ${sets}, published_at = ? WHERE venue_id = ? AND id = ?`, [
    ...values(data),
    publishedAt,
    venueId,
    id,
  ]);
}

/** One event of the venue, locked for update when asked. */
export async function readEvent(db: Db, venueId: string, id: string, lock = false): Promise<EventRow | null> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT * FROM events WHERE venue_id = ? AND id = ?${lock ? ' FOR UPDATE' : ''}`,
    [venueId, id],
  );
  return rows[0] ? toEvent(rows[0]) : null;
}

export async function deleteEvent(db: Db, venueId: string, id: string): Promise<boolean> {
  const [result] = await db.query<ResultSetHeader>('DELETE FROM events WHERE venue_id = ? AND id = ?', [venueId, id]);
  return result.affectedRows > 0;
}

/** Every event for the panel, the latest start first. */
export async function listEvents(db: Db, venueId: string, filter: EventFilter): Promise<EventRow[]> {
  const where = ['venue_id = ?'];
  const params: string[] = [venueId];
  if (filter.category) {
    where.push('category = ?');
    params.push(filter.category);
  }
  if (filter.status) {
    where.push('status = ?');
    params.push(filter.status);
  }
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT * FROM events WHERE ${where.join(' AND ')} ORDER BY starts_at DESC`,
    params,
  );
  return rows.map(toEvent);
}

/** Published events that have not ended at a moment (no end: a day after the start), soonest first. */
export async function listPublished(db: Db, venueId: string, since: Date, category?: Category): Promise<EventRow[]> {
  const params: (string | Date)[] = [venueId, since];
  if (category) params.push(category);
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT * FROM events WHERE venue_id = ? AND status = 'published' AND COALESCE(ends_at, starts_at + INTERVAL 1 DAY) > ?${
      category ? ' AND category = ?' : ''
    } ORDER BY starts_at ASC`,
    params,
  );
  return rows.map(toEvent);
}

/** The ids of scheduled events whose publish_at has come, locked so two instances never publish twice. */
export async function lockDueEvents(db: Db, now: Date): Promise<{ id: string; venueId: string }[]> {
  const [rows] = await db.query<RowDataPacket[]>(
    "SELECT id, venue_id FROM events WHERE status = 'scheduled' AND publish_at <= ? FOR UPDATE SKIP LOCKED",
    [now],
  );
  return rows.map((row) => ({ id: String(row['id']), venueId: String(row['venue_id']) }));
}

export async function markPublished(db: Db, id: string, at: Date): Promise<void> {
  await db.query("UPDATE events SET status = 'published', published_at = ? WHERE id = ?", [at, id]);
}
