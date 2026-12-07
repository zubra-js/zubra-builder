import type { Id, SharedDeps } from '../../shared/index.ts';

export interface DueReminder {
  id: Id;
  orderId: Id;
  orderNumber: number;
  phone: string;
  attempts: number;
}

export interface ReminderStore {
  queue(orderId: Id, sendAfter: string): Id;
  due(now: string): DueReminder[];
  markSent(id: Id, at: string): void;
  markFailed(id: Id): void;
}

export interface Notices {
  send(phone: string, text: string): Promise<boolean>;
}

export interface RemindersDeps extends SharedDeps {
  reminders: ReminderStore;
  notices: Notices;
}
