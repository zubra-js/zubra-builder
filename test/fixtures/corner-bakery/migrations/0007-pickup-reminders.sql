-- Reminders sent when an order is ready to collect.

create table if not exists "pickup_reminder" (
  "id" text primary key,
  "order_id" text not null references customer_order(id) on delete cascade,
  "send_after" text not null,
  "sent_at" text,
  "attempts" integer not null default 0
) strict;

create index if not exists pickup_reminder_due on "pickup_reminder"(send_after) where sent_at is null;
