// Mirrors the roles and permissions seeded in migrations/0001-staff-and-permissions.sql.

export const PERMISSIONS = [
  'orders.view',
  'orders.edit',
  'orders.refund',
  'customers.view',
  'customers.edit',
  'catalog.edit',
  'kitchen.work',
  'reports.view',
  'staff.manage',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const ROLES = ['role-owner', 'role-counter', 'role-baker'] as const;

export function isPermission(key: string): key is Permission {
  return (PERMISSIONS as readonly string[]).includes(key);
}
