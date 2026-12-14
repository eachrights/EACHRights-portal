# Changes in this version

## Pages linked together, and a phone menu (no new SQL)
- Every page now shows related pages under the Project bar. The M&E pages also show the steps from Frameworks to Reports. Only pages the person may open are listed (src/components/PageLinks.jsx).
- On phones the menu folds behind a Menu button. The browser tab shows the page name, each new page starts at the top, and there is a "Skip to content" link.
- Checked here: `vite build` and `npm test`. Not viewed in a browser.

## Reports page redesigned, and programme reports added (no new SQL; schema_v47 to v56 must already be run)
- Reports is now a report library: nine reports in four groups (Programme, Project, Board, Operations), each a card that says what it needs. Choosing one shows a settings panel with only the filters it uses, then a document-style preview with a cover (logo, title, scope), headline figures, numbered sections and clean tables. Print and PDF are tidied to match.
- New **Programme report** (one programme, written up and editable): summary, goal and programme outcomes, programme indicators rolled up from the projects (same figures as My programme), project status by the board's milestone rule, budget against time (only for people who see costs), highest open risks, lessons and decisions, the programme team, and blank boxes for challenges, lessons, priorities and decisions needed. Downloads as Word or Excel.
- New **Programme scorecard**: every programme side by side (projects, achievement, milestones and board status, budget spent against time, risks, results waiting approval), then every project grouped under its programme. Excel download. Choose one programme to see just that one.
- Programme and Project pickers on the Reports page change the Project bar at the top too, so the two always agree. Programme reports are signed off under their own key, and "Waiting for you" reopens them on the right programme.
- Written reports (narrative, donor, secretariat, programme) now have Download Excel as well as Word: their tables become sheets.
- My programme has a **Write programme report** button that opens Reports on the programme report for that programme.
- Reports now links to My programme (programme reports) and to Approvals (donor reports, to lock a period).
- The "Loading your profile" screen is now a branded loading screen (logo inside an animated ring, moving progress bar, soft card on a light green backdrop). Pages that load on demand show a small spinner instead of plain text.
- Checked here: `npm test` (new tests/programmeReport.test.mjs; builds both reports from an in-memory database), `vite build`, and the page rendered in a browser on screen and in print. Not run: against your real Supabase data.

## Editable roles, step 3: a profile for each person, with extra permissions for that person only (run supabase/schema_v55.sql after v54 and BEFORE deploying; redeploy invite-staff and manage-staff)
- Admin > Staff and roles: each person's "Change roles" link is now "Profile". It opens the roles picker as before, plus a new section "Extra permissions for <name> only": every permission grouped as in the table. A permission the person already gets from a role is ticked and locked ("— from Finance"); tick any other to give it to this person alone, untick to take it away. Each click is saved at once and recorded in the audit log ("Extra permissions").
- What someone can do is everything their roles allow plus their extras. Extras only add; to take something away, change the person's roles.
- Enforced in the database: `has_permission()` counts the signed-in person's own extras, so every rule that already asks it (the can_*() helpers, requisition steps, audit log) follows with no other change. The screens count them too (the person's extras travel with their profile), and invite-staff and manage-staff count an extra "assign roles".
- Rules: only people who can edit roles (IT, the executive director, or anyone given that) can give extras; nobody can change their own; only IT can change an IT admin's; extras stop counting while a person's roles do (a forced password change pending), and are removed with the person.
- Nothing changes until someone gives an extra: the table starts empty. An extra shows for the person at their next sign-in or reload; the database applies it at once.
- Not built: taking away a permission a role gives to one person only (change their roles or make a role without it); an expiry date on extras.
- Checked here: `npm test` (156 tests; schema_v55.sql runs in an in-memory Postgres, plus the profile section rendered), `npm run check:roles`, `vite build`. Not run: schema_v55.sql on a real Supabase project, the edge functions on Deno.

## Editable roles, step 2: create your own roles (run supabase/schema_v54.sql after v53 and BEFORE deploying; redeploy invite-staff)
- Admin > Roles and permissions has a "Roles" section: IT and the executive director type a name, optionally choose "Same permissions as ..." to start from an existing role, and press Create role. The new role starts with standard staff access only (or the copied permissions) and gets its own column in the table, where its permissions are ticked. Give it to people on the Staff and roles tab like any other role.
- Custom roles can be renamed and archived. A role that people still hold cannot be archived ("2 people still hold this role. Move them to another role first."); an archived role disappears from the table and the role lists, cannot be given to anyone new, and can be restored. The nine original roles cannot be renamed or archived.
- Copying the IT admin role is IT's alone (the same rule as changing it), so the executive director cannot get IT's permissions by copying.
- Every role created, renamed or archived appears in the audit log ("Roles").
- The nine fixed role lists are gone: `role_permissions.role` points at the new `app_roles` table, `profiles.roles` is checked by a trigger against it (a role must exist and not be archived), and the invite function reads the role list from it. A custom role can be given the power to manage roles; unlike IT and the executive director it is not protected from losing it.
- Not built yet: per-person profile with extra permissions (step 3); deleting a role for good (archive instead); roles named in the old hard-coded places (stamps and report sign-off lists use the live role list, so custom roles appear there).
- Checked here: `npm test` (142 tests; schema_v54.sql runs in an in-memory Postgres: creating, copying, renaming, archiving, who may be given a role, and the screens), `npm run check:roles` (also with deliberate breakages), `vite build`. Not run: schema_v54.sql on a real Supabase project, the invite function on Deno.

## Editable roles and permissions, step 1: the table, the database reading it, the clickable matrix (run supabase/schema_v53.sql BEFORE deploying; redeploy invite-staff and manage-staff)
- What each role may do is now a table (`role_permissions`) instead of being fixed in code. Admin > Roles and permissions shows permissions down the side and roles across the top; IT and the executive director tick or untick a box and it is saved at once. Every change appears in the audit log ("Finance: Review requisitions first — removed").
- Starting content is exactly the previous rules, so nothing changes until someone edits it. Re-running the migration never restores a permission someone switched off.
- The database enforces the table: the SQL helper functions (`can_approve_requests()` and the others) call `has_permission('key')`; so do the Finance and final-approval steps of `decide_requisition()`, the Finance-step functions (budget line, exchange rate, voucher, line guard), the budget check, who reads requisitions, and who reads the audit log. The order of the steps and the rule that nobody decides their own requisition are unchanged.
- Edits go through `set_role_permission()` only (needs the new `manageRoles` permission). Safeguards: IT and the executive director always keep `manageRoles` and `assignRoles` (without them nobody could reach this page); only IT can change the IT admin column.
- The matrix lists 33 permissions: the 29 from the role guide plus View the Finance section, View the audit log, Approve expense claims (older records) and Edit what each role can do.
- Refusal messages no longer say "Only Finance" or "Only the executive director" (other roles can now hold those permissions); they say "Your role is not allowed to ...".
- `invite-staff` and `manage-staff` read `assignRoles` from the table (falling back to IT and the executive director if it cannot be read). The Admin page opens for anyone with `assignRoles` or `manageRoles`.
- Screens load the table at sign-in and use the starting rules if it cannot be read. An edit applies in the database at once; screens already open catch up on reload or next sign-in.
- Still fixed in code: who creates or deletes projects, who grants the IT admin role, who is notified about requisitions and appraisals, the stamp and report sign-off role lists, `is_reviewer()`.
- Not built yet: creating new roles (step 2) and per-person profiles with extra permissions (step 3). The table only accepts the nine existing roles until step 2 replaces that list.
- Checked here: `npm test` (127 tests; the real schema_v53.sql runs in an in-memory Postgres, including a test that every SQL helper gives each role the same answer as the starting rules, and the matrix is rendered with the table loaded), `npm run check:roles` (also tried with deliberate breakages), `vite build`. Not run: schema_v53.sql on a real Supabase project, the edge functions on Deno.

