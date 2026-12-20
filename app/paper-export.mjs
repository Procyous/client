const asset = ({ code, issuer }) => issuer ? { code, issuer } : { code };
const execution = ({ side, base, quote, amount, price, quoteTotal }) =>
  ({ side, base: asset(base), quote: asset(quote), amount, price, quoteTotal });

// This report is an offline audit view, not an import or a transaction format.
export function paperReport(snapshot, now = new Date()) {
  const { version, seeds, balances, orders, fills, feeBps = 0 } = snapshot;
  if (version !== 1 || ![seeds, balances, orders, fills].every(Array.isArray)) {
    throw new TypeError("Expected a paper account snapshot.");
  }
  const exportedAt = now.toISOString();
  const report = {
    format: "procyous-paper-session", version: feeBps ? 2 : 1, exportedAt, simulated: true,
    feeModel: feeBps ? { quoteFeeBps: feeBps, rounding: "cumulative-per-order-up-to-14-decimal-places" } : "not simulated", amountFormat: "decimal strings in each asset's units",
    startingBalances: seeds.map(({asset: a, balance}) => ({ asset: asset(a), balance })),
    balances: balances.map(({asset: a, total, held, available}) => ({ asset: asset(a), total, held, available })),
    orders: orders.map((order) => ({ id: order.id, ...execution(order), remaining: order.remaining, status: order.status })),
    fills: fills.map((fill) => ({ id: fill.id, orderId: fill.orderId, eventId: fill.eventId, ...execution(fill), ...(feeBps ? { quoteFee: fill.quoteFee } : {}) }))
  };
  return {
    filename: `procyous-paper-session-${exportedAt.replace(/[:.]/g, "-")}.json`,
    content: JSON.stringify(report, null, 2) + "\n"
  };
}

export function downloadPaperReport(snapshot) {
  const { filename, content } = paperReport(snapshot);
  const url = URL.createObjectURL(new Blob([content], { type: "application/json;charset=utf-8" }));
  const link = document.createElement("a");
  try {
    link.href = url;
    link.download = filename;
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    // Let the browser start reading the Blob before releasing it.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
