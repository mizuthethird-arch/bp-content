import { randomUUID } from 'node:crypto';
import { expectMatchesOpenApi, startMysql, type MysqlHandle, type TestDatabase } from '@barpraza/testing';
import type { RowDataPacket } from 'mysql2';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSocialPostsService } from '../src/application/social-posts.service.js';
import type { SocialNetwork } from '../src/ports/social-network.js';
import { asStaff, ORIGIN, startIdentity, testApp, VENUE_ID, type Identity } from './helpers.js';

const POSTS = '/api/v1/social/posts';
const ARCHIVED = `${POSTS}?archived=true`;
const OTHER_VENUE = '33333333-3333-4333-8333-333333333333';
const START = new Date('2026-12-23T09:00:00.000Z');
const AT = '2026-12-23T12:00:00.000Z';
const IMAGE = '55555555-5555-4555-8555-555555555555';
const PENDING_IMAGE = '66666666-6666-4666-8666-666666666666';

let mysql: MysqlHandle;
let db: TestDatabase;
let identity: Identity;
let manager: string;
let now: Date;
let isOn: boolean;
const publish = vi.fn<SocialNetwork['publish']>();

beforeAll(async () => {
  mysql = await startMysql();
  db = await mysql.createDatabase({ migrationsDir: 'migrations' });
  identity = await startIdentity();
  manager = await identity.sign(['content.manage']);
  await db.pool.query(
    `INSERT INTO media (id, venue_id, mime, bytes, status, created_by)
     VALUES (?, ?, 'image/png', 1, 'ready', 'Uxía'), (?, ?, 'image/png', 1, 'pending', 'Uxía')`,
    [IMAGE, VENUE_ID, PENDING_IMAGE, VENUE_ID],
  );
});
afterAll(async () => {
  await identity.close();
  await db.drop();
  await mysql.stop();
});
beforeEach(async () => {
  for (const table of ['social_posts', 'outbox']) await db.pool.query(`DELETE FROM ${table}`);
  now = START;
  isOn = true;
  publish.mockReset().mockResolvedValue(undefined);
});

const service = () =>
  createSocialPostsService({
    pool: db.pool,
    network: { publish },
    isEnabled: () => Promise.resolve(isOn),
    publicUrl: ORIGIN,
    now: () => now,
  });
const call = (method: 'get' | 'post' | 'delete', path = POSTS, token = manager) =>
  asStaff(testApp(identity, db.pool, undefined, undefined, service()), method, path, token);
const input = { caption: 'Hoy: pulpo á feira', image_id: IMAGE, scheduled_at: AT };
const schedule = (change: object = {}) => call('post').send({ ...input, ...change });
const list = async () => (await call('get')).body.items;
const stored = async () => (await db.pool.query<RowDataPacket[]>('SELECT * FROM social_posts'))[0];
const audited = async () => {
  const [rows] = await db.pool.query<RowDataPacket[]>("SELECT payload FROM outbox WHERE type = 'audit.entry'");
  return rows.map(({ payload }) => [payload.data.action, payload.data.entity_id]);
};

describe('scheduling', () => {
  it('stores the post, audits it and matches the contract', async () => {
    const res = await schedule();
    expect(res.status).toBe(201);
    expectMatchesOpenApi(res, 'content', 'postSocialPosts');
    expect(res.body).toEqual({
      id: expect.any(String),
      provider: 'instagram',
      kind: 'daily_dish',
      ...input,
      published_at: null,
      status: 'scheduled',
      last_error: null,
      archived_at: null,
    });
    expectMatchesOpenApi(await call('get'), 'content', 'getSocialPosts');
    expect((await db.pool.query("SELECT 1 FROM outbox WHERE type = 'audit.entry'"))[0]).toHaveLength(1);
  });

  it.each([
    ['an empty text', { caption: ' ' }, 422],
    ['a text of 2201 characters', { caption: 'a'.repeat(2201) }, 422],
    ['a time in the past', { scheduled_at: START.toISOString() }, 422],
    ['something that is not a time', { scheduled_at: 'mañana' }, 422],
    ['an image that does not exist', { image_id: randomUUID() }, 404],
    ['an upload that was not confirmed', { image_id: PENDING_IMAGE }, 404],
  ])('refuses %s', async (_name, change, status) => {
    expect((await schedule(change)).status).toBe(status);
    expect(await list()).toEqual([]);
  });

  it('answers 409 while the feature is off and 403 without the permission', async () => {
    const floor = await identity.sign([]);
    expect((await call('post', POSTS, floor).send(input)).status).toBe(403);
    isOn = false;
    const res = await schedule();
    expect([res.status, res.body.error.code]).toEqual([409, 'feature_disabled']);
  });
});

