import fs from 'node:fs';
import path from 'node:path';
import type { Db } from './connection';
import { logger } from '../logger';

export function migrate(db: Db): void {
  const schemaPath = path.join(__dirname, 'schema.sql');
  const sql = fs.readFileSync(schemaPath, 'utf8');
  db.exec(sql);
  logger.info('Migration applied', { schemaPath });
}
