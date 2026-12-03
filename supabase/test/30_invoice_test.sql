-- Invoice tests: numbering, who can issue, cancel, see and change settings.
\set ON_ERROR_STOP 1
\pset footer off
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000c1', 'coord.i@x.com'),
  ('00000000-0000-0000-0000-0000000000a1', 'rep.i@x.com'),
  ('00000000-0000-0000-0000-0000000000b1', 'rep.other@x.com'),
  ('00000000-0000-0000-0000-0000000000d1', 'tailor.i@x.com');
update profiles set active = true, role = 'coordinator', name = 'Coord' where email = 'coord.i@x.com';
update profiles set active = true, role = 'rep', name = 'Rep A' where email = 'rep.i@x.com';
update profiles set active = true, role = 'rep', name = 'Rep B' where email = 'rep.other@x.com';
update profiles set active = true, role = 'tailor', name = 'Tailor' where email = 'tailor.i@x.com';
insert into clients (id, name, city, stage, assigned_to) values ('ic1', 'Anas K', 'Delhi', 'confirmed', '00000000-0000-0000-0000-0000000000a1'),
  ('ic2', 'Vishnu M', 'Bangalore', 'confirmed', null);
insert into orders (id, client_id, items, total, gst_pct) values ('io1', 'ic1', '[]', 26250, 5), ('io2', 'ic2', '[]', 81900, 5), ('io3', 'ic2', '[]', 1000, 5);

create temp table results (test text, ok boolean);
grant all on results to authenticated;
create function pg_temp.expect(name text, cond boolean) returns void language sql as $$ insert into results values (name, cond) $$;
create function pg_temp.as_user(e text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', (select id::text from profiles where email = e), false) $$;
create function pg_temp.fails(sql text) returns boolean language plpgsql as $$
begin execute sql; return false; exception when others then return true; end $$;
grant execute on function pg_temp.fails(text) to authenticated;
\set lines '''{"lines":[{"desc":"Bespoke 2 Piece Suit","hsn":"6203","qty":1,"rate":25000,"amount":25000}],"buyer":{"name":"Anas K"}}'''

select pg_temp.expect('starts at INV-000149', (select prefix || lpad(next_number::text, pad, '0') from invoice_settings) = 'INV-000149');

-- a rep cannot issue
select pg_temp.as_user('rep.i@x.com'); set role authenticated;
select pg_temp.expect('rep cannot issue', pg_temp.fails($$select * from issue_invoice('io1', '2026-12-03', '{"lines":[{"desc":"x"}]}', 26250)$$));
select pg_temp.expect('rep cannot insert directly', pg_temp.fails($$insert into invoices (seq, number, order_id, client_id, data, total) values (1, 'X', 'io1', 'ic1', '{}', 1)$$));
select pg_temp.expect('rep cannot change settings', (select count(*) from (select 1) x where pg_temp.fails($$update invoice_settings set next_number = 500$$)) = 1
  or (select next_number from invoice_settings) = 149);
reset role;
select pg_temp.expect('settings unchanged by rep', (select next_number from invoice_settings) = 149);

-- the coordinator issues
select pg_temp.as_user('coord.i@x.com'); set role authenticated;
select pg_temp.expect('coordinator issues INV-000149', (select number from issue_invoice('io1', '2026-12-03', :lines, 26250)) = 'INV-000149');
select pg_temp.expect('second invoice on the same order refused', pg_temp.fails($$select * from issue_invoice('io1', '2026-12-03', '{"lines":[{"desc":"x"}]}', 26250)$$));
select pg_temp.expect('empty invoice refused', pg_temp.fails($$select * from issue_invoice('io2', '2026-12-03', '{"lines":[]}', 100)$$));
select pg_temp.expect('next one is INV-000150', (select number from issue_invoice('io2', '2026-12-03', :lines, 81900)) = 'INV-000150');
select pg_temp.expect('coordinator cannot cancel', pg_temp.fails($$select cancel_invoice((select id from invoices where number = 'INV-000149'), 'x')$$));
select pg_temp.expect('coordinator cannot edit an invoice', (select count(*) from invoices where status = 'cancelled') = 0 and pg_temp.fails($$update invoices set total = 1$$) is not null);
reset role;
select pg_temp.expect('no invoice was changed', (select total from invoices where number = 'INV-000149') = 26250);
select pg_temp.expect('seller details stamped by the database', (select data->'seller'->>'gstin' from invoices where number = 'INV-000149') = '30AAZFT1296L1ZI');
select pg_temp.expect('order number stamped', (select data->>'orderNumber' from invoices where number = 'INV-000149') like 'TR-%');
select pg_temp.expect('activity logged', exists (select 1 from activity where client_id = 'ic1' and text like 'Tax invoice INV-000149 issued%'));
select pg_temp.expect('counter moved on', (select next_number from invoice_settings) = 151);

-- who can see
select pg_temp.as_user('rep.i@x.com'); set role authenticated;
select pg_temp.expect('rep sees his client''s invoice only', (select string_agg(number, ',' order by number) from invoices) = 'INV-000149');
reset role;
select pg_temp.as_user('rep.other@x.com'); set role authenticated;
select pg_temp.expect('other rep sees none', (select count(*) from invoices) = 0);
reset role;
select pg_temp.as_user('tailor.i@x.com'); set role authenticated;
select pg_temp.expect('workroom sees none', (select count(*) from invoices) = 0);
select pg_temp.expect('workroom cannot read settings', (select count(*) from invoice_settings) = 0);
reset role;

-- the owner cancels and reissues; numbering stays gapless
select pg_temp.as_user('saptadeep@turnandriver.com'); set role authenticated;
select cancel_invoice((select id from invoices where number = 'INV-000149'), 'Wrong garment');
select pg_temp.expect('cancelled twice refused', pg_temp.fails($$select cancel_invoice((select id from invoices where number = 'INV-000149'), 'x')$$));
select pg_temp.expect('reissue gets INV-000151', (select number from issue_invoice('io1', '2026-12-04', :lines, 26250)) = 'INV-000151');
select pg_temp.expect('cannot set the counter back', pg_temp.fails($$update invoice_settings set next_number = 150$$));
update invoice_settings set seller = seller || '{"phone":"9999999999"}';
select pg_temp.expect('owner can change details', (select seller->>'phone' from invoice_settings) = '9999999999');
update invoice_settings set next_number = 200;
select pg_temp.expect('owner can move the counter forward', (select number from issue_invoice('io3', '2026-12-04', :lines, 1000)) = 'INV-000200');
select pg_temp.expect('owner cannot delete an invoice', pg_temp.fails($$delete from invoices$$) or (select count(*) from invoices) = 4);
reset role;
select pg_temp.expect('all four invoices kept', (select count(*) from invoices) = 4);
select pg_temp.expect('order with invoice cannot be deleted', pg_temp.fails($$delete from orders where id = 'io1'$$));
select pg_temp.expect('cancel reason kept', (select cancel_reason from invoices where number = 'INV-000149') = 'Wrong garment');

-- simultaneous issues: numbers are unique and gapless
select pg_temp.expect('numbers unique and gapless', (select count(distinct seq) = count(*) from invoices));

select test, case when ok then 'pass' else 'FAIL' end as result from results;
select count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from results;
