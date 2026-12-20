import test from "node:test";
import assert from "node:assert/strict";
import { fetchCandles, CANDLE_INTERVALS } from "../app/candles.mjs";
import { XLM, USDC } from "../app/market.mjs";

const end = Date.parse("2026-01-01T00:00:00Z");
const now = end + 10_000;
const row = { open: "0.1000000", close: "0.1500000", high: "0.2000000", low: "0.0900000", base_volume: "42.0000000" };
const fixture = records => ({ ok: true, json: async () => ({ _embedded: { records } }) });

test("uses one bounded UTC window per interval, exact market, and GET only", async () => {
  for (const [interval, resolution] of Object.entries(CANDLE_INTERVALS)) {
    const out = await fetchCandles("mainnet", XLM, USDC, interval, { now, fetchImpl: async (value, options) => {
      const { origin, pathname, searchParams: p } = new URL(value);
      assert.equal(origin, "https://horizon.stellar.org");
      assert.equal(pathname, "/trade_aggregations");
      assert.equal(options.method, "GET");
      assert.equal(options.credentials, "omit");
      assert.equal(p.get("base_asset_type"), "native");
      assert.equal(p.get("counter_asset_issuer"), USDC.issuer);
      assert.equal(p.get("resolution"), String(resolution));
      assert.equal(p.get("limit"), "120");
      assert.equal(p.get("end_time"), String(end));
      assert.equal(p.get("start_time"), String(end - resolution * 120));
      assert.equal(p.has("offset"), false);
      return fixture([{ ...row, timestamp: end - resolution }, { ...row, timestamp: String(end - resolution * 3) }]);
    } });
    assert.deepEqual(out.candles.map(k => k.time), [end - resolution * 3, end - resolution].map(t => new Date(t).toISOString()));
    assert.equal(out.candles[0].volume, row.base_volume);
    assert.equal(out.candles[0].close, row.close);
  }
});
test("preserves a genuinely empty history and rejects malformed or duplicate buckets", async () => {
  assert.deepEqual((await fetchCandles("testnet", XLM, USDC, "1h", { now, fetchImpl: async () => fixture([]) })).candles, []);
  const good = { ...row, timestamp: end - 3600000 };
  for (const records of [[{ ...good, open: "1e-9" }], [{ ...good, open: "2" }], [good, good], [{ ...good, timestamp: end }]]) {
    await assert.rejects(fetchCandles("mainnet", XLM, USDC, "1h", { now, fetchImpl: async () => fixture(records) }), { code: "INVALID_RESPONSE" });
  }
});
test("rejects unsafe parameters, propagates abort, and surfaces rate-limit without fake candles", async () => {
  const args = ["mainnet", XLM, USDC, "1h"];
  await assert.rejects(fetchCandles(...args, { now, fetchImpl: async () => ({ status: 429, ok: false }) }), { code: "RATE_LIMITED" });
  const c = new AbortController();
  await assert.rejects(fetchCandles(...args, { now, signal: c.signal, fetchImpl: async () => { c.abort(); return fixture([]); } }), { name: "AbortError" });
  await assert.rejects(fetchCandles("mainnet", XLM, XLM, "1h"), { code: "INVALID_PAIR" });
  await assert.rejects(fetchCandles("mainnet", XLM, USDC, "constructor"), { code: "INVALID_INTERVAL" });
});
