import assert from "node:assert/strict";
import {test} from "node:test";
import {createPaperLedger, validateTicket} from "../app/ticket.mjs";

const issuer = "G" + "A".repeat(55);
const base = {code: "XLM", issuer: null};
const quote = {code: "USD", issuer};
const market = {base, quote};
const order = (overrides = {}) => ({...market, side: "buy", amount: "10", price: "2", ...overrides});
const level = (price, amount) => ({price, amount});
const book = (id, bids = [], asks = [], marketOverride = market) => ({id, ...marketOverride, bids, asks});

test("validates exact decimal strings and computes exact quote total", () => {
  const checked = validateTicket(order({amount: "0.0000001", price: "0.0000001"}));
  assert.equal(checked.quoteTotal, "0.00000000000001");
  assert.equal(validateTicket(order({amount: "922337203685.4775807"})).amount, "922337203685.4775807");
  assert.equal(validateTicket(order({amount: "5.1000000", price: "2.00"})).quoteTotal, "10.2");
});

test("rejects zero, invalid decimals, overflow, bad side, and invalid or identical assets", () => {
  for (const amount of [0, 0.1, "0.0000000", "1e-7", "-1", "+1", ".1", "01", "1\n", " 1", "1.23456789", "922337203685.4775808"]) {
    assert.throws(() => validateTicket(order({amount})), /Amount/);
  }
  assert.throws(() => validateTicket(order({price: "0"})), /Price/);
  assert.throws(() => validateTicket(order({side: "short"})), /Side/);
  assert.throws(() => validateTicket(order({quote: {...quote, issuer: "BAD"}})), /issuer/);
  assert.throws(() => validateTicket(order({quote: base})), /different assets/);
  assert.throws(() => validateTicket(order({quote: {...quote, code: "USD\n"}})), /asset code/);
});

test("buy crosses the best eligible ask; sell crosses the best eligible bid", () => {
  const ledger = createPaperLedger();
  const buy = ledger.place(order({amount: "8", price: "2.1"}));
  const sell = ledger.place(order({side: "sell", amount: "5", price: "2.5"}));
  const fills = ledger.match(book("1", [level("2.49", "80"), level("2.5", "7"), level("3", "3")],
    [level("2.2", "60"), level("2.1", "3"), level("1.7", "4")]));
  assert.deepEqual(fills.map(({orderId, price, amount}) => [orderId, price, amount]), [
    [buy.id, "1.7", "4"], [buy.id, "2.1", "3"], [sell.id, "3", "3"], [sell.id, "2.5", "2"],
  ]);
  assert.deepEqual(ledger.snapshot().orders.map(({status, remaining}) => [status, remaining]),
    [["partial", "1"], ["filled", "0"]]);
});

test("shares finite liquidity at price-time priority without event replay", () => {
  const ledger = createPaperLedger();
  const laterPriority = ledger.place(order({price: "2", amount: "4"}));
  const first = ledger.place(order({price: "3", amount: "3"}));
  const second = ledger.place(order({price: "3", amount: "3"}));
  const liquidity = book("snapshot-01", [], [level("1", "5")]);
  const fills = ledger.match(liquidity);
  assert.deepEqual(fills.map(f => [f.orderId, f.amount]), [[first.id, "3"], [second.id, "2"]]);
  assert.deepEqual(ledger.match(liquidity), []);
  assert.equal(ledger.snapshot().orders[0].id, laterPriority.id);
  assert.equal(ledger.snapshot().orders[0].status, "open");
  assert.equal(ledger.snapshot().orders[2].remaining, "1");
});

test("limits cancel and use each subsequent event only for the correct market", () => {
  const ledger = createPaperLedger();
  const a = ledger.place(order());
  const b = ledger.place(order({price: "5", side: "sell"}));
  ledger.match(book("x", [level("4", "50")], [level("3", "50")]));
  assert.equal(ledger.snapshot().fills.length, 0);
  const wrongIssuer = {base, quote: {...quote, issuer: "G" + "B".repeat(55)}};
  ledger.match(book("y", [level("8", "8")], [level("1", "8")], wrongIssuer));
  assert.equal(ledger.snapshot().fills.length, 0);
  assert.equal(ledger.cancel(a.id), true);
  assert.equal(ledger.cancel(a.id), false);
  assert.equal(ledger.cancel("missing"), false);
  const [fill] = ledger.match(book("z", [level("5", "10")], [level("1", "10")]));
  assert.equal(fill.orderId, b.id);
  assert.equal(ledger.cancel(b.id), false);
});

test("snapshot roundtrip ignores projections, preserves consumed events and isolates callers", () => {
  const ledger = createPaperLedger();
  const a = ledger.place(order());
  a.base.code = "AUD";
  const event = book("restored", [], [level("1", "2")]);
  ledger.match(event);
  const saved = JSON.parse(JSON.stringify(ledger.snapshot()));
  const restored = createPaperLedger(saved);
  saved.orders[0].remaining = "999";
  saved.fills.length = 0;
  assert.equal(restored.snapshot().orders[0].remaining, "8");
  assert.equal(restored.snapshot().fills.length, 1);
  assert.deepEqual(restored.match(event), []);
  assert.equal(restored.place(order()).id, "paper-2");
  assert.equal(restored.cancel(a.id), true);
  assert.deepEqual(createPaperLedger(restored.snapshot()).snapshot(), restored.snapshot());
});

test("invalid event is not partially applied or consumed", () => {
  const ledger = createPaperLedger();
  ledger.place(order());
  assert.throws(() => ledger.match(book("e", [], [level("1", "8"), level("garbage", "5")])), /price/);
  assert.equal(ledger.snapshot().fills.length, 0);
  assert.throws(() => ledger.match(book("e\n")), /event ID/);
  assert.equal(ledger.match(book("e", [], [level("1", "9")]))[0].amount, "9");
});
