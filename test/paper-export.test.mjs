import test from "node:test";
import assert from "node:assert/strict";
import { paperReport } from "../app/paper-export.mjs";
import { createPaperAccount } from "../app/paper-account.mjs";
import { XLM, USDC } from "../app/market.mjs";

test("exports exact decimals and explicitly omits any unrelated snapshot fields", () => {
  const ledger = createPaperAccount([{asset: XLM, balance: "1000"}, {asset: USDC, balance: "1000"}]);
  ledger.place({ side: "buy", base: XLM, quote: USDC, amount: "2.1234567", price: "0.1234567" });
  const snapshot = ledger.snapshot();
  snapshot.orders[0].hidden = "should-not-export";
  snapshot.balances[0].asset.hidden = "should-not-export";
  const result = paperReport(snapshot, new Date("2026-12-19T11:15:02.000Z"));
  const report = JSON.parse(result.content);
  assert.equal(report.format, "procyous-paper-session");
  assert.equal(report.orders[0].amount, "2.1234567");
  assert.equal(report.orders[0].quote.issuer, USDC.issuer);
  assert.ok(!result.content.includes("should-not-export"));
  assert.ok(!Object.hasOwn(report, "events"));
  assert.equal(snapshot.orders[0].hidden, "should-not-export");
  assert.match(result.filename, /2026-12-19T11-15-02-000Z\.json$/);
});
