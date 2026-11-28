// Re-derive a round's result from public data and compare it with what the chain says.
import { formatScaled } from "./dec.js";
import { priceAt } from "./oracle.js";
import { decide, decodeName, endOracleTs, MAX_DURATION_SLACK, MAX_STRIKE_AGE, roundStrike } from "./round.js";
import { parseMemo } from "./evidence.js";

/**
 * @param {{name:string, startTs:number, endTs:number, winningSide:number}} market winningSide 0 open, 1 YES, 2 NO
 * @param {(url:string)=>Promise<any>} getJson
 * @param {{memo?:string|null, now?:number}} [opts]
 * @returns {Promise<{status:"verified"|"mismatch"|"pending"|"unverifiable"|"foreign", checks:{id:string, ok:boolean|null, text:string}[], expected?:string}>}
 */
export async function verifyRound(market, getJson, opts = {}) {
  const now = opts.now ?? Math.floor(Date.now() / 1000);
  const round = decodeName(market.name);
  if (!round) return { status: "foreign", checks: [{ id: "name", ok: null, text: "Not a Referee round, nothing to verify." }] };
  const checks = [];
  const add = (id, ok, text) => checks.push({ id, ok, text });

  // 1. The strike is the exchange median at its minute, and that minute is recent at creation.
  const age = market.startTs - round.strikeTs;
  add("strike-age", age >= 0 && age <= MAX_STRIKE_AGE, `Strike minute is ${age}s before the market opened (limit ${MAX_STRIKE_AGE}s).`);
  const len = market.endTs - market.startTs;
  add("duration", len >= round.durationSecs && len <= round.durationSecs + MAX_DURATION_SLACK, `Market runs ${len}s; its name says ${round.duration} (up to ${MAX_DURATION_SLACK}s extra is allowed).`);
  const strikeQuote = await priceAt(getJson, round.asset, round.strikeTs);
  if (!strikeQuote.ok) add("strike", null, `Cannot re-check the strike: ${strikeQuote.reason}.`);
  else {
    const expected = roundStrike(strikeQuote.price);
    add("strike", expected === round.strike, `Strike in the name $${formatScaled(round.strike, 4)}; exchanges say $${formatScaled(expected, 4)} (median of ${Object.keys(strikeQuote.venues).length}).`);
  }

  // 2. Outcome.
  const endTs = endOracleTs(market.endTs);
  let expectedSide = null;
  if (market.winningSide === 0) {
    const state = now < endTs + 180 ? "pending" : "unresolved";
    add("resolved", state === "pending" ? null : false, state === "pending" ? "Round has not ended yet." : "Round ended but the resolver has not posted a result.");
    return { status: state === "pending" ? "pending" : "mismatch", checks };
  }
  const endQuote = await priceAt(getJson, round.asset, endTs);
  if (!endQuote.ok) {
    add("outcome", null, `Cannot re-check the end price: ${endQuote.reason}.`);
  } else {
    expectedSide = decide(round.strike, endQuote.price);
    const onChain = market.winningSide === 1 ? "yes" : "no";
    add("outcome", expectedSide === onChain, `End price $${formatScaled(endQuote.price, 4)} vs strike $${formatScaled(round.strike, 4)}: rule says ${expectedSide === "yes" ? "UP" : "DOWN"}, chain says ${onChain === "yes" ? "UP" : "DOWN"}.`);
  }

  // 3. The memo the resolver posted: authentic, consistent with chain and with the data.
  if (opts.memo === undefined) add("memo", null, "Memo not checked.");
  else if (opts.memo === null) add("memo", false, "No Referee memo found in the resolution transaction.");
  else {
    const memo = await parseMemo(opts.memo);
    if (!memo) add("memo", false, "Memo is malformed or its hash does not match.");
    else {
      const sameSide = memo.outcome === (market.winningSide === 1 ? "yes" : "no");
      const sameData = endQuote.ok && memo.price === endQuote.price && memo.endOracleTs === endTs && memo.strike === round.strike;
      add("memo", sameSide && (endQuote.ok ? sameData : true), sameSide ? (sameData ? "Memo matches the chain and the exchange data." : "Memo outcome matches but its numbers differ from the exchange data.") : "Memo outcome differs from the chain.");
    }
  }

  const failed = checks.some((c) => c.ok === false);
  const unknown = checks.some((c) => c.ok === null);
  return { status: failed ? "mismatch" : unknown ? "unverifiable" : "verified", checks, expected: expectedSide ?? undefined };
}
