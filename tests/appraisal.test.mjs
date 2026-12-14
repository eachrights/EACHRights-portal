// schema_v43.sql run for real in an in-memory Postgres: the appraisal flow, and above all who can see what and when.
import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { setUser, refusal } from "./sqlHarness.mjs";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "supabase");
const U = {
  ed: "00000000-0000-0000-0000-0000000000e1", sup: "00000000-0000-0000-0000-0000000000a1", staff: "00000000-0000-0000-0000-0000000000b1",
  other: "00000000-0000-0000-0000-0000000000b2", it: "00000000-0000-0000-0000-0000000000c1", nosup: "00000000-0000-0000-0000-0000000000d1",
};
const ROLE = { ed: "executive_director", sup: "project_manager", staff: "project_officer", other: "project_officer", it: "it_admin", nosup: "finance" };
let db, cycle, ap, reviews, objs, comps;
const q = (sql, params) => db.query(sql, params);
const as = async (who) => { await db.exec("reset role"); await setUser(db, U[who], ROLE[who]); await db.exec("set role authenticated"); };
const count = async (sql, params) => (await q(sql, params)).rows.length;
const rpc = async (who, sql, params) => { await as(who); return refusal(db, sql, params); };

before(async () => {
  db = new PGlite();
  await db.exec(`
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create function my_roles() returns text[] language sql stable as $$
      select case when nullif(current_setting('test.role', true), '') is null then '{}'::text[] else string_to_array(current_setting('test.role', true), ',') end $$;
    create role authenticated;
    create role anon;
    create table profiles (id uuid primary key, full_name text, email text, active boolean not null default true, supervisor_id uuid references profiles(id), roles text[]);
    create table notifications (id uuid primary key default gen_random_uuid(), user_id uuid not null, kind text not null, title text not null, body text, link text, related_table text, related_id uuid);
    grant usage on schema auth to authenticated;
    grant select on profiles to authenticated;
  `);
  await db.exec(readFileSync(join(dir, "schema_v43.sql"), "utf8"));
});

beforeEach(async () => {
  await db.exec("reset role; delete from appraisals; delete from appraisal_cycles; delete from profiles; delete from notifications; delete from appraisal_competencies where name <> 'Quality of work' and name <> 'Communication';");
  await db.exec(`insert into profiles (id, full_name, supervisor_id, roles) values
    ('${U.ed}', 'Exec Director', null, '{executive_director}'), ('${U.sup}', 'Sam Supervisor', '${U.ed}', '{project_manager}'),
    ('${U.staff}', 'Stella Staff', '${U.sup}', '{project_officer}'), ('${U.other}', 'Otto Other', '${U.ed}', '{project_officer}'),
    ('${U.it}', 'Ian IT', null, '{it_admin}'), ('${U.nosup}', 'Fiona Finance', null, '{finance}')`);
  await as("ed");
  cycle = (await q("insert into appraisal_cycles (name, year, start_date, end_date) values ('2026 appraisal', 2026, '2026-01-01', '2026-12-31') returning id")).rows[0].id;
  await q("select appraisal_start($1)", [cycle]);
  await db.exec("reset role");
  ap = (await q("select id from appraisals where staff_id = $1", [U.staff])).rows[0].id;
  reviews = Object.fromEntries((await q("select id, quarter from appraisal_reviews where appraisal_id = $1", [ap])).rows.map((r) => [r.quarter, r.id]));
  comps = (await q("select id from appraisal_competencies where active order by sort")).rows.map((r) => r.id);
});

