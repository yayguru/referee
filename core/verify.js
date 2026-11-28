// Re-derive a round's result from public data and compare it with what the chain says.
//
// Which exchanges a checker can reach differs (rate limits, regions), so the check does not require everyone to see
// the same set. Instead it audits the evidence the resolver posted:
//   * every price the memo claims for a venue the checker can reach must match that venue exactly (candles are facts);
//   * at least MIN_VENUES such prices must be confirmed;
//   * the memo's own arithmetic (outliers, median, UP/DOWN) must hold;
//   * the outcome must also hold using ONLY the prices the checker confirmed itself;
//   * venues the checker can reach but the memo left out must not be able to change the outcome.
import { formatScaled } from "./dec.js";
import { aggregate, MIN_VENUES, priceAt } from "./oracle.js";
import { decide, decodeName, endOracleTs, MAX_DURATION_SLACK, MAX_STRIKE_AGE } from "./round.js";
import { parseMemo } from "./evidence.js";

export const MAX_STRIKE_DRIFT_BPS = 50n; // the strike is a visible term of the bet; it only has to be near the market

const side = (w) => (w === 1 ? "yes" : "no");
const label = (o) => (o === "yes" ? "UP" : "DOWN");

/**
 * @param {{name:string, startTs:number, endTs:number, winningSide:number}} market winningSide 0 open, 1 YES, 2 NO
 * @param {(url:string)=>Promise<any>} getJson
 * @param {{memo?:string|null, now?:number}} [opts] memo: text found in the resolution tx, null = none found, undefined = not looked up
 * @returns {Promise<{status:"verified"|"mismatch"|"pending"|"unverifiable"|"foreign", checks:{id:string, ok:boolean|null, text:string}[]}>}
 */
