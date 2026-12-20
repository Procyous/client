import test from "node:test";
import assert from "node:assert/strict";
import { createPriceAlerts } from "../app/price-alerts.mjs";

const trade = (second, price) => ({ price, time: new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString() });
const alert = (override = {}) => ({ network: "testnet", market: "native/USD:issuer", direction: "up", threshold: "0.1", ...override });

test("first observation is a baseline; a threshold alerts only on a newer crossing, once", () => {
  const rules = createPriceAlerts();
  const id = rules.add(alert());
  const observe = (t, price) => rules.observe("testnet", "native/USD:issuer", trade(t, price));
  assert.deepEqual(observe(1, "0.11"), []);
  assert.deepEqual(observe(2, "0.09"), []);
  assert.deepEqual(observe(2, "0.21"), []);
  assert.deepEqual(observe(1, "0.21"), []);
  assert.deepEqual(observe(3, "0.100"), [id]);
  assert.equal(rules.list("testnet")[0].hit, "0.100");
  assert.deepEqual(observe(4, "0.09"), []);
  assert.deepEqual(observe(5, "0.12"), []);
});

test("downward alerts use exact precision and don't leak between networks or issuers", () => {
  const rules = createPriceAlerts();
  const id = rules.add(alert({ direction: "down", threshold: "0.123456789123456789123456789",
    baseline: trade(1, "0.123456789123456789123456790") }));
  for (const [net, market] of [["mainnet", "native/USD:issuer"], ["testnet", "native/USD:elsewhere"]]) {
    assert.deepEqual(rules.observe(net, market, trade(2, "0.01")), []);
  }
  assert.deepEqual(rules.list("mainnet"), []);
  assert.deepEqual(rules.observe("testnet", "native/USD:issuer", trade(2, "0.123456789123456789123456789")), [id]);
});

test("alerts reject invalid thresholds, have a session cap, and can be removed", () => {
  const rules = createPriceAlerts();
  for (const threshold of ["-1", "0", "1e-7", "Infinity", "text"]) assert.throws(() => rules.add(alert({threshold})));
  assert.throws(() => rules.add(alert({ network: "demo" })));
  for (let i = 0; i < 12; i++) rules.add(alert());
  assert.throws(() => rules.add(alert()), /12/);
  assert.equal(rules.remove(1), true);
  assert.equal(createPriceAlerts().list("testnet").length, 0);
});
