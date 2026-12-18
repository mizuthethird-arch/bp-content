import { expectMatchesOpenApi, startMysql, type MysqlHandle, type TestDatabase } from '@barpraza/testing';
import type { RowDataPacket } from 'mysql2';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createEventsService } from '../src/application/events.service.js';
import { asStaff, ORIGIN, startIdentity, testApp, VENUE_ID, type Identity } from './helpers.js';

const EVENTS = '/api/v1/events';
const PANEL = '/api/v1/content/events';
const NOW = new Date('2026-11-20T10:00:00.000Z');
const OTHER_VENUE = '99999999-9999-4999-8999-999999999999';

let mysql: MysqlHandle;
let db: TestDatabase;
let identity: Identity;
let manager: string;
let floor: string;
let clock = NOW;

const app = () => testApp(identity, db.pool, () => clock);
const call = (method: 'get' | 'post' | 'patch' | 'delete', path: string, token = manager) =>
  asStaff(app(), method, path, token);

const celta = {
  title: 'Celta – Deportivo',
  category: 'football',
  description: 'Partidazo en pantalla grande.',
  starts_at: '2026-11-28T20:00:00.000Z',
  status: 'published',
};

async function outbox(type: string): Promise<Record<string, unknown>[]> {
  const [rows] = await db.pool.query<RowDataPacket[]>(
    'SELECT payload FROM outbox WHERE type = ? ORDER BY occurred_at',
    [type],
  );
  return rows.map((row) => row['payload'] as Record<string, unknown>);
}

async function create(body: Record<string, unknown>): Promise<{ id: string } & Record<string, unknown>> {
  const res = await call('post', EVENTS).send(body);
  expect(res.status).toBe(201);
  return res.body as { id: string };
}

beforeAll(async () => {
  mysql = await startMysql();
  db = await mysql.createDatabase({ migrationsDir: 'migrations' });
  identity = await startIdentity();
  manager = await identity.sign(['content.manage']);
  floor = await identity.sign(['orders.view']);
});

beforeEach(async () => {
  clock = NOW;
  for (const table of ['events', 'outbox']) await db.pool.query(`DELETE FROM ${table}`);
});

afterAll(async () => {
  await identity.close();
  await db.drop();
  await mysql.stop();
});

describe('POST /api/v1/events', () => {
  it('creates a published event with defaults, announces it and audits it', async () => {
    const res = await call('post', EVENTS).send(celta);
    expect(res.status).toBe(201);
    expectMatchesOpenApi(res, 'content', 'postEvents');
    expect(res.body).toMatchObject({
      ...celta,
      ends_at: null,
      location: null,
      capacity: null,
      image_url: null,
      featured: false,
      rsvp_enabled: false,
      publish_at: null,
      published_at: NOW.toISOString(),
    });
    const [announced] = await outbox('agenda.published');
    expect(announced).toMatchObject({
      producer: 'content',
      venue_id: VENUE_ID,
      data: { event_id: res.body.id, starts_at: celta.starts_at, category: 'football' },
    });
    const [entry] = await outbox('audit.entry');
    expect(entry?.['data']).toMatchObject({
      action: 'content.event_created',
      entity: 'event',
      actor_id: expect.any(String),
    });
  });

  it('keeps a draft quiet: no announcement and no published_at', async () => {
    const draft = await create({ ...celta, status: 'draft', featured: true, rsvp_enabled: true, capacity: 60 });
    expect(draft).toMatchObject({
      status: 'draft',
      published_at: null,
      featured: true,
      rsvp_enabled: true,
      capacity: 60,
    });
    expect(await outbox('agenda.published')).toHaveLength(0);
  });

  it('stores dates with an offset in UTC', async () => {
    const event = await create({
      ...celta,
      starts_at: '2026-11-28T21:00:00+01:00',
      ends_at: '2026-11-28T23:30:00+01:00',
    });
    expect(event).toMatchObject({ starts_at: '2026-11-28T20:00:00.000Z', ends_at: '2026-11-28T22:30:00.000Z' });
  });

  it.each([
    ['no title', { ...celta, title: '  ' }],
    ['an unknown category', { ...celta, category: 'bingo' }],
    ['a date without zone', { ...celta, starts_at: '2026-11-28 20:00' }],
    ['an http image', { ...celta, image_url: 'http://x.test/a.jpg' }],
    ['a script image', { ...celta, image_url: 'javascript:alert(1)' }],
    ['a path outside the uploads', { ...celta, image_url: '/media/products/x/1200.webp' }],
    ['a capacity of zero', { ...celta, capacity: 0 }],
    ['an unknown field', { ...celta, venue_id: OTHER_VENUE }],
    ['a title too long', { ...celta, title: 'x'.repeat(121) }],
  ])('refuses %s with 422', async (_name, body) => {
    const res = await call('post', EVENTS).send(body);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('validation_error');
  });

  it('accepts the path of an uploaded image as the image of an event', async () => {
    const image = '/media/content/11111111-2222-4333-8444-555555555555/1600.webp';
    const event = await create({ ...celta, image_url: image });
    expect(event['image_url']).toBe(image);
  });

  it('refuses an end before the start and a schedule in the past', async () => {
    const early = await call('post', EVENTS).send({ ...celta, ends_at: '2026-11-28T19:00:00.000Z' });
    expect(early.status).toBe(422);
    expect(early.body.error.message).toBe('ends_at must be after starts_at');
    const past = await call('post', EVENTS).send({ ...celta, status: 'scheduled', publish_at: '2026-11-19T10:00:00Z' });
    expect(past.status).toBe(422);
  });

  it('needs a session with content.manage, CSRF and an allowed origin', async () => {
    expect((await request(app()).post(EVENTS).send(celta)).status).toBe(401);
    expect((await call('post', EVENTS, floor).send(celta)).status).toBe(403);
    const noCsrf = await request(app())
      .post(EVENTS)
      .set('Origin', ORIGIN)
      .set('Cookie', `__Host-bp_s_at=${manager}`)
      .send(celta);
    expect(noCsrf.status).toBe(403);
    const otherOrigin = await call('post', EVENTS).set('Origin', 'https://evil.test').send(celta);
    expect(otherOrigin.status).toBe(403);
  });
});

