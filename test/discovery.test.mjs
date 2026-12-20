import test from "node:test";
import assert from "node:assert/strict";
import { discoverAssets } from "../app/discovery.mjs";
import { USDC } from "../app/market.mjs";

const response = (records) => ({
  ok: true,
  async json() { return { _links: { next: { href: "https://invalid.example/payload" } }, _embedded: { records } }; }
});
const row = { asset_code: "USDC", asset_type: "credit_alphanum4", asset_issuer: USDC.issuer,
  paging_token: `USDC_${USDC.issuer}_credit_alphanum4` };

test("asset discovery uses an exact code on the selected Horizon with GET only", async () => {
  const result = await discoverAssets("testnet", " USDC ", undefined, { fetchImpl: async (href, options) => {
    const u = new URL(href);
    assert.equal(u.origin, "https://horizon-testnet.stellar.org");
    assert.equal(u.pathname, "/assets");
    assert.equal(u.searchParams.get("asset_code"), "USDC");
    assert.equal(options.method, "GET");
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    return response([row]);
  } });
  assert.deepEqual(result, { assets: [USDC], nextCursor: null });
});

test("asset lookup rejects mismatches, malformed issuers, bad paging tokens, and duplicate rows", async () => {
  for (const records of [[{ ...row, asset_code: "USD" }], [{ ...row, asset_issuer: "bad" }],
    [{ ...row, paging_token: "https://elsewhere.test/" }], [row, row]]) {
    await assert.rejects(discoverAssets("mainnet", "USDC", null, { fetchImpl: async () => response(records) }));
  }
});

test("paging uses the same fixed origin and rejects repeated pages", async () => {
  const args = ["mainnet", "USDC", row.paging_token];
  const result = await discoverAssets(...args, { fetchImpl: async (href) => {
    const url = new URL(href);
    assert.equal(url.origin, "https://horizon.stellar.org");
    assert.equal(url.searchParams.get("cursor"), row.paging_token);
    return response([]);
  } });
  assert.deepEqual(result, { assets: [], nextCursor: null });
  await assert.rejects(discoverAssets(...args, { fetchImpl: async () => response([row]) }), /cursor/);
});

test("demo, URL-like input, broken cursors, and canceled searches do not fetch", async () => {
  const fetchImpl = () => assert.fail("unexpected network request");
  await assert.rejects(discoverAssets("demo", "USDC", null, { fetchImpl }), /Mainnet or Testnet/);
  await assert.rejects(discoverAssets("testnet", "?abc", null, { fetchImpl }), /exact asset code/);
  await assert.rejects(discoverAssets("testnet", "USDC", "https://elsewhere.test/", { fetchImpl }), /cursor/);
  await assert.rejects(discoverAssets("testnet", "USDC", null, { fetchImpl, signal: AbortSignal.abort() }), { name: "AbortError" });
});
