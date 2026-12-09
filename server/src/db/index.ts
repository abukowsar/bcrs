import Database from 'better-sqlite3';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

export const DB_PATH = process.env.BCRS_DB ?? join(here, '../../data/bcrs.db');

let instance: Database.Database | null = null;

export function db(): Database.Database {
  if (!instance) {
    instance = new Database(DB_PATH);
    instance.pragma('journal_mode = WAL');
    instance.pragma('foreign_keys = ON');
  }
  return instance;
}

export function migrate(): void {
  const sql = readFileSync(join(here, 'schema.sql'), 'utf8');
  db().exec(sql);
}
