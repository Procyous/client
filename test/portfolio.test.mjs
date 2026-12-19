import test from "node:test";
import assert from "node:assert/strict";
import { USDC, NETWORKS } from "../app/market.mjs";
import { fetchPortfolio, fetchPortfolioPage, PortfolioError } from "../app/portfolio.mjs";

const account = USDC.issuer;
const other = "GDUKMGUGDZQK6YHYA5Z6AY2G4XDSZPSZ3SW5UN3ARVMO6QSRDWP5YLEX";
const native = { asset_type: "native" };
const issued = { asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: account };
const time = "2026-01-01T00:00:00Z";
const accountRecord = { account_id: account, balances: [{ ...native, balance: "45.0000000" },
  { ...issued, balance: "4.0500000", limit: "100.0000000", buying_liabilities: "0.0000000", selling_liabilities: "1.0000000", is_authorized: true },
  { asset_type: "liquidity_pool_shares", liquidity_pool_id: "b".repeat(64), balance: "1.0000000" }] };
const offerRecord = { id: 9, paging_token: "9", seller: account, buying: issued, selling: native,
  last_modified_time: time, amount: "2.0000000", price: "0.5000000", price_r: { n: 1, d: 2 } };
const tx = { hash: "a".repeat(64), paging_token: "9007199254740993", created_at: time, source_account: other, successful: true };
function fixture({ person = accountRecord, offers = [offerRecord], txs = [tx], calls = [] } = {}) {
  return async (value, options) => {
    const url = new URL(value);
    calls.push([url, options]);
    assert.equal(options.method, "GET");
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    const last = url.pathname.split("/").at(-1);
    const result = last === "offers" || last === "transactions"
      ? { _embedded: { records: last === "offers" ? offers : txs }, _links: { next: { href: "https://not-horizon.invalid" } } }
      : person;
    return { ok: true, json: async () => result };
  };
}

test("returns native, trustline, and pool balances, plus offers and incoming history", async () => {
  const calls = [];
  const data = await fetchPortfolio("testnet", account, { fetchImpl: fixture({ calls }), limit: 1 });
  assert.equal(data.balances[0].asset.code, "XLM");
  assert.equal(data.balances[1].sellingLiabilities, "1.0000000");
  assert.equal(data.balances[2].poolId, "b".repeat(64));
  assert.equal(data.offers.nextCursor, "9");
  const large = await fetchPortfolioPage("mainnet", account, "offers", { fetchImpl: fixture({ offers: [{ ...offerRecord, id: 9007199254740992, paging_token: "9007199254740993" }] }) });
  assert.equal(large.records[0].id, "9007199254740993");
  assert.equal(data.transactions.records[0].sourceAccount, other);
  assert.equal(data.transactions.nextCursor, "9007199254740993");
  assert.equal(calls.length, 3);
  assert.ok(calls.every(([url]) => url.origin === NETWORKS.testnet.horizon));
});

test("validates cursor input, keeps precision, and refuses non-descending records", async () => {
  const calls = [];
  const page = await fetchPortfolioPage("mainnet", account, "transactions", { cursor: "9007199254740994", fetchImpl: fixture({ calls }) });
  assert.equal(calls[0][0].searchParams.get("cursor"), "9007199254740994");
  assert.equal(page.nextCursor, null);
  await assert.rejects(fetchPortfolioPage("mainnet", account, "transactions", { cursor: "9007199254740993", fetchImpl: fixture() }), { code: "INVALID_RESPONSE" });
  for (const cursor of ["https://other.invalid", "-1", 22, "18446744073709551616"]) {
    await assert.rejects(fetchPortfolioPage("mainnet", account, "offers", { cursor, fetchImpl: fixture() }), { code: "INVALID_CURSOR" });
  }
});
test("rejects wrong account response, wrong offer seller, and private-shaped input", async () => {
  await assert.rejects(fetchPortfolio("testnet", account, { fetchImpl: fixture({ person: {...accountRecord, account_id: other} }) }), { code: "INVALID_RESPONSE" });
  await assert.rejects(fetchPortfolio("testnet", account, { fetchImpl: fixture({ offers: [{...offerRecord, seller: other}] }) }), { code: "INVALID_RESPONSE" });
  await assert.rejects(fetchPortfolio("testnet", "S" + "A".repeat(55), { fetchImpl: fixture() }), { code: "INVALID_ACCOUNT" });
});
test("typed read failures, timeout plumbing, and pre/post abort", async () => {
  const calls = [];
  const pre = new AbortController();
  pre.abort();
  await assert.rejects(fetchPortfolio("testnet", account, { signal: pre.signal, fetchImpl: fixture({ calls }) }), { name: "AbortError" });
  assert.equal(calls.length, 0);
  const late = new AbortController();
  await assert.rejects(fetchPortfolio("testnet", account, { signal: late.signal, fetchImpl: async (...args) => {
    late.abort();
    return fixture()(...args);
  } }), { name: "AbortError" });
  await assert.rejects(fetchPortfolio("testnet", account, {
    fetchImpl: async () => ({ ok: false, status: 404 })
  }), e => e instanceof PortfolioError && e.code === "ACCOUNT_NOT_FOUND" && e.status === 404);
});

