import { readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import type { Database } from './database.ts';

/** Runs the migrations in `dir` that haven't run, in name order. Returns the names it ran. */
export function runMigrations(db: Database, dir: URL): string[] {
  db.exec(`create table if not exists schema_migration (name text primary key, checksum text not null, ran_at text not null) strict`);
  const done = new Map(db.prepare('select name, checksum from schema_migration').all().map((row) => [String(row.name), String(row.checksum)]));
  const ran: string[] = [];
  for (const name of readdirSync(dir).filter((file) => /^\d{4}-.+\.sql$/.test(file)).sort()) {
    const sql = readFileSync(new URL(name, dir), 'utf8');
    const checksum = createHash('sha256').update(sql).digest('hex');
    if (done.has(name)) {
      if (done.get(name) !== checksum) throw new Error(`${name} changed after it ran`);
      continue;
    }
    db.exec('begin');
    db.exec(sql);
    db.prepare('insert into schema_migration (name, checksum, ran_at) values (?, ?, ?)').run(name, checksum, new Date().toISOString());
    db.exec('commit');
    ran.push(name);
  }
  return ran;
}
