import { expectMatchesOpenApi, startMysql, type MysqlHandle, type TestDatabase } from '@barpraza/testing';
import type { RowDataPacket } from 'mysql2';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { asStaff, ORIGIN, startIdentity, testApp, type Identity } from './helpers.js';

const NOW = new Date('2026-12-11T10:00:00.000Z');
const PUBLIC = '/api/v1/announcements';
const PANEL = '/api/v1/content/announcements';
const OTHER_VENUE = '33333333-3333-4333-8333-333333333333';
const UNKNOWN = '44444444-4444-4444-8444-444444444444';

let mysql: MysqlHandle;
let db: TestDatabase;
let identity: Identity;
let manager: string;
let floor: string;

const app = () => testApp(identity, db.pool, () => NOW);
const call = (method: 'get' | 'post' | 'patch' | 'delete', path: string, token = manager) =>
  asStaff(app(), method, path, token);
const create = (body: Record<string, unknown>) => call('post', PUBLIC).send(body);
const texts = { text_es: 'Hoy cerramos a las 23:00', text_gl: 'Hoxe pechamos ás 23:00' };

beforeAll(async () => {
  mysql = await startMysql();
  db = await mysql.createDatabase({ migrationsDir: 'migrations' });
  identity = await startIdentity();
  manager = await identity.sign(['content.manage']);
  floor = await identity.sign([]);
});

beforeEach(async () => {
  for (const table of ['announcements', 'outbox']) await db.pool.query(`DELETE FROM ${table}`);
});

afterAll(async () => {
  await identity.close();
  await db.drop();
  await mysql.stop();
});

describe('POST /api/v1/announcements', () => {
  it('creates an announcement switched off by default and audits it', async () => {
    const res = await create(texts);
    expect(res.status).toBe(201);
    expectMatchesOpenApi(res, 'content', 'postAnnouncements');
    expect(res.body).toEqual({
      id: expect.any(String),
      ...texts,
      active: false,
      ends_at: null,
      updated_by: 'Uxía Test',
      updated_at: expect.any(String),
      archived_at: null,
    });
    const [rows] = await db.pool.query<RowDataPacket[]>("SELECT payload FROM outbox WHERE type = 'audit.entry'");
    expect((rows[0]?.['payload'] as { data: { action: string } }).data.action).toBe('content.announcement_created');
  });

  it('stores ends_at in UTC', async () => {
    const res = await create({ ...texts, active: true, ends_at: '2026-12-12T01:00:00+01:00' });
    expect(res.body.ends_at).toBe('2026-12-12T00:00:00.000Z');
  });

  it('refuses empty, too long, unknown and missing fields', async () => {
    for (const body of [
      { ...texts, text_es: ' ' },
      { ...texts, text_gl: 'x'.repeat(161) },
      { ...texts, colour: 'red' },
      { text_es: 'Solo español' },
      { ...texts, ends_at: 'mañana' },
    ]) {
      const res = await create(body);
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('validation_error');
    }
  });

  it('refuses an end that has already passed', async () => {
    const res = await create({ ...texts, ends_at: '2026-12-11T09:00:00.000Z' });
    expect(res.status).toBe(422);
    expect(res.body.error.message).toBe('ends_at must be in the future');
  });

  it('needs a session with content.manage, CSRF and an allowed origin', async () => {
    expect((await request(app()).post(PUBLIC).send(texts)).status).toBe(401);
    expect((await call('post', PUBLIC, floor).send(texts)).status).toBe(403);
    const noCsrf = await request(app())
      .post(PUBLIC)
      .set('Origin', ORIGIN)
      .set('Cookie', `__Host-bp_s_at=${manager}`)
      .send(texts);
    expect(noCsrf.status).toBe(403);
    const otherOrigin = await call('post', PUBLIC).set('Origin', 'https://evil.example').send(texts);
    expect(otherOrigin.status).toBe(403);
  });
});

