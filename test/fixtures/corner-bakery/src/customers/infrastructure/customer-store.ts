import { randomUUID } from 'node:crypto';
import type { Database } from '../../shared/adapters.ts';
import type { CustomerStore } from '../application/ports.ts';

export function sqliteCustomerStore(db: Database): CustomerStore {
  const list = db.prepare(`select id, name, coalesce(phone, '') as phone from customer where name like ? order by name limit 200`);
  const get = db.prepare('select id, name, coalesce(email, \'\') as email, coalesce(phone, \'\') as phone from customer where id = ?');
  const notes = db.prepare('select id, body, created_at from customer_note where client_id = ? order by created_at desc');
  const byContact = db.prepare(`select id from customer where (email = ? and email <> '') or (phone = ? and phone <> '') limit 1`);
  const insert = db.prepare('insert into customer (id, name, email, phone, created_at, updated_at) values (?, ?, ?, ?, ?, ?)');
  const update = db.prepare(`update customer set name = ?, email = ?, phone = ?, updated_at = datetime('now') where id = ?`);
  const insertNote = db.prepare('insert into customer_note (id, client_id, body, written_by, created_at) values (?, ?, ?, ?, ?)');
  return {
    list: (search) => list.all(`%${search}%`).map((row) => ({ id: String(row.id), name: String(row.name), phone: String(row.phone) })),
    get(id) {
      const row = get.get(id);
      if (!row) return null;
      return {
        id: String(row.id),
        name: String(row.name),
        email: String(row.email),
        phone: String(row.phone),
        notes: notes.all(id).map((note) => ({ id: String(note.id), body: String(note.body), createdAt: String(note.created_at) })),
      };
    },
    findByContact: (email, phone) => {
      const row = byContact.get(email, phone);
      return row ? String(row.id) : null;
    },
    add({ name, email, phone }) {
      const id = randomUUID();
      const now = new Date().toISOString();
      insert.run(id, name, email || null, phone || null, now, now);
      return id;
    },
    update: (id, { name, email, phone }) => update.run(name, email || null, phone || null, id).changes > 0,
    addNote(customerId, body, writtenBy) {
      const id = randomUUID();
      insertNote.run(id, customerId, body, writtenBy, new Date().toISOString());
      return id;
    },
  };
}
