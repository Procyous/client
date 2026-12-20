import { asset, assetKey } from "./market.mjs";
import { validateAccount } from "./portfolio.mjs";
import { loadTestnetDraftAccount, loadTestnetOffers, refreshTestnetOffer } from "./testnet-source.mjs";
import { buildUnsignedOrder, buildUnsignedCancellation } from "./testnet-orders.mjs";

const $ = (id) => document.getElementById(id);
const lookup = $("draft-account");
const ticket = $("new-draft");
let account, offers = [], nextCursor, control = new AbortController(), generation = 0, draft, expiryTimer, preparing = false;

function assetInput(value) {
  const [code, issuer, ...extra] = String(value).trim().split(":");
  if (extra.length) throw new Error("Use one colon between the asset code and issuer.");
  return asset(code, issuer);
}
function clearDraft() {
  draft = undefined;
  clearTimeout(expiryTimer);
  $("draft-result").hidden = true;
  $("draft-xdr").value = "";
}
function start() {
  control.abort();
  control = new AbortController();
  generation++;
  preparing = false;
  return { generation, signal: control.signal };
}
function message(text) { $("draft-status").textContent = text; }

function renderOffers() {
  const body = $("draft-offers");
  body.replaceChildren();
  $("draft-more").hidden = !nextCursor || offers.length >= 100;
  if (!offers.length) {
    const c = body.insertRow().insertCell();
    c.colSpan = 4; c.className = "table-empty"; c.textContent = "No offers found for this account.";
  }
  for (const offer of offers) {
    const row = body.insertRow();
    row.insertCell().textContent = offer.offerId;
    for (const asset of [offer.selling, offer.buying]) {
      const cell = row.insertCell();
      cell.textContent = asset?.code ?? "Unsupported";
      if (asset) cell.title = assetKey(asset);
    }
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Prepare cancel";
    button.setAttribute("aria-label", `Prepare cancellation of offer ${offer.offerId}`);
    button.disabled = !offer.selling || !offer.buying;
    button.addEventListener("click", () => prepare(null, offer));
    row.insertCell().append(button);
  }
}

function showDraft(result, fields) {
  draft = result;
  const dl = $("draft-summary");
  dl.replaceChildren();
  for (const [label, value] of [
    ["Network", "Stellar Testnet"], ["Source", result.account], ["Operation", result.operation],
    ["Fee limit", `${result.fee} stroops`], ["Expires", result.expiresAt], ...fields
  ]) {
    const block = document.createElement("div");
    const dt = document.createElement("dt"), dd = document.createElement("dd");
    dt.textContent = label; dd.textContent = value; block.append(dt, dd); dl.append(block);
  }
  $("draft-xdr").value = result.xdr;
  $("draft-copy").disabled = false;
  $("draft-result").hidden = false;
  expiryTimer = setTimeout(() => {
    if (draft !== result) return;
    clearDraft();
    message("The unsigned draft expired. Prepare a new one.");
  }, Math.max(0, Date.parse(result.expiresAt) - Date.now()));
  message("Unsigned Testnet draft ready for review. Nothing was submitted.");
}

async function prepare(order, offer) {
  if (!account) return;
  clearDraft();
  const current = account, guard = start();
  preparing = true;
  try {
    message("Checking current Testnet account sequence…");
    const latest = await loadTestnetDraftAccount(current, { signal: guard.signal });
    if (guard.generation !== generation) return;
    if (offer) {
      const verified = await refreshTestnetOffer(current, offer, { signal: guard.signal });
      if (guard.generation !== generation) return;
      showDraft(buildUnsignedCancellation({ account: current, sequence: latest.sequence, offer: verified }), [
        ["Action", "Cancel existing offer"], ["Offer ID", verified.offerId], ["Sequence", String(BigInt(latest.sequence) + 1n)],
        ["Selling", assetKey(verified.selling)], ["Buying", assetKey(verified.buying)]
      ]);
    } else {
      showDraft(buildUnsignedOrder({ ...order, account: current, sequence: latest.sequence }), [
        ["Side", `${order.side} base asset`], ["Sequence", String(BigInt(latest.sequence) + 1n)], ["Base asset", assetKey(order.base)], ["Quote asset", assetKey(order.quote)],
        ["Amount (base)", order.amount], ["Maximum buy / minimum sell price", `${order.price} quote per base`]
      ]);
    }
  } catch (error) {
    if (guard.generation === generation && !guard.signal.aborted) message(error.message || "The draft couldn’t be prepared.");
  } finally {
    if (guard.generation === generation) preparing = false;
  }
}

