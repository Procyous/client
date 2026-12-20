import { asset, NETWORKS } from "./market.mjs";

const pageSize = 12;
export function searchCode(value) {
  const code = typeof value === "string" ? value.trim() : "";
  if (!/^[a-zA-Z0-9]{1,12}$/.test(code)) throw new Error("Enter an exact asset code (1–12 letters or digits).");
  return code;
}

function assetType(code) {
  return code.length <= 4 ? "credit_alphanum4" : "credit_alphanum12";
}
function tokenFor(a) {
  return [a.code, a.issuer, assetType(a.code)].join("_");
}

export async function discoverAssets(network, code, cursor, { signal, fetchImpl = globalThis.fetch } = {}) {
  if (!Object.hasOwn(NETWORKS, network)) throw new Error("Select Mainnet or Testnet to search.");
  code = searchCode(code);
  if (cursor != null && !new RegExp("^" + code + "_G[A-Z2-7]{55}_" + assetType(code) + "$").test(cursor)) {
    throw new Error("Invalid asset page cursor.");
  }
  const url = new URL("/assets", NETWORKS[network].horizon);
  url.search = new URLSearchParams({ asset_code: code, limit: String(pageSize), order: "asc" });
  if (cursor) url.searchParams.set("cursor", cursor);
  const timeout = AbortSignal.timeout(12000);
  const requestSignal = signal ? AbortSignal.any([timeout, signal]) : timeout;
  requestSignal.throwIfAborted();
  const response = await fetchImpl(url.href, {
    method: "GET", credentials: "omit", redirect: "error", cache: "no-store",
    headers: { Accept: "application/json" }, signal: requestSignal
  });
  if (!response.ok) throw new Error(response.status === 429
    ? "Horizon is rate limiting requests. Try again shortly." : `Horizon request failed (HTTP ${response.status}).`);
  const records = (await response.json())?._embedded?.records;
  requestSignal.throwIfAborted();
  if (!Array.isArray(records) || records.length > pageSize) throw new Error("Invalid Horizon asset page.");
  const seen = new Set();
  const assets = records.map((record) => {
    if (record?.asset_type !== assetType(code) || record.asset_code !== code) throw new Error("Horizon returned an unrelated asset.");
    const match = asset(record.asset_code, record.asset_issuer);
    const token = tokenFor(match);
    if (token !== record.paging_token || seen.has(token) || (cursor && token <= cursor)) throw new Error("Invalid Horizon asset page cursor.");
    seen.add(token);
    return match;
  });
  return { assets, nextCursor: assets.length === pageSize ? tokenFor(assets.at(-1)) : null };
}
