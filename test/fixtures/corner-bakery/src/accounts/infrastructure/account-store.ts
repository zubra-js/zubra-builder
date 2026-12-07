import { randomUUID } from 'node:crypto';
import type { Database } from '../../shared/adapters.ts';
import type { AccountStore, StaffRecord } from '../application/ports.ts';

const toStaff = (row: Record<string, unknown> | undefined): StaffRecord | null =>
  row ? { id: String(row.id), email: String(row.email), displayName: String(row.display_name), passwordHash: String(row.password_hash) } : null;

export function sqliteAccountStore(db: Database): AccountStore {
  const byEmail = db.prepare('select id, email, display_name, password_hash from staff where email = ?');
  const bySession = db.prepare(`
    select staff.id, staff.email, staff.display_name, staff.password_hash
    from staff_session join staff on staff.id = staff_session.staff_id
    where staff_session.id = ? and staff_session.expires_at > datetime('now')
  `);
  const open = db.prepare('insert into staff_session (id, staff_id, expires_at, created_at) values (?, ?, ?, ?)');
  const close = db.prepare('delete from staff_session where id = ?');
  return {
    staffByEmail: (email) => toStaff(byEmail.get(email) as Record<string, unknown> | undefined),
    staffBySession: (id) => toStaff(bySession.get(id) as Record<string, unknown> | undefined),
    openSession(staffId, expiresAt) {
      const id = randomUUID();
      open.run(id, staffId, expiresAt, new Date().toISOString());
      return id;
    },
    closeSession: (id) => void close.run(id),
  };
}