describe('GET /api/v1/events (public agenda)', () => {
  it('lists published events that have not ended, soonest first, by category', async () => {
    await create({ ...celta, title: 'Later', starts_at: '2026-12-05T20:00:00.000Z', category: 'music' });
    await create(celta);
    await create({ ...celta, title: 'Draft', status: 'draft' });
    await create({
      ...celta,
      title: 'Ended',
      starts_at: '2026-11-19T08:00:00.000Z',
      ends_at: '2026-11-19T09:00:00.000Z',
    });
    await create({ ...celta, title: 'Yesterday no end', starts_at: '2026-11-19T12:00:00.000Z' });
    await create({ ...celta, title: 'Long ago', starts_at: '2026-11-18T12:00:00.000Z' });
    const res = await request(app()).get(EVENTS);
    expect(res.status).toBe(200);
    expectMatchesOpenApi(res, 'content', 'getEvents');
    expect(res.headers['cache-control']).toBe('public, max-age=60');
    expect(res.body.items.map((item: { title: string }) => item.title)).toEqual([
      'Yesterday no end',
      'Celta – Deportivo',
      'Later',
    ]);
    const music = await request(app()).get(`${EVENTS}?category=music`);
    expect(music.body.items.map((item: { title: string }) => item.title)).toEqual(['Later']);
  });

  it('refuses an unknown category', async () => {
    expect((await request(app()).get(`${EVENTS}?category=bingo`)).status).toBe(422);
  });

  it('never shows the events of another venue', async () => {
    await db.pool.query(
      "INSERT INTO events (id, venue_id, title, category, description, starts_at, status) VALUES (UUID(), ?, 'Other', 'music', '', '2026-11-28 20:00:00', 'published')",
      [OTHER_VENUE],
    );
    expect((await request(app()).get(EVENTS)).body.items).toEqual([]);
  });
});

describe('GET /api/v1/events/{id} and .ics', () => {
  it('answers a published event and its calendar file', async () => {
    const event = await create({ ...celta, location: 'Terraza', ends_at: '2026-11-28T22:00:00.000Z' });
    const res = await request(app()).get(`${EVENTS}/${event.id}`);
    expect(res.status).toBe(200);
    expectMatchesOpenApi(res, 'content', 'getEventsById');
    const ics = await request(app()).get(`${EVENTS}/${event.id}.ics`);
    expect(ics.status).toBe(200);
    expect(ics.headers['content-type']).toContain('text/calendar');
    expect(ics.headers['content-disposition']).toContain(`bar-praza-${event.id}.ics`);
    expect(ics.text).toContain('LOCATION:Terraza');
    expect(ics.text).toContain(`URL:${ORIGIN}/agenda/${event.id}`);
  });

  it('answers 404 for a draft, an unknown id and a malformed id', async () => {
    const draft = await create({ ...celta, status: 'draft' });
    for (const path of [
      `${EVENTS}/${draft.id}`,
      `${EVENTS}/${draft.id}.ics`,
      `${EVENTS}/00000000-0000-4000-8000-000000000000`,
      `${EVENTS}/not-a-uuid`,
      `${EVENTS}/not-a-uuid.ics`,
    ]) {
      const res = await request(app()).get(path);
      expect(res.status, path).toBe(404);
      expect(res.body.error.code).toBe('not_found');
    }
  });
});

