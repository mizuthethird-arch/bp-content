import { randomUUID } from 'node:crypto';
import { withTransaction, type DbPool } from '@barpraza/service-kit';
import {
  archiveAnnouncement,
  insertAnnouncement,
  listAnnouncements,
  listArchivedAnnouncements,
  readAnnouncement,
  updateAnnouncement,
  type Announcement,
  type AnnouncementData,
} from '../infrastructure/announcements.repository.js';
import { audit, type Actor } from './actor.js';

export type AnnouncementResult = Announcement | { invalid: string } | null;

export interface AnnouncementsService {
  live(venueId: string): Promise<Announcement[]>;
  all(venueId: string): Promise<Announcement[]>;
  archived(venueId: string): Promise<Announcement[]>;
  create(actor: Actor, data: AnnouncementData): Promise<Announcement | { invalid: string }>;
  change(actor: Actor, id: string, patch: Partial<AnnouncementData>): Promise<AnnouncementResult>;
  archive(actor: Actor, id: string): Promise<boolean>;
}

/** Short notices for the public site, switched on and off from the panel. Every change is audited. */
export function createAnnouncementsService(deps: { pool: DbPool; now?: () => Date }): AnnouncementsService {
  const { pool } = deps;
  const now = deps.now ?? (() => new Date());
  const pastEnd = (data: Partial<AnnouncementData>) =>
    data.ends_at != null && Date.parse(data.ends_at) <= now().getTime();
  const invalid = { invalid: 'ends_at must be in the future' };

  return {
    live(venueId) {
      return listAnnouncements(pool, venueId, now());
    },

    all(venueId) {
      return listAnnouncements(pool, venueId);
    },

    archived(venueId) {
      return listArchivedAnnouncements(pool, venueId);
    },

    async create(actor, data) {
      if (pastEnd(data)) return invalid;
      const id = randomUUID();
      return withTransaction(pool, async (tx) => {
        await insertAnnouncement(tx, actor.venueId, id, data, actor.name);
        const after = (await readAnnouncement(tx, actor.venueId, id)) as Announcement;
        await audit(tx, actor, {
          action: 'content.announcement_created',
          entity: 'announcement',
          entityId: id,
          data: { after: JSON.stringify(after) },
        });
        return after;
      });
    },

    async change(actor, id, patch) {
      if (pastEnd(patch)) return invalid;
      return withTransaction(pool, async (tx) => {
        const before = await readAnnouncement(tx, actor.venueId, id);
        if (before === null) return null;
        await updateAnnouncement(tx, actor.venueId, id, { ...before, ...patch }, actor.name);
        const after = (await readAnnouncement(tx, actor.venueId, id)) as Announcement;
        await audit(tx, actor, {
          action: 'content.announcement_changed',
          entity: 'announcement',
          entityId: id,
          data: { before: JSON.stringify(before), after: JSON.stringify(after) },
        });
        return after;
      });
    },

    archive(actor, id) {
      return withTransaction(pool, async (tx) => {
        if (!(await archiveAnnouncement(tx, actor.venueId, id, now()))) return false;
        await audit(tx, actor, {
          action: 'content.announcement_archived',
          entity: 'announcement',
          entityId: id,
          data: {},
        });
        return true;
      });
    },
  };
}