const fill = (id, extras = {}) => ({ id, paging_token: id, trade_type: "orderbook",
  ledger_close_time: time, base_account: account, counter_account: other,
  base_asset_type: "native", base_amount: "0.0000001",
  counter_asset_type: "credit_alphanum4", counter_asset_code: "USDC",
  counter_asset_issuer: other, counter_amount: "12.3400000", ...extras });
const fills = (records, calls = []) => async (value, options) => {
  const url = new URL(value);
  calls.push(url);
  assert.equal(options.method, "GET");
  assert.equal(options.credentials, "omit");
  assert.equal(url.pathname, `/accounts/${account}/trades`);
  return { ok: true, json: async () => ({ _embedded: { records }, _links: { next: { href: "https://invalid.example/trades" } } }) };
};
test("keeps exact fill amounts, perspective, issuer, and numeric compound cursors", async () => {
  const calls = [], first = "9007199254740993-12", last = "9007199254740993-2";
  const page = await fetchPortfolioPage("mainnet", account, "trades", {
    limit: 2, cursor: "9007199254740994-0", fetchImpl: fills([fill(first),
      fill(last, { base_account: other, counter_account: account })], calls)
  });
  assert.equal(calls[0].searchParams.get("cursor"), "9007199254740994-0");
  assert.equal(page.nextCursor, last);
  assert.equal(page.records[0].sent.amount, "0.0000001");
  assert.equal(page.records[0].received.amount, "12.3400000");
  assert.equal(page.records[0].received.asset.issuer, other);
  assert.equal(page.records[1].sent.amount, "12.3400000");
  assert.equal(page.records[1].received.amount, "0.0000001");
});
test("identifies a liquidity pool as venue and rejects unrelated or mislabeled rows", async () => {
  const pool = "b".repeat(64);
  const options = { fetchImpl: fills([fill("9-0", { base_account: undefined,
    base_liquidity_pool_id: pool, counter_account: account, trade_type: "liquidity_pool" })]) };
  const page = await fetchPortfolioPage("mainnet", account, "trades", options);
  assert.equal(page.records[0].pool, pool);
  assert.equal(page.records[0].received.amount, "0.0000001");
  for (const row of [fill("9-0", { base_account: other }), fill("9-0", { trade_type: "liquidity_pool" }),
    fill("9-0", { base_liquidity_pool_id: pool }), fill("9-0", { id: "9-1" })]) {
    await assert.rejects(fetchPortfolioPage("testnet", account, "trades", { fetchImpl: fills([row]) }), { code: "INVALID_RESPONSE" });
  }
});
test("trade paging rejects malformed cursors and pages that do not advance", async () => {
  for (const cursor of ["9", "09-1", "9-1-0", "9-18446744073709551616", "https://other.invalid"]) {
    await assert.rejects(fetchPortfolioPage("mainnet", account, "trades", { cursor, fetchImpl: fills([]) }), { code: "INVALID_CURSOR" });
  }
  await assert.rejects(fetchPortfolioPage("mainnet", account, "trades",
    { cursor: "9-2", fetchImpl: fills([fill("9-2")]) }), { code: "INVALID_RESPONSE" });
  assert.deepEqual(await fetchPortfolioPage("mainnet", account, "trades", { cursor: "9-2", fetchImpl: fills([]) }),
    { nextCursor: null, records: [] });
});