## Signatures and stamps: on leave, requisitions and report sign-off (run supabase/schema_v44.sql BEFORE deploying; no function redeploy)
- New page "Signature & stamps" under My work. Everyone can save a signature (draw it on screen with a finger, pen or mouse, or upload a photo or scan; the white paper can be made see-through). Each save keeps the older image, because signatures already given point to it.
- Official stamps: the executive director and IT add stamps (a picture and a name) and choose which roles may use each one. A stamp is retired, never deleted, so records that carry it keep showing it. New permission: manageStamps (executive director, IT) with can_manage_stamps() in SQL; check-roles updated.
- Approving asks for a signature: leave requests (and travel requests, if that old page is still used), Finance clearing a requisition and the executive director's final approval. The approver uses their saved signature or draws a new one (optionally keeping it), and picks a stamp when their role has any (one stamp is pre-selected; with several they must choose, or choose "No stamp"). Rejecting does not ask for a signature; it still needs its written reason.
- The signature appears with the decision: on the Leave page, in the Finance screen and in the requisition's detail (Finance and executive director side by side).
- Reports: the sign-off block (Prepared by, Reviewed by, Approved by) now has a "Sign here" button on each box. Each box is signed by a different person in their own login, so nobody signs for someone else. Signatures are kept under the report type and its filters, so whoever generates the same report sees them. They show on screen, in Print / Save as PDF and in the Word download (with stamp, name, title and date). An unsigned box still prints as blank lines for a hand signature. A signature can be withdrawn by the person who gave it. If the figures change after someone signed, the report says so.
- Enforced in the database, not just on screen: a signature can only be attached to a decision by the person who made it (record_sign_off() reads the decision from the row), only your own images can be used, a stamp only by the roles it was set up for, and the sign_offs table cannot be edited or deleted by anyone through the app. Signatures and stamp changes are in the audit log. Images are in a private bucket and opened through short-lived links.
- If a signature fails to save after a decision (for example a weak connection), the decision stands and the row offers "Add signature" to the person who decided it.
- Not built: signing indicator approvals and period locks; signing when rejecting; a signature on printed requisitions or leave letters; cryptographic e-signatures (these are drawn or uploaded images with a record of who, when and in what role).
- Checked here: `node scripts/check-roles.mjs` passes, every changed file parses, and the signature helper functions pass a small test. Not run: `schema_v44.sql` (no Postgres here), `npm run build` or the app (no packages installed). Run the SQL on a copy first, then try one leave request, one requisition and one report.

## Staff appraisals: quarterly reviews that add up to the annual appraisal (run supabase/schema_v43.sql BEFORE deploying; no function redeploy)
- New "Appraisals" page under My work. Everyone sees their own appraisal; supervisors also see "My team"; the executive director also sees "All staff" and "Cycles & setup".
- Flow: the executive director opens a cycle and presses "Open appraisals for all staff" (one appraisal per active person who has a supervisor). The person drafts objectives (weights add up to 100) and sends them to their supervisor, who agrees them or sends them back with a note. Each quarter the person scores themselves (1-5) on every objective and competency and writes their achievements, then submits; the supervisor scores, writes an overall comment and completes; the person acknowledges. The annual review is the average of the completed quarters (objectives 70% / competencies 30% by default, changeable per cycle); the supervisor writes the annual comment, the executive director endorses (and may moderate the rating), then the person acknowledges. Ratings: Outstanding 4.5+, Exceeds expectations 3.5+, Meets expectations 2.5+, Needs improvement 1.5+, Unsatisfactory below.
- Admin > staff list: each person now has a "Reports to" setting (profiles.supervisor_id, which already existed). Appraisals use it. People with no supervisor are skipped when appraisals are opened, and listed so you can fix them.
- Confidential, enforced in the database and not just on screen: nobody sees a draft until it is submitted; the person cannot see their supervisor's scores or comments until the supervisor completes the review; other staff and IT see nothing; the executive director sees everything except unsubmitted drafts. Every state change (objectives sent, review submitted, completed, sent back, endorsed, reopened) goes through functions and is recorded in a per-appraisal history. Appraisal text is deliberately not copied into the general audit log.
- Supervisors and staff get a notification when something is waiting for them. Reviews show as overdue 14 days after their quarter ends (changeable per cycle). Competencies are editable by the executive director.
- New permission: manageAppraisals (executive director) with can_manage_appraisals() in SQL; check-roles updated.
- Not built yet: reminder notifications for approaching deadlines (needs a scheduled job), linking objectives to project indicators, peer (360) feedback, export of an appraisal to Word/PDF.
- Fix: the Appraisals page now opens from the sidebar (its address was missing from the list of valid pages in App.jsx); a test now fails if any sidebar page lacks an address.
- Checked here: `npm test` (95 tests, including schema_v43.sql run in an in-memory Postgres for the whole flow and for who can see what, and the screens rendered for each role and stage), `node scripts/check-roles.mjs` and a production build pass. Not run: the app against your Supabase project, or in a browser. Run schema_v43.sql on a copy first.

## Board reporting: milestone status rule, recorded spending, Secretariat update (run supabase/schema_v42.sql BEFORE deploying; no function redeploy)
- Projects page: project form has a Programme (focus area) field. Blank programmes are guessed from the theme (Health, Education, Gender ...).
- Milestones: each required milestone can be marked Achieved, Not achieved or Pending, with a note (Frameworks > Milestones). The database records who marked it and when. The board's rule is applied to them: 70% or more of due milestones = On track, 50-69% = At risk, below 50% = Delayed. A required milestone still pending after its period ended counts as not achieved; optional milestones are not counted. Shown on the Milestones tab, each dashboard project card and the Secretariat update. The indicator bands (75% / 40%) are unchanged and still used by donor reports.
- Spending: new Spending tab on each project's plan (Projects page). Finance, the executive director and project managers record spending by date against a budget line (negative amounts correct earlier entries). The tab shows budget spent against time elapsed as at any date, by section, period and line. Re-importing a donor workbook replaces budget lines but keeps recorded spending. The dashboard's Budget used now uses recorded spending where it exists (claims only where it does not) and shows time elapsed and pace per project.
- Budget lines can be added, edited and deleted in the portal as well as imported (Budget tab). Supersedes the earlier ProjectPlan.jsx and styles.css.
- Reports: new "Secretariat update" laid out like the Board template: executive summary, programme dashboard, one section per programme (planned and delivered from achieved milestones, reach from approved data, challenges, next period), UPR coordination, institutional growth, risks, lessons and decisions requested. Editable, downloads as Word. UPR coordination, fundraising, HR, communications and the Board decisions are blank boxes: the portal holds no data for them.
- Fix: the project list no longer shows "permission denied for table projects" after signing in (it was fetched once before sign-in; projectContext.jsx).
- New permission: recordSpend (finance, executive director, project manager) with can_record_spend() in SQL; check-roles updated. Audit log shows "Recorded spending".
- Checked here: `npm test` (64 tests, including schema_v42.sql run in an in-memory Postgres and the Secretariat update built from sample data), `node scripts/check-roles.mjs` and `npm run build` pass. Not run: the app against your Supabase project. Run schema_v42.sql on a copy first.

