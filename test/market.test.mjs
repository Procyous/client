import test from "node:test";
import assert from "node:assert/strict";
import { asset, assetKey, pairKey, XLM, USDC, NETWORKS, fetchMarket } from "../app/market.mjs";

const native = { asset_type: "native" };
const usdc = { asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: USDC.issuer };
const book = { base: native, counter: usdc,
  bids: [{ price_r: { n: 1, d: 4 }, price: "0.2500000", amount: "1.0000000" }],
  asks: [{ price_r: { n: 1, d: 2 }, price: "0.5000000", amount: "3.5000000" }] };
const time = "2026-01-01T00:00:00Z";
const direct = { ledger_close_time: time, base_asset_type: "native", base_amount: "4.0000000",
  counter_asset_type: "credit_alphanum4", counter_asset_code: "USDC", counter_asset_issuer: USDC.issuer,
  counter_amount: "1.0000000", price: { n: "10", d: "40" }, base_is_seller: true };
const reverse = { ledger_close_time: time, counter_asset_type: "native", counter_amount: "4.0000000",
  base_asset_type: "credit_alphanum4", base_asset_code: "USDC", base_asset_issuer: USDC.issuer,
  base_amount: "1.0000000", price: { n: "40", d: "10" }, base_is_seller: false };
function fixture({ depth = book, records = [direct, reverse], urls = [] } = {}) {
  return async value => {
    const url = new URL(value);
    urls.push(url);
    return { ok: true, json: async () => url.pathname === "/order_book" ? depth : { _embedded: { records } } };
  };
}
test("native and credit identity are distinct; rejects corrupted issuer", () => {
  assert.equal(assetKey(XLM), "native");
  assert.equal(pairKey(XLM, USDC), `native/USDC:${USDC.issuer}`);
  assert.notEqual(assetKey(asset("XLM", USDC.issuer)), assetKey(XLM));
  assert.throws(() => asset("USDC", USDC.issuer.slice(0, -1) + "A"), /issuer/);
  assert.throws(() => asset("fake coin", USDC.issuer));
});
test("normalizes bids, asks, and inverted trade pairs in base units", async () => {
  const urls = [];
  const data = await fetchMarket("mainnet", XLM, USDC, { fetchImpl: fixture({ urls }) });
  assert.deepEqual(data.bids, [{ price: "0.25", amount: "4" }]);
  assert.deepEqual(data.asks, [{ price: "0.5", amount: "3.5" }]);
  assert.deepEqual(data.trades, Array(2).fill({ time, price: "0.25", amount: "4", side: "unknown" }));
  assert.ok(Date.parse(data.updatedAt));
  assert.equal(urls[0].origin, NETWORKS.mainnet.horizon);
  assert.equal(urls[1].searchParams.get("base_asset_type"), "native");
  assert.equal(urls[1].searchParams.get("counter_asset_issuer"), USDC.issuer);
  assert.equal(urls[0].searchParams.get("buying_asset_code"), "USDC");
});
test("rejects malformed amounts, wrong pairs, and rate-limiting rather than faking an empty tape", async () => {
  await assert.rejects(fetchMarket("mainnet", XLM, USDC, { fetchImpl: fixture({
    depth: { ...book, asks: [{ ...book.asks[0], amount: "1e-9" }] }
  }) }), /amount/);
  await assert.rejects(fetchMarket("mainnet", XLM, USDC, { fetchImpl: fixture({
    depth: { ...book, base: usdc }
  }) }), /different order book/);
  await assert.rejects(fetchMarket("testnet", XLM, USDC, { fetchImpl: async () => ({ ok: false, status: 429 }) }), /rate limiting/);
  await assert.rejects(fetchMarket("__proto__", XLM, USDC, { fetchImpl: fixture() }), /Unknown/);
});
test("pre-abort avoids requests and post-abort cannot publish data", async () => {
  const controller = new AbortController();
  const urls = [];
  controller.abort();
  await assert.rejects(fetchMarket("mainnet", XLM, USDC, { signal: controller.signal, fetchImpl: fixture({ urls }) }), { name: "AbortError" });
  assert.equal(urls.length, 0);
  const late = new AbortController();
  await assert.rejects(fetchMarket("mainnet", XLM, USDC, { signal: late.signal, fetchImpl: async url => {
    late.abort();
    return fixture()(url);
  } }), { name: "AbortError" });
});
