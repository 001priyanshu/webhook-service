import Database, { type Database as Db } from 'better-sqlite3';
import path from 'node:path';
import fs from 'node:fs';

export function openDb(dbPath: string): Db {
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

  const db = new Database(dbPath);

  // WAL = better concurrency between worker writes and dashboard reads.
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');

  return db;
}

export type { Db };
