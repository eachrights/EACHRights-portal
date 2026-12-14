# Staff and M&E Portal (React + Supabase)

**Setting it up or releasing an update? Follow `DEPLOYMENT.md`** (database order, edge functions and their secrets, Vercel settings).

## Current state at a glance

**What it is.** One portal for EACHRights staff: attendance, leave and requisitions, plus project monitoring and evaluation (frameworks, indicators, forms and data review, reports, risks, complaints, beneficiary register).

**Stack.** React 18 and Vite in the browser (pages load only when opened, addresses look like `#/page`). Supabase for sign-in, the Postgres database, file storage and five edge functions. Hosted on Vercel. There is no other server.

**Menu.**
- *Home:* Dashboards (charts, slideshow, PowerPoint), Notifications.
- *My work:* Attendance (QR and scanner), Requisitions, Leave, Calendar, Complaints & feedback.
- *M&E:* Projects, Workplan, Risks & learning, Frameworks, Indicators, Forms, Beneficiaries & cases, Data table, Approvals & portfolio, Reports.
- *Finance:* Requisitions to approve (Finance and executive director only).
- *Administration:* Admin (staff, roles, project access), Audit log.

**Roles.** Project manager, project officer, communications, executive director, M&E officer, M&E manager, IT admin, finance. Who can do what is a table in the database (`role_permissions`), edited by IT and the executive director on Admin > Roles and permissions; the starting content is `DEFAULT_GRANTS` in `src/roles.js`, which `npm run check:roles` compares with the migration, the SQL helper functions and the edge functions before every build. New roles are created there too (`schema_v54.sql`). Each person's profile (Admin > Staff and roles) can also give them extra permissions that no role of theirs gives (`schema_v55.sql`).

**Where the rules are enforced.** In the database, not the screens. Row Level Security and SQL functions decide; the React code only hides buttons that would be refused. The two rule sets people ask about most:
- *Requisition approval order* (`decide_requisition()`, schema_v25): Finance clears first, then the executive director gives final approval. Nobody decides their own requisition, a rejection needs a reason, and each rejection records the stage. Currency and the budget check came later (v36, v37).
- *Data review and period locks* (schema_v31): indicator values and form submissions are approved, returned (comment required) or rejected. The M&E manager or executive director signs off a reporting period, which is refused while anything in it is still waiting; once locked, nothing in it can be added, changed, moved or deleted until the executive director or IT unlocks it with a reason.

**Database.** `supabase/schema.sql` then `schema_v2.sql` to `schema_v55.sql`, run once each in order (list in `DEPLOYMENT.md`). The latest is v55 (extra permissions for one person). Never edit a migration that has already been run; add a new `schema_vNN.sql`.

**Edge functions.** `invite-staff` and `manage-staff` are needed to add and manage staff. `google-sync`, `google-oauth-callback` and `send-notification-emails` are optional (Google Calendar, email reminders).

**Offline.** `public/sw.js` keeps a copy of the app files so the portal opens without signal; data always comes from Supabase. The cache name carries a build id (the Vercel commit, or the build time elsewhere), so each release starts a fresh cache and removes the old one.

**Commands.**
- `npm run dev` (port 5173 only), `npm run build` (runs the role check first), `npm run check:roles`.
- `npm test` runs the automated tests (see below).

**Tests (`tests/`).** `npm test` needs no Supabase project. The SQL tests load the real `decide_requisition()`, `lock_period()`, `unlock_period()` and lock triggers from the migration files into an in-memory Postgres (PGlite), with only the signed-in user, their role and a few tables stubbed; they cover the approval order and the period-lock rules above. A smaller set covers the screens' own date, period and budget arithmetic. Not covered: Row Level Security policies, the other SQL functions, edge functions, and anything in a browser. When you change either rule set, change its test in the same release.

**Known gaps** (also listed in `CHANGES.md`): the recent releases were checked by bundling and by the tests, not in a browser or against a live Supabase project, so run each new migration on a test project first. Risks and learning are not in the project backup file. Complaints have no public intake form yet.

**Where to read more.** `DEPLOYMENT.md` for setup and release steps. `CHANGES.md` for what each release changed, newest first. The sections below are the migration notes, oldest first; they explain how each feature works and what it needs.

---

## Migration notes, oldest first