describe('GET /api/v1/content/events (panel)', () => {
  it('lists every event, latest start first, filtered by category and status', async () => {
    await create(celta);
    await create({
      ...celta,
      title: 'Draft',
      status: 'draft',
      category: 'party',
      starts_at: '2026-12-01T18:00:00.000Z',
    });
    const res = await call('get', PANEL);
    expect(res.status).toBe(200);
    expectMatchesOpenApi(res, 'content', 'getContentEvents');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.items.map((item: { title: string }) => item.title)).toEqual(['Draft', 'Celta – Deportivo']);
    expect((await call('get', `${PANEL}?status=draft`)).body.items).toHaveLength(1);
    expect((await call('get', `${PANEL}?category=football&status=draft`)).body.items).toHaveLength(0);
    expect((await call('get', `${PANEL}?status=gone`)).status).toBe(422);
  });

  it('is for content.manage only', async () => {
    expect((await request(app()).get(PANEL)).status).toBe(401);
    expect((await call('get', PANEL, floor)).status).toBe(403);
  });
});

describe('PATCH /api/v1/events/{id}', () => {
  it('publishes a draft once and announces it once', async () => {
    const draft = await create({ ...celta, status: 'draft' });
    clock = new Date('2026-11-21T09:00:00.000Z');
    const res = await call('patch', `${EVENTS}/${draft.id}`).send({ status: 'published' });
    expect(res.status).toBe(200);
    expectMatchesOpenApi(res, 'content', 'patchEventsById');
    expect(res.body.published_at).toBe('2026-11-21T09:00:00.000Z');
    clock = new Date('2026-11-22T09:00:00.000Z');
    const edited = await call('patch', `${EVENTS}/${draft.id}`).send({ title: 'Celta – Depor' });
    expect(edited.body).toMatchObject({ title: 'Celta – Depor', published_at: '2026-11-21T09:00:00.000Z' });
    expect(await outbox('agenda.published')).toHaveLength(1);
    const actions = (await outbox('audit.entry')).map((entry) => (entry['data'] as { action: string }).action);
    expect(actions).toEqual(['content.event_created', 'content.event_changed', 'content.event_changed']);
  });

  it('takes an event back to draft, which hides it and clears published_at', async () => {
    const event = await create(celta);
    const res = await call('patch', `${EVENTS}/${event.id}`).send({ status: 'draft' });
    expect(res.body.published_at).toBeNull();
    expect((await request(app()).get(`${EVENTS}/${event.id}`)).status).toBe(404);
  });

  it('checks the whole event after the change', async () => {
    const event = await create({ ...celta, ends_at: '2026-11-28T22:00:00.000Z' });
    const res = await call('patch', `${EVENTS}/${event.id}`).send({ starts_at: '2026-11-28T23:00:00.000Z' });
    expect(res.status).toBe(422);
    expect(res.body.error.message).toBe('ends_at must be after starts_at');
  });

  it('refuses an empty body, an unknown event and a malformed id', async () => {
    const event = await create(celta);
    expect((await call('patch', `${EVENTS}/${event.id}`).send({})).status).toBe(422);
    expect((await call('patch', `${EVENTS}/00000000-0000-4000-8000-000000000000`).send({ title: 'x' })).status).toBe(
      404,
    );
    expect((await call('patch', `${EVENTS}/nope`).send({ title: 'x' })).status).toBe(404);
  });

  it('never changes an event of another venue', async () => {
    const other = await identity.sign(['content.manage'], { venue_id: OTHER_VENUE, stf: 'x', name: 'Other' });
    const event = await create(celta);
    expect((await call('patch', `${EVENTS}/${event.id}`, other).send({ title: 'Hacked' })).status).toBe(404);
    expect((await call('delete', `${EVENTS}/${event.id}`, other)).status).toBe(404);
  });
});

describe('scheduled events', () => {
  it('stay hidden until publishDue publishes and announces them', async () => {
    const scheduled = await create({ ...celta, status: 'scheduled', publish_at: '2026-11-24T10:00:00.000Z' });
    expect(scheduled.published_at).toBeNull();
    expect((await request(app()).get(EVENTS)).body.items).toEqual([]);
    const service = createEventsService({ pool: db.pool, now: () => clock });
    expect(await service.publishDue()).toBe(0);
    clock = new Date('2026-11-24T10:00:00.000Z');
    expect(await service.publishDue()).toBe(1);
    expect(await service.publishDue()).toBe(0);
    const res = await request(app()).get(`${EVENTS}/${scheduled.id}`);
    expect(res.body).toMatchObject({ status: 'published', published_at: '2026-11-24T10:00:00.000Z' });
    expect(await outbox('agenda.published')).toHaveLength(1);
  });

  it('runs on the default clock too', async () => {
    expect(await createEventsService({ pool: db.pool }).publishDue()).toBe(0);
  });
});

describe('DELETE /api/v1/events/{id}', () => {
  it('deletes and audits, then answers 404', async () => {
    const event = await create(celta);
    const res = await call('delete', `${EVENTS}/${event.id}`);
    expect(res.status).toBe(204);
    expect((await call('delete', `${EVENTS}/${event.id}`)).status).toBe(404);
    expect((await call('delete', `${EVENTS}/nope`)).status).toBe(404);
    const actions = (await outbox('audit.entry')).map((entry) => (entry['data'] as { action: string }).action);
    expect(actions).toContain('content.event_deleted');
  });
});
