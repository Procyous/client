import test from "node:test";
import assert from "node:assert/strict";
import { readLayout, storeLayout } from "../app/workspace.mjs";

test("persists only a known preset in a dedicated key", () => {
  const values = new Map();
  const storage = { getItem: (key) => values.get(key), setItem: (key, value) => values.set(key, value) };
  assert.equal(readLayout(storage), "standard");
  assert.equal(storeLayout(storage, "wide"), true);
  assert.equal(readLayout(storage), "wide");
  assert.equal(storeLayout(storage, { network: "mainnet" }), false);
  assert.deepEqual([...values], [["procyous.workspace-layout.v1", "wide"]]);
});
test("defaults on unknown values and tolerates storage denial", () => {
  assert.equal(readLayout({ getItem: () => "invalid" }), "standard");
  assert.equal(readLayout(undefined), "standard");
  assert.equal(storeLayout({ setItem() { throw new Error("denied"); } }, "stacked"), false);
});
