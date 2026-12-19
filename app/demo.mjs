import { pairKey } from "./market.mjs";

export function createDemoMarket(demoTime = Date.now()) {
  const demoMarkets = new Map();
  return function demoMarket(pair, version) {
    const key = pairKey(...pair);
    if (!demoMarkets.has(key)) demoMarkets.set(key, demoMarkets.size + 1);
    const hash = [...key].reduce((acc, char) => (acc * 31 + char.charCodeAt(0)) >>> 0, 0);
    const center = 0.118 + (hash % 200) / 100000 + Math.sin(version * 0.66) / 1000;
    const bids = [], asks = [];
    for (let i = 0; i < 9; i++) {
      bids.push({ price: (center - .0004 - i * .0003).toFixed(6), amount: String(120 + i * 43) });
      asks.push({ price: (center + .0004 + i * .0003).toFixed(6), amount: String(100 + i * 31) });
    }
    const updated = demoTime + version * 15000;
    const trades = Array.from({ length: 38 }, (_, i) => ({
      time: new Date(updated - 15000 * i).toISOString(),
      price: (center + .0006 * Math.sin((version - i) / 3) + .0003 * Math.sin(i * 2.71)).toFixed(6),
      amount: String(19 + (i * 29 % 95)),
      side: "unknown"
    }));
    return { id: `demo:${demoMarkets.get(key)}:${version}`, bids, asks, trades, updatedAt: new Date(updated).toISOString() };
  };
}
