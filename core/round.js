// What a round is, how it is named on-chain, and how it is decided.
import { formatScaled, parseScaled, roundScaled, SCALE } from "./dec.js";
import { ASSETS } from "./venues.js";
import { ceilMinute } from "./oracle.js";

export const NAME_PREFIX = "REF1";
export const DURATIONS = { "5m": 300, "15m": 900 };
// The program rejects a market shorter than 300 s measured on its own clock, so the keeper asks for a
// little extra. A round may run up to MAX_DURATION_SLACK seconds longer than its name says.
export const CREATE_PAD = 20;
export const MAX_DURATION_SLACK = 60;
export const MAX_STRIKE_AGE = 240; // seconds between the strike minute and the market's startTs
export const MAX_NAME_BYTES = 64;

/** The market name carries everything a verifier needs: asset, strike, strike minute, length. */
export function encodeName({ asset, strike, strikeTs, duration }) {
  if (!ASSETS[asset]) throw new Error(`unknown asset ${asset}`);
  if (!DURATIONS[duration]) throw new Error(`unknown duration ${duration}`);
  if (strikeTs % 60 !== 0) throw new Error("strike minute must be a minute boundary");
  const name = `${NAME_PREFIX} ${asset}>=${formatScaled(strike, 4)} @${strikeTs} ${duration}`;
  if (new TextEncoder().encode(name).length > MAX_NAME_BYTES) throw new Error("name too long");
  return name;
}

/** Inverse of encodeName. Returns null for any market that is not a Referee round. */
export function decodeName(name) {
  const m = /^REF1 ([A-Z]{3,5})>=(\d{1,9}\.\d{4}) @(\d{9,11}) (5m|15m)$/.exec(String(name).trim());
  if (!m || !ASSETS[m[1]]) return null;
  const strike = parseScaled(m[2]);
  if (strike === null) return null;
  return { asset: m[1], strike, strikeTs: Number(m[3]), duration: m[4], durationSecs: DURATIONS[m[4]] };
}

/**
 * The strike is the median open of the last COMPLETED minute: public, exact, 4 decimals.
 * A minute that is still running is not used: an exchange that has not traded yet has no candle for it,
 * so the set of venues (and the median) could differ from what anyone sees a minute later.
 */
export const strikeMinute = (nowTs) => Math.floor(nowTs / 60) * 60 - 60;
export const roundStrike = (price) => roundScaled(price, 4);

/** The end price is read at the first minute boundary at or after the market's endTs, once that minute is over. */
export const endOracleTs = (endTs) => ceilMinute(endTs);

/** Rule: UP (YES) when the end price is at or above the strike. Anything else is DOWN (NO). */
export function decide(strike, endPrice) {
  return endPrice >= strike ? "yes" : "no";
}

/** Human question for a round. */
export function question(round, endTs) {
  const hhmm = new Date(endTs * 1000).toISOString().slice(11, 16);
  return `Will ${round.asset} be at or above $${formatScaled(round.strike, 4)} at ${hhmm} UTC?`;
}

export { SCALE };
