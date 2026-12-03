-- ============================================================================
-- Turn & River Field — fix clients saved without a city
-- Paste into Supabase → SQL Editor → New query → Run.
--
-- Until today, the City dropdown on a new client (and on Edit details for a
-- client with no city) showed "Delhi" when nothing had been picked, but saved
-- no city at all. This sets those clients to Delhi — exactly what the screen
-- showed when they were saved. Only clients added in the app are changed;
-- anything brought in from the Client Book is left alone and listed below.
-- ============================================================================

-- 1. Clients added in the app with no city: set to Delhi, and say so in their history.
with fixed as (
  update public.clients set city = 'Delhi'
  where coalesce(trim(city), '') = '' and created_at >= date '2026-11-19'
  returning id, name
), noted as (
  insert into public.activity (client_id, text)
  select id, 'City set to Delhi (it showed Delhi but had been saved blank).' from fixed
  returning client_id
)
select 'set to Delhi' as what, f.name as client from fixed f
union all
-- 2. Anyone still without a city (from the Client Book): set these by hand in
--    the app, client → Edit details → City.
select 'still no city — set it in the app', c.name from public.clients c where coalesce(trim(c.city), '') = '' and c.created_at < date '2026-11-19'
order by 1, 2;
