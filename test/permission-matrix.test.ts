import { createAuth, createLogger, type DbPool } from '@barpraza/service-kit';
import {
  checkPermissionMatrix,
  permissionCases,
  routesMissingFromContract,
  startTestJwks,
  type TestJwks,
} from '@barpraza/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { createAnnouncementsService } from '../src/application/announcements.service.js';
import { createEventsService } from '../src/application/events.service.js';
import { createPagesService } from '../src/application/pages.service.js';
import { broker, noSocialPosts, ORIGIN, VENUE_ID } from './helpers.js';

const pool = { query: () => Promise.resolve([[{ ok: 1 }], []]) } as unknown as DbPool;

let jwks: TestJwks;
let app: ReturnType<typeof buildApp>;

beforeAll(async () => {
  jwks = await startTestJwks();
  const auth = createAuth({ jwksUrl: `${jwks.url}/jwks`, issuer: jwks.issuer });
  app = buildApp({
    serviceName: 'bp-content',
    pool,
    logger: createLogger('silent'),
    broker,
    events: createEventsService({ pool, now: () => new Date() }),
    pages: createPagesService({ pool, now: () => new Date() }),
    announcements: createAnnouncementsService({ pool, now: () => new Date() }),
    socialPosts: noSocialPosts(pool),
    venueId: VENUE_ID,
    publicUrl: ORIGIN,
    auth,
    staffCookie: 'bp_staff',
    csrfCookie: 'bp_csrf',
    csrfAllowedOrigins: [ORIGIN],
  });
});
afterAll(() => jwks.close());

describe('permission matrix generated from content.yaml', () => {
  it('has cases for the guarded routes', () => {
    expect(permissionCases('content').length).toBeGreaterThan(0);
  });

  it('refuses every caller the contract does not allow', async () => {
    expect(await checkPermissionMatrix(app, 'content', jwks)).toEqual([]);
  });

  it('registers no route the contract does not declare', () => {
    expect(routesMissingFromContract(app, 'content')).toEqual([]);
  });
});