describe('GET /api/v1/announcements (public)', () => {
  it('lists only active announcements that have not ended, newest first, cached for a minute', async () => {
    await create({ ...texts, text_es: 'Apagado' });
    await create({ ...texts, text_es: 'Terminado', active: true, ends_at: '2026-12-11T10:00:01.000Z' });
    await db.pool.query("UPDATE announcements SET ends_at = '2026-12-11 09:00:00' WHERE text_es = 'Terminado'");
    await create({ ...texts, text_es: 'Primero', active: true });
    await db.pool.query("UPDATE announcements SET updated_at = '2026-12-10 09:00:00' WHERE text_es = 'Primero'");
    await create({ ...texts, text_es: 'Segundo', active: true, ends_at: '2026-12-12T10:00:00.000Z' });
    const res = await request(app()).get(PUBLIC);
    expect(res.status).toBe(200);
    expectMatchesOpenApi(res, 'content', 'getAnnouncements');
    expect(res.headers['cache-control']).toBe('public, max-age=60');
    expect(res.body.items.map((item: { text_es: string }) => item.text_es)).toEqual(['Segundo', 'Primero']);
  });

  it('never shows the announcements of another venue', async () => {
    await db.pool.query(
      `INSERT INTO announcements (id, venue_id, text_es, text_gl, active, updated_by)
       VALUES (UUID(), ?, 'Otro bar', 'Outro bar', TRUE, 'x')`,
      [OTHER_VENUE],
    );
    expect((await request(app()).get(PUBLIC)).body.items).toEqual([]);
  });
});

describe('GET /api/v1/content/announcements (panel)', () => {
  it('lists every announcement, newest first, never cached', async () => {
    await create({ ...texts, text_es: 'Viejo' });
    await db.pool.query('UPDATE announcements SET updated_at = ?', [new Date('2026-12-01T09:00:00.000Z')]);
    await create({ ...texts, text_es: 'Nuevo', active: true });
    const res = await call('get', PANEL);
    expect(res.status).toBe(200);
    expectMatchesOpenApi(res, 'content', 'getContentAnnouncements');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.items.map((item: { text_es: string }) => item.text_es)).toEqual(['Nuevo', 'Viejo']);
  });

  it('is for content.manage only', async () => {
    expect((await request(app()).get(PANEL)).status).toBe(401);
    expect((await call('get', PANEL, floor)).status).toBe(403);
  });
});

describe('PATCH /api/v1/announcements/{id}', () => {
  it('switches an announcement on, which shows it on the public site, and audits it', async () => {
    const { body } = await create(texts);
    const res = await call('patch', `${PUBLIC}/${String(body.id)}`).send({ active: true });
    expect(res.status).toBe(200);
    expectMatchesOpenApi(res, 'content', 'patchAnnouncementsById');
    expect(res.body).toMatchObject({ ...texts, active: true });
    expect((await request(app()).get(PUBLIC)).body.items).toHaveLength(1);
    const [rows] = await db.pool.query<RowDataPacket[]>(
      "SELECT payload FROM outbox WHERE type = 'audit.entry' ORDER BY occurred_at",
    );
    const last = rows.at(-1)?.['payload'] as { data: { action: string } };
    expect(last.data.action).toBe('content.announcement_changed');
  });

  it('changes the texts and clears the end', async () => {
    const { body } = await create({ ...texts, ends_at: '2026-12-20T10:00:00.000Z' });
    const res = await call('patch', `${PUBLIC}/${String(body.id)}`).send({ text_gl: 'Novo', ends_at: null });
    expect(res.body).toMatchObject({ text_es: texts.text_es, text_gl: 'Novo', ends_at: null });
  });

  it('refuses an empty body, a past end, an unknown id and a malformed id', async () => {
    const { body } = await create(texts);
    const path = `${PUBLIC}/${String(body.id)}`;
    expect((await call('patch', path).send({})).status).toBe(422);
    expect((await call('patch', path).send({ ends_at: '2026-01-01T00:00:00.000Z' })).status).toBe(422);
    expect((await call('patch', `${PUBLIC}/${UNKNOWN}`).send({ active: true })).status).toBe(404);
    expect((await call('patch', `${PUBLIC}/not-an-id`).send({ active: true })).status).toBe(404);
  });

  it('never changes an announcement of another venue', async () => {
    await db.pool.query(
      `INSERT INTO announcements (id, venue_id, text_es, text_gl, active, updated_by)
       VALUES (?, ?, 'Otro bar', 'Outro bar', FALSE, 'x')`,
      [UNKNOWN, OTHER_VENUE],
    );
    expect((await call('patch', `${PUBLIC}/${UNKNOWN}`).send({ active: true })).status).toBe(404);
    expect((await call('delete', `${PUBLIC}/${UNKNOWN}`)).status).toBe(404);
  });

  it('needs content.manage and CSRF', async () => {
    const { body } = await create(texts);
    const path = `${PUBLIC}/${String(body.id)}`;
    expect((await request(app()).patch(path).send({ active: true })).status).toBe(401);
    expect((await call('patch', path, floor).send({ active: true })).status).toBe(403);
  });
});

