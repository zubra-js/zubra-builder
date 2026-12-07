-- People who order. Called "client" at first; 0006 renames the table to customer.

create table client (
  id text primary key,
  name text not null,
  email text,
  phone text,
  created_at text not null,
  updated_at text not null
) strict;

create table customer_note (
  id text primary key,
  client_id text not null references client(id) on delete cascade,
  body text not null,
  written_by text references staff(id),
  created_at text not null
) strict;

create index customer_note_client on customer_note(client_id);
