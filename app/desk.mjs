import { downloadPaperReport } from "./paper-export.mjs";
import { asset, assetKey, pairKey, fetchMarket, XLM, USDC } from "./market.mjs";
import { validateTicket } from "./ticket.mjs";
import { createPaperAccount } from "./paper-account.mjs";
import { createDemoMarket } from "./demo.mjs";
import { CANDLE_INTERVALS, fetchCandles } from "./candles.mjs";
import { renderCandles } from "./candle-chart.mjs";
import { discoverAssets, searchCode } from "./discovery.mjs";
import { createPriceAlerts } from "./price-alerts.mjs";

const $ = (id) => document.getElementById(id);
const separate = (a, b) => pairKey(a, b);
const defaults = { demo: [[XLM, USDC]], testnet: [], mainnet: [[XLM, USDC]] };
const demoMarket = createDemoMarket();
let network = "demo", selected, activeMarket, request, generation = 0, tick = 0, blotter = "orders";
let candleRequest, candleGeneration = 0, refreshTimer, renderedCandleKey;
const alerts = createPriceAlerts();
let assetRequest, assetPage;
const ledger = createPaperAccount([{ asset: XLM, balance: "1000" }, { asset: USDC, balance: "1000" }]);
let amendId;
function endAmendment() {
  amendId = undefined;
  $("ticket-submit").textContent = "Place paper order";
  $("reset-amend").hidden = true;
}
function renderFunds() {
  $("paper-funds").hidden = network !== "demo";
  if (network !== "demo") return;
  const { balances, orders, feeBps } = ledger.snapshot();
  $("paper-fee").checked = feeBps > 0;
  $("paper-fee").disabled = orders.length > 0;
  const balanceRows = balances.map(({ asset: a, available, held }) => [
    a.issuer ? node("span", `${a.code} · ${a.issuer.slice(-4)}`) : a.code, available, held
  ]);
  populate("paper-balances", balanceRows, 3, "No simulated funds.");
}
const elements = { refresh: $("refresh"), ticket: $("ticket-form"), message: $("ticket-message") };

function parseAsset(value) {
  const [code, issuer, ...extra] = value.trim().split(":");
  if (extra.length) throw new Error("Use a single colon between asset code and issuer.");
  return asset(code, issuer);
}

function loadPairs() {
  try {
    const value = JSON.parse(localStorage.getItem("procyous.watchlists.v1") || "{}");
    return Object.fromEntries(Object.keys(defaults).map((net) => {
      const list = Array.isArray(value[net]) ? value[net].slice(0, 24) : defaults[net];
      const pairs = new Map();
      for (const pair of list) {
        try {
          const [a, b] = pair.map((x) => asset(x.code, x.issuer));
          if (assetKey(a) !== assetKey(b)) pairs.set(separate(a, b), [a, b]);
        } catch { /* Ignore invalid saved entries. */ }
      }
      return [net, [...pairs.values()]];
    }));
  } catch {
    return Object.fromEntries(Object.entries(defaults).map(([net, pairs]) => [net, [...pairs]]));
  }
}
const watchlists = loadPairs();

function savePairs() {
  try { localStorage.setItem("procyous.watchlists.v1", JSON.stringify(watchlists)); }
  catch { $("pair-message").textContent = "Watchlist changes are available for this tab only."; }
}

function node(tag, value, className) {
  const el = document.createElement(tag);
  if (value != null) el.textContent = value;
  if (className) el.className = className;
  return el;
}
function button(value, action, className) {
  const out = node("button", value, className);
  out.type = "button";
  out.addEventListener("click", action);
  return out;
}
function resetDiscovery() {
  assetRequest?.abort();
  assetPage = undefined;
  $("asset-search").reset();
  $("asset-results").replaceChildren();
  $("asset-next").hidden = true;
  $("asset-status").textContent = "";
  $("asset-discovery").hidden = network === "demo";
  $("asset-discovery").open = false;
}

