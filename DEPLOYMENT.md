# Deployment checklist

Do these in order. Tick each one off. Details of each feature are in README.md; this page is only "what must be switched on".

## 1. Database (Supabase > SQL Editor)
Run the files in `supabase/` once each, in this order, and stop if one reports an error:

`schema.sql`, `schema_v2.sql` ... `schema_v13.sql`, `schema_v13_fix.sql`, `schema_v14.sql` ... `schema_v29.sql`, `schema_v29b_schedules.sql`, `schema_v30.sql` ... `schema_v55.sql`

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
**What a role may do is a table in the database (`role_permissions`, from `schema_v53.sql`).** IT and the executive director edit it on Admin > Roles and permissions: tick or untick a box and it is saved at once, recorded in the audit log, and enforced by the database straight away. Screens that are already open catch up when the page is reloaded or the person signs in again. IT and the executive director always keep `manageRoles` and `assignRoles` (so nobody can be locked out), and only IT can change the IT admin column.

Running `schema_v53.sql` changes nothing by itself: it starts with exactly the rules that were in code. Run it before deploying this version, then redeploy `invite-staff` and `manage-staff` (they read `assignRoles` from the table). Running it again later never restores a permission someone switched off. If the screens cannot read the table they fall back to the starting rules in `src/roles.js` and the matrix says so.

**Still fixed in code, not in the table:** who may create or delete projects, who may grant the IT admin role, who is notified about requisitions and appraisals, the stamp and report sign-off role lists (they have their own settings), and `is_reviewer()`.

**Extra permissions for one person** (`schema_v55.sql`): Admin > Staff and roles > Profile. They add to the person's roles and are enforced by the same `has_permission()`; redeploy `invite-staff` and `manage-staff` once so they count an extra "assign roles".

**Adding a new permission** (a new thing a role can be allowed to do) needs, and `npm run check:roles` stops the build unless all agree:
1. `src/roles.js`: a line in `DEFAULT_GRANTS` (the starting roles) and one in `PERMISSIONS` (label and group).
2. `scripts/check-roles.mjs`: one line in `SQL_FOR` naming its SQL helper, or in `NOT_CHECKED` if it is enforced inside a larger function.
3. A new `schema_vNN.sql` that inserts the permission into `permissions`, gives the starting roles their rows in `role_permissions`, and creates the helper as `select has_permission('key')`. Never edit an old migration that has already been run.

**Several roles per person (schema_v39.sql).** `profiles.roles` is the list; `profiles.role` always equals the first one and is kept only for older code. New SQL must ask `my_roles() && array[...]` (or `'x' = any(my_roles())`), never `my_role()`. In JavaScript pass `rolesOf(profile)` (not `profile.role`) to the rules in `can{}`; they allow an action when any role allows it. After running `schema_v39.sql`, redeploy `invite-staff` and `manage-staff`.

**Adding a new role** no longer needs code or a migration: IT and the executive director create roles on Admin > Roles and permissions (`schema_v54.sql`; redeploy `invite-staff` once). Only the nine built-in roles are listed in `ROLE_LABELS`; `npm run check:roles` compares them with the seed in `schema_v54.sql`. Archive a role instead of deleting it; a role that people hold cannot be archived.

The check confirms the starting content of the table, the helper functions and the edge functions agree with `src/roles.js`. It cannot see the order of steps written inside larger functions (for example Finance, then executive director, in `decide_requisition()`); those still need a manual look when they change.
