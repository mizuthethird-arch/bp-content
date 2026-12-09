import { expectMatchesOpenApi, startMysql, type MysqlHandle, type TestDatabase } from '@barpraza/testing';
import type { RowDataPacket } from 'mysql2';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { asStaff, startIdentity, testApp, type Identity } from './helpers.js';

const NOW = new Date('2026-11-18T10:00:00.000Z');
let mysql: MysqlHandle;
let db: TestDatabase;
let identity: Identity;
let manager: string;
let floor: string;

const app = () => testApp(identity, db.pool, () => NOW);
const put = (body: Record<string, unknown>, slug = 'historia', token = manager) =>
  asStaff(app(), 'put', `/api/v1/pages/${slug}`, token).send(body);

beforeAll(async () => {
  mysql = await startMysql();
  db = await mysql.createDatabase({ migrationsDir: 'migrations' });
  identity = await startIdentity();
  manager = await identity.sign(['content.manage']);
  floor = await identity.sign([]);
});

beforeEach(async () => {
  for (const table of ['pages', 'outbox']) await db.pool.query(`DELETE FROM ${table}`);
});

afterAll(async () => {
  await identity.close();
  await db.drop();
  await mysql.stop();
});

describe('PUT /api/v1/pages/{slug}', () => {
  it('saves a draft without publishing it', async () => {
    const res = await put({ locale: 'gl', body_md: '# A nosa historia', publish: false });
    expect(res.status).toBe(200);
    expectMatchesOpenApi(res, 'content', 'putPagesBySlug');
    expect(res.body.versions).toEqual([
      expect.objectContaining({
        locale: 'gl',
        draft_md: '# A nosa historia',
        published_md: null,
        published_at: null,
        updated_by: 'Uxía Test',
      }),
    ]);
    expect((await request(app()).get('/api/v1/pages/historia?locale=gl')).status).toBe(404);
  });

  it('publishes, then keeps the published text while a new draft is saved', async () => {
    await put({ locale: 'es', body_md: 'Primera', publish: true });
    await put({ locale: 'es', body_md: 'Segunda (borrador)', publish: false });
    const res = await request(app()).get('/api/v1/pages/historia');
    expect(res.status).toBe(200);
    expectMatchesOpenApi(res, 'content', 'getPagesBySlug');
    expect(res.body).toEqual({ slug: 'historia', locale: 'es', body_md: 'Primera', published_at: NOW.toISOString() });
    const editor = await asStaff(app(), 'get', '/api/v1/content/pages/historia', manager);
    expectMatchesOpenApi(editor, 'content', 'getContentPagesBySlug');
    expect(editor.headers['cache-control']).toBe('no-store');
    expect(editor.body.versions[0]).toMatchObject({ draft_md: 'Segunda (borrador)', published_md: 'Primera' });
  });

  it('keeps es and gl apart, es first', async () => {
    await put({ locale: 'gl', body_md: 'Galego', publish: true });
    await put({ locale: 'es', body_md: 'Español', publish: true });
    expect((await request(app()).get('/api/v1/pages/historia?locale=gl')).body.body_md).toBe('Galego');
    const editor = await asStaff(app(), 'get', '/api/v1/content/pages/historia', manager);
    expect(editor.body.versions.map((item: { locale: string }) => item.locale)).toEqual(['es', 'gl']);
  });

  it('audits saving and publishing', async () => {
    await put({ locale: 'es', body_md: 'x', publish: false });
    await put({ locale: 'es', body_md: 'x', publish: true }, 'aviso-legal');
    const [rows] = await db.pool.query<RowDataPacket[]>(
      "SELECT payload FROM outbox WHERE type = 'audit.entry' ORDER BY occurred_at",
    );
    const data = rows.map((row) => (row['payload'] as { data: { action: string; entity_id: string } }).data);
    expect(data).toHaveLength(2);
    expect(data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ action: 'content.page_saved', entity_id: 'historia/es' }),
        expect.objectContaining({ action: 'content.page_published', entity_id: 'aviso-legal/es' }),
      ]),
    );
  });

  it.each([
    ['an unknown locale', { locale: 'pt', body_md: 'x', publish: true }],
    ['no publish flag', { locale: 'es', body_md: 'x' }],
    ['a body too long', { locale: 'es', body_md: 'x'.repeat(20001), publish: true }],
    ['an unknown field', { locale: 'es', body_md: 'x', publish: true, venue_id: 'x' }],
  ])('refuses %s', async (_name, body) => {
    expect((await put(body)).status).toBe(422);
  });

  it('refuses an unknown slug everywhere', async () => {
    expect((await put({ locale: 'es', body_md: 'x', publish: true }, 'secreta')).status).toBe(422);
    expect((await request(app()).get('/api/v1/pages/secreta')).status).toBe(422);
    expect((await asStaff(app(), 'get', '/api/v1/content/pages/secreta', manager)).status).toBe(422);
  });

  it('needs content.manage', async () => {
    expect((await request(app()).put('/api/v1/pages/historia').send({})).status).toBe(401);
    expect((await put({ locale: 'es', body_md: 'x', publish: true }, 'historia', floor)).status).toBe(403);
    expect((await request(app()).get('/api/v1/content/pages/historia')).status).toBe(401);
  });
});

describe('GET /api/v1/pages/{slug}', () => {
  it('refuses an unknown locale and answers 404 with nothing published', async () => {
    expect((await request(app()).get('/api/v1/pages/historia?locale=pt')).status).toBe(422);
    const missing = await request(app()).get('/api/v1/pages/cookies');
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('not_found');
  });
});
