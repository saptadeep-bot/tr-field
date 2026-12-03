-- ============================================================================
-- Turn & River Field — GST tax invoices
-- Paste into Supabase → SQL Editor → New query → Run. Safe to run twice.
--
-- Adds:
--   • invoice settings: your business details as they print on every invoice,
--     the GST rate, and the next invoice number (carries on from Zoho Books:
--     the last one there was INV-000148, so the app starts at INV-000149);
--   • invoices: one per order, numbered by the database in strict order with
--     no gaps or repeats, even if two people issue at the same moment. Once
--     issued an invoice can't be edited or deleted, only cancelled by the
--     owner (the number stays used, marked cancelled), and a new one issued.
--
-- Who can do what:
--   • issue an invoice: owner and client coordinator;
--   • cancel an invoice, change the business details or the numbering: owner;
--   • see and download invoices: owner, coordinator, and a rep for his own
--     clients. The workroom never sees them.
-- ============================================================================

create table if not exists public.invoice_settings (
  id           int primary key default 1 check (id = 1),
  prefix       text not null default 'INV-',
  pad          int  not null default 6 check (pad between 1 and 10),
  next_number  int  not null default 149 check (next_number > 0),
  gst_pct      numeric not null default 5 check (gst_pct >= 0 and gst_pct <= 28),
  seller       jsonb not null default '{}',
  terms        text not null default 'Due on Receipt',
  notes        text not null default 'Thanks for your business.',
  since        date not null default current_date,   -- invoices made in the app start here
  updated_at   timestamptz not null default now()
);
insert into public.invoice_settings (id, seller) values (1, '{
  "name": "Turn & River Bespoke LLP",
  "address": "South Goa Goa 403713\nIndia",
  "gstin": "30AAZFT1296L1ZI",
  "state": "Goa",
  "stateCode": "30",
  "phone": "9892659707",
  "email": "turnandriverbespoke@gmail.com",
  "website": "www.turnandriverbespoke.com"
}') on conflict (id) do nothing;

create table if not exists public.invoices (
  id             text primary key default gen_random_uuid()::text,
  seq            int  not null unique,
  number         text not null unique,
  order_id       text not null references public.orders(id) on delete restrict,
  client_id      text not null references public.clients(id) on delete restrict,
  invoice_date   date not null default current_date,
  status         text not null default 'issued' check (status in ('issued','cancelled')),
  data           jsonb not null,      -- the invoice exactly as issued: seller, buyer, lines, totals
  total          numeric not null,
  created_by     uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at     timestamptz not null default now(),
  cancelled_at   timestamptz,
  cancelled_by   uuid references public.profiles(id) on delete set null,
  cancel_reason  text
);
create index if not exists invoices_order on public.invoices (order_id);
-- One live invoice per order; a cancelled one can be replaced.
create unique index if not exists invoices_one_live on public.invoices (order_id) where status = 'issued';

alter table public.invoice_settings enable row level security;
alter table public.invoices enable row level security;

drop policy if exists invoice_settings_read on public.invoice_settings;
create policy invoice_settings_read on public.invoice_settings for select to authenticated using (public.is_staff());
drop policy if exists invoice_settings_owner on public.invoice_settings;
create policy invoice_settings_owner on public.invoice_settings for update to authenticated
  using (public.my_role() = 'owner') with check (public.my_role() = 'owner');

drop policy if exists invoices_read on public.invoices;
create policy invoices_read on public.invoices for select to authenticated
  using (public.my_role() in ('owner','coordinator') or (public.my_role() = 'rep' and public.can_see_client(client_id)));
-- No insert, update or delete policies: invoices change only through the
-- functions below.
revoke insert, update, delete on public.invoices from authenticated, anon;
revoke insert, delete on public.invoice_settings from authenticated, anon;

-- The numbering can only move forward past numbers already used.
create or replace function public.guard_invoice_settings() returns trigger
language plpgsql security definer set search_path = public as $$
declare used int;
begin
  select coalesce(max(seq), 0) into used from public.invoices;
  if new.next_number <= used then
    raise exception 'The next invoice number must be after %, the last one issued.', used;
  end if;
  if (new.prefix is distinct from old.prefix or new.pad is distinct from old.pad) and used > 0
     and exists (select 1 from public.invoices where number = new.prefix || lpad(new.next_number::text, new.pad, '0')) then
    raise exception 'That invoice number is already used.';
  end if;
  new.updated_at := now();
  new.since := old.since;
  return new;
