import type { Database } from '../../shared/adapters.ts';
import type { CartStore } from '../application/ports.ts';

export function sqliteCartStore(db: Database): CartStore {
  const lines = db.prepare(`
    select cart_item.product_id, product.name, cart_item.quantity, product.price_minor
    from cart_item join product on product.id = cart_item.product_id
    where cart_item.cart_id = ?
    order by cart_item.added_at
  `);
  const add = db.prepare(`
    insert into cart_item (cart_id, product_id, quantity, added_at) values (?, ?, ?, ?)
    on conflict (cart_id, product_id) do update set quantity = quantity + excluded.quantity
  `);
  const remove = db.prepare('delete from cart_item where cart_id = ? and product_id = ?');
  return {
    lines: (cartId) =>
      lines.all(cartId).map((row) => ({
        productId: String(row.product_id),
        name: String(row.name),
        quantity: Number(row.quantity),
        priceMinor: Number(row.price_minor),
      })),
    add: (cartId, productId, quantity) => void add.run(cartId, productId, quantity, new Date().toISOString()),
    remove: (cartId, productId) => void remove.run(cartId, productId),
  };
}
