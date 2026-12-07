import { randomUUID } from 'node:crypto';
import type { Database } from '../../shared/adapters.ts';
import type { ProductStore, ProductView } from '../application/ports.ts';

const toView = (row: Record<string, unknown>): ProductView => ({
  id: String(row.id),
  slug: String(row.slug),
  name: String(row.name),
  description: String(row.description),
  priceMinor: Number(row.price_minor),
});

export function sqliteProductStore(db: Database): ProductStore {
  const listed = db.prepare('select id, slug, name, description, price_minor from product where hidden = 0 order by name');
  const bySlug = db.prepare('select id, slug, name, description, price_minor from product where slug = ? and hidden = 0');
  const insert = db.prepare('insert into product (id, slug, name, price_minor, created_at, updated_at) values (?, ?, ?, ?, ?, ?)');
  const hide = db.prepare(`update product set hidden = 1, updated_at = datetime('now') where slug = ?`);
  return {
    listed: () => listed.all().map(toView),
    bySlug(slug) {
      const row = bySlug.get(slug);
      return row ? toView(row) : null;
    },
    add({ name, slug, priceMinor }) {
      const id = randomUUID();
      const now = new Date().toISOString();
      insert.run(id, slug, name, priceMinor, now, now);
      return id;
    },
    hide: (slug) => hide.run(slug).changes > 0,
  };
}
