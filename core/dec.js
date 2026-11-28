// Exact decimal helpers. Prices are BigInt scaled by 1e8 so no float ever decides a market.
export const SCALE = 100_000_000n;

/** Parse "70.62", "59217.4" or a JS number string into a BigInt scaled by 1e8, or null. */
export function parseScaled(value) {
  const s = String(value).trim();
  const m = /^(\d{1,12})(?:\.(\d{1,12}))?$/.exec(s);
  if (!m) return null;
  const frac = (m[2] ?? "").padEnd(8, "0");
  // More than 8 decimals: truncate (venues never send more than 8).
  return BigInt(m[1]) * SCALE + BigInt(frac.slice(0, 8));
}

/** Round a scaled value half-up to `dp` decimals (0..8) and keep the scale. */
export function roundScaled(v, dp) {
  const unit = 10n ** BigInt(8 - dp);
  return ((v + unit / 2n) / unit) * unit;
}

/** Format a scaled value with exactly `dp` decimals (dp 0..8). Rounds half-up. */
export function formatScaled(v, dp = 4) {
  const r = roundScaled(v, dp);
  const whole = r / SCALE;
  if (dp === 0) return whole.toString();
  const frac = (r % SCALE).toString().padStart(8, "0").slice(0, dp);
  return `${whole}.${frac}`;
}

/** Median of a non-empty BigInt array. Even length: floor of the mean of the middle two. */
export function medianScaled(values) {
  const a = [...values].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
  const n = a.length;
  if (n === 0) throw new Error("median of nothing");
  return n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2n;
}

/** |a-b| / ref in basis points, as a BigInt rounded down. */
export function bpsDiff(a, b, ref) {
  const d = a > b ? a - b : b - a;
  return (d * 10_000n) / ref;
}