## Tighter access, team screen, access requests, project audit view (run supabase/schema_v41.sql after v38, v39 and v40; no function redeploy)
- Decisions: IT and the executive director still see every project (they assign teams and approve work). IT no longer sees every requisition; the executive director does; Finance sees requisitions waiting for finance, ones it handled, and those of projects it can see.
- Project team panel on each project (Projects page): the manager, creator, IT and executive director can add and remove people. Managers can now read the staff list for this.
- Request access: a person who can see no project gets a "Request access" button (project bar and the select-a-project prompt). IT and the executive director get a notification and an "Access requests" box at the top of Projects to approve (adds the person to a chosen project) or decline; the person is notified.
- Audit log: each entry now records its project (earlier entries are filled in by the SQL). A project's manager and creator see the Audit log page for their own projects; the project bar filters it by project. New record types: Project team, Access requests.
- Checked here: the whole app bundles, `node scripts/check-roles.mjs` passes. Not run: `schema_v41.sql` (no Postgres here) or the app. Run the SQL on a copy first. The file stops with a clear message if v38/v39 are missing.

## Calendar month view, credit link, project list errors (no SQL, no function redeploy)
- Calendar page opens as a month grid (list view still available).
- Footer credit is "Website by Stepcraft Technologies" and opens an email to the company; the address is no longer printed.
- The project selector now shows why it is empty: a red message with the database error, or "No projects are assigned to you yet" when the access rules hide every project. Before, both looked like an empty list.
- Checked here: the whole app bundles with esbuild, the edge functions compile, `node scripts/check-roles.mjs` passes. Not run: `npm test` (needs packages) or the app against Supabase.

## Sign-in page polish and Stepcraft credit (no SQL, no function redeploy)
- Sign-in and "Set a new password" screens: "Show password" tick box, clearer layout, loading state on the button.
- Sign-in errors now appear in a styled panel with plain-language text (wrong email or password, too many attempts, no connection) instead of the raw server message.
- "Website by Stepcraft Technologies" with the email link appears on the sign-in screen, the new-password screen and the bottom of the sidebar.
- Checked here: bracket balance only. Not run: the app (no packages here); run `npm run dev` and try a wrong password and the tick box.

## Project teams: assign people when a project is created, and log team changes (run supabase/schema_v40.sql; no function redeploy)
- Projects > New project (and Edit): a "Project team" tick list next to the manager and assistant. Only the ticked people, the manager, the assistant and the creator can see the project; IT and the executive director still see every project for oversight.
- Database (`schema_v40.sql`): the creator and manager of a project can assign people to it (before, only IT and role assigners could). Forms, form submissions, indicator period targets and evidence files are now limited to people who can see the project (forms and submissions with no project stay as before). Assigning or removing a person is written to the audit log.
- Audit log page: new "Project team" record type; entries read "<person> assigned to <project code>" or "removed from".
- Already in place and unchanged: every add, change and delete on projects, framework, indicators, values, forms, submissions, requisitions, risks and more is recorded by database triggers with who and when.
- Not changed on purpose: requisitions stay visible to Finance and the executive director across projects, because their approval steps need it.
- Not run: `schema_v40.sql` against a database or the app (no Postgres or packages here). Run it on a copy first, then sign in as a person who is not on a project and check that its forms, submissions and evidence are gone from their lists.

## Several roles per person, ticked as checkboxes (run supabase/schema_v39.sql, then redeploy invite-staff and manage-staff)
- Admin > Staff and roles: creating an account now shows every role as a checkbox (with how many extra permissions it adds). Tick all that apply; the person can do whatever any ticked role can do. At least one is required. The first role ticked is the main role.
- Existing staff: each row shows the roles as chips, with "Change roles" opening the same checkboxes and a Save button. You still cannot change your own roles; only IT can grant or remove IT admin.
- Database (`schema_v39.sql`): new `profiles.roles` list (everyone starts with their current role); `profiles.role` stays and always equals the first role. `my_roles()` and every permission helper (`can_view_costs()` and the rest), requisition approval, reminders, notifications, project and audit-log rules now look at all of a person's roles. A person with Finance and executive director can do both requisition steps, but still never on their own requisition.
- App: `src/roles.js` rules accept a list of roles (a single role name still works); `rolesOf(profile)` is used everywhere `profile.role` was.
- `scripts/check-roles.mjs` understands the new SQL forms and still compares roles.js with the database. `tests/multiRole.test.mjs` (new) covers combined roles; the test harness loads the decision and lock functions from schema_v39.sql.
- Checked here: all source files parse and bundle; `node scripts/check-roles.mjs` passes. Not run: `schema_v39.sql` against a database or `npm test` (no Postgres or packages in this environment), so run the SQL on a copy first, then sign in as a test person with two roles and try one action from each.
- Order matters: run the SQL first, then deploy the two functions (the new functions write `roles`, which does not exist until the SQL has run).

## One project selector for the whole portal, smaller sidebar logo and footer (no SQL, no function redeploy)
- New project bar at the top of every page (`src/components/ProjectBar.jsx`, `src/lib/projectContext.jsx`). The choice is remembered in the browser and shared by all pages; clicking "Open workplan" and similar links also sets it.
- Indicators, Beneficiaries & cases, Frameworks and Workplan show a "Select a project" prompt until a project is chosen, then show only that project's data (indicators, values, breakdowns, manage-indicators list, people, cases, referrals, unique people reached).
- Dashboards, Risks & learning, Complaints, Forms, Data table, Approvals, Reports, Projects, Requisitions, Finance and Calendar follow the same choice ("All projects" shows everything). Leave, Attendance, Notifications, Admin and Audit log are not about one project, so the bar says so there.
- Pages' own project pickers were removed where they duplicated the bar (Frameworks, Workplan, Risks, Complaints summary, Reach, Dashboard "Show", Beneficiaries toolbar). Reports keeps a greyed-out copy of the choice.
- Sidebar: logo about half the size, smaller user box (avatar, spacing, Sign out).
- Checked here: every source file parses and the app bundles with esbuild. Not run: `vite build` or the app against Supabase.