describe('DELETE /api/v1/announcements/{id}', () => {
  it('archives and audits, then answers 404', async () => {
    const { body } = await create({ ...texts, active: true });
    const path = `${PUBLIC}/${String(body.id)}`;
    expect((await call('delete', path)).status).toBe(204);
    expect((await call('delete', path)).status).toBe(404);
    expect((await call('delete', `${PUBLIC}/${UNKNOWN}`)).status).toBe(404);
    expect((await call('delete', `${PUBLIC}/nope`)).status).toBe(404);
    const [rows] = await db.pool.query<RowDataPacket[]>("SELECT payload FROM outbox WHERE type = 'audit.entry'");
    const entries = rows.map((row) => (row['payload'] as { data: { action: string; entity_id: string } }).data);
    expect(entries).toHaveLength(2);
    expect(entries).toContainEqual(
      expect.objectContaining({ action: 'content.announcement_archived', entity_id: body.id }),
    );
  });

  it('keeps the record, switched off, with its texts and its last change', async () => {
    const { body } = await create({ ...texts, active: true, ends_at: '2026-12-20T10:00:00.000Z' });
    await db.pool.query('UPDATE announcements SET updated_at = ?', [new Date('2026-12-01T09:00:00.000Z')]);
    await call('delete', `${PUBLIC}/${String(body.id)}`);
    const [rows] = await db.pool.query<RowDataPacket[]>('SELECT * FROM announcements');
    expect(rows).toEqual([
      expect.objectContaining({
        id: body.id,
        ...texts,
        active: 0,
        ends_at: new Date('2026-12-20T10:00:00.000Z'),
        updated_by: 'Uxía Test',
        updated_at: new Date('2026-12-01T09:00:00.000Z'),
        archived_at: NOW,
      }),
    ]);
  });

  it('takes it off the public site and the panel list, and leaves the others', async () => {
    const { body } = await create({ ...texts, active: true });
    await create({ ...texts, text_es: 'Sigue', active: true });
    await call('delete', `${PUBLIC}/${String(body.id)}`);
    for (const res of [await request(app()).get(PUBLIC), await call('get', PANEL)])
      expect(res.body.items.map((item: { text_es: string }) => item.text_es)).toEqual(['Sigue']);
  });

  it('never shows an archived announcement on the public site, even when it is active', async () => {
    const { body } = await create({ ...texts, active: true });
    await call('delete', `${PUBLIC}/${String(body.id)}`);
    await db.pool.query('UPDATE announcements SET active = TRUE');
    expect((await request(app()).get(PUBLIC)).body.items).toEqual([]);
  });

  it('refuses to change an archived announcement', async () => {
    const { body } = await create(texts);
    const path = `${PUBLIC}/${String(body.id)}`;
    await call('delete', path);
    expect((await call('patch', path).send({ active: true })).status).toBe(404);
    const [rows] = await db.pool.query<RowDataPacket[]>('SELECT active FROM announcements');
    expect(rows).toEqual([{ active: 0 }]);
  });

  it('never archives an announcement of another venue', async () => {
    await db.pool.query(
      `INSERT INTO announcements (id, venue_id, text_es, text_gl, active, updated_by)
       VALUES (?, ?, 'Otro bar', 'Outro bar', TRUE, 'x')`,
      [UNKNOWN, OTHER_VENUE],
    );
    expect((await call('delete', `${PUBLIC}/${UNKNOWN}`)).status).toBe(404);
    const [rows] = await db.pool.query<RowDataPacket[]>('SELECT active, archived_at FROM announcements');
    expect(rows).toEqual([{ active: 1, archived_at: null }]);
  });

  it('needs content.manage and CSRF', async () => {
    const { body } = await create(texts);
    const path = `${PUBLIC}/${String(body.id)}`;
    expect((await request(app()).delete(path)).status).toBe(401);
    expect((await call('delete', path, floor)).status).toBe(403);
    const noCsrf = await request(app()).delete(path).set('Origin', ORIGIN).set('Cookie', `__Host-bp_s_at=${manager}`);
    expect(noCsrf.status).toBe(403);
    expect((await call('get', PANEL)).body.items).toHaveLength(1);
  });
});