end $$;
drop trigger if exists guard_invoice_settings on public.invoice_settings;
create trigger guard_invoice_settings before update on public.invoice_settings
  for each row execute function public.guard_invoice_settings();

-- Issue the invoice for an order. The app sends the buyer, place of supply and
-- lines it worked out (and the person checked); the database adds the number,
-- your business details and the date, all in one step.
create or replace function public.issue_invoice(p_order text, p_date date, p_data jsonb, p_total numeric)
returns table (id text, number text, seq int, data jsonb)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  s   public.invoice_settings;
  o   public.orders;
  n   int;
  num text;
  d   jsonb;
  new_id text := gen_random_uuid()::text;
begin
  if coalesce(public.my_role(), '') not in ('owner','coordinator') then
    raise exception 'Only the owner or the client coordinator can issue an invoice.' using errcode = '42501';
  end if;
  select * into o from public.orders where orders.id = p_order;
  if not found then raise exception 'That order was not found.'; end if;
  if p_total is null or p_total <= 0 then raise exception 'The invoice total must be more than zero.'; end if;
  if jsonb_typeof(p_data -> 'lines') is distinct from 'array' or jsonb_array_length(p_data -> 'lines') = 0 then
    raise exception 'The invoice needs at least one line.';
  end if;
  if exists (select 1 from public.invoices i where i.order_id = p_order and i.status = 'issued') then
    raise exception 'This order already has an invoice. Cancel it first to issue a new one.';
  end if;

  -- Lock the counter so two invoices can never get the same number.
  select * into s from public.invoice_settings where invoice_settings.id = 1 for update;
  n := s.next_number;
  num := s.prefix || lpad(n::text, s.pad, '0');
  d := p_data || jsonb_build_object('seller', s.seller, 'number', num, 'date', coalesce(p_date, current_date),
         'terms', s.terms, 'notes', coalesce(nullif(p_data ->> 'notes', ''), s.notes), 'orderNumber', o.number);

  insert into public.invoices (id, seq, number, order_id, client_id, invoice_date, data, total)
  values (new_id, n, num, p_order, o.client_id, coalesce(p_date, current_date), d, p_total);
  -- Skip the trigger's check here: we are moving the counter on by one.
  update public.invoice_settings set next_number = n + 1 where invoice_settings.id = 1;

  insert into public.activity (client_id, text) values (o.client_id, 'Tax invoice ' || num || ' issued for ' || o.number || '.');
  return query select new_id, num, n, d;
end $$;

-- Cancel an invoice (owner only). The number stays used and the invoice
-- stays on record, marked cancelled.
create or replace function public.cancel_invoice(p_id text, p_reason text)
returns void
language plpgsql security definer set search_path = public as $$
declare i public.invoices;
begin
  if coalesce(public.my_role(), '') <> 'owner' then
    raise exception 'Only the owner can cancel an invoice.' using errcode = '42501';
  end if;
  select * into i from public.invoices where invoices.id = p_id for update;
  if not found then raise exception 'That invoice was not found.'; end if;
  if i.status <> 'issued' then raise exception 'That invoice is already cancelled.'; end if;
  update public.invoices set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(),
         cancel_reason = coalesce(nullif(trim(p_reason), ''), 'Cancelled') where invoices.id = p_id;
  insert into public.activity (client_id, text) values (i.client_id, 'Tax invoice ' || i.number || ' cancelled' ||
    coalesce(': ' || nullif(trim(p_reason), ''), '') || '.');
end $$;

revoke all on function public.issue_invoice(text, date, jsonb, numeric) from public, anon;
revoke all on function public.cancel_invoice(text, text) from public, anon;
grant execute on function public.issue_invoice(text, date, jsonb, numeric) to authenticated;
grant execute on function public.cancel_invoice(text, text) to authenticated;
grant select on public.invoices to authenticated;
grant select, update on public.invoice_settings to authenticated;

-- Check: should show the next invoice number, INV-000149 on a first run.
select prefix || lpad(next_number::text, pad, '0') as next_invoice_number from public.invoice_settings where id = 1;
