-- Step: schedules for reminders and emails. Run after schema_v29.sql.
-- The two lines below switch on pg_cron and pg_net. If your project refuses them here, switch both on under
-- Database > Extensions in Supabase instead, then run this file again.
-- Then replace YOUR-PROJECT-REF and YOUR-LONG-RANDOM-SECRET below. The secret must be the same value you give the
-- function as CRON_SECRET (see README: Notifications and reminders). Do not share the secret or commit it.

create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 1. Reminders: every day at 05:00 UTC (08:00 in Nairobi).
select cron.schedule('portal-reminders', '0 5 * * *', $$select public.run_reminders()$$);

-- 2. Emails: every 5 minutes, ask the function to send what is waiting.
select cron.schedule(
  'portal-emails',
  '*/5 * * * *',
  $$select net.http_post(
      url := 'https://YOUR-PROJECT-REF.supabase.co/functions/v1/send-notification-emails',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', 'YOUR-LONG-RANDOM-SECRET'),
      body := '{}'::jsonb
    )$$
);

-- To stop either schedule later:  select cron.unschedule('portal-reminders');  select cron.unschedule('portal-emails');
