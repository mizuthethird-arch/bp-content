import { randomUUID } from 'node:crypto';
import { expectMatchesOpenApi, startMysql, type MysqlHandle, type TestDatabase } from '@barpraza/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSocialPostsService } from '../src/application/social-posts.service.js';
import type { SocialNetwork } from '../src/ports/social-network.js';
import { asStaff, ORIGIN, startIdentity, testApp, VENUE_ID, type Identity } from './helpers.js';

const POSTS = '/api/v1/social/posts';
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

  it('keeps a published post, and answers 404 for an id that is not one', async () => {
    const { id } = (await schedule()).body;
    now = new Date(AT);
    await service().publishDue();
    expect((await call('delete', `${POSTS}/${id}`)).status).toBe(404);
    expect((await call('delete', `${POSTS}/nope`)).status).toBe(404);
    expect((await call('post', `${POSTS}/nope/retry`)).status).toBe(404);
  });
});
