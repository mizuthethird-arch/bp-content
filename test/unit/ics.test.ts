import { describe, expect, it } from 'vitest';
import { toIcs } from '../../src/domain/ics.js';

const event = {
  id: '7a2c0000-0000-4000-8000-000000000001',
  title: 'Magosto, na praza; con castañas',
  description: 'Castañas asadas.\nSi llueve, dentro.',
  starts_at: '2026-11-22T18:00:00.000Z',
  ends_at: '2026-11-22T21:00:00.000Z',
  location: 'Terraza',
  updated_at: '2026-11-20T10:00:00.000Z',
};

describe('toIcs', () => {
  const ics = toIcs(event, 'https://bp.localhost');

  it('is one VEVENT in CRLF lines', () => {
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(ics).toContain('UID:7a2c0000-0000-4000-8000-000000000001@barpraza');
    expect(ics).toContain('DTSTART:20261122T180000Z');
    expect(ics).toContain('DTEND:20261122T210000Z');
    expect(ics).toContain('DTSTAMP:20261120T100000Z');
    expect(ics).toContain('URL:https://bp.localhost/agenda/7a2c0000-0000-4000-8000-000000000001');
  });

  it('escapes commas, semicolons, backslashes and new lines', () => {
    expect(ics).toContain('SUMMARY:Magosto\\, na praza\\; con castañas');
    expect(ics).toContain('DESCRIPTION:Castañas asadas.\\nSi llueve\\, dentro.');
    expect(toIcs({ ...event, title: 'a\\b' }, 'x')).toContain('SUMMARY:a\\\\b');
  });

  it('ends two hours after the start and leaves out the location when they are missing', () => {
    const open = toIcs({ ...event, ends_at: null, location: null }, 'https://bp.localhost');
    expect(open).toContain('DTEND:20261122T200000Z');
    expect(open).not.toContain('LOCATION');
  });

  it('folds lines longer than 75 octets', () => {
    const long = toIcs({ ...event, description: 'x'.repeat(200) }, 'https://bp.localhost');
    for (const line of long.split('\r\n')) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
    expect(long).toContain('\r\n x');
  });
});
