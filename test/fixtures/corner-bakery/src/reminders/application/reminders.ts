import { ok, recordActivity, type Id, type Result } from '../../shared/index.ts';
import { reminderText, sendAfter, shouldRetry } from '../domain/reminder.ts';
import type { RemindersDeps } from './ports.ts';

/** Orders call this (through services.ts) when an order is marked ready. */
export function noteOrderReady(deps: RemindersDeps, actorId: Id, input: { id: Id; number: number }): Result<Id> {
  return deps.transact(() => {
    const id = deps.reminders.queue(input.id, sendAfter(deps.clock.now()));
    recordActivity(deps, actorId, 'reminders.queued', input.id);
    return ok(id);
  });
}

/** Runs on a timer from bin/serve.ts. */
export async function sendDueReminders(deps: RemindersDeps, actorId: Id, input: { now: string }): Promise<Result<number>> {
  let sent = 0;
  for (const reminder of deps.reminders.due(input.now)) {
    if (!shouldRetry(reminder.attempts)) continue;
    const delivered = reminder.phone ? await deps.notices.send(reminder.phone, reminderText(reminder.orderNumber)) : false;
    deps.transact(() => {
      if (delivered) {
        deps.reminders.markSent(reminder.id, input.now);
        recordActivity(deps, actorId, 'reminders.sent', reminder.orderId);
        sent += 1;
      } else {
        deps.reminders.markFailed(reminder.id);
      }
    });
  }
  return ok(sent);
}
