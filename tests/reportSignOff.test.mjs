// schema_v45.sql run for real in an in-memory Postgres: the report sign-off order, who may sign each box, the figures check,
// the hand-over notifications and the "waiting for you" list. Only the surroundings (sign-in, storage, a few tables) are stubbed.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "supabase");
const u = (n) => `00000000-0000-0000-0000-00000000000${n}`;
const P = { prep: u(1), pm: u(2), mem: u(3), ed: u(4), off: u(5) };   // preparer (project officer), project manager, M&E manager, executive director, another officer
const KEY = "narrative|proj|||||";
let db;

const as = (id, roles) => db.exec(`select set_config('test.uid','${id}',false), set_config('test.role','${roles}',false)`);
const sign = (step, hash, extra = "") => db.query(
  `select record_sign_off('report', $1, $2, 'drawn', $3 || '/drawn/x.png', null, $4, 'Q3 narrative', '{"type":"narrative"}'::jsonb) as id${extra}`,
  [KEY, step, whoNow, hash]);
let whoNow = P.prep;
const act = async (id, roles) => { whoNow = id; await as(id, roles); };
const refusal = async (fn) => { try { await fn(); return null; } catch (e) { return e.message; } };
const notes = async (userId) => (await db.query("select kind, title from notifications where user_id = $1 order by created_at, title", [userId])).rows.map((r) => r.kind);
const waiting = async () => (await db.query("select next_step from reports_waiting_for_me() where report_key = $1", [KEY])).rows.map((r) => r.next_step);
const reset = async () => { await db.exec("delete from sign_offs; delete from notifications; delete from report_flows;"); };

before(async () => {
  db = new PGlite();
  const v44 = readFileSync(join(dir, "schema_v44.sql"), "utf8");
  await db.exec(`
    create role authenticated;
    create schema auth; create schema storage;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create function my_roles() returns text[] language sql stable as $$
      select case when nullif(current_setting('test.role', true), '') is null then '{}'::text[] else string_to_array(current_setting('test.role', true), ',') end $$;
    create function can_manage_stamps() returns boolean language sql stable as $$ select coalesce(my_roles() && array['executive_director','it_admin'], false) $$;
    create table storage.objects (bucket_id text, name text);
    create table profiles (id uuid primary key, full_name text, role text, roles text[] not null default '{}', active boolean not null default true);
    create table stamps (id uuid primary key default gen_random_uuid(), name text, path text, roles text[] not null default '{}', active boolean not null default true);
    create table user_signatures (user_id uuid primary key, path text);
    create table requisitions (id uuid primary key, finance_id uuid, approver_id uuid, status text, rejected_stage text);
    create table leave_requests (id uuid primary key, approver_id uuid, status text);
    create table travel_requests (id uuid primary key, approver_id uuid, status text);
    create table notifications (id uuid primary key default gen_random_uuid(), user_id uuid not null, kind text not null, title text not null, body text, link text,
      related_table text, related_id uuid, dedupe_key text, created_at timestamptz not null default clock_timestamp());
    create unique index on notifications (user_id, dedupe_key) where dedupe_key is not null;
  `);
  await db.exec(v44.match(/create table if not exists sign_offs \([\s\S]*?\n\);/)[0]);
  await db.exec(readFileSync(join(dir, "schema_v45.sql"), "utf8"));
  for (const [id, name, role] of [[P.prep, "Pat Preparer", "project_officer"], [P.pm, "Pia Manager", "project_manager"], [P.mem, "Mo ME", "me_manager"], [P.ed, "Ed Director", "executive_director"], [P.off, "Olu Officer", "project_officer"]]) {
    await db.query("insert into profiles (id, full_name, role, roles) values ($1,$2,$3,$4)", [id, name, role, `{${role}}`]);
    await db.query("insert into storage.objects values ('signatures', $1)", [`${id}/drawn/x.png`]);
  }
});

test("a report cannot be reviewed or approved before it is prepared", async () => {
  await reset();
  await act(P.pm, "project_manager");
  assert.match(await refusal(() => sign("reviewed", "h1")), /"Prepared by" box must be signed first/);
  await act(P.ed, "executive_director");
  assert.match(await refusal(() => sign("approved", "h1")), /"Reviewed by" box must be signed first/);
});

