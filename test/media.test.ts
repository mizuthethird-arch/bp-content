import { expectMatchesOpenApi, startMysql, type MysqlHandle, type TestDatabase } from '@barpraza/testing';
import type { RowDataPacket } from 'mysql2';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createSharpResizer } from '../src/adapters/sharp.js';
import { createMediaService } from '../src/application/media.service.js';
import { asStaff, ORIGIN, STAFF_ID, startIdentity, testApp, VENUE_ID, type Identity } from './helpers.js';
import { createMemoryStorage, type MemoryStorage } from './support/memory-storage.js';

const NOW = new Date('2026-12-11T10:00:00.000Z');
const UPLOADS = '/api/v1/media/uploads';
const OTHER_VENUE = '33333333-3333-4333-8333-333333333333';

let mysql: MysqlHandle;
let db: TestDatabase;
let identity: Identity;
let manager: string;
let floor: string;
let storage: MemoryStorage;

const app = () => testApp(identity, db.pool, () => NOW, storage);
const call = (path: string, token = manager) => asStaff(app(), 'post', path, token);
const ask = (body: unknown = { content_type: 'image/jpeg', bytes: 1000 }) => call(UPLOADS).send(body as object);
const confirm = (id: string) => call(`${UPLOADS}/${id}/confirm`);

const picture = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: '#c33' } });
const jpeg = (width = 3000, height = 2000) => picture(width, height).jpeg().toBuffer();
const sizeOf = (key: string) => sharp(storage.files.get(key) as Buffer).metadata();

/** Asks for the upload URL and puts the bytes where the URL points, like the browser does. */
async function uploaded(bytes: Buffer, type = 'image/jpeg') {
  const ticket = await ask({ content_type: type, bytes: bytes.length });
  expect(ticket.status).toBe(200);
  const signed = storage.signed.at(-1) as MemoryStorage['signed'][number];
  storage.files.set(signed.key, bytes);
  return { id: ticket.body.media_id as string, key: signed.key };
}

beforeAll(async () => {
  mysql = await startMysql();
  db = await mysql.createDatabase({ migrationsDir: 'migrations' });
  identity = await startIdentity();
  manager = await identity.sign(['content.manage']);
  floor = await identity.sign(['orders.view']);
});

beforeEach(async () => {
  storage = createMemoryStorage();
  for (const table of ['media', 'outbox']) await db.pool.query(`DELETE FROM ${table}`);
});

afterAll(async () => {
  await identity.close();
  await db.drop();
  await mysql.stop();
});

describe('POST /api/v1/media/uploads', () => {
  it('answers a signed upload URL valid for 10 minutes and keeps a pending row', async () => {
    const res = await ask({ content_type: 'image/png', bytes: 2048 });
    expect(res.status).toBe(200);
    expectMatchesOpenApi(res, 'content', 'postMediaUploads');
    expect(res.body.expires_at).toBe('2026-12-11T10:10:00.000Z');
    expect(storage.signed).toEqual([
      { key: `content/${res.body.media_id}/original`, type: 'image/png', bytes: 2048, seconds: 600 },
    ]);
    const [rows] = await db.pool.query<RowDataPacket[]>('SELECT venue_id, status, created_by FROM media');
    expect(rows).toEqual([{ venue_id: VENUE_ID, status: 'pending', created_by: 'UxÃ­a Test' }]);
  });

  it.each([
    { content_type: 'image/gif', bytes: 10 },
    { content_type: 'image/jpeg', bytes: 0 },
    { content_type: 'image/jpeg', bytes: 8 * 1024 * 1024 + 1 },
    { content_type: 'image/jpeg', bytes: 1.5 },
    { content_type: 'image/jpeg' },
    { content_type: 'image/jpeg', bytes: 10, extra: true },
  ])('refuses the body %j', async (body) => {
    const res = await ask(body);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('validation_error');
  });

  it('refuses an anonymous request, a request without content.manage and one without CSRF', async () => {
    const body = { content_type: 'image/jpeg', bytes: 10 };
    expect((await request(app()).post(UPLOADS).send(body)).status).toBe(401);
    expect((await call(UPLOADS, floor).send(body)).status).toBe(403);
    const noCsrf = await request(app())
      .post(UPLOADS)
      .set('Origin', ORIGIN)
      .set('Cookie', `__Host-bp_s_at=${manager}`)
      .send(body);
    expect(noCsrf.status).toBe(403);
    expect(storage.signed).toHaveLength(0);
  });
});

