const scale = 27;
function units(value) {
  if (typeof value !== "string" || !/^\d{1,18}(?:\.\d{1,27})?$/.test(value)) return 0n;
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole + fraction.padEnd(scale, "0"));
}
function at(trade) { return typeof trade?.time === "string" ? Date.parse(trade.time) : NaN; }

export function createPriceAlerts() {
  const rules = new Map();
  let nextId = 0;
  return {
    add({ network, market, direction, threshold, baseline }) {
      if (network !== "mainnet" && network !== "testnet") throw new Error("Price alerts require a live-data market.");
      if (!market || !["up", "down"].includes(direction) || !units(threshold)) throw new Error("Enter a positive price threshold.");
      if (rules.size >= 12) throw new Error("Remove an alert before adding more than 12.");
      const id = ++nextId;
      rules.set(id, { id, network, market, direction, threshold, last: at(baseline), prior: units(baseline?.price) || null });
      return id;
    },
    remove(id) { return rules.delete(id); },
    list(network) { return [...rules.values()].filter((rule) => rule.network === network).map(({last, prior, ...rule}) => rule); },
    observe(network, market, trade) {
      const stamped = at(trade), price = units(trade?.price);
      if (!Number.isFinite(stamped) || !price) return [];
      const hits = [];
      for (const rule of rules.values()) {
        if (rule.network !== network || rule.market !== market || rule.hit || stamped <= rule.last) continue;
        const threshold = units(rule.threshold);
        const crossed = rule.prior !== null && (rule.direction === "up"
          ? rule.prior < threshold && price >= threshold
          : rule.prior > threshold && price <= threshold);
        rule.last = stamped;
        rule.prior = price;
        if (crossed) {
          rule.hit = trade.price;
          hits.push(rule.id);
        }
      }
      return hits;
    }
  };
}
