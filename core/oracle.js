// The price rule. Same code runs in the keeper, in the browser verifier and in the CLI.
//
//   price(asset, t)  t = a minute boundary.
//   1. Ask each venue for the open of the one-minute candle that starts at t.
//   2. Keep venues whose price is within MAX_OUTLIER_BPS of the median of all answers.
//   3. Need at least MIN_VENUES of them. The price is the median of the kept venues.
//
// If fewer than MIN_VENUES agree, there is no price and nothing is resolved. A resolver that
// cannot be checked is worse than one that waits.
import { bpsDiff, medianScaled } from "./dec.js";
import { VENUES, venueOpen } from "./venues.js";

export const MIN_VENUES = 3;
export const MAX_OUTLIER_BPS = 100n; // 1.00 %

/** First minute boundary at or after ts. */
export const ceilMinute = (ts) => Math.ceil(ts / 60) * 60;
/** Last minute boundary at or before ts. */
export const floorMinute = (ts) => Math.floor(ts / 60) * 60;

/**
 * Aggregate raw per-venue answers. Pure: no network.
 * @param {Record<string, bigint|null>} answers venue id -> scaled open, or null when missing
 */
export function aggregate(answers) {
  const present = Object.entries(answers).filter(([, v]) => v !== null);
  if (present.length < MIN_VENUES) return { ok: false, reason: `only ${present.length} venues answered, need ${MIN_VENUES}`, answers };
  const med = medianScaled(present.map(([, v]) => v));
  const kept = present.filter(([, v]) => bpsDiff(v, med, med) <= MAX_OUTLIER_BPS);
  if (kept.length < MIN_VENUES) return { ok: false, reason: `only ${kept.length} venues within ${MAX_OUTLIER_BPS} bps of the median`, answers };
  const price = medianScaled(kept.map(([, v]) => v));
  const dropped = present.filter(([id]) => !kept.some(([k]) => k === id)).map(([id]) => id);
  return { ok: true, price, venues: Object.fromEntries(kept), dropped, answers };
}

/**
 * Fetch every venue and aggregate.
 * @param {(url:string)=>Promise<any>} getJson returns parsed JSON, or throws
 */
export async function priceAt(getJson, asset, t) {
  if (t % 60 !== 0) throw new Error("oracle time must be a minute boundary");
  const answers = {};
  await Promise.all(
    VENUES.map(async (venue) => {
      try {
        answers[venue.id] = venueOpen(venue, await getJson(venue.url(asset, t)), t);
      } catch {
        answers[venue.id] = null;
      }
    }),
  );
  // Key order is fixed so evidence strings are identical everywhere.
  const ordered = Object.fromEntries(VENUES.map((v) => [v.id, answers[v.id] ?? null]));
  return { t, asset, ...aggregate(ordered) };
}
