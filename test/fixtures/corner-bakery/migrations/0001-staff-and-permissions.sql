-- Who works at the bakery, what each role may do, and the activity log.

create table role (
  id text primary key,
  name text not null unique
) strict;

create table permission (
  key text primary key,
  description text not null
) strict;

create table role_permission (
  role_id text not null references role(id),
  permission_key text not null references permission(key),
  primary key (role_id, permission_key)
) strict;

create table staff (
  id text primary key,
  email text not null unique,
  display_name text not null,
  password_hash text not null,
  role_id text not null references role(id),
  created_at text not null,
  updated_at text not null
) strict;

create table staff_session (
  id text primary key,
  staff_id text not null references staff(id) on delete cascade,
  expires_at text not null,
  created_at text not null
) strict;

create table activity (
  id text primary key,
  actor_id text,
  action text not null,
  subject_id text,
  at text not null
) strict;

create index activity_subject on activity(subject_id);

insert into role (id, name) values
  ('role-owner', 'Owner'),
  ('role-counter', 'Counter'),
  ('role-baker', 'Baker');

insert into permission (key, description) values
  ('orders.view', 'See orders'),
  ('orders.edit', 'Change orders and mark them ready'),
  ('orders.refund', 'Give money back'),
  ('customers.view', 'See customers'),
  ('customers.edit', 'Add and change customers'),
  ('catalog.edit', 'Change what the shop sells'),
  ('kitchen.work', 'Bake and finish order lines'),
  ('reports.view', 'See sales reports'),
  ('staff.manage', 'Add staff and change roles');

insert into role_permission (role_id, permission_key) values
  ('role-owner', 'orders.view'),
  ('role-owner', 'orders.edit'),
  ('role-owner', 'orders.refund'),
  ('role-owner', 'customers.view'),
  ('role-owner', 'customers.edit'),
  ('role-owner', 'catalog.edit'),
  ('role-owner', 'kitchen.work'),
  ('role-owner', 'reports.view'),
  ('role-owner', 'staff.manage'),
  ('role-counter', 'orders.view'),
  ('role-counter', 'orders.edit'),
  ('role-counter', 'customers.view'),
  ('role-counter', 'customers.edit'),
  ('role-baker', 'orders.view'),
  ('role-baker', 'kitchen.work');