describe('POST /api/v1/media/uploads/{id}/confirm', () => {
  it('makes a 1600 px WebP copy, removes the original and answers its public path', async () => {
    const { id, key } = await uploaded(await jpeg());
    const res = await confirm(id);
    expect(res.status).toBe(200);
    expectMatchesOpenApi(res, 'content', 'postMediaUploadsByIdConfirm');
    expect(res.body).toEqual({ id, url: `/media/content/${id}/1600.webp`, content_type: 'image/webp' });
    expect(storage.files.has(key)).toBe(false);
    expect(await sizeOf(`content/${id}/1600.webp`)).toMatchObject({ width: 1600, height: 1067, format: 'webp' });
    const [rows] = await db.pool.query<RowDataPacket[]>('SELECT status, width, height FROM media');
    expect(rows[0]).toMatchObject({ status: 'ready', width: 1600, height: 1067 });
    const [audit] = await db.pool.query<RowDataPacket[]>("SELECT payload FROM outbox WHERE type = 'audit.entry'");
    expect(JSON.stringify(audit[0]?.['payload'])).toContain('content.image_uploaded');
    expect(JSON.stringify(audit[0]?.['payload'])).toContain(STAFF_ID);
  });

  it('accepts a WebP upload', async () => {
    const { id } = await uploaded(await picture(500, 300).webp().toBuffer(), 'image/webp');
    const res = await confirm(id);
    expect(res.status).toBe(200);
    expect(await sizeOf(`content/${id}/1600.webp`)).toMatchObject({ width: 500, height: 300 });
  });

  it('refuses a WebP upload that is really a PNG', async () => {
    const { id } = await uploaded(await picture(100, 100).png().toBuffer(), 'image/webp');
    expect((await confirm(id)).status).toBe(422);
  });

  it('does not make a small image bigger', async () => {
    const { id } = await uploaded(await picture(800, 600).png().toBuffer(), 'image/png');
    await confirm(id);
    expect(await sizeOf(`content/${id}/1600.webp`)).toMatchObject({ width: 800, height: 600 });
  });

  it('strips the EXIF data of the original', async () => {
    const withExif = await picture(900, 600)
      .withExif({ IFD0: { Copyright: 'private owner' } })
      .jpeg()
      .toBuffer();
    expect((await sharp(withExif).metadata()).exif).toBeDefined();
    const { id } = await uploaded(withExif);
    await confirm(id);
    expect((await sizeOf(`content/${id}/1600.webp`)).exif).toBeUndefined();
  });

  it('answers the same image when it is confirmed twice', async () => {
    const { id } = await uploaded(await jpeg(1300, 900));
    const first = await confirm(id);
    const again = await confirm(id);
    expect(again.status).toBe(200);
    expect(again.body).toEqual(first.body);
  });

  it('answers 404 for an unknown upload and for an upload of another venue', async () => {
    const unknown = await confirm('nope');
    expect(unknown.status).toBe(404);
    expect(unknown.body.error.code).toBe('not_found');
    const { id } = await uploaded(await jpeg(1300, 900));
    await db.pool.query('UPDATE media SET venue_id = ? WHERE id = ?', [OTHER_VENUE, id]);
    expect((await confirm(id)).status).toBe(404);
  });

  it('refuses an anonymous request and a request without content.manage', async () => {
    const { id } = await uploaded(await jpeg(1300, 900));
    expect((await request(app()).post(`${UPLOADS}/${id}/confirm`)).status).toBe(401);
    expect((await call(`${UPLOADS}/${id}/confirm`, floor)).status).toBe(403);
  });

  it('refuses a confirmation when nothing was uploaded', async () => {
    const ticket = await ask();
    const res = await confirm(ticket.body.media_id);
    expect(res.status).toBe(422);
    expect(res.body.error.message).toBe('The image was not uploaded');
  });

  it('refuses bytes that are not the type they claim and bytes that are not an image', async () => {
    const wrongType = await uploaded(await picture(100, 100).png().toBuffer(), 'image/jpeg');
    expect((await confirm(wrongType.id)).status).toBe(422);
    const broken = await uploaded(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from('not a picture')]));
    const res = await confirm(broken.id);
    expect(res.status).toBe(422);
    const [rows] = await db.pool.query<RowDataPacket[]>("SELECT id FROM media WHERE status = 'ready'");
    expect(rows).toHaveLength(0);
  });

  it('refuses a file bigger than 8 MB even if it was asked for as a small one', async () => {
    const ticket = await ask({ content_type: 'image/jpeg', bytes: 100 });
    const signed = storage.signed.at(-1) as MemoryStorage['signed'][number];
    storage.files.set(signed.key, Buffer.concat([await jpeg(100, 100), Buffer.alloc(8 * 1024 * 1024)]));
    const res = await confirm(ticket.body.media_id);
    expect(res.status).toBe(422);
    expect(res.body.error.message).toBe('The image is bigger than 8 MB');
  });
});

describe('the clock of the service', () => {
  it('uses the real time when none is given', async () => {
    const service = createMediaService({ pool: db.pool, storage, resizer: createSharpResizer() });
    const actor = { venueId: VENUE_ID, staffId: STAFF_ID, name: 'Uxía Test', requestId: 'r1' };
    const ticket = await service.requestUpload(actor, 'image/png', 10);
    expect(Date.parse(ticket.expires_at)).toBeGreaterThan(Date.now());
  });
});

describe('removing uploads that were never confirmed', () => {
  it('removes the original and the row of a pending upload older than 24 hours and keeps the rest', async () => {
    const old = await uploaded(await jpeg(100, 100));
    const fresh = await uploaded(await jpeg(100, 100));
    const ready = await uploaded(await jpeg(100, 100));
    await confirm(ready.id);
    await db.pool.query('UPDATE media SET created_at = ? WHERE id = ?', [new Date('2026-12-10T09:00:00Z'), old.id]);
    const service = createMediaService({ pool: db.pool, storage, resizer: createSharpResizer(), now: () => NOW });
    expect(await service.removeUnconfirmed()).toBe(1);
    expect(storage.files.has(old.key)).toBe(false);
    expect(storage.files.has(fresh.key)).toBe(true);
    const [rows] = await db.pool.query<RowDataPacket[]>('SELECT id FROM media ORDER BY id');
    expect(rows.map((row) => row['id']).sort()).toEqual([fresh.id, ready.id].sort());
    expect(await service.removeUnconfirmed()).toBe(0);
  });
});
