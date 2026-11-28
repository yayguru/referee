// The keeper is a small state machine. It never decides anything itself: it asks the oracle rule
// (core/oracle.js) and, only when the rule gives an answer, writes it to the chain with evidence.
import { priceAt, floorMinute } from "../core/oracle.js";
import { buildMemo } from "../core/evidence.js";
import { CREATE_PAD, decide, DURATIONS, encodeName, endOracleTs, roundStrike, strikeMinute } from "../core/round.js";
import { ASSETS } from "../core/venues.js";

export const DEFAULTS = {
  depositUsdc: 50, // first liquidity per round, human units
  settleDelay: 70, // seconds after the oracle minute starts: it must be over, so every venue's candle is final
  maxOpenRounds: 6, // cap on live rounds, protects the keeper's SOL
  maxPerDay: 48, // cap on rounds created in any 24 h, about 2 SOL on devnet
  minSol: 0.08, // do not create a round below this balance
  minUsdc: 60,
};

export class Keeper {
  /** @param {{chain:any, getJson:(url:string)=>Promise<any>, config?:Partial<typeof DEFAULTS>, log?:(msg:string)=>void}} deps */
  constructor({ chain, getJson, config = {}, log = () => {} }) {
    this.chain = chain;
    this.getJson = getJson;
    this.cfg = { ...DEFAULTS, ...config };
    this.log = log;
  }

  /** Resolve every ended round whose oracle minute is ready. Returns what happened. */
  async resolveDue(now) {
    const out = [];
    for (const r of await this.chain.listRounds()) {
      if (r.resolved || r.winningSide !== 0) continue;
      const oracleTs = endOracleTs(r.endTs);
      if (now < oracleTs + this.cfg.settleDelay) continue;
      const end = await priceAt(this.getJson, r.round.asset, oracleTs);
      if (!end.ok) {
        out.push({ pda: r.pda, action: "waiting", reason: end.reason });
        this.log(`wait ${r.pda}: ${end.reason}`);
        continue;
      }
      const outcome = decide(r.round.strike, end.price);
      const memo = await buildMemo({ asset: r.round.asset, strikeTs: r.round.strikeTs, strike: r.round.strike, endTs: r.endTs, endOracleTs: oracleTs, price: end.price, answers: end.answers, outcome });
      const signature = await this.chain.resolve(r.pda, outcome, memo);
      out.push({ pda: r.pda, action: "resolved", outcome, signature, memo });
      this.log(`resolved ${r.pda} -> ${outcome}`);
    }
    return out;
  }

  /** Make sure a live round exists for (asset, duration). Creates one only when needed. */
  async ensureRound(asset, duration, now) {
    if (!ASSETS[asset] || !DURATIONS[duration]) throw new Error("unknown asset or duration");
    const rounds = await this.chain.listRounds();
    const open = rounds.filter((r) => r.winningSide === 0 && r.endTs > now);
    const same = open.find((r) => r.round.asset === asset && r.round.duration === duration);
    if (same) return { action: "exists", round: same };
    if (open.length >= this.cfg.maxOpenRounds) return { action: "skipped", reason: `already ${open.length} live rounds` };
    const today = rounds.filter((r) => r.startTs > now - 86400).length;
    if (today >= this.cfg.maxPerDay) return { action: "skipped", reason: `daily limit of ${this.cfg.maxPerDay} rounds reached` };
    const bal = await this.chain.balances();
    if (bal.sol < this.cfg.minSol) return { action: "skipped", reason: `keeper has ${bal.sol.toFixed(3)} SOL, needs ${this.cfg.minSol}` };
    if (bal.usdc < this.cfg.minUsdc) return { action: "skipped", reason: `keeper has ${bal.usdc} mUSDC, needs ${this.cfg.minUsdc}` };
    const strikeTs = strikeMinute(now);
    const q = await priceAt(this.getJson, asset, strikeTs);
    if (!q.ok) return { action: "skipped", reason: `no strike price: ${q.reason}` };
    const strike = roundStrike(q.price);
    const name = encodeName({ asset, strike, strikeTs, duration });
    const created = await this.chain.createRound({ name, durationSecs: DURATIONS[duration] + CREATE_PAD, depositUsdc: this.cfg.depositUsdc });
    this.log(`created ${name} ${created.pda}`);
    return { action: "created", name, ...created };
  }
}
export { floorMinute };
