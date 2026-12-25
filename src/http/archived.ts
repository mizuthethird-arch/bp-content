import type { Request, Response } from 'express';
import { z } from 'zod';
import { refuse } from './body.js';

const archived = z.enum(['true', 'false']).default('false');

/** Whether a list is asked for its archived items. Answers 422 and null when the parameter is not a boolean. */
export function readArchived(req: Request, res: Response): boolean | null {
  const parsed = archived.safeParse(req.query['archived']);
  if (parsed.success) return parsed.data === 'true';
  refuse(res, 422, 'validation_error', 'archived is true or false');
  return null;
}
