// Shared storage: the database, migrations, backups, the clock and the activity log.
export { openDatabase, transactionOn, systemClock } from './infrastructure/database.ts';
export type { Database } from './infrastructure/database.ts';
export { runMigrations } from './infrastructure/migrations.ts';
export { backupTo } from './infrastructure/backup.ts';
export { sqliteActivityLog } from './infrastructure/activity-log.ts';
export { toRequest, sendResponse } from './infrastructure/node-bridge.ts';
