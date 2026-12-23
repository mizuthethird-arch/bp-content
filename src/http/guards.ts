import type { createAuth } from '@barpraza/service-kit';
import type { RequestHandler } from 'express';
import { requireCsrf } from './csrf.js';

export interface GuardDeps {
  auth: Pick<ReturnType<typeof createAuth>, 'requireStaff' | 'requireService'>;
  staffCookie: string;
  csrfCookie: string;
  csrfAllowedOrigins: readonly string[];
}

export interface Guards {
  /** A staff session with content.manage. Answers are never cached. */
  manager: RequestHandler;
  csrf: RequestHandler;
  staffCookie: string;
}

export function createGuards(deps: GuardDeps): Guards {
  const guard = deps.auth.requireStaff('content.manage');
  return {
    manager: (req, res, next) => {
      res.setHeader('Cache-Control', 'no-store');
      return guard(req, res, next);
    },
    csrf: requireCsrf({ allowedOrigins: deps.csrfAllowedOrigins, cookieName: deps.csrfCookie }),
    staffCookie: deps.staffCookie,
  };
}
