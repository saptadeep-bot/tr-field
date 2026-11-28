-- ============================================================================
-- Turn & River Field — notification check
-- Paste into Supabase → SQL Editor → New query → Run. Safe to run any time.
--
-- 1. Lets the owner and coordinator see, in Team and access, who has
--    notifications turned on and on which phones, and lets the owner send
--    anyone a test.
-- 2. Shows a table of the same right here, person by person.
-- ============================================================================

-- Who has notifications on (owner and coordinator only).
create or replace function public.team_push_status()
returns table (user_id uuid, phones int, devices text, signed_up timestamptz, last_title text, last_at timestamptz)
language sql stable security definer set search_path = public as $$
  select p.id,
         (select count(*)::int from public.push_subscriptions s where s.user_id = p.id),
         (select string_agg(distinct nullif(s.device, ''), ', ') from public.push_subscriptions s where s.user_id = p.id),
         (select max(s.created_at) from public.push_subscriptions s where s.user_id = p.id),
         (select n.title from public.notifications n where n.user_id = p.id order by n.id desc limit 1),
         (select max(n.created_at) from public.notifications n where n.user_id = p.id)
  from public.profiles p
  where public.my_role() in ('owner', 'coordinator')
$$;

-- The owner sends someone a test.
create or replace function public.notify_person_test(p_user uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if public.my_role() <> 'owner' then raise exception 'Only the owner can send a test.'; end if;
  insert into public.notifications (user_id, title, body, url, tag)
  values (p_user, 'Test from ' || public.person_name(auth.uid()), 'Notifications are working on this phone.', '/', 'test');
end $$;

grant execute on function public.team_push_status(), public.notify_person_test(uuid) to authenticated;

-- The check: one row per person.
select p.name, p.role, case when p.active then 'yes' else 'switched off' end as can_sign_in,
       (select count(*) from public.push_subscriptions s where s.user_id = p.id) as phones_with_notifications_on,
       coalesce((select string_agg(distinct nullif(s.device, ''), ', ') from public.push_subscriptions s where s.user_id = p.id), '') as phones,
       (select count(*) from public.notifications n where n.user_id = p.id) as notifications_so_far,
       (select n.title from public.notifications n where n.user_id = p.id order by n.id desc limit 1) as latest,
       (select to_char(max(n.created_at) at time zone 'Asia/Kolkata', 'DD Mon HH24:MI') from public.notifications n where n.user_id = p.id) as latest_at
from public.profiles p
order by case p.role when 'owner' then 0 when 'coordinator' then 1 when 'rep' then 2 else 3 end, p.name;
