-- Orders and the things on them.

create table customer_order (
  id text primary key,
  number integer not null unique,
  customer_id text not null references client(id),
  state text not null check (state in ('placed', 'baking', 'ready', 'collected', 'cancelled')),
  pickup_on text not null,
  total_minor integer not null default 0,
  placed_at text not null,
  updated_at text not null
) strict;

create table order_line (
  id text primary key,
  order_id text not null references customer_order(id) on delete cascade,
  product_id text not null references product(id),
  quantity integer not null check (quantity > 0),
  price_minor integer not null,
  state text not null default 'waiting' check (state in ('waiting', 'baking', 'done'))
) strict;

create index order_line_order on order_line(order_id);
