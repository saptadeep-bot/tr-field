-- ============================================================================
-- Turn & River Field — postponed visits
-- Paste into Supabase → SQL Editor → New query → Run. Safe to run twice.
--
-- When a client calls a visit off without a new date, the app marks it
-- "postponed". This tells whoever was going, the same way a cancelled visit
-- does. Nothing else in the database changes.
-- ============================================================================

create or replace function public.on_appointment_change() returns trigger
language plpgsql security definer set search_path = public as $$
declare c public.clients; what text; place text; url text;
begin
  select * into c from public.clients where id = new.client_id;
  what := public.visit_label(new.type);
  place := nullif(split_part(coalesce(c.address, ''), E'\n', 1), '');
  url := '/?go=client:' || new.client_id;
  if tg_op = 'INSERT' then
    if new.status = 'scheduled' then
      perform public.notify(new.assigned_to, 'Visit booked: ' || c.name, concat_ws(' · ', what, public.visit_when(new.date, new.time), place, nullif(c.city, '')), url, 'client:' || c.id);
    end if;
    return new;
  end if;
  if new.assigned_to is distinct from old.assigned_to and new.status = 'scheduled' then
    perform public.notify(new.assigned_to, 'Visit booked: ' || c.name, concat_ws(' · ', what, public.visit_when(new.date, new.time), place, nullif(c.city, '')), url, 'client:' || c.id);
    perform public.notify(old.assigned_to, 'Visit handed over: ' || c.name, what || ' ' || public.visit_when(old.date, old.time) || ' is now with ' || public.person_name(new.assigned_to), url, 'client:' || c.id);
  elsif new.status = 'cancelled' and old.status <> 'cancelled' then
    perform public.notify(new.assigned_to, 'Visit cancelled: ' || c.name, what || ' ' || public.visit_when(old.date, old.time) || ' is off', url, 'client:' || c.id);
  elsif new.status = 'postponed' and old.status = 'scheduled' then
    perform public.notify(new.assigned_to, 'Visit postponed: ' || c.name,
      what || ' ' || public.visit_when(old.date, old.time) || ' is off for now' || coalesce(' — ' || nullif(new.outcome, ''), '') || '. Call back to rebook.', url, 'client:' || c.id);
  elsif new.status = 'scheduled' and (new.date is distinct from old.date or new.time is distinct from old.time) then
    perform public.notify(new.assigned_to, 'Visit moved: ' || c.name, what || ' now ' || public.visit_when(new.date, new.time) || ' (was ' || public.visit_when(old.date, old.time) || ')', url, 'client:' || c.id);
  end if;
  return new;
end $$;
select 'ok' as postponed_visits;
