export const NETWORKS = Object.freeze({
  mainnet: Object.freeze({ horizon: "https://horizon.stellar.org", passphrase: "Public Global Stellar Network ; September 2015" }),
  testnet: Object.freeze({ horizon: "https://horizon-testnet.stellar.org", passphrase: "Test SDF Network ; September 2015" })
});

function validIssuer(value) {
  if (typeof value !== "string" || !/^G[A-Z2-7]{55}$/.test(value)) return false;
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const bytes = [];
  let bits = 0, buffer = 0;
  for (const char of value) {
    buffer = (buffer << 5) | alphabet.indexOf(char);
    bits += 5;
    if (bits >= 8) { bits -= 8; bytes.push((buffer >> bits) & 255); }
  }
  if (bytes.length !== 35 || bytes[0] !== 48) return false;
  let crc = 0;
  for (const byte of bytes.slice(0, 33)) {
    crc ^= byte << 8;
    for (let i = 0; i < 8; i++) crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 65535;
  }
  return (bytes[33] | (bytes[34] << 8)) === crc;
}

export function asset(code, issuer) {
  if (code === "XLM" && issuer === undefined) return Object.freeze({ code });
  if (typeof code !== "string" || !/^[A-Za-z0-9]{1,12}$/.test(code) || !validIssuer(issuer)) {
    throw new TypeError("Enter a Stellar asset code (1–12 letters or digits) and a valid G-address issuer.");
  }
  return Object.freeze({ code, issuer });
}
export const XLM = asset("XLM");
// Circle's official Stellar USDC classic asset issuer; this is not a contract address.
export const USDC = asset("USDC", "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN");
export const PRESETS = Object.freeze({ mainnet: Object.freeze([XLM, USDC]), testnet: Object.freeze([XLM]) });
export function assetKey(value) {
  const a = asset(value.code, value.issuer);
  return a.issuer ? `${a.code}:${a.issuer}` : "native";
}
export const pairKey = (base, quote) => `${assetKey(base)}/${assetKey(quote)}`;

const AMOUNT_SCALE = 10000000n;
function units(value) {
  if (typeof value !== "string" || !/^\d{1,19}(?:\.\d{1,7})?$/.test(value)) throw new Error("Invalid Horizon amount.");
  const [whole, fractional = ""] = value.split(".");
  return BigInt(whole) * AMOUNT_SCALE + BigInt(fractional.padEnd(7, "0"));
}
function decimal(q, places) {
  const s = q.toString().padStart(places + 1, "0");
  return (s.slice(0, -places) + "." + s.slice(-places)).replace(/\.?0+$/, "");
}
function rational(value) {
  if (!value || !Number.isSafeInteger(value.n) || !Number.isSafeInteger(value.d) ||
      value.n <= 0 || value.d <= 0) throw new Error("Invalid Horizon price.");
  return [BigInt(value.n), BigInt(value.d)];
}
const precision = 27;
function price([n, d]) {
  return decimal(n * 10n ** BigInt(precision) / d, precision);
}
function paramsFor(params, prefix, a) {
  params.set(`${prefix}_asset_type`, a.issuer ? (a.code.length <= 4 ? "credit_alphanum4" : "credit_alphanum12") : "native");
  if (a.issuer) {
    params.set(`${prefix}_asset_code`, a.code);
    params.set(`${prefix}_asset_issuer`, a.issuer);
  }
}
function responseKey(type, code, issuer) {
  if (type === "native") return assetKey(XLM);
  if (type !== "credit_alphanum4" && type !== "credit_alphanum12") throw new Error("Unexpected Horizon asset.");
  return assetKey(asset(code, issuer));
}
function bookKey(x) { return responseKey(x?.asset_type, x?.asset_code, x?.asset_issuer); }
function levels(list, bid) {
  if (!Array.isArray(list)) throw new Error("Invalid Horizon order book.");
  return list.map(level => {
    const ratio = rational(level.price_r);
    const amount = units(level.amount);
    // Horizon sums the amount offered for sale; bids sell quote, asks sell base.
    const baseUnits = bid ? amount * ratio[1] / ratio[0] : amount;
    return { price: price(ratio), amount: decimal(baseUnits, 7) };
  });
}
function tradeRecord(t, base, quote) {
  if (!t || typeof t.ledger_close_time !== "string" || !Number.isFinite(Date.parse(t.ledger_close_time))) throw new Error("Invalid Horizon trade time.");
  const a = responseKey(t.base_asset_type, t.base_asset_code, t.base_asset_issuer);
  const b = responseKey(t.counter_asset_type, t.counter_asset_code, t.counter_asset_issuer);
  const direct = a === base && b === quote;
  if (!direct && !(b === base && a === quote)) throw new Error("Horizon returned a trade for a different pair.");
  const baseUnits = units(direct ? t.base_amount : t.counter_amount);
  const quoteUnits = units(direct ? t.counter_amount : t.base_amount);
  if (!baseUnits || !quoteUnits) throw new Error("Invalid Horizon trade amounts.");
  // Use executed amounts, not Horizon’s original offer price.
  return { time: t.ledger_close_time, price: price([quoteUnits, baseUnits]),
    amount: decimal(baseUnits, 7), side: "unknown" };
}

export async function fetchMarket(network, base, quote, { signal, fetchImpl = globalThis.fetch } = {}) {
  if (typeof network !== "string" || !Object.hasOwn(NETWORKS, network)) throw new TypeError("Unknown Stellar network.");
  const origin = NETWORKS[network].horizon;
  const b = assetKey(base), q = assetKey(quote);
  if (b === q) throw new TypeError("Choose two different assets.");
  const book = new URL("/order_book", origin);
  paramsFor(book.searchParams, "selling", base);
  paramsFor(book.searchParams, "buying", quote);
  book.searchParams.set("limit", "30");
  const tradesUrl = new URL("/trades", origin);
  paramsFor(tradesUrl.searchParams, "base", base);
  paramsFor(tradesUrl.searchParams, "counter", quote);
  tradesUrl.searchParams.set("limit", "30");
  tradesUrl.searchParams.set("order", "desc");

  const cancel = new AbortController();
  const abort = () => cancel.abort(signal?.reason);
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  const timer = setTimeout(() => cancel.abort(new Error("Horizon request timed out.")), 12000);
  async function get(url) {
    const response = await fetchImpl(url.toString(), { signal: cancel.signal, cache: "no-store", headers: { Accept: "application/json" } });
    if (!response.ok) throw new Error(response.status === 429 ? "Horizon is rate limiting requests. Try again shortly." : `Horizon request failed (HTTP ${response.status}).`);
    return response.json();
  }
  try {
    cancel.signal.throwIfAborted();
    const [bookData, tape] = await Promise.all([get(book), get(tradesUrl)]);
    cancel.signal.throwIfAborted();
    if (bookKey(bookData?.base) !== b || bookKey(bookData?.counter) !== q) throw new Error("Horizon returned a different order book.");
    const records = tape?._embedded?.records;
    if (!Array.isArray(records)) throw new Error("Invalid Horizon trade history.");
    return { bids: levels(bookData.bids, true), asks: levels(bookData.asks, false),
      trades: records.map(record => tradeRecord(record, b, q)), updatedAt: new Date().toISOString() };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
    cancel.abort();
  }
}
