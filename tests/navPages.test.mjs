// Every page in the sidebar must be a valid page address (TABS in App.jsx), or clicking it changes the address but the page never opens.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "src", "App.jsx"), "utf8");
const tabs = [...src.match(/const TABS = \[([^\]]*)\]/)[1].matchAll(/"([a-z]+)"/g)].map((m) => m[1]);
const nav = src.slice(src.indexOf("const groups = ["), src.indexOf("const allowed ="));
const ids = [...nav.matchAll(/\["([a-z]+)", "[^"]+"\]/g)].map((m) => m[1]);

test("the sidebar lists pages", () => assert.ok(ids.length > 15, `found ${ids.length}`));
test("every sidebar page has an address", () => {
  const missing = [...new Set(ids)].filter((id) => !tabs.includes(id));
  assert.deepEqual(missing, [], `Add these to TABS in App.jsx: ${missing.join(", ")}`);
});
test("every address has a page that is rendered", () => {
  for (const id of tabs) assert.ok(src.includes(`current === "${id}"`), `no page renders for #/${id}`);
});
