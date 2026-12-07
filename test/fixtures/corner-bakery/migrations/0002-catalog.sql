-- What the shop sells, and the carts people fill before they order.

create table product (
  id text primary key,
  slug text not null unique,
  name text not null,
  description text not null default '',
  price_minor integer not null check (price_minor >= 0),
  hidden integer not null default 0,
  created_at text not null,
  updated_at text not null
) strict;

create table cart_item (
  cart_id text not null,
  product_id text not null references product(id),
  quantity integer not null check (quantity > 0),
  added_at text not null,
  primary key (cart_id, product_id)
) strict;
