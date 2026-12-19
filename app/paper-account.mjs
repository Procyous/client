// A funded simulation. Cash settles at 14 decimal places to preserve exact price × quantity.
// All seeds are explicit; optional quote fees are simulated. No real assets, signing, or network operations.
import {createPaperLedger, validateTicket} from "./ticket.mjs";

const SCALE = 100_000_000_000_000n;
const KEY_PROBE = {code: "PROBE1", issuer: "G" + "A".repeat(55)};

function assetKey({code, issuer}) {
  return JSON.stringify([code, issuer]);
}

function normalizedAsset(asset) {
  const probe = asset?.code === KEY_PROBE.code && asset?.issuer === KEY_PROBE.issuer
    ? {code: "XLM"} : KEY_PROBE;
  return validateTicket({base: asset, quote: probe, side: "buy", amount: "1", price: "1"}).base;
}

function fixed(value) {
  if (typeof value !== "string" || value.trim() !== value || value.length > 64 || !/^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,14})?$/.test(value)) {
    throw new Error("Balance must be a nonnegative decimal string with at most 14 fractional digits");
  }
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * SCALE + BigInt(fraction.padEnd(14, "0"));
}

function decimal(value) {
  const fraction = String(value % SCALE).padStart(14, "0").replace(/0+$/, "");
  return String(value / SCALE) + (fraction ? "." + fraction : "");
}

const active = order => order.status === "open" || order.status === "partial";
const holdAsset = order => order.side === "buy" ? order.quote : order.base;

function holdAmount(order, remaining = order.amount) {
  return order.side === "buy" ? fixed(remaining) * fixed(order.price) / SCALE : fixed(remaining);
}

export function createPaperAccount(seeds, saved) {
  if (saved !== undefined && (saved?.version !== 1 || !Array.isArray(saved.events) ||
      !Array.isArray(saved.seeds) || seeds !== undefined)) {
    throw new Error("Invalid paper account snapshot or conflicting seeds");
  }
  const initial = saved?.seeds ?? seeds ?? [];
  if (!Array.isArray(initial)) throw new Error("Paper balances require an array of explicit seeds");
  const totals = new Map();
  const savedSeeds = initial.map(seed => {
    const asset = normalizedAsset(seed?.asset);
    const balance = fixed(seed?.balance);
    const key = assetKey(asset);
    if (totals.has(key)) throw new Error("Duplicate asset seed");
    totals.set(key, {asset, balance});
    return {asset, balance: decimal(balance)};
  });
  const ledger = createPaperLedger();
  let feeBps = 0;
  const executedQuote = new Map();
  const fillFees = new Map();

  function setFeeBps(rate) {
    if (!Number.isInteger(rate) || rate < 0 || rate > 10000) throw new Error("Invalid paper fee rate");
    if (ledger.snapshot().orders.length && rate !== feeBps) throw new Error("Paper fee rate is fixed after the first order");
    feeBps = rate;
  }
  setFeeBps(saved?.feeBps ?? 0);

  // Round once over each order's executed notional. Partial fills pay only the increment.
  const fee = notional => (notional * BigInt(feeBps) + 9999n) / 10000n;
  function reserve(order, remaining = order.amount) {
    const amount = holdAmount(order, remaining);
    if (order.side === "sell") return amount;
    const executed = executedQuote.get(order.id) ?? 0n;
    return amount + fee(executed + amount) - fee(executed);
  }

  function projection(orders) {
    const wallets = new Map(Array.from(totals, ([key, value]) => [key, {...value, held: 0n}]));
    for (const order of orders) {
      if (!active(order)) continue;
      const asset = holdAsset(order);
      const key = assetKey(asset);
      if (!wallets.has(key)) wallets.set(key, {asset, balance: 0n, held: 0n});
      wallets.get(key).held += reserve(order, order.remaining);
    }
    return wallets;
  }

  function requireFunds(ticket, orders) {
    const wallet = projection(orders).get(assetKey(holdAsset(ticket)));
    if (!wallet || wallet.balance - wallet.held < reserve(ticket)) {
      throw new Error("Insufficient available paper balance");
    }
  }

  function place(raw) {
    const ticket = validateTicket(raw);
    requireFunds(ticket, ledger.snapshot().orders);
    return ledger.place(ticket);
  }

  function cancel(id) {
    return ledger.cancel(id);
  }

  function amend(id, raw) {
    const {orders} = ledger.snapshot();
    const previous = orders.find(order => order.id === id && active(order));
    if (!previous) throw new Error("Only an open paper order can be amended");
    const ticket = validateTicket(raw);
    if (ticket.side !== previous.side || assetKey(ticket.base) !== assetKey(previous.base) ||
        assetKey(ticket.quote) !== assetKey(previous.quote)) {
      throw new Error("Amendment must keep the same side and market");
    }
    // Validate the replacement against funds released by the old order before changing either.
    requireFunds(ticket, orders.filter(order => order.id !== id));
    ledger.cancel(id);
    return ledger.place(ticket);
  }

  function settle(asset, delta) {
    const key = assetKey(asset);
    const balance = (totals.get(key)?.balance ?? 0n) + delta;
    totals.set(key, {asset, balance});
  }

  function match(book) {
    const fills = ledger.match(book);
    for (const fill of fills) {
      const direction = fill.side === "buy" ? 1n : -1n;
      settle(fill.base, direction * fixed(fill.amount));
      const notional = fixed(fill.quoteTotal);
      const previous = executedQuote.get(fill.orderId) ?? 0n;
      const next = previous + notional;
      const incurred = fee(next) - fee(previous);
      executedQuote.set(fill.orderId, next);
      fillFees.set(fill.id, decimal(incurred));
      settle(fill.quote, -direction * notional - incurred);
    }
    return fills.map(withFee);
  }

  const withFee = fill => ({...fill, quoteFee: fillFees.get(fill.id) ?? "0"});

  function snapshot() {
    const view = ledger.snapshot();
    const balances = Array.from(projection(view.orders).values(), ({asset, balance, held}) => ({
      asset, total: decimal(balance), held: decimal(held), available: decimal(balance - held),
    }));
    return {...view, feeBps, fills: view.fills.map(withFee), seeds: structuredClone(savedSeeds), balances: structuredClone(balances)};
  }

  if (saved !== undefined) {
    const replayed = new Set();
    for (const event of saved.events) {
      if (event?.type === "place") place(event.ticket);
      else if (event?.type === "cancel" && cancel(event.id)) continue;
      else if (event?.type === "match" && !replayed.has(event.book?.id)) {
        match(event.book);
        replayed.add(event.book.id);
      } else throw new Error("Invalid paper account event");
    }
  }

  return {place, cancel, amend, match, snapshot, setFeeBps};
}
