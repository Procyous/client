import test from "node:test";
import assert from "node:assert/strict";
import { loadTestnetDraftAccount, loadTestnetOffers, refreshTestnetOffer } from "../app/testnet-source.mjs";
import { USDC } from "../app/market.mjs";

const account = USDC.issuer;

test("loads a validated public sequence from the fixed Testnet endpoint only", async () => {
  const result = await loadTestnetDraftAccount(account, {
    fetchImpl: async (url, options) => {
      assert.equal(url, "https://horizon-testnet.stellar.org/accounts/" + account);
      assert.equal(options.method, "GET");
      assert.equal(options.credentials, "omit");
      assert.equal(options.redirect, "error");
      return { ok: true, json: async () => ({ account_id: account, sequence: "9007199254740993" }) };
    }
  });
  assert.equal(result.account, account);
  assert.equal(result.sequence, "9007199254740993");
});

test("rejects mismatched accounts, malformed sequences, and aborted reads", async () => {
  for (const [id, sequence] of [["other", "9"], [account, "9e4"], [account, "9223372036854775807"]]) {
    await assert.rejects(loadTestnetDraftAccount(account, {
      fetchImpl: async () => ({ ok: true, json: async () => ({ account_id: id, sequence }) })
    }), /invalid account or sequence/);
  }
  const c = new AbortController();
  c.abort();
  await assert.rejects(loadTestnetDraftAccount(account, {
    signal: c.signal,
    fetchImpl: () => assert.fail("must not fetch after abort")
  }), { name: "AbortError" });
});

test("uses validated Horizon seller and preserves cancellation asset and price identity", async () => {
  const result = await loadTestnetOffers(account, { fetchImpl: async (url, options) => {
    assert.ok(url.startsWith("https://horizon-testnet.stellar.org/accounts/" + account + "/offers?"));
    assert.equal(options.method, "GET");
    return { ok: true, json: async () => ({ _embedded: { records: [{
      id: "12", paging_token: "12", seller: account, amount: "2.0000000", price: "0.1250000",
      selling: { asset_type: "native" },
      buying: { asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: account },
      price_r: { n: 1, d: 8 }
    }] } }) };
  } });
  assert.deepEqual(result.offers[0], { seller: account, offerId: "12", selling: { code: "XLM" },
    buying: USDC, price: { n: 1, d: 8 }, amount: "2.0000000" });
});

test("rechecks the exact offer on Testnet and refuses modified cancellation inputs", async () => {
  const previous = { seller: account, offerId: "12", selling: { code: "XLM" },
    buying: USDC, price: { n: 1, d: 8 }, amount: "2.0000000" };
  const data = {
    paging_token: "12", seller: account, amount: "2.0000000", price_r: { n: 1, d: 8 },
    buying: { asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: account },
    selling: { asset_type: "native" }
  };
  const source = (r) => async (url, options) => {
    assert.equal(url, "https://horizon-testnet.stellar.org/offers/12");
    assert.equal(options.method, "GET");
    return { ok: true, json: async () => r };
  };
  assert.deepEqual(await refreshTestnetOffer(account, previous, {fetchImpl: source(data)}), previous);
  await assert.rejects(refreshTestnetOffer(account, previous, {fetchImpl: source({...data, amount: "1.0000000"})}), /offer changed/);
  await assert.rejects(refreshTestnetOffer(account, previous, {fetchImpl: source({...data, seller: "different"})}), /offer changed/);
});
