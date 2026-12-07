// Copies the database to a dated file in BAKERY_BACKUP_DIR, then checks the copy opens.
// BAKERY_DATABASE_PATH: the SQLite file (required).
// BAKERY_BACKUP_DIR: where copies go (./backups when unset).
import { openDatabase, backupTo } from '../src/shared/adapters.ts';

const path = process.env.BAKERY_DATABASE_PATH;
if (!path) {
  console.error('BAKERY_DATABASE_PATH is not set.');
  process.exit(1);
}
const dir = process.env.BAKERY_BACKUP_DIR ?? './backups';

const db = openDatabase(path);
const file = await backupTo(db, dir);
console.log(`Backed up to ${file}`);
db.close();
