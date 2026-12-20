import { asset, assetKey, NETWORKS } from "./market.mjs";

export const CANDLE_INTERVALS = Object.freeze({ "5m": 300000, "15m": 900000, "1h": 3600000, "1d": 86400000 });
const BUCKETS = 120;
const maxTime = 8640000000000000;

export class CandleError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = "CandleError";
    this.code = code;
  }
}

function fail(code, message) { throw new CandleError(code, message); }
function decimal(value) {
  if (typeof value !== "string" || !/^\d{1,30}(?:\.\d{1,7})?$/.test(value)) {
    fail("INVALID_RESPONSE", "Horizon returned an invalid candle decimal.");
  }
  return value;
}
function fixed(value) {
  const [whole, fractional = ""] = value.split(".");
  return BigInt(whole) * 10000000n + BigInt(fractional.padEnd(7, "0"));
}
function fields(params, prefix, input) {
  const a = asset(input.code, input.issuer);
  params.set(prefix + "_asset_type", a.issuer ? (a.code.length <= 4 ? "credit_alphanum4" : "credit_alphanum12") : "native");
  if (a.issuer) {
    params.set(prefix + "_asset_code", a.code);
    params.set(prefix + "_asset_issuer", a.issuer);
  }
}

export async function fetchCandles(network, base, quote, interval,
  { signal, fetchImpl = globalThis.fetch, now = Date.now() } = {}) {
  if (typeof network !== "string" || !Object.hasOwn(NETWORKS, network)) fail("INVALID_NETWORK", "Choose Mainnet or Testnet.");
  if (typeof interval !== "string" || !Object.hasOwn(CANDLE_INTERVALS, interval)) fail("INVALID_INTERVAL", "Unsupported candle interval.");
  if (assetKey(base) === assetKey(quote)) fail("INVALID_PAIR", "Choose two different assets.");
  if (!Number.isSafeInteger(now) || now < 0 || now > maxTime) fail("INVALID_TIME", "Invalid candle time.");
  const resolution = CANDLE_INTERVALS[interval];
  const end = Math.floor(now / resolution) * resolution;
  const start = Math.max(0, end - resolution * BUCKETS);
  signal?.throwIfAborted();
  if (start === end) return { candles: [], updatedAt: new Date(now).toISOString() };

  const url = new URL("/trade_aggregations", NETWORKS[network].horizon);
  fields(url.searchParams, "base", base);
  fields(url.searchParams, "counter", quote);
  for (const [key, value] of Object.entries({ start_time: start, end_time: end, resolution, limit: BUCKETS, order: "asc" })) {
    url.searchParams.set(key, String(value));
  }
  // Default offset zero keeps buckets aligned to UTC. Exclude the open bucket.
  const controller = new AbortController();
  const abort = () => controller.abort(signal?.reason);
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  const timer = setTimeout(() => controller.abort(new CandleError("TIMEOUT", "Horizon candle request timed out.")), 12000);
  try {
    let response;
    try {
      response = await fetchImpl(url.toString(), { method: "GET", cache: "no-store", redirect: "error",
        credentials: "omit", signal: controller.signal, headers: { Accept: "application/json" } });
    } catch (cause) {
      controller.signal.throwIfAborted();
      throw new CandleError("NETWORK_ERROR", "Couldn't reach Horizon for candles.", { cause });
    }
    controller.signal.throwIfAborted();
    if (response.status === 429) fail("RATE_LIMITED", "Horizon is rate limiting requests. Try again shortly.");
    if (!response.ok) fail("HTTP_ERROR", `Horizon candle request failed (HTTP ${response.status}).`);
    let data;
    try { data = await response.json(); }
    catch (cause) {
      controller.signal.throwIfAborted();
      throw new CandleError("INVALID_RESPONSE", "Horizon returned invalid candle JSON.", { cause });
    }
    controller.signal.throwIfAborted();
    const records = data?._embedded?.records;
    if (!Array.isArray(records) || records.length > BUCKETS) fail("INVALID_RESPONSE", "Invalid Horizon candle history.");
    const seen = new Set();
    const candles = records.map(row => {
      const raw = row?.timestamp;
      const ts = typeof raw === "string" && /^\d{1,16}$/.test(raw) ? Number(raw) : raw;
      if (!Number.isSafeInteger(ts) || ts < start || ts >= end || ts % resolution !== 0 || seen.has(ts)) {
        fail("INVALID_RESPONSE", "Horizon returned an invalid candle bucket.");
      }
      seen.add(ts);
      const open = decimal(row.open), high = decimal(row.high), low = decimal(row.low), close = decimal(row.close);
      const volume = decimal(row.base_volume);
      if (fixed(high) < fixed(open) || fixed(high) < fixed(close) || fixed(low) > fixed(open) || fixed(low) > fixed(close)) {
        fail("INVALID_RESPONSE", "Horizon returned inconsistent candle prices.");
      }
      return { time: new Date(ts).toISOString(), open, high, low, close, volume };
    }).sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
    return { candles, updatedAt: new Date(now).toISOString() };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
    controller.abort();
  }
}
