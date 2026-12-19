import assert from "node:assert/strict";
import {test} from "node:test";
import {createPaperAccount} from "../app/paper-account.mjs";

const base = {code: "XLM", issuer: null};
const quote = {code: "USDC", issuer: "G" + "B".repeat(55)};
const seeds = [{asset: base, balance: "10"}, {asset: quote, balance: "10"}];
const ticket = (side = "buy", amount = "3", price = "2") => ({base, quote, side, amount, price});
const book = (id, ask = "1.5", amount = "1") => ({id, base, quote,
  asks: [{price: ask, amount}], bids: [{price: "3", amount}]});
const wallet = (account, asset) => account.snapshot().balances.find(x =>
  x.asset.code === asset.code && x.asset.issuer === asset.issuer);

test("requires explicit funding, unique seeds, and the exact issuer", () => {
  assert.throws(() => createPaperAccount().place(ticket()), /Insufficient/);
  assert.throws(() => createPaperAccount([seeds[0], seeds[0]]), /Duplicate/);
  assert.throws(() => createPaperAccount([{asset: base, balance: "1\n"}]), /Balance/);
  const account = createPaperAccount(seeds);
  assert.throws(() => account.place({...ticket(), quote: {...quote, issuer: "G" + "C".repeat(55)}}), /Insufficient/);
  assert.deepEqual(account.snapshot().orders, []);
});

test("holds buy cost at limit, settles partial fill at actual price, releases savings and cancels", () => {
  const account = createPaperAccount(seeds);
  const order = account.place(ticket());
  assert.deepEqual(wallet(account, quote), {asset: quote, total: "10", held: "6", available: "4"});
  assert.throws(() => account.place(ticket()), /Insufficient/);
  const fills = account.match(book("buy-one"));
  assert.equal(fills[0].quoteTotal, "1.5");
  assert.deepEqual(wallet(account, quote), {asset: quote, total: "8.5", held: "4", available: "4.5"});
  assert.equal(wallet(account, base).total, "11");
  assert.equal(account.cancel(order.id), true);
  assert.equal(account.cancel(order.id), false);
  assert.equal(wallet(account, quote).available, "8.5");
});

test("settles sells only against their base holds and allows proceeds to be reused", () => {
  const account = createPaperAccount([{asset: base, balance: "3"}]);
  const sale = account.place(ticket("sell"));
  const [fill] = account.match(book("sell-one", "1.5", "3"));
  assert.equal(fill.orderId, sale.id);
  assert.deepEqual(wallet(account, base), {asset: base, total: "0", held: "0", available: "0"});
  assert.deepEqual(wallet(account, quote), {asset: quote, total: "9", held: "0", available: "9"});
  account.place(ticket());
  assert.equal(wallet(account, quote).available, "3");
});

test("amend is atomic, reuses old reserve, and moves behind equal-priced peers", () => {
  const account = createPaperAccount(seeds);
  const first = account.place(ticket("buy", "2"));
  const second = account.place(ticket("buy", "2"));
  const before = account.snapshot();
  assert.throws(() => account.amend(first.id, ticket("buy", "4")), /Insufficient/);
  assert.throws(() => account.amend(first.id, ticket("sell", "2")), /same side/);
  assert.deepEqual(account.snapshot(), before);
  const replacement = account.amend(first.id, ticket("buy", "3"));
  assert.notEqual(replacement.id, first.id);
  assert.equal(account.snapshot().orders[0].status, "canceled");
  assert.equal(account.match(book("one"))[0].orderId, second.id);
});

test("amend replaces remaining amount, and exact tiny quote credits are not rounded off", () => {
  const account = createPaperAccount([{asset: quote, balance: "0.00000000000003"}]);
  const first = account.place(ticket("buy", "0.0000002", "0.0000001"));
  account.match({...book("micro"), asks: [{price: "0.0000001", amount: "0.0000001"}]});
  const replacement = account.amend(first.id, ticket("buy", "0.0000002", "0.0000001"));
  assert.equal(replacement.remaining, "0.0000002");
  assert.equal(wallet(account, quote).held, "0.00000000000002");
  assert.equal(wallet(account, quote).available, "0");
  assert.equal(wallet(account, base).total, "0.0000001");
});

test("JSON restore replays orders and fills, ignores derived balances, and deduplicates events", () => {
  const account = createPaperAccount(seeds);
  const first = account.place(ticket());
  account.match(book("saved"));
  account.amend(first.id, ticket("buy", "1"));
  const expected = account.snapshot();
  const saved = JSON.parse(JSON.stringify(expected));
  saved.balances = [];
  const restored = createPaperAccount(undefined, saved);
  assert.deepEqual(restored.snapshot(), expected);
  assert.deepEqual(restored.match(book("saved")), []);
  assert.deepEqual(restored.snapshot(), expected);
  saved.seeds = [];
  assert.throws(() => createPaperAccount(undefined, saved), /Insufficient/);
});