### Original setup (version 1)
1. Create a Supabase project, then run `supabase/schema.sql` in the SQL Editor.
2. Copy `.env.example` to `.env` and fill in your project URL and anon key.
3. `npm install` then `npm run dev`.
4. Create users under Authentication > Users. To make someone a reviewer or admin:
   `update profiles set role = 'admin' where id = '<user-uuid>';`
5. Add projects, and indicators, as rows (admins can write to these tables).

Security note: access rules live in Row Level Security policies in schema.sql, not in the React code. Keep RLS enabled on every table.

## Version 2 additions
1. Run `supabase/schema_v2.sql` in the SQL Editor (after schema.sql).
2. Deploy the invite function so admins can add staff from the Admin page:
   `supabase functions deploy invite-staff` (or paste `supabase/functions/invite-staff/index.ts`
   into Edge Functions in the dashboard). The service role key stays on Supabase's servers.
3. In Authentication > URL Configuration, set the Site URL to where the portal runs
   (e.g. http://localhost:5173) so invitation links return to the app.

## Roles (schema_v3.sql)
Run `supabase/schema_v3.sql` after v2, then redeploy the `invite-staff` function (its role list changed).
Role permissions live in the table `role_permissions` (`schema_v53.sql`); the screens load it at sign-in and the database helper functions read it. `src/roles.js` holds the starting rules. See "Changing roles or permissions" in `DEPLOYMENT.md`.

## Frameworks (schema_v4.sql)
Run `supabase/schema_v4.sql` after v3. Adds goal > outcome > output > activity trees per project (renamed to Results in schema_v12.sql).

## Projects, Forms, Data table, Approvals (schema_v5.sql)
Run `supabase/schema_v5.sql` after v4.

## Linking (schema_v6.sql)
Run `supabase/schema_v6.sql` after v5. Indicators link to framework items; forms can feed indicators; approving a submission adds its value.

## Role assignment (schema_v7.sql)
Run `supabase/schema_v7.sql` after v6, then redeploy `invite-staff`. The executive director can now invite staff and assign roles (Staff and roles tab only); IT keeps the Projects and Indicators tabs. Only IT can grant or remove the IT admin role, and nobody can change their own role.

## Project fields (schema_v8.sql)
Run `supabase/schema_v8.sql` after v7. Adds status, manager, grant number, summary, budget, location, theme, target group, partners and reporting schedule to projects.

## Donor workbook import (schema_v9.sql)
1. Run `supabase/schema_v9.sql` in the SQL Editor after v8. It adds donors, the donor indicator library (AmplifyChange is included), workplan, budget lines and milestones, and the `import_project_plan` function.
2. Deploy the app, open **Projects**, and click **Import from donor workbook**. Choose the donor's `.xlsx`, review the checks, then pick a new or existing project.
3. Roles: project managers, M&E managers, the executive director and IT can import; only IT can create a new project. Budget lines are visible only to roles that can see costs.
4. The file is read in the browser. Importing into an existing project replaces its workplan, budget lines and milestones (indicator values already entered are kept).

## Dashboard, graphs and presentations
No new SQL is needed. Run `npm install` once (adds `pptxgenjs`), then `npm run dev`.
Open **Dashboards**:
- Pick **All projects** or a single project at the top.
- Charts: indicators by status, achievement by project, indicator trend against target, approved data over time. Roles that can see costs also get planned budget by period and section, and approved travel and expenses.
- **Present** opens a full-screen slideshow (arrow keys or Space to move, Esc to close).
- **Download PowerPoint** saves the same slides as a .pptx file with editable charts. The library loads only when you click it.
Status bands (on track 75%+, at risk 40–74%, behind under 40%) are set in `src/lib/dashboardData.js`.

## Add, edit and delete (schema_v10.sql)
Run `supabase/schema_v10.sql` after v9 (the buttons need it, otherwise edits and deletes are refused).
- **Leave and requisitions (trips and expenses):** staff can edit or withdraw their own request while it is pending (for a requisition, while it is awaiting finance). Approved and rejected records are locked.
- **Attendance:** staff can correct or delete their own entries.
- **Indicator values:** the person who entered a value can edit or delete it until it is approved; approvers can correct or delete any value.
- **Indicators and projects (IT admin):** edit and delete under Admin; project delete needs the project code typed to confirm.
- **Forms:** delete (with its submissions), archive and restore. **Data table:** withdraw own submissions; approvers can delete any.
- **Project plan:** "Remove imported plan" clears workplan, budget lines and milestones.

## Workplan page
No new SQL. **M&E > Workplan** shows, for the chosen project, a summary strip (Impact, Outcome, Output, Activity and Indicators linked counts) and two tabs:
- **Activities:** every activity with its output and outcome. Add, edit and delete (roles that can edit frameworks). "Show all" expands the list beyond the first 8.
- **Workplan:** sub-activities by period (P1, P2, ...). Add, edit and delete items; click a period cell to plan or unplan it; "Add period" adds a column.

## Donor-template frameworks, assumptions, reference sheets and sign-off (schema_v11.sql)
Run `supabase/schema_v11.sql` after v10. No new packages.

**Start from the donor's framework (M&E > Frameworks, on a project with no framework yet)**
- **Import from Excel** reads a logframe with one item per row. Columns are matched by name: Level, Code, Statement, Indicator code, Indicator, Unit, Baseline, Target, Means of verification, Assumptions (Parent is optional). A second indicator for the same item goes on its own row with Level left blank. **Download blank template** gives the exact layout. Donor logframes laid out as a classic matrix need pasting into this layout first.
- The review screen checks the file against the project's donor (unknown indicator codes, core and min/max indicator counts) and warns about items with no means of verification, assumptions or indicator. Nothing is saved until you click **Create framework from this**.
- **Save as template** stores an existing framework so the next project can copy it. Templates are listed on empty projects.
- **Add indicator** on any outcome or output opens the donor's indicator library. Entries become project indicators (code, definition and link to the item filled in).
- Donors with `library_only = true` (AmplifyChange, set by this migration) only accept library codes, or codes starting with the donor's own prefix (OX). The database enforces this for everyone except IT admins. Framework editors can now add and edit indicators; deleting them stays with IT.

**Assumptions and means of verification** are on every framework item and indicator, edited inline and shown under each item. They are included in the Excel logframe export.

**Indicator reference sheets**: **Reference sheet** beside any indicator opens definition, rationale, numerator and denominator, calculation, source, collection method and owner, disaggregation, baseline and target notes, quality limits and interpretation. New sheets start with the donor's library definition. Print or save as PDF from the sheet, or download all sheets as Excel.

**Versions and sign-off** (Frameworks > Versions and sign-off)
- Edits to the framework are live as before. **Submit for sign-off** freezes a numbered version with a required "what changed and why".
- The tab always shows the differences between the live framework and the last submitted or signed-off version.
- The M&E manager or executive director signs off or rejects (a reason is required to reject). Nobody can sign off their own submission, and only one version can be pending at a time. The submitter can withdraw a pending version.
- Versions cannot be edited or deleted through the app or the API; they are created and decided only by database functions. The history shows who submitted and who signed, with dates and a per-version list of changes.
- Not included: restoring an old version into the live framework, and blocking edits while a sign-off is pending.

**Indicator matrix import** (added to v11; re-run `schema_v11.sql`, it is safe to run again)
For a matrix with one row per indicator (Indicator code, Indicator definition, Type, Linked result, Baseline, P1, P2, …): use **Import indicator matrix (Excel)** on an empty project or in the framework toolbar. Each indicator is linked to the item named in Linked result ("Outcome 1" matches code OC1 or 1, otherwise the first outcome). Text baselines are kept on the reference sheet, numeric ones set the baseline, and each period's text becomes a milestone. On a project with no framework, placeholder outcomes are created to be filled in. Re-importing replaces an indicator's milestones and keeps its entered values.

**Where indicators are managed:** add, edit and delete now live on **M&E > Indicators**, in the *Manage indicators* tab (visible to roles that can edit frameworks; only IT sees Delete). The Admin page keeps Staff and roles and Projects only.

## Results chain (schema_v12.sql)
Run `supabase/schema_v12.sql` after v11. The framework is now called Results: impact > outcome > output > activity > input. Existing goals become impacts; Input is a new level under Activity.

## Milestones per indicator
No new SQL (uses the `milestones` table from schema_v9.sql). On **M&E > Frameworks > Results**, open a result with the arrow: each linked indicator now has a **Milestones** block under it.
- Everyone can read milestones. Roles that can edit frameworks can **+ Add milestone** and **Edit** (period, required or optional, milestone text, means of verification).
- New milestones suggest the next free period, and "optional" when that period already has a required one.
- Imported milestones (donor workbook or indicator matrix) show here too, matched to the indicator. Delete is not included.
- An indicator with no code stores its name as the milestone's indicator code, so the Project plan > Milestones tab groups it under that name.

## Attendance by QR code (schema_v13.sql) — piece 1 of 4: clocking in and out
Deploy the new app first, then run `supabase/schema_v13.sql` after v12. Once it runs, staff can no longer insert or edit attendance rows directly; they clock in and out only through `clock_action()`, which checks the QR code and the office network.
- The office poster's QR code should open `https://<your portal address>/?clock=<qr_token>`. The portal keeps the code through sign-in, then shows **Confirm clock in / out**.
- Until the Settings piece is built, set the office network and read the code in the SQL Editor:
  `update attendance_security set allowed_networks = '{41.90.10.25/32}';` and `select qr_token from attendance_security;`
- Managers (project manager, M&E manager, executive director, IT) correct entries from the Attendance table; permissions are in `src/roles.js` and `schema_v13.sql`.

### Piece 2 of 4: the Attendance page layout
No new SQL. The page now has tabs (src/pages/attendance/). **My attendance** has the live clock card, hours today against working hours, summary tiles (days present, late, absent, hours; click one to filter) and a day-by-day history with Late and No clock-out flags. Late uses the working hours and grace period in `attendance_settings`. **Team** (managers) is the existing entries table for now. Still to come: Team day view, Settings and QR poster, Reports, Scanner import.

### Piece 3 of 4: Settings and QR poster (makes attendance work end to end)
Run `npm install` once (adds `qrcode`). Executive director and IT now get two more tabs under Attendance:
- **Settings:** working hours, grace period, working days, time zone, and the office network addresses. Open it from the office Wi-Fi and press "Add the network I am on now" so the address matches what the server sees.
- **QR poster:** shows the poster with the live QR code, **Print poster**, and **Make a new code** (old posters stop working).
Setup order: deploy the app, run `schema_v13.sql`, sign in as ED or IT, set the network under Settings, print the poster. The SQL-editor shortcuts from piece 1 are no longer needed.

### Fix: "UPDATE requires a WHERE clause" (Make a new code)
Run `supabase/schema_v13_fix.sql` once in the SQL Editor (it is already folded into `schema_v13.sql` for new setups).
### Fix: CORS error on localhost:5174
The dev server now insists on port 5173 (`vite.config.js`). Close the other terminal still running `npm run dev`, then start it again.

### Branding
Colours come from the EACHRights logo: deep green `#066f38` and light green `#84b82f` (set in `:root` at the top of `src/styles.css`). The logo is `public/logo.png` (login page, sidebar, QR poster) and `public/favicon.png`. Name and logo path are in `src/config.js`.

### Piece 4 of 5: Team day view
No new SQL. **Attendance, Team** now shows one day at a time: tiles for present, late, in the office now and absent or on leave (click to filter), a table of who clocked in with times, hours and how (QR, scanner, entered by a manager), and a "Not clocked in" list (absent, on leave, or not in yet today). **Correct** edits or deletes a person's records for the day, **Add record** covers someone who forgot to clock in, **History** shows one person over a week or month, and **Download CSV** exports the day. Staff who do not work on that weekday are not listed as absent.

### Pieces 5 and 6: Reports and Scanner import (schema_v14.sql)
Run `supabase/schema_v14.sql` after v13: it lets IT (and anyone who can correct attendance) read everyone's attendance and approved leave, so the Team and Reports tabs are complete for them.
- **Reports:** the printed staff attendance sheet, weekly or monthly. Name, one column per working day (P present, A absent, L leave), totals and hours, a "total present" row, logo header, Download CSV and Print (A4 portrait for weeks, landscape for months). Working days come from Settings.
- **Scanner import (ED and IT):** match each person's scanner ID to their account, then upload the scanner's CSV/TSV/TXT/DAT export. The earliest punch of the day becomes clock in and the latest clock out. People who already have attendance that day are skipped, so QR and scanner never double count. Unmatched IDs can be matched right on the import screen.
- Fixed: the QR poster's print rule used to blank every printed page; it now applies only while the poster or report tab is open.

## Add to Google Calendar

Each leave request, travel request and milestone has an "Add to Google Calendar" button. It opens Google Calendar's new-event screen with the title, dates and notes filled in; the person presses Save there. No Google setup is needed, but it is manual and one event at a time. Leave and travel are all-day events across the requested dates (hidden once rejected). A milestone is dated to the last day of its reporting period, worked out from the project's start date and the donor's period length (6 months if none is set); it has no button if the project has no start date. Code is in `src/lib/gcal.js` and `src/components/AddToCalendar.jsx`.

The **Calendar** page (My work) lists your leave, travel and milestones in date order with the same buttons. Staff see their own leave and travel and the milestones of projects they are a member of; roles that approve requests can switch to the whole team and all projects. Past items are hidden unless you tick Show past.

## Google Calendar sync (schema_v15)

Staff connect their own Google account once (Calendar page, "Connect Google Calendar"). The portal then creates, updates and removes their leave, travel and milestone events in their primary Google Calendar. It only touches events it created (each is tagged) and never reads anything else. Changes made in the portal reach Google within a few seconds when you save or withdraw a request, and every time the Calendar page opens. Edits made to those events inside Google are overwritten at the next sync (the portal is the source of truth). While connected, the manual "Add to Google Calendar" buttons are hidden so events are not added twice.

**One-time setup**
1. In Google Cloud Console create a project, enable the **Google Calendar API**, and set up the **OAuth consent screen**. If your staff all use one Google Workspace domain choose **Internal** (no Google review needed). Otherwise choose External and add staff as test users, or submit for verification. Add the scope `.../auth/calendar.events`.
2. Create an **OAuth client ID** (type: Web application). Authorised redirect URI: `https://YOUR-PROJECT.supabase.co/functions/v1/google-oauth-callback`
3. Run `supabase/schema_v15.sql` in the SQL Editor.
4. Set the secrets and deploy:
   ```
   supabase secrets set GOOGLE_CLIENT_ID=... GOOGLE_CLIENT_SECRET=... GOOGLE_STATE_SECRET=<any long random string> PORTAL_URL=https://your-portal-address
   supabase functions deploy google-sync
   supabase functions deploy google-oauth-callback --no-verify-jwt
   ```
   The callback must be deployed with `--no-verify-jwt` because Google, not the portal, calls it.

Notes: refresh tokens are stored in `google_connections`, which the browser cannot read (service role only). Only the person's own items are synced (their leave and travel, and milestones of projects they are a member of), and only items from the last 30 days onward. A manager approving someone's request updates that person's Google Calendar the next time that person opens the Calendar page or saves a request.

## Project export and backup import (schema_v16)

On the Projects page, select a project to **Export all data (Excel)** (details, framework, indicators with reference sheets and values, milestones, workplan, budget, framework versions, and travel, expenses and staff time for roles that can see costs) or **Export backup (.json)**.
**Import backup** restores a .json backup as a new project or into an existing one. Run `supabase/schema_v16.sql` in the SQL Editor once before using it.

## Project access and "can assign roles" (schema_v17)
Run `supabase/schema_v17.sql` after v16, then **redeploy `invite-staff`**: `supabase functions deploy invite-staff`.
- People only see the projects they have been given (Admin > Staff and roles > Projects). IT, the executive director and anyone given "Can assign roles" see every project, because they hand out access.
- IT and the executive director can always invite staff and assign roles. They can also tick **Can assign roles** for any other person. Only IT can grant the IT admin role, and nobody can change their own role or this permission.
- The migration adds everyone to every existing project so nobody loses access on the day; then remove people from projects they should not see.
- If the invitation fails, the Admin page now shows the function's real reason instead of "isn't deployed".

## Requests follow project access (schema_v18)
Run `supabase/schema_v18.sql` after v17. Travel and expense claims are visible to their owner, to people who see every project, to finance (expenses) and to cost reviewers who can see the claim's project. Leave is visible to its owner, to people who see every project and to approvers who share a project with the requester. Attendance is unchanged.


## Temporary passwords for new staff

No SQL step. **Redeploy `invite-staff`**: `supabase functions deploy invite-staff`.

- Admin > Staff and roles now asks for a **Temporary password** (8+ characters; "Generate" makes a random one). The account is created straight away with that password, with no invitation email. Give the password to the person yourself.
- At first sign-in the portal shows a "Set a new password" screen and nothing else works until they choose their own. The lock is `must_change_password` in the user's `app_metadata` (they cannot edit it). From `schema_v38.sql` the database enforces it: until the password is changed, no role, table or stored file is accessible, and the database clears the lock itself when the password changes. Run `schema_v38.sql` BEFORE deploying the updated `invite-staff` and `manage-staff`, otherwise newly flagged people could not clear the lock.


## Manage staff: reset password, edit email, deactivate, delete

1. Run `supabase/schema_v19.sql` after v18 (adds `email` and `active` to profiles and fills in existing emails).
2. Deploy the new function: `supabase functions deploy manage-staff`, and redeploy `invite-staff`.

In Admin > Staff and roles, each person (other than you, and IT admins unless you are IT) has a **Manage** button:

- **Forgot password:** set a temporary password; they must choose their own at next sign-in.
- **Email:** change the address they sign in with.
- **Deactivate / Reactivate:** blocks sign-in but keeps all their records. Use this for people who have left.
- **Delete account:** permanent. Refused if the person has attendance, leave, travel, expense or entered-data records; deactivate them instead.

## Creating projects and assigning them (schema_v20.sql)
Run `supabase/schema_v20.sql` in the SQL Editor after v19. The executive director (and IT) can create a project, assign it to a project manager and name an assistant. Anyone else can do the same once given the power under **Admin > Staff and roles > Can create projects** (only people who can assign roles may change it, and nobody can change their own). The creator, the manager and the assistant automatically get access to the project. Creators can edit the projects they created; only IT and the executive director can delete a project.

## Disaggregated data and audit log (schema_v26.sql)
Run `supabase/schema_v26.sql` after v25. No new packages.
- **Set up:** Indicators > Manage indicators > edit an indicator > **Breakdown groups**. Tick Sex, Age group, Disability or Location (or add your own) and list the groups, separated by commas.
- **Enter:** on Enter and review data, indicators with breakdown groups show a box per group. Every list must add up to the value (the database checks this too).
- **Read:** Indicators > **Results by group** shows approved totals and shares per group.
- **Audit log:** Administration > Audit log, for IT, the executive director and M&E managers. Add table names to the list at the bottom of schema_v26.sql to audit more tables.

## Notifications and reminders (schema_v29.sql)
1. Run `supabase/schema_v29.sql` in the SQL Editor after v28.
2. **Emails (optional but recommended).** Create a Resend account (resend.com), verify the domain you will send from, and make an API key. Then, in a terminal:
   - `supabase secrets set RESEND_API_KEY=... EMAIL_FROM="EACHRights Portal <portal@yourdomain.org>" PORTAL_URL=https://your-portal-address CRON_SECRET=<a long random value>`
   - `supabase functions deploy send-notification-emails --no-verify-jwt`
3. **Schedules.** In Supabase, Database > Extensions, switch on `pg_cron` and `pg_net` (the file also tries to do this itself). Open `supabase/schema_v29b_schedules.sql`, replace `YOUR-PROJECT-REF` and `YOUR-LONG-RANDOM-SECRET` (the same value as CRON_SECRET), and run it. Without this step, notifications still appear in the portal but no reminders or emails go out by themselves.
4. **Test.** Sign in as IT, open **Notifications > Run reminders now**. Raise a requisition as one person and check that Finance sees "A requisition is waiting for you" (and gets an email within about 5 minutes).
- **Who is told what:** see CHANGES.md. Each person can switch emails off on the Notifications page; in-app notifications always stay on.
- **Change the timing:** edit the three numbers at the top of `run_reminders()` in schema_v29.sql (days before a report is due, days of grace for period data, days before a waiting item is reminded), then run the `create or replace function` again.
- **Report due dates** come from the project's "next report due" date. Update it after each report is sent, or the reminders will keep saying it is overdue.

## Audit log and Reports (schema_v30.sql)
Run `supabase/schema_v26.sql` (if not already) and then `supabase/schema_v30.sql`. The audit log only records changes made after v26 was run. Reports need no setup: open **Reports**, choose a report and press **Generate report**.
- **Project narrative report** needs the `docx` package: run `npm install` after pulling this version.


## Beneficiary and case register (schema_v33.sql)
Run `supabase/schema_v33.sql` after v32 (it also switches on the `pg_trgm` and `pgcrypto` extensions). No new packages. Menu: **M&E > Beneficiaries & cases**.
- **One record per person** with a unique ID (B-000001), sex, date of birth (or estimated age), disability, vulnerable group, location and phone. The ID number is never stored: only a salted hash (to catch duplicates) and the last 4 characters.
- **Duplicates:** before saving, the register checks ID number, phone, date of birth and similar names (spelling and name order do not matter). Possible matches are listed; staff either add the existing person to their project or confirm they are different people. The same ID number can never be registered twice. Managers can merge two records (Record management inside a person).
- **Consent:** nobody can be registered, and no case can be opened, without consent to keep their records. For anyone under 18 a parent or guardian's name is required. Each purpose (records, sharing with referral partners, follow-up contact, donors, story and media) is recorded with date, method and who gave it, and can be withdrawn. A referral out needs referral-sharing consent.
- **Cases** use the same issue list as the DM3 form. **Referrals** have a partner, service, follow-up date (14 days by default) and status; overdue follow-ups show in red.
- **Unique people reached:** the last tab counts each person once across cases, referrals and projects, by sex, age group (0-17, 18-24, 25-34, 35-49, 50+), vulnerable group, county and issue, with no names.
- **Who can do what** (src/roles.js and the helpers at the top of schema_v33.sql): project officers, project managers, M&E officers, M&E managers and the executive director use the register. Project officers and managers see only people in projects they belong to; M&E officers, M&E managers and the executive director see all. IT admin and Finance cannot open personal records. Merging: project managers, M&E officers and managers, executive director. Erasing: M&E manager and executive director.
- **Accountability:** every change is in the Audit log without personal values (it shows which fields changed), and every time a record is opened is logged as "Opened".
- **Erasure on request:** removes name, phone, ID details, village and case notes; sex, birth year, county, vulnerable group and case counts stay so earlier reports do not change.
- The DM3 form still works for clinic-level counts. Compare its totals with the register's "Cases opened" and "Unique people reached" while both run side by side.
- This supports, but does not replace, your data protection compliance: register with the Office of the Data Protection Commissioner, keep a privacy notice (the form records version v1) and set a retention period.


## Budget check on requisitions (schema_v36.sql)
Run `supabase/schema_v36.sql` after v35 (it only needs v25). No new packages. Where: **Finance**, open a requisition that is waiting for Finance or for the executive director.
- The panel shows the project's budget, what is already approved, what Finance has cleared and is waiting for the executive director, this requisition, and what would be left. A red warning appears if it would go over the project budget or the chosen line.
- Finance can choose the **budget line** the requisition is charged to (optional, saved straight away). The executive director sees the choice. Line figures count only approved requisitions charged to that line.
- The figures come from a database function, not from what Finance can normally open, so Finance sees them for every project they review without gaining access to budget lines.
- Amounts are compared as entered; requisitions have no currency, so the project's currency is assumed. Importing a donor plan again clears the line choice on requisitions that pointed at the old lines.

## Risks and learning (schema_v35.sql)
Run `supabase/schema_v35.sql` after v34. No new packages. Menu: **Risks & learning**.
- **Assumptions stay on the Frameworks page.** A risk can be linked to a framework item and shows that item's assumption beside it. The register's "Assumptions without a risk" view lists the assumptions nobody is watching yet.
- **Risk register:** each risk has one owner, a likelihood and an impact from 1 to 5 (rating = likelihood x impact: low 1-4, medium 5-9, high 10-15, critical 16-25), mitigation, a fallback plan and a next review date. Record a review from the risk screen; the rating, status and owner history builds itself. Risks are never deleted: close them with a reason.
- **Learning log:** lessons learned, and adaptive-management decisions (the evidence, what was decided, why, who agreed it, a date to check it, and later what happened and whether it worked). Anyone who manages risks can propose a decision; a project manager, M&E manager or the executive director agrees it.
- **Who sees what:** anyone who can see a project can read its risks and learning; whole-organisation lessons are open to all staff. Project officers, project managers, M&E staff and the executive director log and edit; a risk's owner can always review their own risk. Do not name individuals in a risk. There is no restricted/confidential flag, so route sensitive matters (fraud, safeguarding) through their own process and keep the register to the risk itself.
- **Reminders** (daily, needs pg_cron from schema_v29b): owners before and after a review date, decision-makers when a follow-up date passes. After 90 days overdue the reminders stop, but the register and reports still show the risk as overdue. Re-run the last part of v35 if you ever re-run v29.
- **Reports:** a Risks and learning report, and the narrative and donor reports now use the register and the learning log.

## Complaints and feedback (schema_v34.sql)
Run `supabase/schema_v34.sql` after v33. No new packages. Menu: **My work > Complaints & feedback**.
- **Anyone on staff can log** a complaint, suggestion, appreciation or request for information, with the channel it came by (hotline, suggestion box, community meeting...), category, project (if known) and who raised it. It can be anonymous (no name or contact is saved).
- **Confidential by design:** safeguarding / sexual exploitation and abuse, fraud or corruption, staff conduct and data privacy cases are confidential automatically, and anything can be marked confidential (never undone). Only the executive director, the M&E manager, the person it is assigned to and the person who logged it can open a confidential case. Everyone else sees nothing, not even a count in the list. Every opening is logged in the Audit log.
- **Who handles what:** project officers, project managers, M&E officers, M&E managers and the executive director see and handle non-confidential cases in their projects. Project managers, M&E managers and the executive director assign cases. Other staff (Finance, Communications, IT) can log cases and follow only their own.
- **Status and deadlines:** Received, Acknowledged, Investigating, Escalated, Resolved, Closed. Complaints must be acknowledged within 2 days (1 if confidential) and resolved within 14 days (30 if confidential); overdue items show in red. Change the numbers in `complaints_rules()` in schema_v34.sql. Resolving or closing needs a written resolution; closing needs the complainant's feedback on the outcome (or "not asked" / "could not be reached").
- **History:** status and assignment changes are written to the case history by the database; staff add notes and log contacts with the complainant.
- **Summary tab:** counts and timings only (received, open, overdue, acknowledged and resolved on time, average days to resolve, satisfaction, by type, category, channel, status and sex), never complaint text.
- The Audit log records that fields changed, not their content. Complaints are never deleted; close them instead.
- Not included yet: a public form or hotline intake without sign-in, emails or in-app reminders for overdue cases, and linking a complaint to a person in the beneficiary register (left out on purpose to keep confidential cases separate).


## Signatures and stamps (schema_v44.sql)
- `user_signatures` holds each person's saved signature; `stamps` holds the official stamps and the roles allowed to use each; `sign_offs` is the permanent record of every signature (who, role, when, which image and stamp, and for reports a fingerprint of the figures). Images are in the private `signatures` bucket.
- Nobody writes to `sign_offs` directly. `record_sign_off()` checks that the caller made the decision (leave and travel: `approver_id`; requisitions: `finance_id` or `approver_id`), that the image is in their own folder, that a saved signature really is theirs, and that the stamp is active and allowed for their role. `withdraw_report_sign_off()` lets the signer take back a report signature; the other kinds are permanent.
- Screens: `pages/Signatures.jsx` (my signature, stamps), `components/SignDialog.jsx` (the dialog used when approving), `components/SignaturePad.jsx` (drawing), `components/ReportSignOff.jsx` (report block), `lib/signatures.js` (all database and storage calls).
- To sign somewhere new, call `recordSignOff({ type, id, step, method, path, stampId })` after the decision is saved, and add the new type and step to the checks in `record_sign_off()` and the `sign_offs_step_check` constraint in a new migration.


## Report sign-off order (schema_v45.sql)
- A report's three boxes (Prepared by, Reviewed by, Approved by) are signed in that order. `record_sign_off()` refuses a later box until the one before it is signed, and refuses a person whose role is not allowed for that box. Who may sign each box is in the `report_sign_rules` table (empty list = any staff member). To change it: `update report_sign_rules set roles = array['executive_director','me_manager'] where step = 'approved';`
- Starting rules: anyone prepares, the project manager or M&E manager reviews, the executive director approves. A person can still sign only one box on a report.
- Hand-over: each signature sends an in-app notification (and the usual email) to the people who may sign the next box; the final approval tells the preparer and the reviewer. The Reports page shows a "Waiting for you" card (`reports_waiting_for_me()`); opening an item generates the same report again from the filters kept in `report_flows`.
- Figures changed after signing: any viewer's screen calls `flag_report_changed()`, which sends the report back to the preparer (card and notification). When the preparer signs again, every signature given on the old figures is cleared and its signer is told. Nothing is deleted before that.
- A signature can be withdrawn only from the last box back. Reports signed before this step keep their signatures; only new signatures follow the new rules.
- Screen logic is in `src/lib/reportFlow.js` (tested in `tests/reportFlow.test.mjs`); the database rules are tested in `tests/reportSignOff.test.mjs`.
