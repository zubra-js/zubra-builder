-- Batches the kitchen bakes, one product at a time.

create table bake_batch (
  id text primary key,
  product_id text not null references product(id),
  quantity integer not null check (quantity > 0),
  planned_for text not null,
  baked_at text,
  created_by text references staff(id),
  created_at text not null
) strict;
