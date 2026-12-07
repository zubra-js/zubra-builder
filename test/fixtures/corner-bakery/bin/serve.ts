// Starts the bakery: opens the database, serves the pages and forms, and sends pick-up reminders.
// BAKERY_DATABASE_PATH: the SQLite file (required).
// PORT: where to listen (3000 when unset).
// BAKERY_NOTICE_SECRET: signs the links in reminder messages (required).
import { createServer } from 'node:http';
import { createApp } from '../src/app.ts';
import { createServices } from '../src/services.ts';
import { openDatabase } from '../src/shared/adapters.ts';
import { sendDueReminders } from '../src/reminders/index.ts';

function requireSetting(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`${name} is not set.`);
    process.exit(1);
  }
  return value;
}

const databasePath = requireSetting('BAKERY_DATABASE_PATH');
const noticeSecret = requireSetting('BAKERY_NOTICE_SECRET');
const port = Number(process.env.PORT ?? 3000);

const db = openDatabase(databasePath);
const app = await createApp(db, { noticeSecret });
const services = createServices(db, { noticeSecret });

// Every five minutes, send reminders for orders that are ready and not yet collected.
setInterval(() => {
  sendDueReminders(services.reminders, 'system', { now: new Date().toISOString() }).catch((error) => console.error('reminders', error));
}, 5 * 60 * 1000);

createServer(app.listener).listen(port, () => console.log(`Corner bakery on http://localhost:${port}`));
