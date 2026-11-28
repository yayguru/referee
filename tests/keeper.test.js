import test from "node:test";
import assert from "node:assert/strict";
import { Keeper } from "../keeper/keeper.js";
import { claimFaucet, shouldClaim } from "../keeper/faucet.js";
import { decodeName, roundStrike } from "../core/round.js";
import { priceAt } from "../core/oracle.js";
import { parseMemo } from "../core/evidence.js";
import { verifyRound } from "../core/verify.js";
import { T, fixtureFetcher } from "./helpers.js";

/** In-memory chain with the same surface as SolanaChain. */
function fakeChain({ sol = 5, usdc = 1000 } = {}) {
  const rounds = [];
  return {
    rounds,
    resolved: [],
    async listRounds() { return [...rounds].sort((a, b) => b.startTs - a.startTs); },
    async balances() { return { sol, usdc }; },
    async createRound({ name, durationSecs }) {
      const startTs = this.clock;
      const pda = "P" + rounds.length;
      rounds.push({ pda, name, round: decodeName(name), authority: "K", startTs, endTs: startTs + durationSecs, winningSide: 0, resolved: false });
      return { marketId: rounds.length, pda, signature: "sig" + rounds.length };
    },
    async resolve(pda, side, memo) {
      const r = rounds.find((x) => x.pda === pda);
      r.winningSide = side === "yes" ? 1 : 2; r.resolved = true;
      this.resolved.push({ pda, side, memo });
      return "rsig";
    },
    clock: T - 280,
  };
}

test("ensureRound creates once and then reuses the live round", async () => {
  const chain = fakeChain();
  const k = new Keeper({ chain, getJson: fixtureFetcher() });
  const a = await k.ensureRound("BTC", "5m", T - 280);
  assert.equal(a.action, "created");
  assert.match(a.name, /^REF1 BTC>=\d+\.\d{4} @\d+ 5m$/);
  assert.equal((await k.ensureRound("BTC", "5m", T - 270)).action, "exists");
  assert.equal((await k.ensureRound("BTC", "15m", T - 270)).action, "created");
  assert.equal(chain.rounds.length, 2);
});

test("strike in the name equals the exchange median of that minute", async () => {
  const chain = fakeChain();
  await new Keeper({ chain, getJson: fixtureFetcher() }).ensureRound("ETH", "5m", T - 280);
  const r = chain.rounds[0].round;
  const q = await priceAt(fixtureFetcher(), "ETH", r.strikeTs);
  assert.equal(r.strike, roundStrike(q.price));
  assert.equal(r.strikeTs % 60, 0);
  assert.equal(r.strikeTs, Math.floor((T - 280) / 60) * 60 - 60, "strike comes from the last COMPLETED minute, never the running one");
});

test("safety caps: live-round limit, low SOL, low mUSDC, no price", async () => {
  const f = fixtureFetcher();
  const many = fakeChain();
  const k = new Keeper({ chain: many, getJson: f, config: { maxOpenRounds: 1 } });
  await k.ensureRound("SOL", "5m", T - 280);
  assert.match((await k.ensureRound("BTC", "5m", T - 280)).reason, /already 1 live/);
  assert.match((await new Keeper({ chain: fakeChain({ sol: 0.01 }), getJson: f }).ensureRound("SOL", "5m", T - 280)).reason, /SOL/);
  assert.match((await new Keeper({ chain: fakeChain({ usdc: 1 }), getJson: f }).ensureRound("SOL", "5m", T - 280)).reason, /mUSDC/);
  const day = fakeChain();
  const kd = new Keeper({ chain: day, getJson: f, config: { maxPerDay: 1, maxOpenRounds: 9 } });
  await kd.ensureRound("SOL", "5m", T - 280);
  assert.match((await kd.ensureRound("ETH", "5m", T - 270)).reason, /daily limit/);
  const dead = fixtureFetcher({ kraken: null, coinbase: null, bitstamp: null, kucoin: null, gate: null, cryptocom: null });
  const c = fakeChain();
  assert.match((await new Keeper({ chain: c, getJson: dead }).ensureRound("SOL", "5m", T - 280)).reason, /no strike price/);
  assert.equal(c.rounds.length, 0);
});

test("resolveDue waits for the oracle minute, then resolves with a verifiable memo", async () => {
  const f = fixtureFetcher();
  const chain = fakeChain();
  const k = new Keeper({ chain, getJson: f });
  await k.ensureRound("SOL", "5m", T - 280); // strike minute = T-300, ends T+20, oracle minute T+60
  const end = chain.rounds[0].endTs;
  assert.deepEqual(await k.resolveDue(end - 5), []); // still trading
  assert.deepEqual(await k.resolveDue(T + 60 + 30), []); // oracle minute still running: candles not final
  const done = await k.resolveDue(T + 60 + 75);
  assert.equal(done.length, 1);
  assert.equal(done[0].action, "resolved");
  assert.deepEqual(await k.resolveDue(T + 600), []); // never twice
  const r = chain.rounds[0];
  const memo = await parseMemo(done[0].memo);
  assert.equal(memo.outcome, done[0].outcome);
  const v = await verifyRound({ name: r.name, startTs: r.startTs, endTs: r.endTs, winningSide: r.winningSide }, f, { memo: done[0].memo, now: T + 3600 });
  assert.equal(v.status, "verified", JSON.stringify(v.checks));
});

test("resolveDue refuses to resolve when exchanges disagree or are down", async () => {
  const chain = fakeChain();
  await new Keeper({ chain, getJson: fixtureFetcher() }).ensureRound("SOL", "5m", T - 280);
  const dead = fixtureFetcher({ kraken: null, coinbase: null, bitstamp: null, kucoin: null, gate: null, cryptocom: null });
  const out = await new Keeper({ chain, getJson: dead }).resolveDue(T + 600);
  assert.equal(out[0].action, "waiting");
  assert.equal(chain.resolved.length, 0);
  assert.equal(chain.rounds[0].winningSide, 0);
});

test("faucet top-up: only when low, at most once an hour", () => {
  const HOUR = 3600 * 1000;
  assert.equal(shouldClaim({ sol: 0, usdc: 0 }, 0, 100 * HOUR), true);
  assert.equal(shouldClaim({ sol: 5, usdc: 900 }, 0, 100 * HOUR), false);
  assert.equal(shouldClaim({ sol: 0, usdc: 0 }, 99.5 * HOUR, 100 * HOUR), false);
  assert.equal(shouldClaim({ sol: 5, usdc: 20 }, 0, 100 * HOUR), true);
});

test("faucet answers are reported, never thrown", async () => {
  const ok = await claimFaucet("W", async () => ({ ok: true, json: async () => ({ amount: 1000, sol: 0.2 }) }));
  assert.deepEqual([ok.ok, ok.usdc, ok.sol], [true, 1000, 0.2]);
  const limited = await claimFaucet("W", async () => ({ ok: false, status: 429, json: async () => ({ error: "wait" }) }));
  assert.equal(limited.ok, false);
  assert.match(limited.message, /429/);
  const down = await claimFaucet("W", async () => { throw new Error("boom"); });
  assert.equal(down.ok, false);
});
