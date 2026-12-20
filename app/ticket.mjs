// Deterministic paper trading only: no keys, fees, balances, RPC, or live orders.
const SCALE = 10_000_000n;
const MAX_UNITS = 9_223_372_036_854_775_807n;
const VALID_SIDE = new Set(["buy", "sell"]);

function units(value, field) {
  if (typeof value !== "string" || value.trim() !== value || value.length > 24 || !/^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,7})?$/.test(value)) {
    throw new Error(`${field} must be a decimal string with at most 7 fractional digits`);
  }
  const [whole, fraction = ""] = value.split(".");
  const result = BigInt(whole) * SCALE + BigInt(fraction.padEnd(7, "0"));
  if (result <= 0n || result > MAX_UNITS) throw new Error(`${field} is out of range`);
  return result;
}

function decimal(value, places = 7) {
  const digits = value.toString().padStart(places + 1, "0");
  return digits.slice(0, -places) + (("." + digits.slice(-places)).replace(/\.?0+$/, ""));
}

function asset(value, field) {
  if (!value || typeof value.code !== "string" || value.code.trim() !== value.code || !/^[A-Za-z0-9]{1,12}$/.test(value.code)) {
    throw new Error(`${field} must have a 1–12 character asset code`);
  }
  const {code, issuer} = value;
  if (code === "XLM" && (issuer === "" || issuer === null || issuer === undefined)) {
    return {code, issuer: null};
  }
  // Format check only; paper trading never signs or treats this as verified account ownership.
  if (typeof issuer !== "string" || issuer.trim() !== issuer || !/^G[A-Z2-7]{55}$/.test(issuer)) {
    throw new Error(`${field} must have a Stellar account issuer`);
  }
  return {code, issuer};
}

function key({code, issuer}) {
  return JSON.stringify([code, issuer]);
}

function pair(value) {
  const base = asset(value?.base, "Base");
  const quote = asset(value?.quote, "Quote");
  if (key(base) === key(quote)) throw new Error("Base and quote must be different assets");
  return {base, quote};
}

export function validateTicket(ticket) {
  if (!VALID_SIDE.has(ticket?.side)) throw new Error("Side must be buy or sell");
  const market = pair(ticket);
  const amount = units(ticket.amount, "Amount");
  const price = units(ticket.price, "Price");
  return {...market, side: ticket.side, amount: decimal(amount), price: decimal(price),
    quoteTotal: decimal(amount * price, 14)};
}

function bookLevels(levels, field, ascending) {
  if (!Array.isArray(levels)) throw new Error(`${field} must be an array`);
  const sorted = levels.map(level => ({
    price: units(level?.price, `${field} price`), amount: units(level?.amount, `${field} amount`),
  })).sort((a, b) => a.price === b.price ? 0 : (a.price < b.price) === ascending ? -1 : 1);
  // Sort price, then keep stable input order. Aggregate representations of a price are additive.
  return sorted;
}

function clone(value) {
  return structuredClone(value);
}

function cmpPrice(a, b) {
  return a.limit === b.limit ? 0 : a.limit < b.limit ? -1 : 1;
}

function sameMarket(a, b) {
  return key(a.base) === key(b.base) && key(a.quote) === key(b.quote);
}

export function createPaperLedger(saved) {
  const orders = new Map();
  const fills = [];
  const events = [];
  const seen = new Set();
  let nextOrder = 1;
  function place(raw) {
    const ticket = validateTicket(raw);
    const id = `paper-${nextOrder++}`;
    orders.set(id, {id, ticket, limit: units(ticket.price, "Price"),
      remaining: units(ticket.amount, "Amount"), status: "open"});
    events.push({type: "place", ticket});
    return serialize(orders.get(id));
  }
  function serialize({id, ticket, remaining, status}) {
    return clone({id, ...ticket, remaining: decimal(remaining), status});
  }
  function cancel(id) {
    const order = orders.get(id);
    if (!order || !["open", "partial"].includes(order.status)) return false;
    order.status = "canceled";
    events.push({type: "cancel", id});
    return true;
  }
  function match(book) {
    if (typeof book?.id !== "string" || book.id.trim() !== book.id || !/^[A-Za-z0-9_.:-]{1,128}$/.test(book.id)) {
      throw new Error("A stable simulated liquidity event ID is required");
    }
    if (seen.has(book.id)) return [];
    const market = pair(book);
    const bids = bookLevels(book.bids, "Bid", false);
    const asks = bookLevels(book.asks, "Ask", true);
    // Record immutable input before consuming this event's available quantity.
    const levels = xs => xs.map(x => ({price: decimal(x.price), amount: decimal(x.amount)}));
    events.push({type: "match", book: {id: book.id, ...market, bids: levels(bids), asks: levels(asks)}});
    seen.add(book.id);
    const start = fills.length;
    for (const [side, opposite] of [["buy", asks], ["sell", bids]]) {
      const eligible = [...orders.values()].filter(order =>
        order.ticket.side === side && sameMarket(order.ticket, market) &&
        ["open", "partial"].includes(order.status));
      // Better limit first; stable sorting preserves order of placement for ties.
      eligible.sort((a, b) => cmpPrice(a, b) * (side === "buy" ? -1 : 1));
      for (const order of eligible) {
        for (const level of opposite) {
          if (order.remaining === 0n || (side === "buy" ? level.price > order.limit : level.price < order.limit)) break;
          if (level.amount === 0n) continue;
          const amount = order.remaining < level.amount ? order.remaining : level.amount;
          level.amount -= amount;
          order.remaining -= amount;
          order.status = order.remaining === 0n ? "filled" : "partial";
          fills.push({id: `fill-${fills.length + 1}`, orderId: order.id, eventId: book.id, side,
            base: market.base, quote: market.quote, amount: decimal(amount), price: decimal(level.price),
            quoteTotal: decimal(amount * level.price, 14)});
        }
      }
    }
    return clone(fills.slice(start));
  }
  function snapshot() {
    return {version: 1, orders: [...orders.values()].map(serialize), fills: clone(fills),
      events: clone(events)};
  }

  // Rebuild projections from the event log rather than accepting derived fill/remaining data.
  if (saved !== undefined) {
    if (saved?.version !== 1 || !Array.isArray(saved.events)) throw new Error("Invalid paper ledger snapshot");
    for (const event of saved.events) {
      if (event?.type === "place") place(event.ticket);
      else if (event?.type === "cancel" && cancel(event.id)) continue;
      else if (event?.type === "match" && !seen.has(event.book?.id)) match(event.book);
      else throw new Error("Invalid paper ledger event");
    }
  }
  return {place, cancel, match, snapshot};
}
