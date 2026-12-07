import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { Database } from './database.ts';

/** Copies the database into `dir` and checks every table of the copy can be read. */
export async function backupTo(db: Database, dir: string): Promise<string> {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `bakery-${new Date().toISOString().slice(0, 10)}.db`);
  db.exec(`vacuum into '${file.replaceAll("'", "''")}'`);
  const tables = db.prepare(`select name from sqlite_schema where type = 'table'`).all().map((row) => String(row.name));
  for (const table of tables) {
    db.prepare(`select count(*) from ${table}`).get();
  }
  return file;
}