## Release cache name, README overview and tests (no SQL, no function redeploy; run `npm install` once)
- Offline cache: `public/sw.js` used the fixed name `portal-shell-v1`, so old releases' saved files were never cleared. The name now ends in `__BUILD_ID__`, which `vite.config.js` replaces in `dist/sw.js` at build time with the first 8 characters of `VERCEL_GIT_COMMIT_SHA` (the build time when that is not set). Each release gets its own cache and the previous one is deleted when the new service worker activates. The source file in `public/` keeps the placeholder on purpose.
- README.md: new "Current state at a glance" section at the top (what it is, stack, menu, roles, where rules are enforced, database and functions, offline, commands, tests, known gaps). The chronological notes are kept below it, now headed "Migration notes, oldest first".
- Tests (new `tests/`, `npm test`): 36 tests, no Supabase project needed.
  - `requisitionApproval.test.mjs` (11) and `periodLock.test.mjs` (15) load the real `decide_requisition()`, `lock_period()`, `unlock_period()`, `period_is_locked()` and the two lock triggers out of `schema_v25.sql` and `schema_v31.sql` and run them in an in-memory Postgres (PGlite). Only who is signed in, their role, and a few tables are stubbed (`tests/sqlHarness.mjs`). Covered: Finance before executive director, nobody decides their own requisition, rejection needs a reason and records the stage, final decisions stay final; who can lock and unlock, locking refused while items wait for review or correction, the first and last day of a period, add/change/review/move/delete inside a lock, other projects unaffected, project delete still works, unlock then re-lock.
  - `clientRules.test.mjs` (10) covers the screens' own arithmetic: finding the lock for a day, reporting-period dates, and the budget check panel.
  - Checked that the tests can fail: skipping the Finance step in `decide_requisition()` and making the last day of a period unlocked each broke tests, then the files were put back.
- `src/lib/lockLookup.js` (new): the "which lock covers this day" lookup moved out of `src/lib/locks.js` so it can be tested without Supabase; behaviour is unchanged.
- package.json: `npm test`; dev dependencies `@electric-sql/pglite` and `esbuild` (already installed with Vite, now listed).
- Not covered by the tests: Row Level Security policies, other SQL functions, edge functions, anything in a browser. The tests do not run during `npm run build`, so a failing test does not stop a Vercel deploy; run `npm test` before releasing, or add it to `prebuild` if you want it to block.
- Checked here: `npm test` passes (36), `npm run build` passes, and `dist/sw.js` shows the new cache name (with and without `VERCEL_GIT_COMMIT_SHA`).

