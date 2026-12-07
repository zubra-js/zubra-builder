// Brings the database up to date: runs every migration in migrations/ that hasn't run yet.
// BAKERY_DATABASE_PATH: the SQLite file (required).
import { openDatabase, runMigrations } from '../src/shared/adapters.ts';

const path = process.env.BAKERY_DATABASE_PATH;
if (!path) {
  console.error('BAKERY_DATABASE_PATH is not set.');
  process.exit(1);
}

const db = openDatabase(path);
const ran = runMigrations(db, new URL('../migrations/', import.meta.url));
console.log(ran.length ? `Ran ${ran.join(', ')}` : 'Already up to date.');
db.close();
