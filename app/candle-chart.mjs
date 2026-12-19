import { sma } from "./studies.mjs";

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
let list = [], resolution, selected = 0;
byId("candle-position").addEventListener("input", () => {
  selected = Number(byId("candle-position").value);
  draw();
});
byId("candle-study").addEventListener("change", draw);

export function renderCandles(buckets = [], intervalWidth) {
  const pinned = selected < list.length - 1 ? list[selected]?.time : undefined;
  const sameInterval = resolution === intervalWidth;
  resolution = intervalWidth;
  list = buckets.slice(-120);
  const retained = sameInterval && pinned ? list.findIndex((c) => c.time === pinned) : -1;
  selected = retained >= 0 ? retained : Math.max(0, list.length - 1);
  draw();
}
function draw() {
  const root = byId("trade-chart"), empty = byId("chart-empty"), summary = byId("candle-summary");
  const position = byId("candle-position"), reading = byId("study-reading");
  byId("candle-inspector").hidden = !list.length;
  root.replaceChildren();
  summary.hidden = !list.length;
  empty.textContent = "No trade buckets in the selected interval.";
  empty.hidden = list.length > 0;
  root.hidden = !list.length;
  root.setAttribute("aria-label", "Stellar order-book trade candles, oldest to newest");
  if (!list.length) { reading.textContent = ""; return; }

  const last = list.at(-1), sample = list[selected];
  const length = Number(byId("candle-study").value);
  const values = length && resolution ? sma(list, resolution, length) : [];
  position.max = String(list.length - 1);
  position.value = String(selected);
  position.disabled = list.length === 1;
  position.setAttribute("aria-valuetext", `${timeLabel(sample.time)}; close ${sample.close}`);
  byId("candle-time").textContent = timeLabel(sample.time);
  reading.textContent = !length ? "" : values[selected] == null
    ? `SMA ${length}: needs ${length} consecutive completed candles.`
    : `SMA ${length}: ${formatted(values[selected])} quote per base.`;
  for (const key of ["open","high","low","close","volume"]) {
    const output = byId("candle-" + key);
    output.textContent = formatted(Number(sample[key]));
    output.title = sample[key];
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
  const xAt = (bucket) => t0 === t1 ? 286 : 13 + bar / 2 + ((Date.parse(bucket.time) - t0) / (t1 - t0)) * (548 - bar);
  const cursor = xAt(sample);
  root.append(el("line", { x1: cursor, x2: cursor, y1: 15, y2: 150, stroke: "#98adbd", "stroke-dasharray": "2 3" }));
  for (const bucket of list) {
    const x = xAt(bucket);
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
  let points = [];
  const flush = () => {
    if (points.length > 1) root.append(el("polyline", { class: "study-line", points: points.join(" "), fill: "none", stroke: "#f9cc76", "stroke-width": 2 }));
    else if (points.length) {
      const [cx, cy] = points[0].split(",");
      root.append(el("circle", { class: "study-line", cx, cy, r: 2.5, fill: "#f9cc76" }));
    }
    points = [];
  };
  values.forEach((value, i) => {
    if (value == null) flush();
    else points.push(`${xAt(list[i])},${y(value)}`);
  });
  flush();
}