## Temporary passwords enforced by the database, and passwords kept out of the audit log (run supabase/schema_v38.sql, then redeploy invite-staff and manage-staff)
- Before: the "must change password" flag was in `user_metadata`, which the person can edit, and only `App.jsx` looked at it. A temporary password worked through the API without ever changing it.
- Now: the flag is `app_metadata.must_change_password` (not editable by the person). While it is set, `my_role()` returns nothing, a restrictive policy on every table and on `storage.objects` denies everything, and `password_change_pending()` tells the app to show the new-password screen. The database clears the flag itself (trigger on `auth.users`) when the password actually changes. Accounts still flagged in `user_metadata` are moved over by the script.
- Order matters: run `schema_v38.sql` first, then deploy the two functions. Password resets now set the password first and the flag second (the trigger would otherwise clear the flag); if the second step fails the admin sees an error and must run the reset again before giving the password to anyone.
- Audit log: invites, password resets, email changes, deactivation and deletion are now recorded under "Staff accounts" with who did it, never with a password. A trigger on `audit_log` also replaces any key named like password, secret or token with "[hidden]" (key names only). If an audit write fails, the function returns `audit_warning` instead of hiding it.
- After adding new tables later, run `select apply_password_pending_policy();`.
- Known limits: the temporary password is still shown on screen to the admin and sent to the function in the request body (check your project's function logs do not store bodies); a person already signed in when an admin resets their password is blocked by the database at once, and sees the new-password screen on their next page load; if the auth service ever rewrites a password hash without a password change, it would clear the lock early (not seen, but possible).
- Checked here: all files parse and the app bundles; the role check passes. Not run: schema_v38.sql or the functions against a real project, so test with a throwaway account: invite, sign in, try to read data before changing the password (it should fail), change it, confirm access.

## Disaggregated results and requisition currency (run supabase/schema_v37.sql after v36)
- Sex-by-age grid: an indicator can now have a grid made from two of its breakdowns (Manage indicators, Breakdown groups, Grids). Staff enter one number per cell; the plain Sex and Age group lists are filled in from it. Grids are stored like any other breakdown, so the v26 check (every list adds up to the value) still applies. Files: src/lib/disaggregation.js, BreakdownConfig.jsx, BreakdownEditor.jsx, BreakdownSummary.jsx, Indicators.jsx (the value is now set by the first list you fill, as the screen says).
- Form submissions: a form that feeds an indicator can fill its breakdown (Build forms, "Breakdowns from this form"): from questions inside a repeating group (one entry = one person, including the grid), or from one number question per group. Blank answers count as "Not stated", unmatched answers as "Not in list". A breakdown that cannot add up to the value is left out, never guessed. Reviewers see the breakdown before approving (Approvals). A tick box applies new settings to already approved submissions (locked periods are skipped and counted). schema_v37.sql: forms.breakdown_map, submission_breakdown(), refresh_form_breakdowns(), both submission triggers now carry the breakdown.
- Dashboards, slideshow, PowerPoint: "Results by group" card on the Overview tab; up to 4 indicators per project get a by-group slide (up to 3 native charts) and a grid slide. Donor progress report: "Results by group" table (this period and to date) and a grid table per indicator, with a note on values that have no breakdown.
- Requisition currency: requisitions carry a currency (default: the project's). If it differs from the project's, an exchange rate is required; Finance can correct it while the requisition waits (set_requisition_rate). The budget check, the travel request or expense claims created on approval, the requisition report and the donor report all use the amount converted to the project's currency. Older requisitions have no currency and count as the project's. save_requisition() gained two arguments (old 7-argument version dropped).
- Not changed: the Excel indicator report still has totals only; Finance tiles add requisitions across projects as they are.
- Checked here: every source file parses and the app bundles with esbuild (packages left external); the role check passes; the breakdown rules were tested in node. Not run: `vite build` and schema_v37.sql against a database (no network or Postgres in this environment), so run the SQL first and open one form, one requisition and the dashboard to confirm.

## Roles checked automatically
- scripts/check-roles.mjs (new), package.json: `npm run check:roles` compares src/roles.js with the latest version of every SQL helper function (`can_view_costs()` and the other 23), the latest `profiles_role_check`, any role names written in later migrations, and the role lists in the edge functions. It runs before every `npm run build`, so a release with mismatched roles stops instead of failing quietly for users. A rule added to roles.js must be registered in the script (compared, or listed as enforced elsewhere), so a new rule cannot be forgotten.
- Not compared: rules written inside larger SQL functions (requisition approval order, Finance screen, audit log); the script lists these so they stay a conscious exception.
- Tested by changing one thing at a time (an extra role on a rule, a new role in roles.js only, an unregistered rule, a role missing from the invite function): each was caught. The current files agree.
- DEPLOYMENT.md: new "Changing roles or permissions" section.

## Dependency, loading speed and deployment page
- package.json: `xlsx` now comes from `npm:@e965/xlsx` (SheetJS 0.20.3, a npm copy of the maintained release). The old npm `xlsx` 0.18.5 had two high-severity issues (prototype pollution, ReDoS) with no fix; no code changes were needed because the import name is the same. Run `npm install` again after this update.
- src/App.jsx: every page is loaded only when opened (React lazy + Suspense). The main file dropped from about 950 kB to about 410 kB; the Excel and PowerPoint libraries still load only when used.
- src/main.jsx: if a tab left open across a release asks for a page file that no longer exists, it reloads once to pick up the new version.
- DEPLOYMENT.md (new): database run order, every edge function with its deploy command and secrets, Vercel settings, and what to do after each release. README.md points to it.
- Still open: `npm audit` reports `image-size` (inside pptxgenjs) for denial of service when reading unusual image formats; the PowerPoint export only embeds your own logo and charts, so the risk is low, and the suggested fix is a downgrade. Not run in a browser or against a database yet.


## Budget check on requisitions
- supabase/schema_v36.sql (run once after v35): `requisitions.budget_line_id`, `requisition_budget_check(id)` and `set_requisition_budget_line(id, line)`. Finance and the executive director see, while reviewing an open requisition: the project's budget (all periods), what is already approved (approved travel requests plus approved expense claims, the same figures as the Dashboard), what Finance has cleared and is waiting for the executive director, this requisition, and what would be left, with a red warning if it would go over. Finance can choose the budget line the requisition is charged to and then sees that line's budget, approved and cleared amounts and what is left on it. Choosing a line is optional and never blocks clearing.
- Why a function: Finance only has access to projects they belong to, and budget lines and approved spending follow that rule, so ordinary screen queries would show Finance nothing for most projects. The function checks the caller is Finance or the executive director and returns figures for that one requisition's project only; nobody gets wider access to budget lines. A trigger lets only Finance (on someone else's requisition) set the line, and clears it if the project is changed.
- src/components/finance/BudgetCheck.jsx, src/lib/budgetCheck.js (the arithmetic), src/pages/Finance.jsx (panel in the review detail).
- Limits: amounts are compared as entered (requisitions have no currency, so the project's currency is assumed; a note says so). Line figures count only approved requisitions charged to that line, so older spending shows in the project figures only. Importing a donor plan again replaces the budget lines and clears the line on requisitions that pointed at them. Totals are for the whole project, not per reporting period.
- Checked: the whole app bundles with esbuild and the arithmetic (including over-budget and rounding cases) was run in node. SQL not run against a database, nothing tested in a browser.

## Risk register and learning log
- supabase/schema_v35.sql (run once after v34): `risks`, `risk_events` and `learning_log` tables with row rules and automatic history. Every risk has one required owner, likelihood and impact (1 to 5, rating 1 to 25: low 1-4, medium 5-9, high 10-15, critical 16-25), mitigation, fallback plan, status (open, monitoring, has happened, closed with a reason), next review date, and an optional link to the framework item whose assumption it threatens. `review_risk()` records a review (new rating, next date, note). Rating, status and owner changes write themselves into the history. Learning entries are lessons or adaptive-management decisions, linked if wanted to a risk, indicator or framework item. Only a project manager, M&E manager or the executive director can agree a decision; the database records who and when. A decision cannot be marked reviewed without an outcome and a verdict (worked, partly, did not work, too early).
- Reminders: `run_risk_reminders()` tells owners a review is due in 3 days or late (weekly, for up to 90 days), and tells the person who agreed a decision (or wrote a lesson) when its follow-up date has passed. A new owner is told they own a risk; the project's contacts are told when a risk rises to High or Critical. Scheduled daily through pg_cron if it is on; "Run reminders now" now runs both sets.
- src/pages/RisksLearning.jsx, src/components/risk/ (RiskRegister, HeatMap, RiskForm, RiskDetail), src/components/learning/ (LearningLog, LearningEntry), src/lib/risks.js: page **Risks & learning** under the planning group. Register list with filters, heat map, and an "Assumptions without a risk" view that lists framework assumptions with no linked risk and turns one into a risk in a click. Risk screen with review form, status, history, notes and linked lessons and decisions.
- Reports: new report **Risks and learning** (register, heat map, lessons, decisions; Excel and print). The project narrative and donor progress reports now fill "Risks and mitigation" from the register (the workplan's own risk lines are kept as a second table) and add lessons and decisions tables; entries can be kept out of reports with a tick box.
- src/roles.js: manageRisks, decideAdaptive (listed on the Admin page). src/App.jsx, src/pages/AuditLog.jsx, src/pages/Notifications.jsx, src/styles.css, src/lib/reports.js, src/lib/narrative.js, src/lib/donorReport.js.
- Checked: the whole app bundles with esbuild, and the shared helper functions were run in node. SQL not run against a database, nothing tested in a browser.
- Not included: risks and learning are not part of the project backup/import file.

## Complaints and feedback mechanism
- supabase/schema_v34.sql (run once after v33): complaints and complaint_events tables, automatic confidentiality for sensitive categories, deadlines, status rules (resolution required; complainant feedback required to close), history written by the database, row rules, audit trail without content, log of openings, cfm_summary().
- src/pages/Complaints.jsx, src/components/cfm/ComplaintDetail.jsx, src/lib/cfm.js: log form, list (Needs action / All / Summary), case screen with status, assignment, resolution, feedback, notes and contact log.
- src/roles.js: viewCfm, viewConfidentialCfm, assignCfm (listed on the Admin page). src/App.jsx: "Complaints & feedback" under My work. src/pages/AuditLog.jsx: new table names.
- Changed files parse with esbuild. SQL not run against a database; nothing tested in a browser.

## Sidebar stays in place
- src/styles.css: on screens wider than 900px the sidebar is fixed. The logo and the signed-in person stay pinned and only the menu list scrolls, on its own thin scrollbar. The page content scrolls separately. On phones the menu still sits above the page as before.
- src/App.jsx: the current page's menu button scrolls into view when you open a page lower down the list.

## Beneficiary and case register
- supabase/schema_v33.sql (run once after v32): beneficiaries, beneficiary_projects, beneficiary_consents, cases and referrals tables with row rules; find_beneficiary_matches(), register_beneficiary(), enroll_beneficiary(), merge_beneficiaries(), erase_beneficiary(), log_register_view(), register_reach_summary(); a personal-data-free audit trigger; audit_log now also accepts "view".
- src/pages/Register.jsx, src/components/register/PersonForm.jsx and PersonProfile.jsx, src/lib/register.js: People, Cases, Referrals and Unique people reached tabs; add-person form with duplicate check and consent; person record with details, consent, cases and referrals.
- src/roles.js: useRegister, seeAllRegister, mergeRegister, eraseRegister (also listed on the Admin page). src/App.jsx: menu item and page. src/pages/AuditLog.jsx: new table names and the Opened action.
- Built-parts check: all changed files parse with esbuild. SQL not run against a database, nothing tested in a browser.

## Reports: Project narrative report (needs `npm install` for the new "docx" package)
- New first report on the Reports page: **Project narrative**. Choose one project (and optionally a period; empty means the whole project), press Generate, and the portal writes a first draft from its own data: Executive summary (overview, headline results), Background, Progress against the results framework (one block per goal, outcome and output with the sentences for each linked indicator, plus an indicator results table), Activities and workplan, Data collection and verification (values approved, evidence attached, form submissions), Risks and mitigation (from the workplan, with a table), Budget and finance (only for people who can see costs), and Challenges, lessons learned and way forward (challenges and lessons are blank for people to write; way forward is drafted from indicators behind target, values waiting review and the next report date).
- Every block can be edited on screen before it is used. Empty blocks are left out. Download Word (.docx, with logo, tables, page numbers and an optional sign-off block) or print / save as PDF (logo header and sign-off as for the other reports).
- src/lib/narrative.js (builder), src/lib/narrativeDoc.js (Word file), src/pages/Reports.jsx, src/styles.css, package.json (adds `docx`). Run `npm install` once, then redeploy.

## Reports: logo, signature block and PowerPoint
- Print or save as PDF now starts with the logo (public/logo.png), the organisation name, the report title and who generated it and when. A "Sign-off" block (Prepared by, Reviewed by, Approved by, each with name, title, signature and date) closes the report. "Prepared by" is filled with the person's name. Untick "Include signature block" to leave it out.
- Indicator progress can be downloaded as PowerPoint: a title slide with the logo, an overview (key figures and a status chart), average achievement by project when there is more than one, one bar chart per project (10 indicators per slide, coloured by status), and a "What needs attention" slide (indicators behind target, indicators with no data, values waiting review, share of approved values with evidence). Charts are native PowerPoint charts, so they stay editable. Shows up to 10 projects.
- src/lib/exportPptx.js: optional logo on the title slide (the dashboard export is unchanged). src/lib/reports.js: indicatorDeck(). src/pages/Reports.jsx, src/styles.css.

## Audit log fix and Reports (schema_v30.sql; run once after v29)
- Audit log: the page could not open because "audit" was missing from the list of portal pages in src/App.jsx, so clicking it (or opening #/audit) did nothing. Added. Also added its sidebar icon, a clearer message if the database step was not run, and "Evidence files" to the record filter.
- supabase/schema_v30.sql (new): explicitly lets signed-in people read the audit log (the v26 policy still limits entries to IT, the executive director and M&E managers), and starts auditing evidence files.
- Reports (src/pages/Reports.jsx, src/lib/reports.js, new): a "Reports" page under M&E. Pick a report, choose project, form or status and dates, press Generate report, then download Excel or print / save as PDF. Reports: Indicator progress (achieved against target, status, values with evidence, values waiting), Data collection (counts per form and every submission with answers), Requisitions and spending (by project and status with totals; only for people who can see costs). Each report shows only what the person's role lets them open.
- src/App.jsx, src/styles.css: menu item, icons, report and print styles.

## Notifications and reminders (schema_v29.sql, then schema_v29b_schedules.sql; run once after v28)
- supabase/schema_v29.sql (new): a `notifications` table (people can read their own and mark them read; nothing else), `notification_settings` (email on/off per person), and database triggers that create notifications when something happens:
  - Requisition raised: every Finance person gets "A requisition is waiting for you". Finance clears it: the executive director gets "waiting for your approval" and the requester is told. Approved or rejected (with the reason and who rejected): the requester is told.
  - Form submission sent (including ones sent late from the offline queue): reviewers for that project are told. Approved or rejected: the person who sent it is told.
  - Indicator value submitted or resubmitted: reviewers are told. Approved or rejected: the person who entered it is told (values created automatically from an approved submission are not announced twice).
  - Leave approved or rejected: the requester is told.
  - The person who made the change is never notified about their own action. A failure to notify never blocks the action itself.
- `run_reminders()` (same file): project report due in 3 days, due today, or overdue (weekly for 30 days, to the project manager and assistant); period data overdue (the latest finished monthly, quarterly, biannual or annual period has no submitted or approved value after 7 days, to the project's contacts and people who entered its data, at most weekly per project); requisitions waiting more than 2 days (Finance, then the executive director, every 2 days); submissions and values waiting more than 2 days (one weekly note per reviewer). Each reminder has a key, so nobody gets the same one twice. The three numbers (3, 7, 2) are at the top of the function.
- `run_reminders_now()`: IT can run the reminders by hand from the Notifications page.
- supabase/schema_v29b_schedules.sql (new): pg_cron jobs, reminders every morning at 08:00 Nairobi and an email run every 5 minutes. Needs pg_cron and pg_net switched on and two placeholders replaced.
- supabase/functions/send-notification-emails/index.ts (new): emails each person their unread notifications as one message (through Resend), skipping people who switched emails off. Protected by a shared secret. Deploy with `--no-verify-jwt`.
- src/components/NotificationCenter.jsx (new), src/App.jsx: "Notifications" under Home with an unread count, a pop-up alert in the corner when something arrives while the portal is open, and the unread count in the browser tab title. Updates arrive instantly through Supabase Realtime and, as a fallback, every minute.
- src/pages/Notifications.jsx (new): the list (All / Unread), Open, Mark read, Mark all as read, the email on/off tick box, and "Run reminders now" for IT.
- src/styles.css: styling for the above.

Limits for now: leave requests waiting for approval are not announced (leave is visible only to people who share a project with the requester, so it needs its own rule); there are no reminders for report dates that are not set on the project, or for people to clock in. Notifications are not sent by SMS or WhatsApp. Existing waiting items from before v29 only get a reminder, not a first notification. Not run in a browser or against a database yet.

## Evidence required, and repeating groups that feed indicators (schema_v28.sql, run once after v27)
- supabase/schema_v28.sql (new): `indicators.evidence_required`, and the two form-to-indicator triggers now accept a repeating group as the value source (its number of entries).
- src/components/IndicatorSetup.jsx: "Evidence required" tick box on each indicator. When on, a value cannot be submitted without at least one file, and the Approve button (Indicators and Approvals) stays off until a file is attached. Approvals shows "Required, none attached".
- src/pages/Forms.jsx, src/pages/Approvals.jsx: in "Value comes from question" a form can pick a repeating group ("Number of entries in: ..."); approving adds the number of entries to the indicator, and the approval note shows that number.

Limits: evidence rules apply to values entered on the Indicators page. A value created automatically from an approved form submission has no file of its own; to prove those, add a Photo or File question to the form. Not run in a browser or against a database yet.

## Richer forms, piece 2: files, repeating groups, offline, evidence (schema_v27.sql, run once after v26)
- supabase/schema_v27.sql (new): private "evidence" storage bucket (10 MB per file), an `evidence_files` table (which project, form, submission or indicator value each file belongs to), access rules (the uploader, reviewers and people who can see the project), and audit-log entries for uploads. Files open only through links that expire after 5 minutes.
- src/components/Evidence.jsx (new): file picker (Take photo, Choose photo, Attach file; photos are shrunk to about 1600 px before upload), file links, and the upload and clean-up helpers. Nothing is uploaded until the person saves, and files uploaded for a save that then fails are removed again.
- src/pages/Forms.jsx: three more question types, "Photo", "File upload" (most files per question is a rule) and "Repeating group" (a small set of questions answered once per entry, for example per participant, with fewest and most entries). The Excel import accepts Photo and File upload; repeating groups are built in the builder.
- src/lib/offline.js (new), public/sw.js (new), src/main.jsx, src/App.jsx: offline capture. The list of forms is saved on the phone each time it loads. A submission that cannot be sent (photos included) is kept on the phone and sent automatically when signal returns, when the portal is opened, and every minute while it is open. Forms > "saved on this device" lists what is waiting, with Send now and Discard. Submissions keep the time they were captured. The service worker lets the built app open without signal; it only runs in the built app (npm run build and npm run preview, or your hosting), not under npm run dev.
- src/pages/Data.jsx, src/pages/Approvals.jsx: show file links and repeating-group entries; editing a submission can add and remove files; deleting a submission deletes its files.
- src/pages/Indicators.jsx: "Evidence (optional)" on every indicator value (up to 5 files), an Evidence column in the table, and evidence shown next to each value waiting in Approvals (or "None attached"). Deleting a value deletes its files.
- src/styles.css: styling for files, repeating groups and the saved-on-device box.

Limits for now: offline capture covers form submissions only, not indicator values. Staff must have signed in once while online and keep that browser tab open (sign-in is per tab, so closing the tab signs out and a saved submission then waits until the same person signs in again). A repeating group cannot contain photos, files, GPS or another group, and cannot feed an indicator value. Evidence is optional; nothing forces it. Not run in a browser or against a database yet.

## Richer forms, piece 1 (no SQL changes)
- src/pages/Forms.jsx: two new question types, "Multiple choice" (tick several) and "GPS location" (Capture location button). Each question has a "Rules" section in the builder: number minimum and maximum, longest text answer, a required format (pattern) with a hint, help text, and skip logic ("show this question only if <earlier question> is / is not / includes / has any answer"). Hidden questions are not asked, not required, and not saved. The Excel import accepts "Multiple choice" and "GPS location" as types.
- src/pages/Data.jsx, src/pages/Approvals.jsx: show, search, export and edit the new answer types and respect skip logic. The edit dialog now uses the same inputs and checks as the fill-in form.
- src/styles.css: styling for the Rules section, tick lists and the GPS button.

Not done yet: photo and file upload, repeating groups, offline capture (next pieces). Not run in a browser yet.

## Disaggregated values and audit log (schema_v26.sql, run once after v25)
- supabase/schema_v26.sql: `indicators.disagg_config` (which breakdowns an indicator uses and their groups) and `indicator_values.breakdown` (numbers per group). A trigger refuses a value whose breakdown for any dimension does not add up to the value. New `audit_log` table filled by triggers on projects, framework_nodes, indicators, indicator_values, forms, form_submissions and requisitions (who, when, what changed; deletes keep the old row). Only IT, the executive director and M&E managers can read it; nobody can edit or delete entries from the app.
- src/lib/disaggregation.js (new), src/components/BreakdownConfig.jsx (new): Manage indicators > "Breakdown groups" with Sex, Age group, Disability and Location presets, plus your own. Location has no default groups; list each project's sub-counties, wards or sites.
- src/components/BreakdownEditor.jsx (new), src/pages/Indicators.jsx: entering a value shows a box per group; the first list filled sets the value and every list must add up to it. Each value row has a Breakdown drop-down.
- src/components/BreakdownSummary.jsx (new): Indicators > "Results by group" rolls approved values up by group with shares, following the indicator's "counts as" rule (running total adds all, latest uses the latest value that has a breakdown, average is not rolled up).
- src/pages/AuditLog.jsx (new), src/roles.js, src/App.jsx: "Audit log" under Administration, with filters by record type and action, search, and Load more.

Limits for now: breakdowns are one list per dimension (for example sex, and separately age), not a sex-by-age grid. Values created from form submissions have no breakdown yet. Dashboards and PowerPoint exports still show totals only. Changes made before v26 was run are not in the audit log. Not run in a browser or against a database yet.

- src/pages/Forms.jsx: "Import from Excel" button on Forms > Build forms. Reads a workbook with a "Form" sheet and a "Questions" sheet (see templates/forms/, one workbook per indicator DM1 to DM8), opens it in the builder for review, then Save form.
- src/pages/Approvals.jsx: each form submission shows every question and answer, plus the indicator value that approving will add, before Approve or Reject.
- src/pages/Portfolio.jsx, src/pages/Projects.jsx, src/lib/dashboardData.js: project indicator achievement now counts every indicator in the project; one with no target or no approved data counts as 0%. A project with no approved data at all still shows "No data".

No SQL changes. These edits have not been run in a browser yet.

## Project creation and assignment
- supabase/schema_v20.sql (run once after v19): adds profiles.can_create_projects, projects.assistant_id and projects.created_by, new project policies, and a trigger that gives the manager, assistant and creator access to the project.
- src/roles.js, src/App.jsx: the executive director, IT, and anyone given the power can create projects; only IT and the executive director can delete them.
- src/pages/Projects.jsx: "Assigned to (project manager)" and "Assistant" on the project form and details.
- src/pages/Admin.jsx: "Can create projects" switch in Staff and roles.

## Navigation
- src/App.jsx: every page has an address (#/projects, #/forms, ...), so the browser's Back and Forward buttons move between pages. Signing in replaces the login entry instead of stacking on it, and signing out clears the address and returns to the login page. Clicking the sidebar button of the page you are already on reloads that page.
- src/styles.css: sidebar buttons fill the whole row, are at least 44px tall, and have clearer hover, pressed and keyboard-focus states.

## Sign-in per tab
- src/supabaseClient.js: the session is stored per browser tab (sessionStorage) instead of being shared across tabs. A link opened in a new tab asks for login, closing the tab signs the person out, and a refresh keeps them signed in. Sessions saved in localStorage by earlier versions are removed on load.

## Login form
- src/App.jsx: the sign-in form tells the browser not to save or autofill the password (autocomplete off on the form and email, new-password on the password field), and the typed password is cleared from memory after each attempt. Browsers and password managers may still ignore this; see the note in the reply.

## Data table: edit and restyle
- supabase/schema_v21.sql (run once after v20): staff can edit their own submission while it is still "submitted"; approvers can edit any. Editing the answers of an approved submission refreshes the indicator value it created.
- src/pages/Data.jsx: Edit button on each row opens a dialog with the form's questions (text, long text, number, date, choice). Added a search box, clickable status counts, an empty state, and a "Clear" filters button.
- src/styles.css: new Data table styling (summary tiles, toolbar, sticky green header, zebra rows, hover, edit dialog).

## Sign-in lands on home
- src/App.jsx: the default page (first sign-in, after sign-out, or when a page isn't allowed) is now Dashboards instead of Attendance, and Dashboards sits at the top of the sidebar under "Home". Links like #/data still open that page.

## Attendance: registered phones and reset
- supabase/schema_v22.sql (run once after v21): attendance_devices table; register_phone() and remove_phone(); require_registered_device setting (off by default); clock_action() now takes the phone id and refuses unregistered phones when the setting is on; reset_attendance() deletes all attendance records (executive director and IT admin only, must type RESET).
- src/lib/device.js: the random id each phone's browser keeps.
- src/pages/attendance/MyPhones.jsx (new): My attendance now has "My phones" to register up to two phones and remove them.
- src/pages/attendance/PhonesTab.jsx (new) + Attendance.jsx: managers get a "Phones" tab listing every registered phone, with Remove for lost phones.
- src/pages/attendance/SettingsTab.jsx: "Only allow clocking in from a registered phone" switch.
- src/pages/attendance/ResetAttendance.jsx (new): "Reset attendance" box at the bottom of Settings.

## Requisitions (travel and expenses in one request)
- supabase/schema_v23.sql (run once after v22): requisitions and requisition_lines tables with row rules; save_requisition() saves a requisition and its lines in one step; approving a requisition that has a trip also records an approved travel request, so the Calendar and project costs keep working.
- src/pages/Requisitions.jsx (new) and a "Requisitions" link under My work: one form with project, purpose, optional trip, and cost lines (transport, accommodation, per diem, meals, supplies, other) with an automatic total. Staff can edit or withdraw while pending. Project managers, M&E managers, the executive director and finance can approve or reject (never their own).
- src/roles.js: new approveRequisitions rule, listed on the Admin page. The Travel and Expenses pages are unchanged and still hold existing records.

## Expenses page retired; automatic sign-out
- The Expenses page is removed from the menu and the code (src/pages/Expenses.jsx deleted). Requisitions replace it. Existing expense claims stay in the database and still count in dashboards, project costs and exports.
- supabase/schema_v24.sql (run once after v23): an approved requisition without a trip now records each line as an approved expense claim, so spending stays counted. With a trip, the approved travel request carries the full total as before.
- src/components/IdleLogout.jsx (new) and src/config.js: the portal signs people out after IDLE_LOGOUT_MINUTES (15) without activity, with a "Stay signed in" warning for the last IDLE_WARNING_SECONDS (60). Activity in any open tab keeps the person signed in; the login page says when it was an inactivity sign-out.

## Requisitions: Finance first, then the executive director
- supabase/schema_v25.sql (run once after v24): new statuses `pending` (awaiting finance), `finance_approved` (awaiting executive director), `approved`, `rejected`. New columns for the finance note, the final note and who rejected. All decisions go through decide_requisition(), which enforces the order: only Finance can clear a pending requisition, only the executive director can approve a cleared one, either can reject at their own step (a reason is required), and nobody decides their own. The old direct-update approval policy is removed, so project managers and M&E managers no longer approve requisitions. Approving still creates the travel request or expense claims from v23/v24.
- src/pages/Finance.jsx (new) and a "Finance" group in the menu (finance and executive director only): tiles, tabs for Awaiting finance, Awaiting executive director and Decided, each requisition expands to show its lines, with "Clear and send to executive director" / "Approve" and "Reject".
- src/pages/Requisitions.jsx: approve/reject buttons removed; staff see a progress tracker (Submitted, Finance, Executive director), the finance and final notes, and the reason if rejected. Staff can still edit or withdraw only while it is awaiting finance.
- src/roles.js: reviewRequisitions (finance), approveRequisitions (executive director), viewFinance. src/lib/requisitionStatus.jsx (new): shared status wording and tracker.

Not run in a browser or against a database yet.

## Travel moved into Requisitions
- The Travel page is removed from the menu and the code (src/pages/Travel.jsx deleted). To request a trip, staff fill in the destination and dates on a requisition; it then follows the same Finance, then executive director approval. Old #/travel links open Requisitions.
- No SQL changes. Existing travel requests stay in the database and still appear on the Calendar and count in dashboards, project costs and exports. An approved requisition with a trip still creates the approved travel request, so a trip appears on the Calendar once it is fully approved (not while it is waiting).
- src/roles.js: wording updated (approveRequests now covers leave only).

## Review loop for data quality (return for correction, range checks, duplicates, period locks)
- supabase/schema_v31.sql (run once after v30): new status `returned` on indicator values and form submissions; review_note / response_note columns; review_events history (who, when, what they said); a comment is required to return or reject (enforced in the database); **Reject is now final** for the person who entered the data (they can delete it and enter a new one), Return is the way to ask for a fix. Indicators get optional min_value / max_value (an indicator in % is held to 0-100) and an out-of-range value cannot be saved or approved. duplicate_values() and duplicate_submissions() flag possible duplicates. reporting_periods plus lock_period() / unlock_period(): a locked period refuses any add, change, approval or delete of values and submissions in it. Notifications now cover "returned" with the comment.
- src/pages/Approvals.jsx: tabs Waiting for review, Reporting periods, Portfolio. Each item shows flags (outside range, unusually high or low, above target, possible duplicate, evidence missing, locked period) with Approve, Return for correction and Reject and one comment box. Items with a warning ask for confirmation; items with an error cannot be approved.
- src/components/PeriodLocks.jsx: sign off and lock a period (M&E manager, executive director; refused while anything in it is waiting or returned) and unlock it with a reason (executive director, IT).
- src/pages/Indicators.jsx and Data.jsx: returned items show the reviewer's comment and history; the person corrects and sends again with a note on what changed; entry-time range, unusual-value and duplicate checks; locked periods hide Edit and Delete.
- src/components/IndicatorSetup.jsx: "Lowest / Highest value allowed" fields. src/roles.js: lockPeriods, unlockPeriods.

## Donor progress report
- supabase/schema_v32.sql (run once after v31): indicator_period_targets and donor_report_drafts.
- src/components/PeriodTargets.jsx and a "Period targets" tab under Frameworks: the target for each indicator in each reporting period (life-of-project target stays on the indicator).
- src/lib/donorReport.js and Reports > "Donor progress report": pick project and period; built from approved data only. Each indicator against its period target and the life-of-project target, milestones and activities of the period, data quality and lock status, risks, finance (for people who see costs) and narrative boxes (summary, analysis, an explanation box for each indicator below 75% or above 125% of its period target, challenges, lessons, changes, next plans, story). Save draft / Mark as final keeps the boxes; figures are rebuilt each time. Word and Excel download.

Built with `npm run build` only. SQL checked for syntax, not run against a database. Not tested in a browser.
