// Reminders: tells customers their order is ready. No screens: it runs on a timer from bin/serve.ts
// and hears about ready orders through onOrderReady, wired in services.ts.
export { noteOrderReady, sendDueReminders } from './application/reminders.ts';
export type { RemindersDeps } from './application/ports.ts';