test("each box can only be signed by the roles chosen for it", async () => {
  await reset();
  await act(P.prep, "project_officer"); await sign("prepared", "h1");
  await act(P.off, "project_officer");
  assert.match(await refusal(() => sign("reviewed", "h1")), /may not sign the "Reviewed by" box/);
  await act(P.pm, "project_manager"); await sign("reviewed", "h1");
  assert.match(await refusal(() => sign("approved", "h1")), /may not sign the "Approved by" box/);
});

test("happy path: each signature hands the report to the next person", async () => {
  await reset();
  await act(P.prep, "project_officer"); await sign("prepared", "h1");
  assert.deepEqual(await notes(P.pm), ["report_waiting"]);
  assert.deepEqual(await notes(P.mem), ["report_waiting"]);
  assert.deepEqual(await notes(P.ed), []);
  assert.deepEqual(await notes(P.prep), []);
  await act(P.pm, "project_manager"); assert.deepEqual(await waiting(), ["reviewed"]);
  await act(P.ed, "executive_director"); assert.deepEqual(await waiting(), []);
  await act(P.pm, "project_manager"); await sign("reviewed", "h1");
  assert.deepEqual(await notes(P.ed), ["report_waiting"]);
  await act(P.ed, "executive_director"); assert.deepEqual(await waiting(), ["approved"]);
  await sign("approved", "h1");
  assert.deepEqual(await notes(P.prep), ["report_approved"]);
  assert.deepEqual(await notes(P.pm), ["report_waiting", "report_approved"]);
  assert.deepEqual(await waiting(), []);
});

test("one person cannot sign two boxes", async () => {
  await reset();
  await act(P.pm, "project_manager,project_officer"); await sign("prepared", "h1");
  assert.match(await refusal(() => sign("reviewed", "h1")), /already signed this report/);
});

test("figures changed: the later box refuses, the preparer is sent the report, and signing again clears the old signatures", async () => {
  await reset();
  await act(P.prep, "project_officer"); await sign("prepared", "h1");
  await act(P.pm, "project_manager"); await sign("reviewed", "h1");
  // the figures now give h2
  await act(P.ed, "executive_director");
  assert.match(await refusal(() => sign("approved", "h2")), /changed after the "Reviewed by" box was signed/);
  await db.query("select flag_report_changed($1, 'h2')", [KEY]);
  assert.deepEqual(await notes(P.prep), ["report_changed"]);
  await act(P.prep, "project_officer"); assert.deepEqual(await waiting(), ["prepared"]);
  await act(P.pm, "project_manager"); assert.deepEqual(await waiting(), []);   // not asked to review figures that are out of date
  await act(P.prep, "project_officer"); await sign("prepared", "h2");
  const left = (await db.query("select step, content_hash from sign_offs where entity_id = $1", [KEY])).rows;
  assert.deepEqual(left, [{ step: "prepared", content_hash: "h2" }]);
  assert.ok((await notes(P.pm)).includes("report_reset"));
  assert.equal((await db.query("select needs_resign from report_flows where report_key = $1", [KEY])).rows[0].needs_resign, false);
});

test("flagging a change does nothing when the figures match what was signed", async () => {
  await reset();
  await act(P.prep, "project_officer"); await sign("prepared", "h1");
  await db.query("select flag_report_changed($1, 'h1')", [KEY]);
  assert.equal((await db.query("select needs_resign from report_flows where report_key = $1", [KEY])).rows[0].needs_resign, false);
});

test("a signature can only be withdrawn from the last box back", async () => {
  await reset();
  await act(P.prep, "project_officer"); const a = (await sign("prepared", "h1")).rows[0].id;
  await act(P.pm, "project_manager"); const b = (await sign("reviewed", "h1")).rows[0].id;
  await act(P.prep, "project_officer");
  assert.match(await refusal(() => db.query("select withdraw_report_sign_off($1)", [a])), /later box has already been signed/);
  await act(P.pm, "project_manager"); await db.query("select withdraw_report_sign_off($1)", [b]);
  await act(P.prep, "project_officer"); await db.query("select withdraw_report_sign_off($1)", [a]);
  assert.equal((await db.query("select count(*)::int as n from sign_offs")).rows[0].n, 0);
});