describe('GET /api/v1/content/announcements?archived', () => {
  const ARCHIVED = `${PANEL}?archived=true`;
  const archive = async (text: string, at: string) => {
    const { body } = await create({ ...texts, text_es: text });
    await call('delete', `${PUBLIC}/${String(body.id)}`);
    await db.pool.query('UPDATE announcements SET archived_at = ? WHERE id = ?', [new Date(at), body.id]);
  };

  it('lists only the archived ones, last archived first, never cached', async () => {
    await archive('Segundo', '2026-12-10T09:00:00.000Z');
    await archive('Primero', '2026-12-11T09:00:00.000Z');
    await archive('Tercero', '2026-12-09T09:00:00.000Z');
    await create({ ...texts, text_es: 'Sigue' });
    const res = await call('get', ARCHIVED);
    expect(res.status).toBe(200);
    expectMatchesOpenApi(res, 'content', 'getContentAnnouncements');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.items).toMatchObject([
      { text_es: 'Primero', active: false, archived_at: '2026-12-11T09:00:00.000Z' },
      { text_es: 'Segundo', active: false, archived_at: '2026-12-10T09:00:00.000Z' },
      { text_es: 'Tercero', active: false, archived_at: '2026-12-09T09:00:00.000Z' },
    ]);
  });

  it('lists the ones that are not archived with false', async () => {
    await archive('Archivado', '2026-12-10T09:00:00.000Z');
    await create({ ...texts, text_es: 'Sigue' });
    const res = await call('get', `${PANEL}?archived=false`);
    expect(res.status).toBe(200);
    expectMatchesOpenApi(res, 'content', 'getContentAnnouncements');
    expect(res.body.items).toMatchObject([{ text_es: 'Sigue', archived_at: null }]);
  });

  it.each(['1', '', 'yes', 'TRUE', 'true&archived=false'])('refuses archived=%s', async (value) => {
    const res = await call('get', `${PANEL}?archived=${value}`);
    expect([res.status, res.body.error?.code]).toEqual([422, 'validation_error']);
  });

  it('never shows the archived announcements of another venue', async () => {
    await db.pool.query(
      `INSERT INTO announcements (id, venue_id, text_es, text_gl, active, updated_by, archived_at)
       VALUES (UUID(), ?, 'Otro bar', 'Outro bar', FALSE, 'x', ?)`,
      [OTHER_VENUE, NOW],
    );
    expect((await call('get', ARCHIVED)).body.items).toEqual([]);
  });

  it('is for content.manage only', async () => {
    expect((await request(app()).get(ARCHIVED)).status).toBe(401);
    expect((await call('get', ARCHIVED, floor)).status).toBe(403);
  });
});