async function searchAssets(code, cursor = null) {
  assetRequest?.abort();
  const controller = new AbortController();
  assetRequest = controller;
  const { signal } = controller;
  assetPage = undefined;
  $("asset-status").textContent = "Searching Horizon…";
  $("asset-results").replaceChildren();
  $("asset-next").hidden = true;
  try {
    const { assets, nextCursor } = await discoverAssets(network, code, cursor, { signal });
    if (signal.aborted) return;
    const rows = $("asset-results");
    for (const match of assets) {
      const row = node("li");
      const choose = (side) => () => {
        $("pair-editor").open = true;
        const field = $("pair-form").elements.namedItem(side);
        field.value = assetKey(match);
        field.focus();
      };
      const actions = node("div", null, "discovery-actions");
      for (const side of ["base", "quote"]) actions.append(button(`Use as ${side}`, choose(side), "outline"));
      row.append(node("strong", match.code), node("code", match.issuer), actions);
      rows.append(row);
    }
    $("asset-status").textContent = assets.length
      ? `${assets.length} issued asset${assets.length === 1 ? "" : "s"} on this page.`
      : cursor ? "No more results." : "No issued assets match that code.";
    assetPage = nextCursor ? { code, cursor: nextCursor } : undefined;
    $("asset-next").hidden = !assetPage;
  } catch (error) {
    if (signal.aborted) return;
    $("asset-status").textContent = error.message;
    assetPage = cursor ? { code, cursor } : undefined;
    $("asset-next").hidden = !assetPage;
  }
}

function renderAlerts() {
  const list = $("alert-list");
  list.replaceChildren();
  for (const rule of alerts.list(network)) {
    const row = node("li"), selectedHere = selected && separate(...selected) === rule.market;
    const direction = rule.direction === "up" ? "↑" : "↓";
    const label = `${rule.market} · ${direction} ${rule.threshold}`;
    row.append(node("code", label));
    row.append(node("span", rule.hit ? `Reached at ${rule.hit}` : selectedHere ? "Watching" : "Paused (other market)", rule.hit ? "bid" : ""));
    const remove = button("Remove alert", () => { alerts.remove(rule.id); renderAlerts(); }, "outline");
    remove.setAttribute("aria-label", `Remove alert ${label}`);
    row.append(remove);
    list.append(row);
  }
}

function renderWatchlist() {
  const list = $("watchlist");
  list.replaceChildren();
  if (!watchlists[network].length) list.append(node("li", "Add a market to begin.", "table-empty"));
  for (const pair of watchlists[network]) {
    const [base, quote] = pair;
    const key = separate(base, quote);
    const item = node("li");
    const pick = button(`${base.code} / ${quote.code}`, () => selectPair(pair));
    pick.title = key;
    pick.setAttribute("aria-pressed", String(selected && separate(...selected) === key));
    const remove = button("×", () => {
      watchlists[network] = watchlists[network].filter((market) => separate(...market) !== key);
      savePairs();
      if (selected && separate(...selected) === key) selectPair(watchlists[network][0]);
      else renderWatchlist();
    }, "remove");
    remove.setAttribute("aria-label", `Remove ${base.code} / ${quote.code}`);
    item.append(pick, remove);
    list.append(item);
  }
}

function populate(tableId, matrix, cols, empty) {
  const body = $(tableId);
  body.replaceChildren();
  for (const row of matrix) {
    const tr = node("tr");
    row.forEach((value) => {
      const td = node("td");
      if (value instanceof Node) td.append(value);
      else td.textContent = value;
      if (typeof value === "string") td.title = value;
      tr.append(td);
    });
    body.append(tr);
  }
  if (!matrix.length) {
    const tr = node("tr"), td = node("td", empty, "table-empty");
    td.colSpan = cols;
    tr.append(td);
    body.append(tr);
  }
}

const limitPrecision = (decimal) => {
  if (!decimal) return "—";
  const n = Number(decimal);
  if (!Number.isFinite(n)) return "—";
  if (n > 0 && n < .000001) return n.toExponential(2);
  return Intl.NumberFormat("en-US", { maximumFractionDigits: 6, useGrouping: false }).format(n);
};
const time = (value) => {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isFinite(+date) ? date.toISOString().slice(11, 19) : "—";
};

