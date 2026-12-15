-- ============================================================================
-- Turn & River Field — corporate clients: company name and GSTIN
-- Paste into Supabase → SQL Editor → New query → Run. Safe to run twice.
--
-- A client billing through his company can now have the company's name and
-- GSTIN saved on his details. Proforma and GST invoices then bill the
-- company, print its GSTIN and take the place of supply from it.
-- ============================================================================
alter table public.clients add column if not exists company text not null default '';
alter table public.clients add column if not exists gstin   text not null default '';

-- Check: should list the two new columns.
select column_name from information_schema.columns
where table_schema = 'public' and table_name = 'clients' and column_name in ('company', 'gstin');
