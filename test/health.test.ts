import { startMysql, type MysqlHandle, type TestDatabase } from '@barpraza/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPagesService } from '../src/application/pages.service.js';
import { asStaff, ORIGIN, startIdentity, testApp, type Identity } from './helpers.js';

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

describe('health and edge cases of the wiring', () => {
  it('answers /readyz when MySQL and RabbitMQ answer', async () => {
    const res = await request(testApp(identity, db.pool)).get('/readyz');
    expect(res.status).toBe(200);
  });

  it('uses the user id and an empty name when the token has no staff id or name', async () => {
    const bare = await identity.sign(['content.manage'], {});
    const res = await asStaff(testApp(identity, db.pool), 'put', '/api/v1/pages/cookies', bare).send({
      locale: 'es',
      body_md: 'Cookies, las justas.',
      publish: true,
    });
    expect(res.status).toBe(200);
    expect(res.body.versions[0].updated_by).toBe('');
  });

  it('refuses a write with the CSRF cookie but without the header or the origin', async () => {
    const manager = await identity.sign(['content.manage']);
    const res = await request(testApp(identity, db.pool))
      .put('/api/v1/pages/cookies')
      .set('Cookie', `__Host-bp_s_at=${manager}; __Host-bp_csrf=x`)
      .send({ locale: 'es', body_md: 'x', publish: true });
    expect(res.status).toBe(403);
    expect(ORIGIN).toContain('https://');
  });

  it('reads published pages on the default clock', async () => {
    const page = await createPagesService({ pool: db.pool }).published(
      '11111111-1111-1111-1111-111111111111',
      'cookies',
      'gl',
    );
    expect(page).toBeNull();
  });
});
