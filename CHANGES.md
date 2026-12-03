# Changes in this version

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
