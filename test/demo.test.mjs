import test from "node:test";
import assert from "node:assert/strict";
import { createDemoMarket } from "../app/demo.mjs";
import { createPaperLedger } from "../app/ticket.mjs";
import { XLM, USDC, asset } from "../app/market.mjs";

test("paper matching consumes a demo snapshot only once and uses valid stable IDs for any asset pair", () => {
  const market = createDemoMarket(1_000_000);
  const ledger = createPaperLedger();
  const base = XLM, quote = USDC;
  ledger.place({ side: "buy", amount: "250", price: "0.145", base, quote });
  const snapshot = market([base, quote], 1);
  assert.equal(market([base, quote], 1).id, snapshot.id);
  assert.equal(ledger.match({ ...snapshot, base, quote }).length, 3);
  assert.equal(ledger.snapshot().orders[0].status, "filled");
  assert.deepEqual(ledger.match({ ...snapshot, base, quote }), []);
  const longBase = asset("ABCDEFGHIJKL", USDC.issuer);
  const longQuote = asset("ZYXWVUTSRQPO", USDC.issuer);
  const longPair = market([longBase, longQuote], 1);
  assert.notEqual(longPair.id, snapshot.id);
  assert.match(longPair.id, /^[A-Za-z0-9_.:-]{1,128}$/);
});
