import { fetchPortfolio, fetchPortfolioPage, validateAccount } from "./portfolio.mjs";

const $ = (id) => document.getElementById(id);
const form = $("portfolio-form"), accountSections = $("account-sections");
const labels = { mainnet: "Mainnet", testnet: "Testnet" };
const showMax = 500;
let controller, view, requestId = 0;
const pending = new Set();

function status(text) { $("portfolio-status").textContent = text; }
function shortId(value) {
  return typeof value === "string" && value.length > 23
    ? { text: value.slice(0, 9) + "…" + value.slice(-7), title: value }
    : (value ?? "—");
}
function isoUtc(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isFinite(+date) ? date.toISOString().slice(0, 19).replace("T", " ") : "—";
}
function assetName(entry) {
  if (entry?.kind === "pool" || entry?.poolId) {
    const id = entry.poolId;
    return { text: id ? `Pool share · ${id.slice(0, 8)}…` : "Pool share", title: id };
  }
  if (!entry?.asset) return "—";
  const { code, issuer } = entry.asset;
  return issuer ? { text: `${code} · ${issuer.slice(0, 5)}…${issuer.slice(-4)}`, title: `${code}:${issuer}` }
    : code;
}

function tradeAmount(entry) {
  const label = assetName(entry);
  return typeof label === "object"
    ? { text: `${entry.amount} ${label.text}`, title: `${entry.amount} ${label.title}` }
    : `${entry.amount} ${label}`;
}
function table(id, rows, cols, empty) {
  const target = $(id);
  target.replaceChildren();
  if (!rows.length) {
    const row = target.insertRow(), cell = row.insertCell();
    cell.colSpan = cols;
    cell.className = "table-empty";
    cell.textContent = empty;
  }
  for (const values of rows) {
    const row = target.insertRow();
    for (const value of values) {
      const cell = row.insertCell();
      cell.textContent = typeof value === "object" && value ? value.text : (value ?? "—");
      if (value?.title) cell.title = value.title;
    }
  }
}

function render() {
  accountSections.hidden = !view;
  if (!view) return;

  $("account-network").textContent = labels[view.network];
  $("account-summary").textContent = `${view.account} · Snapshot ${isoUtc(view.updatedAt)} UTC`;
  table("account-balances", view.balances.map((entry) => [
    assetName(entry), entry.balance, entry.limit, entry.sellingLiabilities
  ]), 4, "No balances were returned.");
  table("account-offers", view.offers.records.map((entry) => [
    entry.id, assetName(entry.selling), assetName(entry.buying), entry.amount, entry.price
  ]), 5, "No open offers.");
  table("account-transactions", view.transactions.records.map((entry) => [
    shortId(entry.hash), isoUtc(entry.time), shortId(entry.sourceAccount), entry.successful ? "Succeeded" : "Failed"
  ]), 4, "No transactions returned.");
  const fills = view.trades;
  $("trades-table").hidden = !fills;
  if (fills) table("account-trades", fills.records.map((entry) => [
    isoUtc(entry.time), tradeAmount(entry.sent), tradeAmount(entry.received),
    entry.pool ? { text: "Liquidity pool", title: entry.pool } : entry.self ? "Order book · Both sides" : "Order book"
  ]), 4, "No trade fills returned for this account.");
  const moreTrades = $("more-trades");
  moreTrades.textContent = fills ? "More trade fills" : "Load trade fills";
  moreTrades.disabled = pending.has("trades");
  moreTrades.hidden = Boolean(fills && (!fills.nextCursor || fills.records.length >= showMax));
  for (const kind of ["offers", "transactions"]) {
    const control = $("more-" + kind);
    control.hidden = !view[kind].nextCursor || view[kind].records.length >= showMax;
    control.disabled = pending.has(kind);
  }
}

function invalidate() {
  controller?.abort();
  controller = new AbortController();
  view = undefined;
  ++requestId;
  pending.clear();
  $("trades-status").textContent = "";
  render();
}
form.elements.network.addEventListener("change", () => {
  invalidate();
  status("Load an account on the selected network.");
});
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  invalidate();
  const network = form.elements.network.value;
  const generation = requestId;
  const signal = controller.signal;
  try {
    const account = validateAccount(form.elements.address.value.trim());
    status(`Loading the public account on ${labels[network]}…`);
    const result = await fetchPortfolio(network, account, { signal });
    if (generation !== requestId) return;
    view = { ...result, network };
    render();
    status(`Loaded ${view.balances.length} balance entries on ${labels[network]}.`);
  } catch (error) {
    if (generation !== requestId || signal.aborted) return;
    status(error.message || "Couldn’t load that public account.");
  }
});

for (const kind of ["offers", "transactions"]) {
  $("more-" + kind).addEventListener("click", async () => {
    if (!view?.[kind].nextCursor || pending.has(kind)) return;
    const current = view, id = requestId, signal = controller.signal;
    pending.add(kind);
    render();
    try {
      const page = await fetchPortfolioPage(current.network, current.account, kind, {
        cursor: current[kind].nextCursor, signal
      });
      if (id !== requestId) return;
      const seen = new Set(current[kind].records.map((entry) => entry.cursor));
      const additions = page.records.filter((entry) => {
        if (seen.has(entry.cursor)) return false;
        seen.add(entry.cursor);
        return true;
      });
      current[kind].records = [...current[kind].records, ...additions].slice(0, showMax);
      current[kind].nextCursor = page.nextCursor;
      status(`Showing ${current[kind].records.length} ${kind} on ${labels[current.network]}.`);
    } catch (error) {
      if (id !== requestId || signal.aborted) return;
      status(error.message || `Couldn’t load more ${kind}.`);
    } finally {
      if (id === requestId) {
        pending.delete(kind);
        render();
      }
    }
  });
}

$("more-trades").addEventListener("click", async () => {
  if (!view || pending.has("trades") || (view.trades && !view.trades.nextCursor)) return;
  const current = view, id = requestId, signal = controller.signal;
  const message = $("trades-status");
  pending.add("trades");
  message.textContent = "Loading trade fills…";
  render();
  try {
    const page = await fetchPortfolioPage(current.network, current.account, "trades", {
      cursor: current.trades?.nextCursor, signal
    });
    if (id !== requestId) return;
    const records = [...(current.trades?.records ?? []), ...page.records].slice(0, showMax);
    current.trades = { records, nextCursor: page.nextCursor };
    const limitReached = records.length >= showMax;
    message.textContent = records.length
      ? `Showing ${records.length} trade fills.${limitReached ? " Display limit reached." : ""}`
      : "No trade fills returned.";
  } catch (error) {
    if (id === requestId && !signal.aborted) message.textContent = error.message || "Couldn’t load trade fills.";
  } finally {
    if (id === requestId) {
      pending.delete("trades");
      render();
    }
  }
});
