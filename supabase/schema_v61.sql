-- schema_v61: partner and donor register with deadline reminders. Run after v29. Safe to run again.
create table if not exists partnerships (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  kind text not null default 'partner' check (kind in ('donor', 'partner')),
  starts_on date,
  ends_on date,
  amount numeric,
  currency text not null default 'KES',
  report_due date,
  owner_id uuid default auth.uid() references profiles(id) on delete set null,
  notes text not null default '',
  created_at timestamptz not null default now()
);
alter table partnerships enable row level security;
drop policy if exists "partnerships" on partnerships;
create policy "partnerships" on partnerships for all to authenticated using (can_view_costs()) with check (can_view_costs());
grant select, insert, update, delete on partnerships to authenticated;

-- Tells the person responsible 30 and 7 days before a date, and once after it has passed.
create or replace function run_partner_reminders() returns void language plpgsql security definer set search_path = public as $$
declare r record; today date := (now() at time zone 'Africa/Nairobi')::date; step text;
begin
  for r in
    select p.id, p.name, p.owner_id, d.label, d.due from partnerships p
    cross join lateral (values ('Report', p.report_due), ('Agreement end', p.ends_on)) d(label, due)
    where d.due is not null and d.due <= today + 30
  loop
    step := case when r.due < today then 'overdue' when r.due <= today + 7 then '7' else '30' end;
    perform notify(r.owner_id, 'report_due', r.label || ': ' || r.name,
      r.label || case when step = 'overdue' then ' date passed on ' else ' date is ' end || to_char(r.due, 'FMDD Month YYYY') || '.',
      'partners', 'partnerships', r.id, 'partner-' || r.id || '-' || r.label || '-' || r.due || '-' || step, true);
  end loop;
end $$;
revoke all on function run_partner_reminders() from public, anon, authenticated;

do $$ begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('portal-partner-reminders', '10 5 * * *', 'select public.run_partner_reminders()');
  else
    raise notice 'pg_cron is not switched on, so partner reminders are not scheduled. Switch it on and run this file again.';
  end if;
end $$;
