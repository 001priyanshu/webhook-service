import type { Request, Response, NextFunction } from 'express';
import { config } from '../config';

export function requireAdminKey(req: Request, res: Response, next: NextFunction): void {
  const key = req.header('X-Admin-Key') ?? (req.query.admin_key as string | undefined);
  if (!key || key !== config.ADMIN_KEY) {
    if (req.accepts('html')) {
      res.status(401).send(
        '<h1>401 Unauthorized</h1><p>Missing or invalid <code>X-Admin-Key</code> header (or <code>?admin_key=</code> query).</p>',
      );
    } else {
      res.status(401).json({ error: 'unauthorized', message: 'Missing or invalid X-Admin-Key' });
    }
    return;
  }
  next();
}
