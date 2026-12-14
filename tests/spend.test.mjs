// schema_v42.sql run for real in an in-memory Postgres: who may record spending, what a re-import does to it,
// and the stamp on a milestone's result. Row Level Security is exercised by switching to the `authenticated` role.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { extractFunction, setUser, refusal, ids } from "./sqlHarness.mjs";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "supabase");
let db, p1, p2, line1, line2;
const q = (sql, params) => db.query(sql, params);
const asRole = async (who, role) => { await db.exec("reset role"); await setUser(db, who, role); await db.exec("set role authenticated"); };
const spend = (project, line, amount, day = "2026-03-01") =>
  q("insert into budget_actuals (project_id, budget_line_id, section, spent_on, amount) values ($1, $2, 'staff_costs', $3, $4) returning id", [project, line, day, amount]);

before(async () => {
  db = new PGlite();
  await db.exec(`
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create function my_roles() returns text[] language sql stable as $$
      select case when nullif(current_setting('test.role', true), '') is null then '{}'::text[] else string_to_array(current_setting('test.role', true), ',') end $$;
    create function can_see_project(p uuid) returns boolean language sql stable as $$ select true $$;
    create role authenticated;
    create table profiles (id uuid primary key, full_name text);
    create table projects (id uuid primary key default gen_random_uuid());
    create table budget_lines (id uuid primary key default gen_random_uuid(), project_id uuid not null references projects(id) on delete cascade,
      section text not null, line text not null, amounts numeric[] not null default '{}');
    create table milestones (id uuid primary key default gen_random_uuid(), project_id uuid not null references projects(id) on delete cascade,
      period int not null default 1, slot text not null default 'required', milestone text not null default 'm');
    grant usage on schema auth to authenticated;
    grant select, insert, update, delete on all tables in schema public to authenticated;
  `);
  await db.exec(extractFunction("schema_v39.sql", "can_view_costs"));
  await db.exec(extractFunction("schema_v39.sql", "can_edit_frameworks"));
  await db.exec(readFileSync(join(dir, "schema_v42.sql"), "utf8"));
  await db.exec(`insert into profiles (id, full_name) values ('${ids.requester}', 'R'), ('${ids.finance}', 'F'), ('${ids.director}', 'D'), ('${ids.manager}', 'M'), ('${ids.it}', 'I')`);
});
const reset = async () => {
  await db.exec("reset role; delete from projects;");
  p1 = (await q("insert into projects default values returning id")).rows[0].id;
  p2 = (await q("insert into projects default values returning id")).rows[0].id;
  line1 = (await q("insert into budget_lines (project_id, section, line) values ($1, 'staff_costs', 'Salaries') returning id", [p1])).rows[0].id;
  line2 = (await q("insert into budget_lines (project_id, section, line) values ($1, 'indirect', 'Overheads') returning id", [p2])).rows[0].id;
};

test("finance, the executive director and a project manager can record spending", async () => {
  for (const [who, role] of [[ids.finance, "finance"], [ids.director, "executive_director"], [ids.manager, "project_manager"]]) {
    await reset(); await asRole(who, role);
    assert.equal(await refusal(db, "insert into budget_actuals (project_id, budget_line_id, section, spent_on, amount) values ($1, $2, 'staff_costs', '2026-03-01', 500)", [p1, line1]), null, role);
  }
});

test("IT, the M&E manager and everyone else cannot record spending", async () => {
  for (const [who, role] of [[ids.it, "it_admin"], [ids.manager, "me_manager"], [ids.requester, "project_officer"]]) {
    await reset(); await asRole(who, role);
    assert.match(await refusal(db, "insert into budget_actuals (project_id, budget_line_id, section, spent_on, amount) values ($1, $2, 'staff_costs', '2026-03-01', 500)", [p1, line1]) || "", /row-level security/i, role);
  }
});

test("a zero amount is refused; a negative correction is allowed", async () => {
  await reset(); await asRole(ids.finance, "finance");
  assert.match(await refusal(db, "insert into budget_actuals (project_id, budget_line_id, section, spent_on, amount) values ($1, $2, 'staff_costs', '2026-03-01', 0)", [p1, line1]) || "", /check constraint/i);
  assert.equal(await refusal(db, "insert into budget_actuals (project_id, budget_line_id, section, spent_on, amount) values ($1, $2, 'staff_costs', '2026-03-02', -250)", [p1, line1]), null);
});

