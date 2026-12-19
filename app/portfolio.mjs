import { asset, NETWORKS } from "./market.mjs";

export class PortfolioError extends Error {
  constructor(code, message, options = {}) {
    super(message, { cause: options.cause });
    this.name = "PortfolioError";
    this.code = code;
    if (options.status !== undefined) this.status = options.status;
  }
}

const fail = (code, message) => { throw new PortfolioError(code, message); };
const malformed = field => fail("INVALID_RESPONSE", `Horizon returned invalid ${field}.`);

export function validateAccount(account) {
  try { return asset("XLM", account).issuer ?? fail("INVALID_ACCOUNT", "Enter a public Stellar G-address."); }
  catch { return fail("INVALID_ACCOUNT", "Enter a valid public Stellar G-address."); }
}

const ID = /^(?:0|[1-9][0-9]{0,19})$/;
function key(value, field) {
  if (typeof value !== "string" || !ID.test(value) || BigInt(value) > 18446744073709551615n) malformed(field);
  return value;
}
function amount(value, field) {
  if (typeof value !== "string" || !/^[0-9]{1,19}(?:\.[0-9]{1,7})?$/.test(value)) malformed(field);
  return value;
}
function optionalAmount(value, field) { return value == null ? null : amount(value, field); }
function date(value, field) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T/.test(value) || !Number.isFinite(Date.parse(value))) malformed(field);
  return value;
}
function hash(value, field) {
  if (typeof value !== "string" || !/^[a-f0-9]{64}$/i.test(value)) malformed(field);
  return value;
}
function accountField(value, field) {
  try { return validateAccount(value); } catch { return malformed(field); }
}
function descriptor(record) {
  const kind = record?.asset_type;
  if (kind === "native") return { kind, asset: asset("XLM") };
  if (kind === "liquidity_pool_shares") return { kind, poolId: hash(record.liquidity_pool_id, "liquidity pool ID") };
  if (kind === "credit_alphanum4" || kind === "credit_alphanum12") {
    let value;
    try { value = asset(record.asset_code, record.asset_issuer); }
    catch { return malformed("asset descriptor"); }
    if (!value.issuer || (value.code.length <= 4) !== (kind === "credit_alphanum4")) malformed("asset descriptor");
    return { kind, asset: value };
  }
  return malformed("asset type");
}
function balance(record) {
  return { ...descriptor(record), balance: amount(record.balance, "balance"),
    limit: optionalAmount(record.limit, "trustline limit"),
    buyingLiabilities: optionalAmount(record.buying_liabilities, "buying liabilities"),
    sellingLiabilities: optionalAmount(record.selling_liabilities, "selling liabilities"),
    authorized: typeof record.is_authorized === "boolean" ? record.is_authorized : null };
}
function offer(record, account) {
  if (record?.seller !== account) malformed("offer seller");
  const priceR = record.price_r;
  if (!Number.isSafeInteger(priceR?.n) || priceR.n <= 0 || !Number.isSafeInteger(priceR?.d) || priceR.d <= 0) malformed("offer price ratio");
  const cursor = key(record.paging_token, "offer cursor");
  // Horizon populates both fields from the same int64. The string cursor
  // preserves the exact ID when a JSON numeric ID exceeds JS precision.
  if (typeof record.id === "number" ? record.id !== Number(cursor) : key(record.id, "offer ID") !== cursor) malformed("offer ID");
  return { id: cursor, cursor,
    selling: descriptor(record.selling), buying: descriptor(record.buying),
    amount: amount(record.amount, "offer amount"), price: amount(record.price, "offer price"),
    priceR: { n: priceR.n, d: priceR.d },
    time: record.last_modified_time == null ? null : date(record.last_modified_time, "offer time") };
}
function transaction(record) {
  if (!record || typeof record.successful !== "boolean") malformed("transaction status");
  // Account history also includes transactions in which the account is a participant
  // but not the transaction source (for example, an incoming payment).
  return { hash: hash(record.hash, "transaction hash"), cursor: key(record.paging_token, "transaction cursor"),
    time: date(record.created_at, "transaction time"), successful: record.successful,
    sourceAccount: accountField(record.source_account, "transaction source") };
}
function tradeKey(value) {
  if (typeof value !== "string") return null;
  const parts = value.split("-");
  if (parts.length !== 2 || parts.some(part => !ID.test(part) || BigInt(part) > 18446744073709551615n)) return null;
  return parts.map(BigInt);
}
function trade(record, account) {
  const cursor = record?.paging_token;
  if (!tradeKey(cursor) || record.id !== cursor) malformed("trade ID");
  const side = prefix => {
    const address = record[prefix + "_account"];
    const pool = record[prefix + "_liquidity_pool_id"];
    if ((address == null) === (pool == null)) malformed("trade participant");
    return {
      account: address == null ? null : accountField(address, "trade account"),
      pool: pool == null ? null : hash(pool, "trade pool ID"),
      ...descriptor(Object.fromEntries(["asset_type", "asset_code", "asset_issuer"].map(key => [key, record[prefix + "_" + key]]))),
      amount: amount(record[prefix + "_amount"], "trade amount")
    };
  };
  const base = side("base"), counter = side("counter");
  const baseMatch = base.account === account, counterMatch = counter.account === account;
  if (!baseMatch && !counterMatch) malformed("trade account");
  if (record.trade_type !== (base.pool || counter.pool ? "liquidity_pool" : "orderbook")) malformed("trade venue");
  return {
    cursor, time: date(record.ledger_close_time, "trade time"),
    sent: baseMatch ? base : counter, received: baseMatch ? counter : base,
    pool: base.pool ?? counter.pool, self: baseMatch && counterMatch
  };
}
function beforeCursor(current, previous, trades) {
  if (!trades) return BigInt(current) < BigInt(previous);
  const [newOperation, newIndex] = tradeKey(current);
  const [oldOperation, oldIndex] = tradeKey(previous);
  return newOperation < oldOperation || (newOperation === oldOperation && newIndex < oldIndex);
}
function parameters(network, value, limit) {
  if (typeof network !== "string" || !Object.hasOwn(NETWORKS, network)) fail("INVALID_NETWORK", "Choose Mainnet or Testnet.");
  const account = validateAccount(value);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) fail("INVALID_LIMIT", "Page size must be 1 to 50.");
  return { origin: NETWORKS[network].horizon, account, limit };
}