const addObjectives = async (weights = [60, 40]) => {
  await as("staff");
  for (const [i, w] of weights.entries()) await q("insert into appraisal_objectives (appraisal_id, title, weight, sort) values ($1, $2, $3, $4)", [ap, `Objective ${i + 1}`, w, i]);
  objs = (await q("select id from appraisal_objectives where appraisal_id = $1 order by sort", [ap])).rows.map((r) => r.id);
};
const agreeObjectives = async () => { await addObjectives(); await rpc("staff", "select appraisal_submit_objectives($1)", [ap]); await rpc("sup", "select appraisal_decide_objectives($1, true)", [ap]); };
const score = async (who, review, side, value, comp = value) => {
  await as(who);
  for (const o of objs) await q("insert into appraisal_scores (review_id, side, objective_id, score) values ($1, $2, $3, $4)", [review, side, o, value]);
  for (const c of comps) await q("insert into appraisal_scores (review_id, side, competency_id, score) values ($1, $2, $3, $4)", [review, side, c, comp]);
};
const notes = (who, review, side, fields) => { const cols = Object.keys(fields); return as(who).then(() => q(`insert into appraisal_notes (review_id, side, ${cols.join(",")}) values ($1, $2, ${cols.map((_, i) => `$${i + 3}`).join(",")}) on conflict (review_id, side) do update set ${cols.map((c, i) => `${c} = $${i + 3}`).join(",")}`, [review, side, ...cols.map((c) => fields[c])]));
};
// A full quarter: staff scores and submits, supervisor scores and completes. Returns nothing.
const runQuarter = async (n, staffScore, supScore, compScore) => {
  await score("staff", reviews[n], "self", staffScore);
  await notes("staff", reviews[n], "self", { highlights: "Did things" });
  assert.equal(await rpc("staff", "select appraisal_submit_review($1)", [reviews[n]]), null);
  await score("sup", reviews[n], "supervisor", supScore, compScore);
  await notes("sup", reviews[n], "supervisor", { summary: "Good work" });
  assert.equal(await rpc("sup", "select appraisal_complete_review($1)", [reviews[n]]), null);
};

test("only the executive director starts appraisals, and only people with a supervisor get one", async () => {
  await db.exec("reset role; delete from appraisals;");
  assert.match(await rpc("sup", "select appraisal_start($1)", [cycle]) || "", /Only the executive director/);
  await as("ed");
  const r = (await q("select appraisal_start($1) as r", [cycle])).rows[0].r;
  assert.equal(r.created, 3);                                              // the executive director, IT and finance have no supervisor, so are skipped
  assert.deepEqual([...r.skipped].sort(), ["Exec Director", "Fiona Finance", "Ian IT"]);
  assert.equal(await count("select 1 from appraisal_reviews"), 15);        // 5 reviews each: four quarters and the annual
  assert.equal(Number((await q("select r as n from (select appraisal_start($1) as r) x", [cycle])).rows[0].n.created), 0);   // running it again adds nothing
});

test("people only see their own appraisal, their team's, or (executive director) everyone's; IT sees none", async () => {
  await as("staff"); assert.equal(await count("select 1 from appraisals"), 1);
  await as("other"); assert.equal(await count("select 1 from appraisals where staff_id = $1", [U.staff]), 0);
  await as("sup"); assert.equal(await count("select 1 from appraisals"), 2);        // their own and their one report
  await as("ed"); assert.equal(await count("select 1 from appraisals"), 3);
  await as("it"); assert.equal(await count("select 1 from appraisals"), 0);
  await as("it"); assert.equal(await count("select 1 from appraisal_reviews"), 0);
});

test("objectives: weights must add up to 100; the person edits only while drafting; the supervisor agrees or sends back", async () => {
  await addObjectives([60, 30]);
  assert.match(await rpc("staff", "select appraisal_submit_objectives($1)", [ap]) || "", /add up to 100 \(they add up to 90\)/);
  await as("staff"); await q("update appraisal_objectives set weight = 40 where id = $1", [objs[1]]);
  assert.equal(await rpc("staff", "select appraisal_submit_objectives($1)", [ap]), null);
  await as("staff");
  await q("update appraisal_objectives set title = 'Sneaky edit' where id = $1", [objs[0]]);        // locked once submitted: RLS hides the row from the update
  assert.equal((await q("select title from appraisal_objectives where id = $1", [objs[0]])).rows[0].title, "Objective 1");
  assert.match(await rpc("other", "select appraisal_decide_objectives($1, true)", [ap]) || "", /Only the supervisor/);
  assert.match(await rpc("sup", "select appraisal_decide_objectives($1, false)", [ap]) || "", /Say what needs to change/);
  assert.equal(await rpc("sup", "select appraisal_decide_objectives($1, false, 'Make 2 measurable')", [ap]), null);
  assert.equal((await q("select objectives_status, objectives_note from appraisals where id = $1", [ap])).rows[0].objectives_status, "draft");
  assert.equal(await rpc("staff", "select appraisal_submit_objectives($1)", [ap]), null);
  assert.equal(await rpc("sup", "select appraisal_decide_objectives($1, true)", [ap]), null);
  assert.equal((await q("select objectives_status from appraisals where id = $1", [ap])).rows[0].objectives_status, "agreed");
});