lookup.elements.account.addEventListener("input", () => {
  start();
  account = undefined;
  clearDraft();
  $("draft-workspace").hidden = true;
  $("draft-account-status").textContent = "Load the edited Testnet account to continue.";
});
lookup.addEventListener("submit", async (event) => {
  event.preventDefault();
  const guard = start();
  account = undefined;
  clearDraft();
  $("draft-workspace").hidden = true;
  try {
    const address = validateAccount(lookup.elements.account.value.trim());
    $("draft-account-status").textContent = "Reading the public account from Testnet Horizon…";
    const result = await loadTestnetDraftAccount(address, { signal: guard.signal });
    if (guard.generation !== generation) return;
    account = result.account; offers = []; nextCursor = undefined;
    $("draft-workspace").hidden = false;
    $("draft-account-status").textContent = `Loaded Testnet account ${account}.`;
    renderOffers();
    message("Loading the first page of active Testnet offers…");
    const page = await loadTestnetOffers(account, { signal: guard.signal });
    if (guard.generation !== generation) return;
    offers = page.offers; nextCursor = page.nextCursor;
    renderOffers();
    message("Select an order or prepare a cancellation. All drafts are unsigned.");
  } catch (error) {
    if (guard.generation !== generation || guard.signal.aborted) return;
    if (account) message(error.message || "Couldn’t load active Testnet offers.");
    else $("draft-account-status").textContent = error.message || "Couldn’t read the Testnet account.";
  }
});

ticket.addEventListener("input", () => {
  if (!draft && !preparing) return;
  start();
  clearDraft();
  message("Order changed. Prepare a new unsigned draft.");
});
ticket.addEventListener("submit", (event) => {
  event.preventDefault();
  clearDraft();
  const fields = new FormData(ticket);
  try {
    const base = assetInput(fields.get("base")), quote = assetInput(fields.get("quote"));
    if (assetKey(base) === assetKey(quote)) throw new Error("Select distinct assets.");
    const amount = String(fields.get("amount")).trim(), price = String(fields.get("price")).trim();
    if (![amount, price].every((v) => /^\d{1,19}(?:\.\d{1,7})?$/.test(v) && /[1-9]/.test(v))) {
      throw new Error("Amount and price must be positive decimals with at most seven places.");
    }
    void prepare({ side: fields.get("side"), base, quote, amount, price });
  } catch (error) { message(error.message); }
});

$("draft-more").addEventListener("click", async () => {
  if (!account || !nextCursor) return;
  const guard = start();
  const more = $("draft-more"); more.disabled = true;
  try {
    const page = await loadTestnetOffers(account, { signal: guard.signal, cursor: nextCursor });
    if (guard.generation !== generation) return;
    const ids = new Set(offers.map((o) => o.offerId));
    offers = offers.concat(page.offers.filter((o) => !ids.has(o.offerId))).slice(0, 100);
    nextCursor = page.nextCursor;
    renderOffers();
  } catch (error) {
    if (guard.generation === generation && !guard.signal.aborted) message(error.message || "Couldn’t load more offers.");
  } finally { more.disabled = false; }
});

$("draft-copy").addEventListener("click", async () => {
  if (!draft || Date.parse(draft.expiresAt) <= Date.now()) return;
  try {
    await navigator.clipboard.writeText(draft.xdr);
    message("Copied unsigned Testnet XDR. Nothing was submitted.");
  } catch {
    $("draft-xdr").select();
    message("Clipboard permission unavailable. The unsigned XDR is selected for manual copying.");
  }
});
