# Staff and M&E Portal (React + Supabase)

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
Role permissions are defined in `src/roles.js` (interface) and in the helper functions in `schema_v3.sql` (database). Keep them in step.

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
- **Leave, travel, expenses:** staff can edit or withdraw their own request while it is pending. Approved and rejected records are locked.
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
- At first sign-in the portal shows a "Set a new password" screen and nothing else works until they choose their own. The flag (`must_change_password` in the user's metadata) is cleared when they save.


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
#   E A C H R i g h t s - p o r t a l  
 