import test from "node:test";
import assert from "node:assert/strict";
import { sma } from "../app/studies.mjs";

const bar = (t, close) => ({ time: new Date(t * 60000).toISOString(), close });
test("simple averages roll forward over the exact consecutive window", () => {
  assert.deepEqual(sma([bar(1, "1"), bar(2, "2"), bar(3, "3"), bar(4, "4")], 60000, 3), [null, null, 2, 3]);
});
test("missing bars and invalid closes restart the calculation", () => {
  assert.deepEqual(sma([bar(1, "1"), bar(2, "3"), bar(4, "10"), bar(5, "4"), bar(6, "0"), bar(7, "9")], 60000, 2),
    [null, 2, null, 7, null, null]);
});
test("window must be a positive integer", () => {
  assert.throws(() => sma([], 60000, 0), RangeError);
  assert.throws(() => sma([], 0, 3), RangeError);
});