describe('publishing', () => {
  it('publishes at its time, once', async () => {
    await schedule();
    await service().publishDue();
    expect(publish).not.toHaveBeenCalled();
    now = new Date(AT);
    await Promise.all([service().publishDue(), service().publishDue()]);
    expect(publish.mock.calls).toEqual([[`${ORIGIN}/media/content/${IMAGE}/1600.webp`, input.caption]]);
    expect(await list()).toMatchObject([{ status: 'published', published_at: AT }]);
  });

  it('waits while the feature is off', async () => {
    await schedule();
    now = new Date(AT);
    isOn = false;
    await service().publishDue();
    expect(await list()).toMatchObject([{ status: 'scheduled' }]);
  });

  it('leaves a failed post for staff, who can try it again', async () => {
    const { id } = (await schedule()).body;
    now = new Date(AT);
    publish.mockRejectedValueOnce(new Error('instagram_400'));
    await service().publishDue();
    await service().publishDue();
    expect(publish).toHaveBeenCalledOnce();
    expect(await list()).toMatchObject([{ status: 'failed', last_error: 'instagram_400' }]);
    const res = await call('post', `${POSTS}/${id}/retry`);
    expect(res.status).toBe(200);
    expectMatchesOpenApi(res, 'content', 'postSocialPostsByIdRetry');
    await service().publishDue();
    expect(await list()).toMatchObject([{ status: 'published', last_error: null }]);
    expect((await call('post', `${POSTS}/${id}/retry`)).status).toBe(404);
  });

  it('marks a post as failed when the service stopped in the middle', async () => {
    const { id } = (await schedule()).body;
    now = new Date(AT);
    await db.pool.query("UPDATE social_posts SET status = 'publishing', started_at = ? WHERE id = ?", [now, id]);
    await service().publishDue();
    expect(await list()).toMatchObject([{ status: 'scheduled' }]);
    expect((await call('delete', `${POSTS}/${id}`)).status).toBe(404);
    now = new Date(now.getTime() + 5 * 60_000 + 1);
    await service().publishDue();
    expect(await list()).toMatchObject([{ status: 'failed', last_error: 'interrupted' }]);
    expect(publish).not.toHaveBeenCalled();
  });
});

describe('cancelling', () => {
  it('deletes a post that is not published', async () => {
    const { id } = (await schedule()).body;
    expect((await call('delete', `${POSTS}/${id}`)).status).toBe(204);
    expect(await list()).toEqual([]);
    expect((await call('delete', `${POSTS}/${id}`)).status).toBe(404);
  });

  it('answers 404 for an id that is not one', async () => {
    expect((await call('delete', `${POSTS}/nope`)).status).toBe(404);
    expect((await call('delete', `${POSTS}/${randomUUID()}`)).status).toBe(404);
    expect((await call('post', `${POSTS}/nope/retry`)).status).toBe(404);
  });

  it.each(['scheduled', 'failed'])('leaves no record of a %s post, only its audit entry', async (status) => {
    const { id } = (await schedule()).body;
    await db.pool.query('UPDATE social_posts SET status = ?', [status]);
    expect((await call('delete', `${POSTS}/${id}`)).status).toBe(204);
    expect(await stored()).toEqual([]);
    expect((await call('get', ARCHIVED)).body.items).toEqual([]);
    expect(await audited()).toContainEqual(['content.social_post_cancelled', id]);
  });
});

