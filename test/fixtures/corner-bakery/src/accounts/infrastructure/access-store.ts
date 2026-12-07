import type { AccessCheck } from '../../shared/index.ts';
import type { Database } from '../../shared/adapters.ts';

export function sqliteAccessStore(db: Database): AccessCheck {
  const query = db.prepare(`
    select role_permission.permission_key as key
    from staff join role_permission on role_permission.role_id = staff.role_id
    where staff.id = ?
  `);
  return {
    permissionsOf: (actorId) => new Set(query.all(actorId).map((row) => String(row.key))),
  };
}
