import test from "node:test";
import assert from "node:assert/strict";
import { decide, decodeName, encodeName, endOracleTs, question, roundStrike, strikeMinute } from "../core/round.js";
import { parseScaled } from "../core/dec.js";

const r = { asset: "BTC", strike: parseScaled("59217.47"), strikeTs: 1795880460, duration: "15m" };

test("name round-trips and fits 64 bytes", () => {
  const name = encodeName(r);
  assert.equal(name, "REF1 BTC>=59217.4700 @1795880460 15m");
  assert.ok(new TextEncoder().encode(name).length <= 64);
  assert.deepEqual(decodeName(name), { ...r, durationSecs: 900 });
});

test("foreign or tampered names are not rounds", () => {
  for (const n of ["hello", "REF1 DOGE>=1.0000 @1795880460 5m", "REF1 SOL>=1.0 @1795880460 5m", "REF1 SOL>=1.0000 @17958 5m", "REF1 SOL>=1.0000 @1795880460 7m", ""]) assert.equal(decodeName(n), null, n);
});

test("encode rejects bad input", () => {
  assert.throws(() => encodeName({ ...r, asset: "XRP" }));
  assert.throws(() => encodeName({ ...r, strikeTs: 1795880461 }));
  assert.throws(() => encodeName({ ...r, duration: "9m" }));
});

test("decide: at or above the strike is UP, below is DOWN, equal is UP", () => {
  const k = parseScaled("70.6200");
  assert.equal(decide(k, parseScaled("70.62")), "yes");
  assert.equal(decide(k, parseScaled("70.6201")), "yes");
  assert.equal(decide(k, parseScaled("70.6199")), "no");
});

test("strike rounding is to 4 decimals half-up; minutes align", () => {
  assert.equal(roundStrike(parseScaled("70.61995")), parseScaled("70.6200"));
  assert.equal(roundStrike(parseScaled("70.61994")), parseScaled("70.6199"));
  assert.equal(strikeMinute(1795880519), 1795880400); // last completed minute
  assert.equal(endOracleTs(1795880460), 1795880460);
  assert.equal(endOracleTs(1795880461), 1795880520);
});

test("question text", () => {
  assert.equal(question(r, 1795881360), "Will BTC be at or above $59217.4700 at 15:56 UTC?");
});
