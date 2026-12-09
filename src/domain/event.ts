export const CATEGORIES = ['football', 'music', 'special_menu', 'party'] as const;
export const STATUSES = ['draft', 'scheduled', 'published'] as const;

export type Category = (typeof CATEGORIES)[number];
export type Status = (typeof STATUSES)[number];

/** The fields the agenda rules look at. Dates are ISO strings. */
export interface EventFields {
  starts_at: string;
  ends_at: string | null;
  status: Status;
  publish_at: string | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The reason an event is not valid, or null when it is. */
export function checkEvent(event: EventFields, now: Date): string | null {
  if (event.ends_at !== null && Date.parse(event.ends_at) <= Date.parse(event.starts_at)) {
    return 'ends_at must be after starts_at';
  }
  if (event.status === 'scheduled' && (event.publish_at === null || Date.parse(event.publish_at) <= now.getTime())) {
    return 'publish_at must be in the future to schedule';
  }
  return null;
}

/** A published event stays on the public agenda until it ends, or for a day after it starts when it has no end. */
export function isVisible(event: EventFields, now: Date): boolean {
  if (event.status !== 'published') return false;
  const end = event.ends_at === null ? Date.parse(event.starts_at) + DAY_MS : Date.parse(event.ends_at);
  return end > now.getTime();
}