export async function verifyRound(market, getJson, opts = {}) {
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  const round = decodeName(market.name);
  if (!round) return { status: "foreign", checks: [{ id: "name", ok: null, text: "Not a Referee round, nothing to verify." }] };
  const checks = [];
  const add = (id, ok, text) => checks.push({ id, ok, text });

  // 1. Terms: strike age, length, strike near the exchanges.
  const age = market.startTs - round.strikeTs;
  add("strike-age", age >= 0 && age <= MAX_STRIKE_AGE, `Strike minute is ${age}s before the market opened (limit ${MAX_STRIKE_AGE}s).`);
  const len = market.endTs - market.startTs;
  add("duration", len >= round.durationSecs && len <= round.durationSecs + MAX_DURATION_SLACK, `Market runs ${len}s; its name says ${round.duration} (up to ${MAX_DURATION_SLACK}s extra is allowed).`);
  const strikeQuote = await priceAt(getJson, round.asset, round.strikeTs);
  if (!strikeQuote.ok) add("strike", null, `Cannot re-check the strike: ${strikeQuote.reason}.`);
  else {
    const m = strikeQuote.price;
    const d = round.strike > m ? round.strike - m : m - round.strike;
    add("strike", (d * 10_000n) / m <= MAX_STRIKE_DRIFT_BPS, `Strike in the name $${formatScaled(round.strike, 4)}; exchanges say $${formatScaled(m, 4)} (within ${MAX_STRIKE_DRIFT_BPS / 100n}.${String(MAX_STRIKE_DRIFT_BPS % 100n).padStart(2, "0")}% is fine, the strike is visible before anyone bets).`);
  }

  // 2. Has it been resolved?
  const endTs = endOracleTs(market.endTs);
  if (market.winningSide === 0) {
    const waiting = now < endTs + 180;
    add("resolved", waiting ? null : false, waiting ? "Round has not ended yet, or the resolver is still waiting for the end minute to complete." : "Round ended but the resolver has not posted a result.");
    return { status: waiting ? "pending" : "mismatch", checks };
  }
  const chainOutcome = side(market.winningSide);
  const endQuote = await priceAt(getJson, round.asset, endTs);
  const reach = endQuote.answers; // what this checker can see: venue -> price | null

  // 3. Outcome.
  const memo = opts.memo ? await parseMemo(opts.memo) : null;
  if (memo) {
    const bad = [];
    const confirmed = {};
    for (const [id, claimed] of Object.entries(memo.venues)) {
      if (claimed === null || reach[id] == null) continue;
      if (reach[id] === claimed) confirmed[id] = claimed;
      else bad.push(`${id} says $${formatScaled(reach[id], 4)} but the memo says $${formatScaled(claimed, 4)}`);
    }
    const nConfirmed = Object.keys(confirmed).length;
    if (bad.length) add("outcome", false, `Memo contradicts the exchanges: ${bad.join("; ")}.`);
    else if (memo.asset !== round.asset || memo.endOracleTs !== endTs || memo.strike !== round.strike) add("outcome", false, "Memo describes a different round (asset, end minute or strike).");
    else if (nConfirmed < MIN_VENUES) add("outcome", null, `Only ${nConfirmed} of the memo's prices can be re-checked from here (need ${MIN_VENUES}).`);
    else {
      const claimedAgg = aggregate(memo.venues);
      const arithmeticOk = claimedAgg.ok && claimedAgg.price === memo.price && decide(round.strike, memo.price) === memo.outcome && memo.outcome === chainOutcome;
      const ownAgg = aggregate(Object.fromEntries(Object.keys(memo.venues).map((id) => [id, confirmed[id] ?? null])));
      const ownOutcome = ownAgg.ok ? decide(round.strike, ownAgg.price) : null;
      const extra = Object.fromEntries(Object.entries(reach).filter(([id, v]) => v !== null && memo.venues[id] == null));
      const fullAgg = aggregate({ ...Object.fromEntries(Object.keys(memo.venues).map((id) => [id, memo.venues[id]])), ...extra });
      const fullOutcome = fullAgg.ok ? decide(round.strike, fullAgg.price) : null;
      const line = `End price $${formatScaled(memo.price, 4)} (median of ${Object.keys(claimedAgg.venues ?? {}).length}, ${nConfirmed} re-checked here) vs strike $${formatScaled(round.strike, 4)}: ${label(memo.outcome)}; chain says ${label(chainOutcome)}.`;
      if (!arithmeticOk) add("outcome", false, line + " The memo's own numbers do not produce that result.");
      else if (ownOutcome !== chainOutcome) add("outcome", null, line + ` Using only the ${nConfirmed} prices confirmed from here the answer is ${ownOutcome ? label(ownOutcome) : "undecided"}; the result rests on prices that cannot be re-checked from this location.`);
      else if (Object.keys(extra).length && fullOutcome !== chainOutcome) add("outcome", null, line + ` Venues the memo left out (${Object.keys(extra).join(", ")}) would change the result: it is within the venues' own disagreement.`);
      else add("outcome", true, line);
    }
  } else if (!endQuote.ok) {
    add("outcome", null, `Cannot re-check the end price: ${endQuote.reason}.`);
  } else {
    const expected = decide(round.strike, endQuote.price);
    add("outcome", expected === chainOutcome, `End price $${formatScaled(endQuote.price, 4)} vs strike $${formatScaled(round.strike, 4)}: rule says ${label(expected)}, chain says ${label(chainOutcome)}.`);
  }

  // 4. Evidence present and authentic.
  if (opts.memo === undefined) add("memo", null, "Memo not checked.");
  else if (opts.memo === null) add("memo", false, "No Referee memo found in the resolution transaction.");
  else if (!memo) add("memo", false, "Memo is malformed or its hash does not match.");
  else add("memo", memo.outcome === chainOutcome, memo.outcome === chainOutcome ? "Memo hash is intact and its result matches the chain." : "Memo result differs from the chain.");

  const failed = checks.some((c) => c.ok === false);
  const unknown = checks.some((c) => c.ok === null);
  return { status: failed ? "mismatch" : unknown ? "unverifiable" : "verified", checks };
}
