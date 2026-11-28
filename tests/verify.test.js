import test from "node:test";
import assert from "node:assert/strict";
import { verifyRound } from "../core/verify.js";
import { priceAt } from "../core/oracle.js";
import { buildMemo, parseMemo } from "../core/evidence.js";
import { decide, encodeName, roundStrike } from "../core/round.js";
import { parseScaled } from "../core/dec.js";
import { T, fixtureFetcher } from "./helpers.js";

const strikeTs = T - 300;
const startTs = T - 280;
const endTs = startTs + 300; // oracle minute = T+60

async function scenario(asset = "BTC") {
  const f = fixtureFetcher();
  const strike = roundStrike((await priceAt(f, asset, strikeTs)).price);
  const end = await priceAt(f, asset, T + 60);
  const outcome = decide(strike, end.price);
  const name = encodeName({ asset, strike, strikeTs, duration: "5m" });
  const memo = await buildMemo({ asset, strikeTs, strike, endTs, endOracleTs: T + 60, price: end.price, answers: end.answers, outcome });
  return { f, strike, end, outcome, name, memo, market: { name, startTs, endTs, winningSide: outcome === "yes" ? 1 : 2 } };
}

test("memo round-trips and fits the Memo program limit", async () => {
  const s = await scenario();
  assert.ok(new TextEncoder().encode(s.memo).length < 566, s.memo.length + " bytes");
  const back = await parseMemo(s.memo);
  assert.equal(back.price, s.end.price);
  assert.equal(back.outcome, s.outcome);
  assert.equal(back.strike, s.strike);
  assert.equal(back.endOracleTs, T + 60);
});

test("a tampered memo fails its hash", async () => {
  const s = await scenario();
  assert.equal(await parseMemo(s.memo.replace("o=UP", "o=XX").replace("o=DOWN", "o=UP")), null);
  assert.equal(await parseMemo("hello"), null);
});

test("an honest resolution verifies for every asset", async () => {
  for (const a of ["SOL", "BTC", "ETH"]) {
    const s = await scenario(a);
    const v = await verifyRound(s.market, s.f, { memo: s.memo, now: T + 3600 });
    assert.equal(v.status, "verified", JSON.stringify(v.checks));
  }
});

test("a wrong winning side is caught", async () => {
  const s = await scenario();
  const bad = { ...s.market, winningSide: s.market.winningSide === 1 ? 2 : 1 };
  const v = await verifyRound(bad, s.f, { memo: s.memo, now: T + 3600 });
  assert.equal(v.status, "mismatch");
  assert.equal(v.checks.find((c) => c.id === "outcome").ok, false);
});

test("a cherry-picked strike is caught", async () => {
  const s = await scenario();
  const name = encodeName({ asset: "BTC", strike: s.strike + parseScaled("500"), strikeTs, duration: "5m" });
  const v = await verifyRound({ ...s.market, name }, s.f, { now: T + 3600 });
  assert.equal(v.checks.find((c) => c.id === "strike").ok, false);
});

test("a stale strike minute is caught", async () => {
  const s = await scenario();
  const v = await verifyRound({ ...s.market, startTs: strikeTs + 3000, endTs: strikeTs + 3300 }, s.f, { now: T + 3600 });
  assert.equal(v.checks.find((c) => c.id === "strike-age").ok, false);
});

test("a memo that disagrees with the chain is caught", async () => {
  const s = await scenario();
  const other = await buildMemo({ asset: "BTC", strikeTs, strike: s.strike, endTs, endOracleTs: T + 60, price: s.end.price, answers: s.end.answers, outcome: s.outcome === "yes" ? "no" : "yes" });
  const v = await verifyRound(s.market, s.f, { memo: other, now: T + 3600 });
  assert.equal(v.checks.find((c) => c.id === "memo").ok, false);
  const none = await verifyRound(s.market, s.f, { memo: null, now: T + 3600 });
  assert.equal(none.status, "mismatch");
});

test("venues offline: honest answer is 'unverifiable', not a guess", async () => {
  const s = await scenario();
  const dead = fixtureFetcher({ kraken: null, coinbase: null, bitstamp: null, okx: null, binance: null });
  const v = await verifyRound(s.market, dead, { now: T + 3600 });
  assert.equal(v.status, "unverifiable");
});

test("round not over yet is pending; over but unresolved is a failure", async () => {
  const s = await scenario();
  const open = { ...s.market, winningSide: 0 };
  assert.equal((await verifyRound(open, s.f, { now: startTs + 10 })).status, "pending");
  assert.equal((await verifyRound(open, s.f, { now: endTs + 1000 })).status, "mismatch");
});

test("markets that are not Referee rounds are left alone", async () => {
  const v = await verifyRound({ name: "Will it rain?", startTs, endTs, winningSide: 1 }, fixtureFetcher());
  assert.equal(v.status, "foreign");
});