function svg(type, attrs) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", type);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  return el;
}
function chart(trades) {
  const el = $("trade-chart");
  el.replaceChildren();
  el.setAttribute("aria-label", "Recent trade prices");
  $("candle-summary").hidden = true;
  $("candle-inspector").hidden = true;
  $("chart-empty").textContent = "No trades to chart yet.";
  const prices = [...trades].sort((a, b) => Date.parse(a.time) - Date.parse(b.time))
    .map((entry) => Number(entry.price)).filter((p) => p > 0 && Number.isFinite(p));
  $("chart-empty").hidden = prices.length >= 2;
  el.hidden = prices.length < 2;
  if (prices.length < 2) return;
  const lo = Math.min(...prices), hi = Math.max(...prices);
  const pad = hi === lo ? hi / 100 : (hi - lo) / 10;
  const spread = hi - lo + pad * 2;
  const points = prices.map((n, i) => [
    13 + (i / (prices.length - 1)) * 548,
    146 - ((n - lo + pad) / spread) * 127
  ]);
  for (let i = 0; i < 5; i++) {
    const y = 19 + i * 31.75;
    el.append(svg("line", { x1: 13, x2: 561, y1: y, y2: y, stroke: "#263747", "stroke-width": 1 }));
    const label = svg("text", { x: 572, y: y + 4, fill: "#98adbd", "font-size": 11, "font-family": "monospace" });
    label.textContent = limitPrecision(String(Math.max(0, hi + pad - i * spread / 4)));
    el.append(label);
  }
  const values = points.map((p) => p.join(",")).join(" ");
  el.append(svg("polygon", { points: `13,147 ${values} 561,147`, fill: "#234f48", opacity: ".48" }));
  el.append(svg("polyline", { points: values, fill: "none", stroke: "#70eecc", "stroke-width": 2, "stroke-linejoin": "round" }));
  const last = points.at(-1);
  el.append(svg("circle", { cx: last[0], cy: last[1], r: 3.5, fill: "#70eecc" }));
}

function renderMarket(market) {
  const bid = market?.bids?.[0]?.price, ask = market?.asks?.[0]?.price;
  $("last-price").textContent = limitPrecision(market?.trades?.[0]?.price);
  $("best-bid").textContent = limitPrecision(bid);
  $("best-ask").textContent = limitPrecision(ask);
  $("spread").textContent = bid && ask ? limitPrecision(String(Number(ask) - Number(bid))) : "—";
  for (const side of ["bids", "asks"]) {
    populate(side, (market?.[side] || []).slice(0, 8).map((l) => [limitPrecision(l.price), limitPrecision(l.amount)]), 2, "No levels");
  }
  populate("trades", (market?.trades || []).slice(0, 8).map((t) => [time(t.time), limitPrecision(t.price), limitPrecision(t.amount)]), 3, "No trades");
  if ($("chart-interval").value === "recent") chart(market?.trades || []);
}


function clearCandles() {
  candleRequest?.abort();
  ++candleGeneration;
}
async function refreshChart() {
  clearCandles();
  const interval = $("chart-interval").value;
  const recent = interval === "recent" || network === "demo";
  $("chart-kind").textContent = recent ? "RECENT EXECUTIONS" : "HORIZON TRADE AGGREGATIONS";
  if (recent) {
    renderedCandleKey = undefined;
    renderCandles();
    chart(activeMarket?.trades || []);
    $("chart-status").textContent = "";
    return;
  }
  if (!selected) {
    renderCandles();
    $("chart-status").textContent = "Select a market first.";
    return;
  }
  const id = candleGeneration, net = network, pair = selected;
  const candleKey = `${net}/${separate(...pair)}/${interval}`;
  candleRequest = new AbortController();
  const { signal } = candleRequest;
  if (candleKey !== renderedCandleKey) renderCandles();
  $("chart-empty").hidden = true;
  $("chart-status").textContent = "Loading historical trade buckets…";
  try {
    const { candles } = await fetchCandles(net, ...pair, interval, { signal });
    if (id !== candleGeneration) return;
    renderedCandleKey = candleKey;
    renderCandles(candles, CANDLE_INTERVALS[interval]);
    $("chart-status").textContent = `${candles.length} traded bucket${candles.length === 1 ? "" : "s"} · Missing time buckets are not filled with synthetic prices.`;
  } catch (error) {
    if (id !== candleGeneration || signal.aborted) return;
    renderedCandleKey = undefined;
    renderCandles();
    $("chart-empty").hidden = true;
    $("chart-status").textContent = `Couldn’t load historical prices. ${error.message}`;
  }
}
function updateRefreshTimer() {
  clearInterval(refreshTimer);
  if (network !== "demo" && selected && $("auto-refresh").checked && !document.hidden) {
    refreshTimer = setInterval(() => {
      if (!document.hidden && network !== "demo" && selected) void refresh();
    }, 30000);
  }
}

