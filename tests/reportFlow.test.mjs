// The screen-side rules for the report sign-off boxes (src/lib/reportFlow.js): what is offered to whom, in what order.
import { test } from "node:test";
import assert from "node:assert/strict";
import { stepStates, anyChanged, nextBox, DEFAULT_RULES } from "../src/lib/reportFlow.js";

const KEY = "narrative|p";
const row = (step, signer, hash = "h1") => ({ [`${KEY}|${step}`]: { step, signer_id: signer, content_hash: hash } });
const states = (signs, me, roles, hash = "h1") => Object.fromEntries(stepStates({ rules: DEFAULT_RULES, signs, reportKey: KEY, hash, myId: me, myRoles: roles }).map((s) => [s.id, s.state]));

test("nothing signed: anyone may prepare, the other boxes wait", () => {
  assert.deepEqual(states({}, "a", ["project_officer"]), { prepared: "open", reviewed: "locked", approved: "locked" });
});
test("prepared: the reviewer is offered the next box, the approver is told to wait", () => {
  const signs = row("prepared", "a");
  assert.deepEqual(states(signs, "b", ["project_manager"]), { prepared: "signed", reviewed: "open", approved: "locked" });
  assert.deepEqual(states(signs, "c", ["executive_director"]), { prepared: "signed", reviewed: "role", approved: "locked" });
});
test("a person who already signed is not offered another box", () => {
  const signs = row("prepared", "a");
  assert.equal(states(signs, "a", ["project_manager"]).reviewed, "mine");
});
test("reviewed: the executive director may approve", () => {
  const signs = { ...row("prepared", "a"), ...row("reviewed", "b") };
  assert.deepEqual(states(signs, "c", ["executive_director"]), { prepared: "signed", reviewed: "signed", approved: "open" });
});
test("figures changed: every signature is out of date and only the preparer's box can be signed again", () => {
  const signs = { ...row("prepared", "a"), ...row("reviewed", "b") };
  assert.deepEqual(states(signs, "d", ["project_officer"], "h2"), { prepared: "changed", reviewed: "changed", approved: "locked" });
  const list = stepStates({ rules: DEFAULT_RULES, signs, reportKey: KEY, hash: "h2", myId: "d", myRoles: ["project_officer"] });
  assert.equal(anyChanged(list), true);
  assert.equal(list[0].canResign, true);
  assert.equal(list[1].canResign, false);
  assert.deepEqual(nextBox(list), { id: "prepared", label: "Prepared by", who: "any staff member", again: true });
});
test("a signature from before the fingerprint existed is never called out of date", () => {
  assert.equal(states(row("prepared", "a", null), "b", ["project_manager"], "h2").prepared, "signed");
});
test("fully signed: nothing is next", () => {
  const signs = { ...row("prepared", "a"), ...row("reviewed", "b"), ...row("approved", "c") };
  assert.equal(nextBox(stepStates({ rules: DEFAULT_RULES, signs, reportKey: KEY, hash: "h1", myId: "z", myRoles: [] })), null);
});
