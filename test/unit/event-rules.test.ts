import { describe, expect, it } from 'vitest';
import { checkEvent, isVisible, type EventFields } from '../../src/domain/event.js';

const NOW = new Date('2026-11-20T10:00:00.000Z');
const base: EventFields = {
  starts_at: '2026-11-28T20:00:00.000Z',
  ends_at: null,
  status: 'draft',
  publish_at: null,
};

describe('checkEvent', () => {
  it('accepts a draft without dates to publish', () => {
    expect(checkEvent(base, NOW)).toBeNull();
  });

  it('refuses an end before or at the start', () => {
    expect(checkEvent({ ...base, ends_at: '2026-11-28T20:00:00.000Z' }, NOW)).toBe('ends_at must be after starts_at');
    expect(checkEvent({ ...base, ends_at: '2026-11-28T23:00:00.000Z' }, NOW)).toBeNull();
  });

  it('needs a future publish_at to schedule', () => {
    expect(checkEvent({ ...base, status: 'scheduled' }, NOW)).toBe('publish_at must be in the future to schedule');
    expect(checkEvent({ ...base, status: 'scheduled', publish_at: '2026-11-20T09:00:00.000Z' }, NOW)).toBe(
      'publish_at must be in the future to schedule',
    );
    expect(checkEvent({ ...base, status: 'scheduled', publish_at: '2026-11-24T10:00:00.000Z' }, NOW)).toBeNull();
  });
});

describe('isVisible', () => {
  it('shows a published event until it ends, or until a day after it starts with no end', () => {
    const published = { ...base, status: 'published' as const };
    expect(isVisible(published, NOW)).toBe(true);
    expect(isVisible(published, new Date('2026-11-29T19:59:00.000Z'))).toBe(true);
    expect(isVisible(published, new Date('2026-11-29T20:00:00.000Z'))).toBe(false);
    expect(isVisible({ ...published, ends_at: '2026-11-28T23:00:00.000Z' }, new Date('2026-11-28T23:00:00.000Z'))).toBe(
      false,
    );
  });

  it('never shows a draft or a scheduled event', () => {
    expect(isVisible(base, NOW)).toBe(false);
    expect(isVisible({ ...base, status: 'scheduled', publish_at: '2026-11-24T10:00:00.000Z' }, NOW)).toBe(false);
  });
});