function setStatus(connection, marketText) {
  $("connection-status").textContent = connection;
  $("market-message").textContent = marketText;
}

async function refresh() {
  request?.abort();
  const expected = ++generation;
  activeMarket = undefined;
  const pair = selected;
  if ($("chart-interval").value !== "recent") void refreshChart();
  if (!pair) {
    renderMarket();
    setStatus(network === "testnet" ? "Testnet · no pair" : "No market selected", "Add an asset pair to load its market.");
    return;
  }
  const [base, quote] = pair;
  if (network === "demo") {
    activeMarket = demoMarket(pair, tick);
    renderMarket(activeMarket);
    setStatus("Demo · offline", `Synthetic snapshot ${tick + 1} · All prices and fills are simulated.`);
    return;
  }
  request = new AbortController();
  const net = network, name = net === "mainnet" ? "Mainnet" : "Testnet";
  const signal = request.signal;
  setStatus(`${name} · loading`, "Fetching the order book and recent trades from Stellar Horizon…");
  try {
    const data = await fetchMarket(net, base, quote, { signal });
    if (expected !== generation) return;
    activeMarket = data;
    renderMarket(data);
    if (!document.hidden && alerts.observe(net, separate(...pair), data.trades[0]).length) {
      $("alert-status").textContent = `Price alert reached on ${base.code} / ${quote.code}.`;
      renderAlerts();
    }
    setStatus(`${name} · Horizon`, `Snapshot at ${time(data.updatedAt)} UTC · Refresh for the latest data.`);
  } catch (error) {
    if (expected !== generation || signal.aborted) return;
    renderMarket();
    setStatus(`${name} · unavailable`, `Couldn’t load market data. ${error.message}`);
  }
}

function selectPair(pair) {
  selected = pair;
  renderedCandleKey = undefined;
  $("price-alerts").hidden = network === "demo";
  $("alert-form").hidden = !pair;
  $("alert-status").textContent = "";
  renderAlerts();
  clearCandles();
  const marketControlsHidden = network === "demo" || !pair;
  $("interval-control").hidden = marketControlsHidden;
  $("auto-control").hidden = marketControlsHidden;
  if (marketControlsHidden) {
    $("chart-interval").value = "recent";
    $("auto-refresh").checked = false;
  }
  $("chart-status").textContent = "";
  $("chart-kind").textContent = $("chart-interval").value === "recent" ? "RECENT EXECUTIONS" : "HORIZON TRADE AGGREGATIONS";
  updateRefreshTimer();
  $("paper-export").hidden = network !== "demo";
  $("paper-export-status").textContent = "";
  endAmendment();
  elements.ticket.reset();
  renderMarket();
  const h = $("pair-title"); h.replaceChildren();
  if (pair) {
    const [base, quote] = pair;
    h.append(base.code + " ", node("span", "/"), " " + quote.code);
    $("pair-id").textContent = [base, quote].map((x) => x.issuer ? `${x.code}: ${x.issuer}` : "Native XLM").join(" · ");
    $("amount-unit").textContent = base.code;
    $("price-unit").textContent = `${quote.code} per ${base.code}`;
  } else {
    h.textContent = "Select a market";
    $("pair-id").textContent = "";
  }
  $("ticket-fields").disabled = network !== "demo" || !pair;
  elements.refresh.disabled = !pair;
  $("mode-note").textContent = network === "demo"
    ? "Starts with 1,000 simulated XLM and 1,000 simulated USDC. No wallet or blockchain transactions."
    : "This network is read-only. Switch to Demo to practice with paper orders.";
  elements.message.textContent = "";
  $("total").textContent = "—";
  renderWatchlist();
  renderFunds();
  renderBlotter();
  void refresh();
}