test("a quarterly review cannot be submitted before objectives are agreed, or before everything is scored", async () => {
  await addObjectives();
  assert.match(await rpc("staff", "select appraisal_submit_review($1)", [reviews[1]]) || "", /agree your objectives/);
  await rpc("staff", "select appraisal_submit_objectives($1)", [ap]); await rpc("sup", "select appraisal_decide_objectives($1, true)", [ap]);
  assert.match(await rpc("staff", "select appraisal_submit_review($1)", [reviews[1]]) || "", /Score every objective and competency first \(4 still to score\)/);
  await score("staff", reviews[1], "self", 4);
  assert.match(await rpc("staff", "select appraisal_submit_review($1)", [reviews[1]]) || "", /Write your achievements/);
  await notes("staff", reviews[1], "self", { highlights: "Delivered" });
  assert.match(await rpc("other", "select appraisal_submit_review($1)", [reviews[1]]) || "", /Only the person being appraised/);
  assert.equal(await rpc("staff", "select appraisal_submit_review($1)", [reviews[1]]), null);
});

test("each side stays private until its moment", async () => {
  await agreeObjectives();
  await score("staff", reviews[1], "self", 3); await notes("staff", reviews[1], "self", { highlights: "Secret draft" });
  await as("sup"); assert.equal(await count("select 1 from appraisal_notes"), 0);       // the supervisor cannot see a draft
  assert.equal(await count("select 1 from appraisal_scores"), 0);
  await as("ed"); assert.equal(await count("select 1 from appraisal_notes"), 0);
  await rpc("staff", "select appraisal_submit_review($1)", [reviews[1]]);
  await as("sup"); assert.equal(await count("select 1 from appraisal_notes where side = 'self'"), 1);
  assert.equal(await count("select 1 from appraisal_scores where side = 'self'"), 4);
  await as("staff"); await q("update appraisal_notes set highlights = 'Changed after submitting' where review_id = $1", [reviews[1]]);
  assert.equal((await q("select highlights from appraisal_notes where review_id = $1", [reviews[1]])).rows[0].highlights, "Secret draft");
  // the supervisor writes their side; the person cannot see it until it is completed
  await notes("sup", reviews[1], "supervisor", { summary: "Confidential" });
  await score("sup", reviews[1], "supervisor", 2);
  await as("staff"); assert.equal(await count("select 1 from appraisal_notes where side = 'supervisor'"), 0);
  assert.equal(await count("select 1 from appraisal_scores where side = 'supervisor'"), 0);
  assert.equal(await count("select appraisal_review_score($1) as s where appraisal_review_score($1) is not null", [reviews[1]]), 0);   // and cannot work the score out either
  await as("other"); assert.equal(await count("select 1 from appraisal_notes"), 0);
  await as("it"); assert.equal(await count("select 1 from appraisal_notes"), 0); assert.equal(await count("select 1 from appraisal_events"), 0);
  assert.equal(await rpc("sup", "select appraisal_complete_review($1)", [reviews[1]]), null);
  await as("staff"); assert.equal(await count("select 1 from appraisal_notes where side = 'supervisor'"), 1);
  assert.equal(await count("select 1 from appraisal_scores where side = 'supervisor'"), 4);
});

