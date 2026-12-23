import { randomUUID } from 'node:crypto';
import { withTransaction, type DbPool } from '@barpraza/service-kit';
import type { PoolConnection } from 'mysql2/promise';
import { checkEvent, type Category } from '../domain/event.js';
import {
  deleteEvent,
  editable,
  insertDraftedSource,
  insertEvent,
  listEvents,
  listPublished,
  lockDueEvents,
  markPublished,
  readEvent,
  updateEvent,
  type EventData,
  type EventFilter,
  type EventRow,
} from '../infrastructure/events.repository.js';
import { audit, outboxOf, type Actor } from './actor.js';

export type EventResult = EventRow | { invalid: string } | null;

export interface EventsService {
  agenda(venueId: string, category?: Category): Promise<EventRow[]>;
  /** One event of the public agenda, or null when it is not published. */
  published(venueId: string, id: string): Promise<EventRow | null>;
  all(venueId: string, filter: EventFilter): Promise<EventRow[]>;
  create(actor: Actor, data: EventData): Promise<EventRow | { invalid: string }>;
  /** Drafts the event of a source once, also when the owner deleted that draft. True when it was drafted now. */
  draftOnce(actor: Actor, sourceRef: string, data: EventData): Promise<boolean>;
  change(actor: Actor, id: string, patch: Partial<EventData>): Promise<EventResult>;
  remove(actor: Actor, id: string): Promise<boolean>;
  /** Publishes the scheduled events whose time has come. Returns how many. */
  publishDue(): Promise<number>;
}

async function announce(tx: PoolConnection, venueId: string, event: EventRow): Promise<void> {
  await outboxOf(venueId).enqueue(tx, 'agenda.published', {
    event_id: event.id,
    starts_at: event.starts_at,
    category: event.category,
  });
}

function publishedAt(before: EventRow | null, data: EventData, now: Date): Date | null {
  if (data.status !== 'published') return null;
  return before?.published_at ? new Date(before.published_at) : now;
}

/** The agenda: events as draft, scheduled or published. Every change is audited; agenda.published goes out once an event becomes published. */
export function createEventsService(deps: { pool: DbPool; now?: () => Date }): EventsService {
  const { pool } = deps;
  const now = deps.now ?? (() => new Date());

  async function save(tx: PoolConnection, actor: Actor, id: string, before: EventRow | null, data: EventData) {
    const at = now();
    const published = publishedAt(before, data, at);
    if (before === null) await insertEvent(tx, actor.venueId, id, data, published);
    else await updateEvent(tx, actor.venueId, id, data, published);
    const after = (await readEvent(tx, actor.venueId, id)) as EventRow;
    if (after.status === 'published' && before?.status !== 'published') await announce(tx, actor.venueId, after);
    const action = before === null ? 'content.event_created' : 'content.event_changed';
    await audit(tx, actor, {
      action,
      entity: 'event',
      entityId: id,
      data: { before: JSON.stringify(before), after: JSON.stringify(after) },
    });
    return after;
  }

  return {
    async agenda(venueId, category) {
      return listPublished(pool, venueId, now(), category);
    },

    async published(venueId, id) {
      const event = await readEvent(pool, venueId, id);
      return event?.status === 'published' ? event : null;
    },

    all(venueId, filter) {
      return listEvents(pool, venueId, filter);
    },

    async create(actor, data) {
      const invalid = checkEvent(data, now());
      if (invalid !== null) return { invalid };
      return withTransaction(pool, (tx) => save(tx, actor, randomUUID(), null, data));
    },

    draftOnce(actor, sourceRef, data) {
      return withTransaction(pool, async (tx) => {
        if (!(await insertDraftedSource(tx, actor.venueId, sourceRef))) return false;
        await save(tx, actor, randomUUID(), null, data);
        return true;
      });
    },

    change(actor, id, patch) {
      return withTransaction(pool, async (tx) => {
        const before = await readEvent(tx, actor.venueId, id, true);
        if (before === null) return null;
        const data = { ...editable(before), ...patch };
        const invalid = checkEvent(data, now());
        if (invalid !== null) return { invalid };
        return save(tx, actor, id, before, data);
      });
    },

    remove(actor, id) {
      return withTransaction(pool, async (tx) => {
        const before = await readEvent(tx, actor.venueId, id, true);
        if (before === null) return false;
        await deleteEvent(tx, actor.venueId, id);
        await audit(tx, actor, {
          action: 'content.event_deleted',
          entity: 'event',
          entityId: id,
          data: { before: JSON.stringify(before) },
        });
        return true;
      });
    },

    publishDue() {
      return withTransaction(pool, async (tx) => {
        const due = await lockDueEvents(tx, now());
        for (const { id, venueId } of due) {
          await markPublished(tx, id, now());
          await announce(tx, venueId, (await readEvent(tx, venueId, id)) as EventRow);
        }
        return due.length;
      });
    },
  };
}
