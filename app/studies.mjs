// Calculation for display only; never used for order entry or settlement.
export function sma(candles, resolution, length) {
  if (!Number.isSafeInteger(resolution) || resolution < 1 || !Number.isSafeInteger(length) || length < 1) {
    throw new RangeError("Invalid study window.");
  }
  let last, sum = 0;
  const window = [];
  return candles.map((candle) => {
    const time = Date.parse(candle.time);
    const close = Number(candle.close);
    if (!Number.isFinite(time) || !Number.isFinite(close) || close <= 0) {
      window.length = 0;
      sum = 0;
      last = undefined;
      return null;
    }
    if (time - last !== resolution) { window.length = 0; sum = 0; }
    last = time;
    window.push(close);
    sum += close;
    if (window.length > length) sum -= window.shift();
    return window.length === length ? sum / length : null;
  });
}
