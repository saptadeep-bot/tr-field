-- ============================================================================
-- Turn & River Field — discounts and special prices
-- Paste into Supabase → SQL Editor → New query → Run. Safe to run twice.
--
-- Lets a quote keep its discount (₹ off, % off, or a final amount) and an order
-- remember its list price, the discount and the reason.
-- ============================================================================
alter table public.quotes add column if not exists adjust jsonb;
alter table public.orders add column if not exists discount jsonb;

-- The workroom's view of orders stays without prices: it lists its own columns,
-- so the new one is not added to it.
select 'ok' as discounts;