test("a budget line from another project is refused; section and line name are copied from the line", async () => {
  await reset(); await asRole(ids.finance, "finance");
  assert.match(await refusal(db, "insert into budget_actuals (project_id, budget_line_id, section, spent_on, amount) values ($1, $2, 'staff_costs', '2026-03-01', 10)", [p1, line2]) || "", /different project/i);
  await q("insert into budget_actuals (project_id, budget_line_id, section, spent_on, amount) values ($1, $2, 'indirect', '2026-03-01', 10)", [p1, line1]); // wrong section sent
  const r = (await q("select section, line_label from budget_actuals")).rows[0];
  assert.deepEqual(r, { section: "staff_costs", line_label: "Salaries" });
});

test("replacing the budget lines (a workbook re-import) keeps the recorded spending", async () => {
  await reset(); await asRole(ids.finance, "finance");
  await spend(p1, line1, 1200);
  await db.exec("reset role");
  await q("delete from budget_lines where project_id = $1", [p1]);
  const r = (await q("select budget_line_id, section, line_label, amount from budget_actuals")).rows;
  assert.equal(r.length, 1);
  assert.deepEqual([r[0].budget_line_id, r[0].section, r[0].line_label, Number(r[0].amount)], [null, "staff_costs", "Salaries", 1200]);
});

test("spending is readable by people who can see costs, and by nobody else", async () => {
  await reset(); await asRole(ids.finance, "finance"); await spend(p1, line1, 100);
  for (const [who, role, n] of [[ids.finance, "finance", 1], [ids.manager, "me_manager", 1], [ids.it, "it_admin", 1], [ids.requester, "project_officer", 0], [ids.requester, "communications", 0]]) {
    await asRole(who, role);
    assert.equal((await q("select 1 from budget_actuals")).rows.length, n, role);
  }
});

test("finance can correct and delete an entry; IT cannot", async () => {
  await reset(); await asRole(ids.finance, "finance");
  const id = (await spend(p1, line1, 100)).rows[0].id;
  assert.equal(await refusal(db, "update budget_actuals set amount = 150 where id = $1", [id]), null);
  await asRole(ids.it, "it_admin");
  await q("delete from budget_actuals where id = $1", [id]);            // RLS hides the row from this role, so nothing is removed
  await asRole(ids.finance, "finance");
  assert.equal(Number((await q("select amount from budget_actuals where id = $1", [id])).rows[0].amount), 150);
  await q("delete from budget_actuals where id = $1", [id]);
  assert.equal((await q("select 1 from budget_actuals")).rows.length, 0);
});

test("marking a milestone records who and when; setting it back to pending clears both", async () => {
  await reset(); await db.exec("reset role"); await setUser(db, ids.manager, "project_manager");
  const m = (await q("insert into milestones (project_id) values ($1) returning id, status, status_by", [p1])).rows[0];
  assert.deepEqual([m.status, m.status_by], ["pending", null]);
  await q("update milestones set status = 'achieved', status_note = 'Report filed' where id = $1", [m.id]);
  let r = (await q("select status, status_by, status_at from milestones where id = $1", [m.id])).rows[0];
  assert.deepEqual([r.status, r.status_by], ["achieved", ids.manager]);
  assert.ok(r.status_at);
  await q("update milestones set status_note = 'edited note' where id = $1", [m.id]);   // a note edit alone must not re-stamp
  const same = (await q("select status_at from milestones where id = $1", [m.id])).rows[0];
  assert.equal(String(same.status_at), String(r.status_at));
  await q("update milestones set status = 'pending' where id = $1", [m.id]);
  r = (await q("select status_by, status_at from milestones where id = $1", [m.id])).rows[0];
  assert.deepEqual([r.status_by, r.status_at], [null, null]);
  assert.match(await refusal(db, "update milestones set status = 'done' where id = $1", [m.id]) || "", /check constraint/i);
});
