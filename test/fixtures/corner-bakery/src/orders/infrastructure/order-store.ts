import { randomUUID } from 'node:crypto';
import type { Database } from '../../shared/adapters.ts';
import type { OrderStore, OrderView } from '../application/ports.ts';
import type { LineState, OrderState } from '../domain/order.ts';

export function sqliteOrderStore(db: Database): OrderStore {
  const list = db.prepare(`
    select customer_order.id, customer_order.number, customer.name as customer_name, customer_order.state,
           customer_order.pickup_on, customer_order.total_minor
    from customer_order join customer on customer.id = customer_order.customer_id
    where customer_order.pickup_on = ?
    order by customer_order.number
  `);
  const one = db.prepare(`
    select customer_order.*, customer.name as customer_name
    from customer_order join customer on customer.id = customer_order.customer_id
    where customer_order.id = ?
  `);
  const lines = db.prepare(`
    select order_line.id, product.name, order_line.quantity, order_line.price_minor, order_line.state
    from order_line join product on product.id = order_line.product_id
    where order_line.order_id = ?
  `);
  const between = db.prepare('select id from customer_order where pickup_on between ? and ? order by pickup_on');
  const nextNumber = db.prepare('select coalesce(max(number), 1000) + 1 as next from customer_order');
  const insertOrder = db.prepare(`
    insert into customer_order (id, number, customer_id, state, pickup_on, total_minor, placed_at, updated_at)
    values (?, ?, ?, 'placed', ?, ?, ?, ?)
  `);
  const insertLine = db.prepare('insert into order_line (id, order_id, product_id, quantity, price_minor) values (?, ?, ?, ?, ?)');
  const addToTotal = db.prepare(`update customer_order set total_minor = total_minor + ?, updated_at = datetime('now') where id = ?`);
  const setState = db.prepare(`update customer_order set state = ?, updated_at = datetime('now') where id = ?`);
  const setPaid = db.prepare(`update customer_order set paid_at = ?, updated_at = datetime('now') where id = ?`);

  const get = (id: string): OrderView | null => {
    const row = one.get(id);
    if (!row) return null;
    return {
      id: String(row.id),
      number: Number(row.number),
      customerId: String(row.customer_id),
      customerName: String(row.customer_name),
      state: row.state as OrderState,
      pickupOn: String(row.pickup_on),
      totalMinor: Number(row.total_minor),
      paidAt: row.paid_at ? String(row.paid_at) : null,
      lines: lines.all(id).map((line) => ({
        id: String(line.id),
        name: String(line.name),
        quantity: Number(line.quantity),
        priceMinor: Number(line.price_minor),
        state: line.state as LineState,
      })),
    };
  };

  return {
    list: (day) =>
      list.all(day).map((row) => ({
        id: String(row.id),
        number: Number(row.number),
        customerName: String(row.customer_name),
        state: row.state as OrderState,
        pickupOn: String(row.pickup_on),
        totalMinor: Number(row.total_minor),
      })),
    get,
    place({ customerId, pickupOn, lines: items }) {
      const id = randomUUID();
      const number = Number(nextNumber.get()?.next);
      const now = new Date().toISOString();
      const total = items.reduce((sum, item) => sum + item.quantity * item.priceMinor, 0);
      insertOrder.run(id, number, customerId, pickupOn, total, now, now);
      for (const item of items) insertLine.run(randomUUID(), id, item.productId, item.quantity, item.priceMinor);
      return { id, number };
    },
    addLine(orderId, line) {
      insertLine.run(randomUUID(), orderId, line.productId, line.quantity, line.priceMinor);
      addToTotal.run(line.quantity * line.priceMinor, orderId);
    },
    markReady: (id) => void setState.run('ready', id),
    cancel: (id) => void setState.run('cancelled', id),
    markPaid: (id, at) => void setPaid.run(at, id),
    between: (from, to) => between.all(from, to).map((row) => get(String(row.id))).filter((order): order is OrderView => order !== null),
  };
}