describe('archiving', () => {
  const publishOne = async (caption = input.caption): Promise<string> => {
    now = START;
    const { id } = (await schedule({ caption })).body;
    now = new Date(AT);
    await service().publishDue();
    return id;
  };

  it('archives a published post once, keeps its record and audits it', async () => {
    const id = await publishOne();
    publish.mockClear();
    now = new Date('2026-12-24T10:00:00.000Z');
    expect((await call('delete', `${POSTS}/${id}`)).status).toBe(204);
    expect((await call('delete', `${POSTS}/${id}`)).status).toBe(404);
    expect(await stored()).toMatchObject([
      { id, caption: input.caption, status: 'published', published_at: new Date(AT), archived_at: now },
    ]);
    const entries = await audited();
    expect(entries).toHaveLength(2);
    expect(entries).toContainEqual(['content.social_post_archived', id]);
    expect(publish).not.toHaveBeenCalled();
  });

  it('leaves the archived out of the list, and lists only them with archived=true', async () => {
    const id = await publishOne();
    await publishOne('Sigue');
    await call('delete', `${POSTS}/${id}`);
    for (const path of [POSTS, `${POSTS}?archived=false`]) {
      const res = await call('get', path);
      expectMatchesOpenApi(res, 'content', 'getSocialPosts');
      expect(res.body.items).toMatchObject([{ caption: 'Sigue', archived_at: null }]);
      expect(res.body.items).toHaveLength(1);
    }
    const res = await call('get', ARCHIVED);
    expect(res.status).toBe(200);
    expectMatchesOpenApi(res, 'content', 'getSocialPosts');
    expect(res.body.items).toMatchObject([{ id, status: 'published', archived_at: AT }]);
    expect(res.body.items).toHaveLength(1);
  });

  it('lists the last archived first', async () => {
    for (const [caption, at] of [
      ['Segundo', '2026-12-24T10:00:00.000Z'],
      ['Primero', '2026-12-25T10:00:00.000Z'],
      ['Tercero', '2026-12-23T13:00:00.000Z'],
    ] as const) {
      const id = await publishOne(caption);
      await call('delete', `${POSTS}/${id}`);
      await db.pool.query('UPDATE social_posts SET archived_at = ? WHERE id = ?', [new Date(at), id]);
    }
    const { items } = (await call('get', ARCHIVED)).body;
    expect(items.map((item: { caption: string }) => item.caption)).toEqual(['Primero', 'Segundo', 'Tercero']);
  });

  it.each(['1', '', 'yes', 'TRUE', 'true&archived=false'])('refuses archived=%s', async (value) => {
    const res = await call('get', `${POSTS}?archived=${value}`);
    expect([res.status, res.body.error?.code]).toEqual([422, 'validation_error']);
  });

  it('keeps a post that is being published', async () => {
    const { id } = (await schedule()).body;
    await db.pool.query("UPDATE social_posts SET status = 'publishing', started_at = ?", [now]);
    expect((await call('delete', `${POSTS}/${id}`)).status).toBe(404);
    expect(await stored()).toMatchObject([{ status: 'publishing', archived_at: null }]);
  });

  it('never archives nor lists a post of another venue', async () => {
    const id = await publishOne();
    await db.pool.query('UPDATE social_posts SET venue_id = ?', [OTHER_VENUE]);
    expect((await call('delete', `${POSTS}/${id}`)).status).toBe(404);
    expect(await stored()).toMatchObject([{ archived_at: null }]);
    await db.pool.query('UPDATE social_posts SET archived_at = ?', [now]);
    expect((await call('get', ARCHIVED)).body.items).toEqual([]);
  });

  it('needs content.manage', async () => {
    const id = await publishOne();
    const floor = await identity.sign([]);
    expect((await call('delete', `${POSTS}/${id}`, floor)).status).toBe(403);
    expect((await call('get', ARCHIVED, floor)).status).toBe(403);
    expect(await list()).toHaveLength(1);
  });
});
