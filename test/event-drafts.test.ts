import { expectMatchesOpenApi, startMysql, type MysqlHandle, type TestDatabase } from '@barpraza/testing';
import type { RowDataPacket } from 'mysql2';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { asStaff, startIdentity, testApp, type Identity } from './helpers.js';

const match = {
  source_ref: 'fixture:101',
  title: 'Celta - Deportivo',
  category: 'football',
  starts_at: '2027-01-10T21:00:00+01:00',
};

let mysql: MysqlHandle;
let db: TestDatabase;
let identity: Identity;

beforeAll(async () => {
  mysql = await startMysql();
  db = await mysql.createDatabase({ migrationsDir: 'migrations' });
  identity = await startIdentity();
});
afterAll(async () => {
  await identity.close();
  await db.drop();
  await mysql.stop();
});
beforeEach(async () => {
  for (const table of ['drafted_sources', 'events', 'outbox']) await db.pool.query(`DELETE FROM ${table}`);
});

const app = () => testApp(identity, db.pool);
const draft = async (body: object, scope = 'events.draft') =>
  request(app())
    .post('/internal/event-drafts')
    .set('Authorization', `Bearer ${await identity.signService(scope)}`)
    .send(body);
const events = async () => {
  const manager = await identity.sign(['content.manage']);
  return asStaff(app(), 'get', '/api/v1/content/events', manager);
};

describe('POST /internal/event-drafts', () => {
  it('leaves a draft for the owner that the public agenda does not show, and audits it', async () => {
    const res = await draft(match);
    expect(res.status).toBe(200);
    expectMatchesOpenApi(res, 'content', 'postInternalEventDrafts');
    expect(res.body).toEqual({ created: true });
    expect((await events()).body.items).toEqual([
      expect.objectContaining({
        title: 'Celta - Deportivo',
        category: 'football',
        description: '',
        starts_at: '2027-01-10T20:00:00.000Z',
        status: 'draft',
      }),
    ]);
    expect((await request(app()).get('/api/v1/events')).body).toEqual({ items: [] });
    const [rows] = await db.pool.query<RowDataPacket[]>('SELECT type FROM outbox');
    expect(rows.map((row) => row['type'])).toEqual(['audit.entry']);
  });

  it('drafts each source once, also after the owner changed or deleted the draft', async () => {
    await draft(match);
    expect((await draft({ ...match, title: 'Other' })).body).toEqual({ created: false });
    const [event] = (await events()).body.items as { id: string; title: string }[];
    expect(event?.title).toBe('Celta - Deportivo');
    const manager = await identity.sign(['content.manage']);
    await asStaff(app(), 'delete', `/api/v1/events/${String(event?.id)}`, manager);
    expect((await draft(match)).body).toEqual({ created: false });
    expect((await events()).body.items).toEqual([]);
  });

  it('drafts one event when the same source comes twice at once', async () => {
    const answers = await Promise.all([draft(match), draft(match)]);
    expect(answers.map((res) => res.body.created).sort()).toEqual([false, true]);
    expect((await events()).body.items).toHaveLength(1);
  });

  it.each([
    {},
    { ...match, source_ref: '' },
    { ...match, title: ' ' },
    { ...match, category: 'rugby' },
    { ...match, starts_at: 'tomorrow' },
    { ...match, status: 'published' },
  ])('refuses a body that does not match: %j', async (body) => {
    const res = await draft(body);
    expect(res.status).toBe(422);
    expectMatchesOpenApi(res, 'content', 'postInternalEventDrafts');
  });

  it('refuses another scope, a browser and no token', async () => {
    expect((await draft(match, 'jobs.run')).status).toBe(403);
    expect((await request(app()).post('/internal/event-drafts').set('Cookie', 'a=1').send(match)).status).toBe(403);
    expect((await request(app()).post('/internal/event-drafts').send(match)).status).toBe(401);
  });
});