async function requestScope(parentSignal, fetchImpl, operation) {
  const controller = new AbortController();
  const abort = () => controller.abort(parentSignal?.reason);
  parentSignal?.addEventListener("abort", abort, { once: true });
  if (parentSignal?.aborted) abort();
  const timer = setTimeout(() => controller.abort(new PortfolioError("TIMEOUT", "Horizon request timed out.")), 12000);
  const get = async url => {
    controller.signal.throwIfAborted();
    let response;
    try {
      response = await fetchImpl(url.toString(), { method: "GET", signal: controller.signal, cache: "no-store",
        redirect: "error", credentials: "omit", headers: { Accept: "application/json" } });
    } catch (cause) {
      controller.signal.throwIfAborted();
      throw new PortfolioError("NETWORK_ERROR", "Couldn't reach Horizon.", { cause });
    }
    controller.signal.throwIfAborted();
    if (!response.ok) {
      const error = response.status === 404 ? ["ACCOUNT_NOT_FOUND", "Account not found on this network."]
        : response.status === 429 ? ["RATE_LIMITED", "Horizon is rate limiting requests. Try again shortly."]
        : ["HTTP_ERROR", `Horizon returned HTTP ${response.status}.`];
      throw new PortfolioError(...error, { status: response.status });
    }
    let data;
    try { data = await response.json(); }
    catch (cause) {
      controller.signal.throwIfAborted();
      throw new PortfolioError("INVALID_RESPONSE", "Horizon returned invalid JSON.", { cause });
    }
    controller.signal.throwIfAborted();
    return data;
  };
  try {
    controller.signal.throwIfAborted();
    return await operation(get);
  } finally {
    clearTimeout(timer);
    parentSignal?.removeEventListener("abort", abort);
    controller.abort();
  }
}
async function page(context, kind, cursor, get) {
  if (!["offers", "transactions", "trades"].includes(kind)) fail("INVALID_KIND", "Choose offers, transactions, or trades.");
  const trades = kind === "trades";
  if (cursor != null && (trades ? !tradeKey(cursor) : typeof cursor !== "string" || !ID.test(cursor) ||
      BigInt(cursor) > 18446744073709551615n)) fail("INVALID_CURSOR", "Invalid Horizon page cursor.");
  const url = new URL(`/accounts/${context.account}/${kind}`, context.origin);
  url.searchParams.set("limit", String(context.limit));
  url.searchParams.set("order", "desc");
  if (cursor != null) url.searchParams.set("cursor", cursor);
  const data = await get(url);
  const source = data?._embedded?.records;
  if (!Array.isArray(source) || source.length > context.limit) malformed("page");
  const records = source.map(r => kind === "offers" ? offer(r, context.account) : trades ? trade(r, context.account) : transaction(r));
  let previous = cursor ?? null;
  for (const record of records) {
    if (previous !== null && !beforeCursor(record.cursor, previous, trades)) malformed("page cursor order");
    previous = record.cursor;
  }
  // Construct future requests from validated cursors, never from server-supplied links.
  return { records, nextCursor: records.length === context.limit ? records.at(-1).cursor : null };
}

export async function fetchPortfolioPage(network, account, kind,
  { cursor, limit = 20, signal, fetchImpl = globalThis.fetch } = {}) {
  const context = parameters(network, account, limit);
  return requestScope(signal, fetchImpl, get => page(context, kind, cursor, get));
}

export async function fetchPortfolio(network, account,
  { limit = 20, signal, fetchImpl = globalThis.fetch } = {}) {
  const context = parameters(network, account, limit);
  return requestScope(signal, fetchImpl, async get => {
    const data = await get(new URL(`/accounts/${context.account}`, context.origin));
    if (data?.account_id !== context.account || !Array.isArray(data.balances)) malformed("account identity or balances");
    const balances = data.balances.map(balance);
    const [offers, transactions] = await Promise.all([page(context, "offers", null, get),
      page(context, "transactions", null, get)]);
    return { account: context.account, balances, offers, transactions, updatedAt: new Date().toISOString() };
  });
}
