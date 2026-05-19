import type { Request, Response, NextFunction } from 'express';
import { logger } from '../logger';

// Express recognizes this as an error handler by its 4-argument signature;
// `next` is unused but must remain in the signature.
export function errorHandler(err: Error, req: Request, res: Response, _next: NextFunction): void {
  logger.error('Unhandled error', { path: req.path, method: req.method, error: err.message, stack: err.stack });

  if (res.headersSent) return;

  if (req.accepts('html') && !req.path.startsWith('/api/')) {
    res.status(500).send(`<h1>500 Internal Server Error</h1><pre>${escapeHtml(err.message)}</pre>`);
  } else {
    res.status(500).json({ error: 'internal_error', message: err.message });
  }
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
