-- Step: core project fields. Run in the SQL Editor after schema_v7.sql.
alter table projects
  add column if not exists grant_number text,
  add column if not exists status text not null default 'active',
  add column if not exists manager_id uuid references profiles(id) on delete set null,
  add column if not exists summary text,
  add column if not exists budget numeric,
  add column if not exists currency text not null default 'KES',
  add column if not exists country text,
  add column if not exists region text,
  add column if not exists sites text,
  add column if not exists theme text,
  add column if not exists target_group text,
  add column if not exists partners text,
  add column if not exists reporting_frequency text,
  add column if not exists next_report_due date;

alter table projects drop constraint if exists projects_status_check;
alter table projects add constraint projects_status_check
  check (status in ('planning','active','on_hold','closed'));
alter table projects drop constraint if exists projects_reporting_frequency_check;
alter table projects add constraint projects_reporting_frequency_check
  check (reporting_frequency is null or reporting_frequency in ('monthly','quarterly','biannual','annual'));
alter table projects drop constraint if exists projects_dates_check;
alter table projects add constraint projects_dates_check
  check (end_date is null or start_date is null or end_date >= start_date);
