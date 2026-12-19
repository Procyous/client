// Offline, unsigned draft construction only. Passphrases bind signatures, not XDR envelopes;
// the receiving tool must independently select Stellar Testnet before signing any draft.
import {Account, Asset, BASE_FEE, Networks, Operation, StrKey, TransactionBuilder} from "@stellar/stellar-sdk/base";
import {validateTicket} from "./ticket.mjs";

const MAX_I32 = 2_147_483_647n;
const MAX_I64 = 9_223_372_036_854_775_807n;
const TTL_SECONDS = 90;
const CLOCK_SKEW_SECONDS = 10;

function positiveInteger(value, name, max, {allowZero = false, allowNumber = false} = {}) {
  const raw = allowNumber && Number.isSafeInteger(value) ? String(value) : value;
  if (typeof raw !== "string" || raw.trim() !== raw || raw.length > 19 || !/^(?:0|[1-9][0-9]*)$/.test(raw)) {
    throw new Error(`${name} must be an exact integer`);
  }
  const integer = BigInt(raw);
  if (integer > max || (!allowZero && integer === 0n)) throw new Error(`${name} is out of range`);
  return integer;
}

function source(input) {
  if (input?.network !== undefined && input.network !== "testnet") throw new Error("Only Stellar Testnet drafts are supported");
  const account = input?.account;
  if (typeof account !== "string" || !StrKey.isValidEd25519PublicKey(account)) {
    throw new Error("Source must be a valid Stellar public account");
  }
  const sequence = positiveInteger(input.sequence, "Current account sequence", MAX_I64 - 1n, {allowZero: true});
  return new Account(account, String(sequence));
}

function sdkAsset(asset) {
  if (asset?.code === "XLM" && [null, undefined, ""].includes(asset.issuer)) return Asset.native();
  if (typeof asset?.code !== "string" || !/^[A-Za-z0-9]{1,12}$/.test(asset.code) ||
      asset.code.trim() !== asset.code || typeof asset.issuer !== "string" ||
      !StrKey.isValidEd25519PublicKey(asset.issuer)) throw new Error("Invalid Stellar asset code or issuer");
  return new Asset(asset.code, asset.issuer);
}

function rational(price) {
  const [whole, fraction = ""] = price.split(".");
  let d = 10n ** BigInt(fraction.length);
  let n = BigInt(whole + fraction);
  let a = n;
  let b = d;
  while (b !== 0n) [a, b] = [b, a % b];
  n /= a;
  d /= a;
  if (n > MAX_I32 || d > MAX_I32) throw new Error("Price has no exact Stellar 32-bit rational representation");
  return {n: Number(n), d: Number(d)};
}

function unsigned(account, operation, operationName, options) {
  const now = options?.now ?? Date.now();
  if (!Number.isSafeInteger(now) || now <= 0 || now > 8_640_000_000_000_000 - TTL_SECONDS * 1_000) {
    throw new Error("Invalid draft clock");
  }
  const seconds = Math.floor(now / 1_000);
  const expires = seconds + TTL_SECONDS;
  const tx = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
    timebounds: {minTime: Math.max(0, seconds - CLOCK_SKEW_SECONDS), maxTime: expires},
  }).addOperation(operation).build();
  return {
    xdr: tx.toXDR(),
    expiresAt: new Date(expires * 1_000).toISOString(),
    fee: tx.fee,
    operation: operationName,
    account: tx.source,
    network: "testnet",
  };
}

export function buildUnsignedOrder(input, options) {
  const account = source(input);
  const ticket = validateTicket(input);
  const base = sdkAsset(ticket.base);
  const quote = sdkAsset(ticket.quote);
  const price = rational(ticket.price);
  if (ticket.side === "buy") {
    return unsigned(account, Operation.manageBuyOffer({
      selling: quote, buying: base, buyAmount: ticket.amount, price, offerId: "0",
    }), "manageBuyOffer", options);
  }
  return unsigned(account, Operation.manageSellOffer({
    selling: base, buying: quote, amount: ticket.amount, price, offerId: "0",
  }), "manageSellOffer", options);
}

export function buildUnsignedCancellation(input, options) {
  const account = source(input);
  const offer = input.offer;
  if (offer?.seller !== account.accountId()) throw new Error("Offer seller must match the source account");
  const offerId = positiveInteger(offer.offerId, "Offer ID", MAX_I64);
  const selling = sdkAsset(offer.selling);
  const buying = sdkAsset(offer.buying);
  if (selling.equals(buying)) throw new Error("Selling and buying assets must differ");
  const n = positiveInteger(offer.price?.n, "Price numerator", MAX_I32, {allowNumber: true});
  const d = positiveInteger(offer.price?.d, "Price denominator", MAX_I32, {allowNumber: true});
  return unsigned(account, Operation.manageSellOffer({
    selling, buying, amount: "0", price: {n: Number(n), d: Number(d)}, offerId: String(offerId),
  }), "manageSellOffer", options);
}
