import { NETWORKS, asset } from "./market.mjs";
import { validateAccount, fetchPortfolioPage } from "./portfolio.mjs";

export async function loadTestnetDraftAccount(value, { signal, fetchImpl = globalThis.fetch } = {}) {
  const account = validateAccount(value);
  const url = new URL(`/accounts/${account}`, NETWORKS.testnet.horizon);
  const timeout = AbortSignal.timeout(12000);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  combined.throwIfAborted();
  const response = await fetchImpl(url.href, { method: "GET", credentials: "omit", redirect: "error",
    headers: { Accept: "application/json" }, signal: combined, cache: "no-store" });
  if (!response.ok) {
    if (response.status === 404) throw new Error("Account not found on Stellar Testnet.");
    if (response.status === 429) throw new Error("Testnet Horizon is rate limiting requests. Try again shortly.");
    throw new Error(`Testnet Horizon request failed (HTTP ${response.status}).`);
  }
  const data = await response.json();
  combined.throwIfAborted();
  const sequence = data?.sequence;
  if (data?.account_id !== account || typeof sequence !== "string" || !/^(?:[1-9][0-9]{0,18})$/.test(sequence)
    || BigInt(sequence) >= 9223372036854775807n) {
    throw new Error("Testnet Horizon returned an invalid account or sequence.");
  }
  return { account, sequence, readAt: Date.now() };
}

export async function loadTestnetOffers(value, { signal, fetchImpl = globalThis.fetch, cursor } = {}) {
  const seller = validateAccount(value);
  const result = await fetchPortfolioPage("testnet", seller, "offers", { cursor, signal, fetchImpl, limit: 20 });
  return { offers: result.records.map((o) => ({
    seller, offerId: o.id, selling: o.selling.asset, buying: o.buying.asset, price: o.priceR, amount: o.amount
  })), nextCursor: result.nextCursor };
}

// Re-read the exact offer before preparing a cancellation. Ignore Horizon's
// link fields and never route a signing or submission request to this service.
export async function refreshTestnetOffer(account, previous, { signal, fetchImpl = globalThis.fetch } = {}) {
  const seller = validateAccount(account);
  const id = previous?.offerId;
  if (typeof id !== "string" || !/^[1-9][0-9]{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n) {
    throw new Error("Invalid offer ID.");
  }
  const signals = [AbortSignal.timeout(12000)];
  if (signal) signals.push(signal);
  const combined = AbortSignal.any(signals);
  combined.throwIfAborted();
  const url = new URL(`/offers/${id}`, NETWORKS.testnet.horizon);
  const response = await fetchImpl(url.href, { method: "GET", credentials: "omit", redirect: "error",
    headers: { Accept: "application/json" }, signal: combined, cache: "no-store" });
  if (!response.ok) {
    if (response.status === 404) throw new Error("This Testnet offer no longer exists.");
    throw new Error(`Testnet offer request failed (HTTP ${response.status}).`);
  }
  const data = await response.json();
  combined.throwIfAborted();
  const key = (a) => a?.asset_type === "native" ? asset("XLM")
    : asset(a?.asset_code, a?.asset_issuer);
  const same = (a, b) => a?.code === b?.code && (a?.issuer ?? null) === (b?.issuer ?? null);
  const selling = key(data?.selling), buying = key(data?.buying);
  const price = data?.price_r, amount = data?.amount;
  if (data?.seller !== seller || data?.paging_token !== id || !same(selling, previous.selling)
    || !same(buying, previous.buying) || price?.n !== previous.price?.n || price?.d !== previous.price?.d
    || amount !== previous.amount) {
    throw new Error("This offer changed. Reload the Testnet account and review it again.");
  }
  return { seller, offerId: id, selling, buying, price, amount };
}