function renderBlotter() {
  const { orders, fills } = ledger.snapshot();
  const filled = blotter === "fills";
  const keys = filled ? ["Order", "Market", "Side", "Amount", "Price", "Notional", "Quote fee"]
    : ["Order", "Market", "Side", "Amount", "Limit", "Remaining", "Status", "Action"];
  const tr = node("tr");
  keys.forEach((key) => { const th = node("th", key); th.scope = "col"; tr.append(th); });
  $("blotter-head").replaceChildren(tr);
  const pair = ({base, quote}) => `${base.code} / ${quote.code}`;
  const rows = (filled ? fills : orders).slice().reverse().map((entry) => {
    if (filled) return [entry.orderId, pair(entry), entry.side, entry.amount, entry.price, entry.quoteTotal, entry.quoteFee + " " + entry.quote.code];
    let action = "—";
    if (entry.status === "open" || entry.status === "partial") {
      const controls = node("span");
      const cancel = button("Cancel", () => {
        if (!ledger.cancel(entry.id)) return;
        if (entry.id === amendId) { endAmendment(); elements.ticket.reset(); $("total").textContent = "—"; }
        elements.message.textContent = `Canceled paper order ${entry.id}.`;
        renderFunds();
        renderBlotter();
      });
      cancel.setAttribute("aria-label", `Cancel paper order ${entry.id}`);
      const amend = button("Amend", () => {
        const base = asset(entry.base.code, entry.base.issuer || undefined);
        const quote = asset(entry.quote.code, entry.quote.issuer || undefined);
        selectPair([base, quote]);
        amendId = entry.id;
        elements.ticket.elements.side.value = entry.side;
        elements.ticket.elements.amount.value = entry.remaining;
        elements.ticket.elements.price.value = entry.price;
        $("ticket-submit").textContent = "Replace paper order";
        $("reset-amend").hidden = false;
        elements.message.textContent = `Replacing ${entry.id}. Amount is the new remaining quantity; the new order loses its old queue position.`;
        elements.ticket.dispatchEvent(new Event("input"));
        elements.ticket.elements.amount.focus();
      });
      amend.setAttribute("aria-label", `Amend paper order ${entry.id}`);
      amend.disabled = network !== "demo";
      cancel.disabled = network !== "demo";
      controls.append(amend, cancel);
      action = controls;
    }
    return [entry.id, pair(entry), entry.side, entry.amount, entry.price, entry.remaining, entry.status, action];
  });
  populate("blotter-body", rows, keys.length, filled ? "No paper fills yet." : "No paper orders yet.");
}

function ticket() {
  if (!selected) throw new Error("Select a market first.");
  const form = new FormData(elements.ticket);
  return { side: form.get("side"), amount: String(form.get("amount") ?? "").trim(),
    price: String(form.get("price") ?? "").trim(), base: selected[0], quote: selected[1] };
}