test("the supervisor can only write their side once the person has submitted, and cannot write the person's side", async () => {
  await agreeObjectives();
  await as("sup");
  assert.match(await refusal(db, "insert into appraisal_notes (review_id, side, summary) values ($1, 'supervisor', 'too early')", [reviews[1]]) || "", /row-level security/i);
  await score("staff", reviews[1], "self", 3); await notes("staff", reviews[1], "self", { highlights: "x" });
  await rpc("staff", "select appraisal_submit_review($1)", [reviews[1]]);
  await as("sup");
  assert.match(await refusal(db, "insert into appraisal_notes (review_id, side, summary) values ($1, 'self', 'forged')", [reviews[1]]) || "", /row-level security/i);
  await as("staff");
  assert.match(await refusal(db, "insert into appraisal_notes (review_id, side, summary) values ($1, 'supervisor', 'forged')", [reviews[1]]) || "", /row-level security/i);
});

test("completing needs every score and a comment; the quarter's score weights objectives and competencies", async () => {
  await agreeObjectives();
  await score("staff", reviews[1], "self", 4); await notes("staff", reviews[1], "self", { highlights: "x" });
  await rpc("staff", "select appraisal_submit_review($1)", [reviews[1]]);
  assert.match(await rpc("sup", "select appraisal_complete_review($1)", [reviews[1]]) || "", /overall comment/);
  await notes("sup", reviews[1], "supervisor", { summary: "ok" });
  assert.match(await rpc("sup", "select appraisal_complete_review($1)", [reviews[1]]) || "", /4 still to score/);
  await as("sup");
  await q("insert into appraisal_scores (review_id, side, objective_id, score) values ($1, 'supervisor', $2, 4), ($1, 'supervisor', $3, 5)", [reviews[1], objs[0], objs[1]]);   // weights 60 and 40 -> 4.4
  for (const c of comps) await q("insert into appraisal_scores (review_id, side, competency_id, score) values ($1, 'supervisor', $2, 3)", [reviews[1], c]);                    // competencies 3.0
  assert.equal(await rpc("sup", "select appraisal_complete_review($1)", [reviews[1]]), null);
  await as("staff");
  assert.equal(Number((await q("select appraisal_review_score($1) as s", [reviews[1]])).rows[0].s), 3.98);   // 4.4 x 70% + 3 x 30%
});

test("the supervisor can send a review back; the person edits again and resubmits", async () => {
  await agreeObjectives();
  await score("staff", reviews[1], "self", 4); await notes("staff", reviews[1], "self", { highlights: "x" });
  await rpc("staff", "select appraisal_submit_review($1)", [reviews[1]]);
  assert.match(await rpc("sup", "select appraisal_return_review($1, '')", [reviews[1]]) || "", /Say what needs to change/);
  assert.equal(await rpc("sup", "select appraisal_return_review($1, 'Add evidence')", [reviews[1]]), null);
  await as("staff");
  assert.equal((await q("select status, return_note from appraisal_reviews where id = $1", [reviews[1]])).rows[0].return_note, "Add evidence");
  assert.equal(await refusal(db, "update appraisal_notes set highlights = 'with evidence' where review_id = $1", [reviews[1]]), null);
  assert.equal(await rpc("staff", "select appraisal_submit_review($1)", [reviews[1]]), null);
});

