-- When the counter takes payment.

alter table customer_order add column paid_at text;
