const byId = (id) => document.getElementById(id);

function el(type, attrs) {
  const value = document.createElementNS("http://www.w3.org/2000/svg", type);
  for (const [key, attr] of Object.entries(attrs)) value.setAttribute(key, String(attr));
  return value;
}
function formatted(value) {
  if (value === 0) return "0";
  if (Math.abs(value) < 0.000001) return value.toExponential(2);
  return Intl.NumberFormat("en-US", { maximumFractionDigits: 6, useGrouping: false }).format(value);
}
function timeLabel(value) {
  const stamp = new Date(value);
  return Number.isFinite(+stamp) ? stamp.toISOString().slice(0, 16).replace("T", " ") + " UTC" : "—";
}
export function renderCandles(buckets = []) {
  const root = byId("trade-chart"), empty = byId("chart-empty"), summary = byId("candle-summary");
  const list = buckets.slice(-120);
  root.replaceChildren();
  summary.hidden = !list.length;
  empty.textContent = "No trade buckets in the selected interval.";
  empty.hidden = list.length > 0;
  root.hidden = !list.length;
  root.setAttribute("aria-label", "Stellar order-book trade candles, oldest to newest");
  if (!list.length) return;

  const last = list.at(-1);
  byId("candle-time").textContent = timeLabel(last.time);
  for (const key of ["open","high","low","close","volume"]) {
    const output = byId("candle-" + key);
    output.textContent = formatted(Number(last[key]));
    output.title = last[key];
  }
  const lo = Math.min(...list.map((x) => Number(x.low)));
  const hi = Math.max(...list.map((x) => Number(x.high)));
  const pad = hi === lo ? hi / 100 : (hi - lo) / 10;
  const span = hi - lo + 2 * pad;
  const y = (v) => 146 - (Number(v) - lo + pad) * 127 / span;
  for (let i = 0; i < 5; i++) {
    const gy = 19 + i * 31.75;
    root.append(el("line", { x1: 13, x2: 561, y1: gy, y2: gy, stroke: "#263747", "stroke-width": 1 }));
    const label = el("text", { x: 568, y: gy + 4, fill: "#98adbd", "font-size": 11, "font-family": "monospace" });
    label.textContent = formatted(Math.max(0, hi + pad - i * span / 4));
    root.append(label);
  }
  const t0 = +new Date(list[0].time), t1 = +new Date(last.time);
  const bar = Math.min(26, 350 / list.length);
  for (const bucket of list) {
    const x = t0 === t1 ? 286 : 13 + bar / 2 + ((+new Date(bucket.time) - t0) / (t1 - t0)) * (548 - bar);
    const up = Number(bucket.close) >= Number(bucket.open);
    const color = up ? "#70eecc" : "#ff9aab";
    const open = y(bucket.open), close = y(bucket.close);
    const group = el("g", {});
    const label = el("title", {});
    label.textContent = `${timeLabel(bucket.time)}; open ${bucket.open}, high ${bucket.high}, low ${bucket.low}, close ${bucket.close}; base volume ${bucket.volume}`;
    group.append(label,
      el("line", { x1: x, x2: x, y1: y(bucket.high), y2: y(bucket.low), stroke: color, "stroke-width": 1.35 }),
      el("rect", { x: x - bar / 2, y: Math.min(open, close), width: bar, height: Math.max(1, Math.abs(open - close)), fill: color, rx: 1 })
    );
    root.append(group);
  }
}