document.querySelectorAll("[data-network]").forEach((control) => control.addEventListener("click", () => {
  const next = control.dataset.network;
  if (next === network) return;
  network = next;
  resetDiscovery();
  $("price-alerts").open = false;
  $("chart-interval").value = "recent";
  $("auto-refresh").checked = false;
  document.querySelectorAll("[data-network]").forEach((b) => b.setAttribute("aria-pressed", String(b === control)));
  $("pair-message").textContent = "";
  selectPair(watchlists[network][0]);
}));
document.querySelectorAll("[data-blotter]").forEach((control) => control.addEventListener("click", () => {
  blotter = control.dataset.blotter;
  document.querySelectorAll("[data-blotter]").forEach((b) => b.setAttribute("aria-pressed", String(b === control)));
  renderBlotter();
}));
$("pair-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const form = new FormData(event.target);
  try {
    const base = parseAsset(form.get("base")), quote = parseAsset(form.get("quote"));
    if (assetKey(base) === assetKey(quote)) throw new Error("Choose two different assets.");
    if (!watchlists[network].some((pair) => separate(...pair) === separate(base, quote))) {
      if (watchlists[network].length >= 24) throw new Error("Remove a market before adding more than 24.");
      watchlists[network].push([base, quote]);
      $("pair-message").textContent = "";
      savePairs();
    }
    event.target.reset();
    selectPair([base, quote]);
  } catch (error) { $("pair-message").textContent = error.message; }
});
$("asset-search").addEventListener("submit", (event) => {
  event.preventDefault();
  if (network === "demo") return;
  try { void searchAssets(searchCode(new FormData(event.target).get("code"))); }
  catch (error) {
    assetRequest?.abort();
    assetPage = undefined;
    $("asset-results").replaceChildren();
    $("asset-next").hidden = true;
    $("asset-status").textContent = error.message;
  }
});
$("asset-next").addEventListener("click", () => {
  if (assetPage) void searchAssets(assetPage.code, assetPage.cursor);
});
$("alert-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (network === "demo" || !selected) return;
  const values = new FormData(event.target);
  try {
    alerts.add({ network, market: separate(...selected), direction: values.get("direction"),
      threshold: values.get("threshold").trim(), baseline: activeMarket?.trades[0] });
    event.target.reset();
    renderAlerts();
    $("alert-status").textContent = "Price alert added.";
  } catch (error) { $("alert-status").textContent = error.message; }
});
for (const interval of Object.keys(CANDLE_INTERVALS)) {
  const opt = node("option", interval);
  opt.value = interval;
  $("chart-interval").append(opt);
}
$("chart-interval").addEventListener("change", refreshChart);
$("auto-refresh").addEventListener("change", updateRefreshTimer);
document.addEventListener("visibilitychange", updateRefreshTimer);
$("paper-fee").addEventListener("change", () => {
  if (network === "demo") ledger.setFeeBps($("paper-fee").checked ? 10 : 0);
  renderFunds();
});
$("download-paper").addEventListener("click", () => {
  if (network !== "demo") return;
  try {
    downloadPaperReport(ledger.snapshot());
    $("paper-export-status").textContent = "Paper session download requested.";
  } catch {
    $("paper-export-status").textContent = "Couldn’t export the paper session.";
  }
});
elements.refresh.addEventListener("click", refresh);
elements.ticket.addEventListener("input", () => {
  try {
    const { quoteTotal, quote } = validateTicket(ticket());
    $("total").textContent = `${quoteTotal} ${quote.code}`;
  } catch { $("total").textContent = "—"; }
});
$("reset-amend").addEventListener("click", () => {
  endAmendment();
  elements.ticket.reset();
  $("total").textContent = "—";
  elements.message.textContent = "Amendment closed. The existing order is unchanged.";
});
elements.ticket.addEventListener("submit", (event) => {
  event.preventDefault();
  if (network !== "demo") return;
  try {
    if (ledger.snapshot().orders.length >= 500) throw new Error("Paper session limit reached. Reload to start a new session.");
    const original = amendId;
    const result = original ? ledger.amend(original, ticket()) : ledger.place(ticket());
    if (original) {
      endAmendment();
      elements.ticket.reset();
      $("total").textContent = "—";
      elements.message.textContent = `Paper order ${original} replaced by ${result.id}.`;
    } else {
      elements.message.textContent = `Paper order ${result.id} placed. Advance the demo market to match against a new snapshot.`;
    }
    renderFunds();
    renderBlotter();
  } catch (error) { elements.message.textContent = error.message; }
});
$("advance-demo").addEventListener("click", async () => {
  if (network !== "demo" || !selected) return;
  if (tick >= 999) {
    elements.message.textContent = "Demo session limit reached. Reload to start a new session.";
    return;
  }
  tick++;
  await refresh();
  if (network !== "demo" || !selected || !activeMarket) return;
  try {
    const [base, quote] = selected;
    const fills = ledger.match({ id: activeMarket.id, base, quote, bids: activeMarket.bids, asks: activeMarket.asks });
    elements.message.textContent = fills.length ? `${fills.length} simulated fill${fills.length === 1 ? "" : "s"}.` : "No paper orders crossed the new snapshot.";
    renderFunds();
    renderBlotter();
  } catch (error) { elements.message.textContent = error.message; }
});
renderBlotter();
selectPair(watchlists.demo[0]);
