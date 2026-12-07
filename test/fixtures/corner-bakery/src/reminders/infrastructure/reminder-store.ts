import { randomUUID } from 'node:crypto';
import type { Database } from '../../shared/adapters.ts';
import type { ReminderStore } from '../application/ports.ts';

export function sqliteReminderStore(db: Database): ReminderStore {
  const insert = db.prepare('insert into pickup_reminder (id, order_id, send_after) values (?, ?, ?)');
  const due = db.prepare(`
    select pickup_reminder.id, pickup_reminder.order_id, pickup_reminder.attempts, customer_order.number, coalesce(customer.phone, '') as phone
    from pickup_reminder
      join customer_order on customer_order.id = pickup_reminder.order_id
      join customer on customer.id = customer_order.customer_id
    where pickup_reminder.sent_at is null and pickup_reminder.send_after <= ? and customer_order.state = 'ready'
  `);
  const sent = db.prepare('update pickup_reminder set sent_at = ? where id = ?');
  const failed = db.prepare('update pickup_reminder set attempts = attempts + 1 where id = ?');
  return {
    queue(orderId, sendAfter) {
      const id = randomUUID();
      insert.run(id, orderId, sendAfter);
      return id;
    },
    due: (now) =>
      due.all(now).map((row) => ({
        id: String(row.id),
        orderId: String(row.order_id),
        orderNumber: Number(row.number),
        phone: String(row.phone),
        attempts: Number(row.attempts),
      })),
    markSent: (id, at) => void sent.run(at, id),
    markFailed: (id) => void failed.run(id),
  };
}
