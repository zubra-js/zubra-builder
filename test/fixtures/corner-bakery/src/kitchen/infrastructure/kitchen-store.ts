import { randomUUID } from 'node:crypto';
import type { Database } from '../../shared/adapters.ts';
import type { KitchenStore, QueueLine } from '../application/ports.ts';

// The kitchen moves order lines along (waiting → baking → done), so it writes order_line too.
export function sqliteKitchenStore(db: Database): KitchenStore {
  const queue = db.prepare(`
    select order_line.id as line_id, customer_order.number, product.name as product, order_line.quantity,
           order_line.state, customer_order.pickup_on
    from order_line
      join customer_order on customer_order.id = order_line.order_id
      join product on product.id = order_line.product_id
    where customer_order.pickup_on = ? and customer_order.state in ('placed', 'baking')
    order by order_line.state desc, customer_order.number
  `);
  const setState = db.prepare('update order_line set state = ? where id = ?');
  const insertBatch = db.prepare(`insert into bake_batch (id, product_id, quantity, planned_for, created_by, created_at) values (?, ?, ?, ?, ?, ?)`);
  return {
    queue: (day) =>
      queue.all(day).map((row): QueueLine => ({
        lineId: String(row.line_id),
        orderNumber: Number(row.number),
        product: String(row.product),
        quantity: Number(row.quantity),
        state: row.state as QueueLine['state'],
        pickupOn: String(row.pickup_on),
      })),
    setLineState: (lineId, state) => setState.run(state, lineId).changes > 0,
    planBatch({ productId, quantity, plannedFor, createdBy }) {
      const id = randomUUID();
      insertBatch.run(id, productId, quantity, plannedFor, createdBy, new Date().toISOString());
      return id;
    },
  };
}
