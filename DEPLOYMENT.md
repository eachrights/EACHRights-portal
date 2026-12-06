# Deployment checklist

Do these in order. Tick each one off. Details of each feature are in README.md; this page is only "what must be switched on".

## 1. Database (Supabase > SQL Editor)
Run the files in `supabase/` once each, in this order, and stop if one reports an error:

`schema.sql`, `schema_v2.sql` ... `schema_v13.sql`, `schema_v13_fix.sql`, `schema_v14.sql` ... `schema_v29.sql`, `schema_v29b_schedules.sql`, `schema_v30.sql` ... `schema_v38.sql`

- Before `schema_v29b_schedules.sql`: replace `YOUR-PROJECT-REF` and `YOUR-LONG-RANDOM-SECRET` in it. The secret must be the same value you set as `CRON_SECRET` in step 3. It needs the `pg_cron` and `pg_net` extensions (Database > Extensions).
- `schema_v33.sql` switches on `pg_trgm` and `pgcrypto` itself.
- Do the first run on a separate **test** Supabase project, click through each role, and only then repeat on the live project.

## 2. Authentication (Supabase > Authentication > URL Configuration)
- Site URL: your Vercel address (for example `https://portal.yourdomain.org`).
- Redirect URLs: add the same address, and `http://localhost:5173` for local work.
- Make the first admin: `update profiles set role = 'it_admin' where email = 'you@example.org';`

## 3. Edge functions (Supabase CLI: `supabase functions deploy <name>`)

| Function | Deploy command | Secrets it needs |
|---|---|---|
| invite-staff | `supabase functions deploy invite-staff` | none beyond the built-in ones |
| manage-staff | `supabase functions deploy manage-staff` | none beyond the built-in ones |
| google-sync | `supabase functions deploy google-sync` | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_STATE_SECRET` |
| google-oauth-callback | `supabase functions deploy google-oauth-callback --no-verify-jwt` | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_STATE_SECRET`, `PORTAL_URL` |
| send-notification-emails | `supabase functions deploy send-notification-emails --no-verify-jwt` | `RESEND_API_KEY`, `EMAIL_FROM`, `PORTAL_URL`, `CRON_SECRET` |

`SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are provided by Supabase automatically.

Set secrets with: `supabase secrets set NAME=value NAME2=value2`

Only `invite-staff` and `manage-staff` are needed to add and manage staff. The other three are optional (Google Calendar sync, email notifications).

**Redeploy rule:** whenever a release changes a file under `supabase/functions/`, redeploy that function. A function that is out of date is the usual cause of "isn't deployed yet" or 403 messages on the Admin page.

## 4. Web app (Vercel)
- Import the project. Framework preset: Vite. Build command `npm run build`, output folder `dist`.
- Environment variables (Project > Settings > Environment Variables), for Production and Preview:
  - `VITE_SUPABASE_URL`
  - `VITE_SUPABASE_ANON_KEY`
- These two are baked in when the app is built, so after changing them, redeploy.
- No `vercel.json` is needed: pages use `#/page` addresses.
- Never put the service role key in Vercel or in the app.

## 5. After every release
0. Run `npm test` (needs no Supabase project). Changing the requisition approval order or period locking? Update `tests/` in the same release.
1. Run any new `schema_vNN.sql` listed in CHANGES.md.
2. Redeploy any changed edge function (step 3).
3. Deploy the app. People who had the portal open are reloaded automatically the next time they open a page.
4. Quick check as IT admin: sign in, open Admin, send one test invite.

## Changing roles or permissions
Who can do what is written in three places. `npm run check:roles` compares them and stops the build (so Vercel will not deploy) if they disagree.

1. `src/roles.js` (what the screens show) and, for a new rule, one line in `scripts/check-roles.mjs` saying which SQL helper function mirrors it.
2. The SQL helper function (for example `can_view_costs()`), in a new `schema_vNN.sql` with `create or replace function`. Never edit an old migration that has already been run.
3. The invite function's role list in `supabase/functions/invite-staff/index.ts`, then redeploy it.

**Several roles per person (schema_v39.sql).** `profiles.roles` is the list; `profiles.role` always equals the first one and is kept only for older code. New SQL must ask `my_roles() && array[...]` (or `'x' = any(my_roles())`), never `my_role()`. In JavaScript pass `rolesOf(profile)` (not `profile.role`) to the rules in `can{}`; they allow an action when any role allows it. After running `schema_v39.sql`, redeploy `invite-staff` and `manage-staff`.

**Adding a new role** also needs a migration that drops and re-creates the `profiles_roles_check` constraint (and, before v39, `profiles_role_check`) with the new name, plus a label in `ROLE_LABELS`.

The check compares role names only. It cannot see rules that are written inside larger functions (for example the Finance, then executive director order in `decide_requisition()`); those are listed as "not checked" in `scripts/check-roles.mjs` and still need a manual look when they change.