test("annual: the score is the average of completed quarters, the executive director endorses (and may moderate), then the person acknowledges", async () => {
  await agreeObjectives();
  await runQuarter(1, 4, 4, 4);      // 4.00
  await runQuarter(2, 3, 2, 3);      // 2*.7 + 3*.3 = 2.30
  // staff acknowledges Q1
  assert.equal(await rpc("staff", "select appraisal_acknowledge($1, 'Thanks')", [reviews[1]]), null);
  await as("staff");
  assert.match(await refusal(db, "update appraisal_reviews set status = 'acknowledged' where id = $1", [reviews[3]]) || "", /permission denied/);   // states change only through the steps
  assert.equal((await q("select status from appraisal_reviews where id = $1", [reviews[3]])).rows[0].status, "open");
  // annual
  await notes("staff", reviews[5], "self", { summary: "My year" });
  assert.equal(await rpc("staff", "select appraisal_submit_review($1)", [reviews[5]]), null);
  await notes("sup", reviews[5], "supervisor", { summary: "A solid year" });
  assert.equal(await rpc("sup", "select appraisal_complete_review($1)", [reviews[5]]), null);
  await as("staff");
  assert.match(await rpc("staff", "select appraisal_acknowledge($1)", [reviews[5]]) || "", /endorse the annual appraisal first/);
  const a = (await q("select final_score, final_quarters, final_label from appraisals where id = $1", [ap])).rows[0];
  assert.deepEqual([Number(a.final_score), a.final_quarters, a.final_label], [3.15, 2, "Meets expectations"]);   // (4.00 + 2.30) / 2
  assert.match(await rpc("sup", "select appraisal_endorse($1)", [ap]) || "", /Only the executive director/);
  assert.match(await rpc("ed", "select appraisal_endorse($1, 'ok', 'Brilliant')", [ap]) || "", /not a rating/);
  assert.equal(await rpc("ed", "select appraisal_endorse($1, 'Agreed with a bump', 'Exceeds expectations')", [ap]), null);
  await as("staff");
  const e = (await q("select moderated_label, ed_comment from appraisals where id = $1", [ap])).rows[0];
  assert.deepEqual([e.moderated_label, e.ed_comment], ["Exceeds expectations", "Agreed with a bump"]);
  assert.equal(await rpc("staff", "select appraisal_acknowledge($1, 'Noted')", [reviews[5]]), null);
});

test("the executive director can reopen a completed review with a reason, and change the supervisor; others cannot", async () => {
  await agreeObjectives(); await runQuarter(1, 4, 4, 4);
  assert.match(await rpc("sup", "select appraisal_reopen($1, 'x')", [reviews[1]]) || "", /Only the executive director/);
  assert.match(await rpc("ed", "select appraisal_reopen($1, '')", [reviews[1]]) || "", /Give a reason/);
  assert.equal(await rpc("ed", "select appraisal_reopen($1, 'Score typo')", [reviews[1]]), null);
  await db.exec("reset role");
  assert.equal((await q("select status from appraisal_reviews where id = $1", [reviews[1]])).rows[0].status, "submitted");
  assert.match(await rpc("sup", "select appraisal_reassign($1, $2)", [ap, U.other]) || "", /Only the executive director/);
  assert.match(await rpc("ed", "select appraisal_reassign($1, $2)", [ap, U.staff]) || "", /Nobody can supervise their own/);
  assert.equal(await rpc("ed", "select appraisal_reassign($1, $2)", [ap, U.other]), null);
  await as("sup"); assert.equal(await count("select 1 from appraisals where staff_id = $1", [U.staff]), 0);   // the old supervisor loses access
  await as("other"); assert.equal(await count("select 1 from appraisals where staff_id = $1", [U.staff]), 1);
});

test("the history records each step, and people are told what is waiting for them", async () => {
  await agreeObjectives();
  await as("staff");
  const actions = (await q("select action from appraisal_events where appraisal_id = $1 order by at, id", [ap])).rows.map((r) => r.action);
  assert.deepEqual(actions, ["started", "objectives sent", "objectives agreed"]);
  await db.exec("reset role");
  const titles = (await q("select user_id, title from notifications")).rows;
  assert.ok(titles.some((n) => n.user_id === U.sup && /sent objectives/.test(n.title)));
  assert.ok(titles.some((n) => n.user_id === U.staff && /objectives are agreed/.test(n.title)));
});

test("cycles and competencies: anyone can read them, only the executive director changes them; a closed cycle locks everything", async () => {
  await as("staff");
  assert.ok((await count("select 1 from appraisal_cycles")) >= 1);
  assert.match(await refusal(db, "insert into appraisal_competencies (name) values ('Hack')") || "", /row-level security/i);
  await as("ed"); await q("update appraisal_cycles set status = 'closed' where id = $1", [cycle]);
  await as("staff");
  assert.match(await refusal(db, "insert into appraisal_objectives (appraisal_id, title, weight) values ($1, 'late', 10)", [ap]) || "", /row-level security/i);
  assert.match(await rpc("staff", "select appraisal_submit_objectives($1)", [ap]) || "", /closed/);
});
