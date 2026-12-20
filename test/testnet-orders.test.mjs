import assert from "node:assert/strict";
import {test} from "node:test";
import {BASE_FEE, Networks, StrKey, TransactionBuilder} from "@stellar/stellar-sdk/base";
import {buildUnsignedOrder, buildUnsignedCancellation} from "../app/testnet-orders.mjs";

const address = byte => StrKey.encodeEd25519PublicKey(Buffer.alloc(32, byte));
const account = address(1);
const base = {code: "XLM", issuer: null};
const quote = {code: "USDC", issuer: address(2)};
const clock = {now: Date.parse("2026-12-19T09:23:01.709Z")};
const template = {account, sequence: "91782388885001", base, quote, amount: "2.5000123", price: "12.375"};
const decode = draft => TransactionBuilder.fromXDR(draft.xdr, Networks.TESTNET);
const xdrOperation = tx => tx.toEnvelope().value.tx.operations[0].body.value;
const priceOf = op => ({n: op.price.n, d: op.price.d});

function checkEnvelope(draft) {
  assert.equal(draft.network, "testnet");
  assert.equal(draft.account, account);
  assert.equal(draft.fee, BASE_FEE);
  assert.equal(draft.expiresAt, "2026-12-19T09:24:31.000Z");
  const tx = decode(draft);
  assert.equal(tx.source, account);
  assert.equal(tx.sequence, "91782388885002");
  assert.equal(tx.fee, BASE_FEE);
  assert.deepEqual(tx.signatures, []);
  assert.equal(tx.operations.length, 1);
  assert.equal(tx.operations[0].source, undefined);
  assert.equal(String(tx.timeBounds.minTime), String(Math.floor(clock.now / 1000) - 10));
  assert.equal(String(tx.timeBounds.maxTime), String(Math.floor(clock.now / 1000) + 90));
  return tx;
}

test("buy XDR buys base, sells quote, and encodes quote per base exactly", () => {
  const draft = buildUnsignedOrder({...template, side: "buy"}, clock);
  assert.equal(draft.operation, "manageBuyOffer");
  const tx = checkEnvelope(draft);
  const [operation] = tx.operations;
  assert.equal(operation.type, "manageBuyOffer");
  assert.equal(operation.buyAmount, "2.5000123");
  assert.equal(operation.buying.isNative(), true);
  assert.equal(operation.selling.getCode(), quote.code);
  assert.equal(operation.selling.getIssuer(), quote.issuer);
  assert.equal(operation.offerId, "0");
  assert.deepEqual(priceOf(xdrOperation(tx)), {n: 99, d: 8});
});

test("sell XDR sells base, buys quote, and encodes same quote per base limit", () => {
  const draft = buildUnsignedOrder({...template, side: "sell"}, clock);
  assert.equal(draft.operation, "manageSellOffer");
  const tx = checkEnvelope(draft);
  const [operation] = tx.operations;
  assert.equal(operation.type, "manageSellOffer");
  assert.equal(operation.amount, "2.5000123");
  assert.equal(operation.selling.isNative(), true);
  assert.equal(operation.buying.getCode(), quote.code);
  assert.equal(operation.buying.getIssuer(), quote.issuer);
  assert.equal(operation.offerId, "0");
  assert.deepEqual(priceOf(xdrOperation(tx)), {n: 99, d: 8});
});

const existing = {seller: account, offerId: "9223372036854775807", selling: quote, buying: base, price: {n: 7, d: 81}};

test("cancellation uses an exact existing ID and offer orientation, with zero selling amount", () => {
  const draft = buildUnsignedCancellation({...template, offer: existing}, clock);
  assert.equal(draft.operation, "manageSellOffer");
  const tx = checkEnvelope(draft);
  const [operation] = tx.operations;
  assert.equal(operation.offerId, existing.offerId);
  assert.equal(operation.amount, "0.0000000");
  assert.equal(operation.buying.isNative(), true);
  assert.equal(operation.selling.getIssuer(), quote.issuer);
  assert.deepEqual(priceOf(xdrOperation(tx)), existing.price);
});

test("rejects network, malformed source, wrong seller, bad asset, or compromised ID/price", () => {
  assert.throws(() => buildUnsignedOrder({...template, network: "mainnet", side: "buy"}, clock), /Only Stellar Testnet/);
  assert.throws(() => buildUnsignedOrder({...template, account: "G" + "Z".repeat(55), side: "buy"}, clock), /valid Stellar public/);
  assert.throws(() => buildUnsignedOrder({...template, quote: {code: "USDC", issuer: "G" + "Z".repeat(55)}, side: "buy"}, clock), /Invalid Stellar asset/);
  assert.throws(() => buildUnsignedCancellation({...template, offer: {...existing, seller: address(3)}}, clock), /seller/);
  assert.throws(() => buildUnsignedCancellation({...template, offer: {...existing, offerId: "0"}}, clock), /Offer ID/);
  assert.throws(() => buildUnsignedCancellation({...template, offer: {...existing, offerId: "9223372036854775808"}}, clock), /Offer ID/);
  assert.throws(() => buildUnsignedCancellation({...template, offer: {...existing, price: {n: 1, d: 0}}}, clock), /denominator/);
});

test("enforces exact decimal/rational bounds, explicit sequence, and a valid clock", () => {
  const make = (overrides, opts = clock) => buildUnsignedOrder({...template, side: "buy", ...overrides}, opts);
  assert.throws(() => make({price: "214748364.9"}), /no exact/);
  assert.throws(() => make({amount: "0.00000001"}), /7 fractional/);
  assert.throws(() => make({sequence: undefined}), /sequence/);
  assert.throws(() => make({sequence: "9223372036854775807"}), /sequence/);
  assert.throws(() => make({}, {now: Infinity}), /clock/);
  const tx = decode(make({price: "2147483647", amount: "0.0000001", sequence: "0"}));
  assert.deepEqual(priceOf(xdrOperation(tx)), {n: 2147483647, d: 1});
  assert.equal(tx.sequence, "1");
});
