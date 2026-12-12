import type { Request, Response } from 'express';
import { createApiApp } from './_app';

const app = createApiApp();

export default function handler(req: Request, res: Response) {
  if (req.url && !req.url.startsWith('/api')) {
    const rawPath = (req as Request & { query?: Record<string, string | string[]> }).query?.path;
    const joined = Array.isArray(rawPath) ? rawPath.join('/') : rawPath || '';
    if (joined) {
      req.url = `/api/${joined}`;
    }
  }
  return app(req, res);
}
