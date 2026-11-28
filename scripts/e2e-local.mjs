// End-to-end on a LOCAL validator running the real pm-AMM program binary, with LIVE exchange data:
//   create round -> two traders bet opposite ways -> wait for the end -> keeper resolves with evidence
//   -> winner claims -> independent verifier agrees.
// Takes about 7 minutes (the shortest pm-AMM market is 5 minutes). No secrets, no real funds.
//   solana-test-validator --bpf-program GV1F...N16y pm_amm.so --bpf-program metaq... mpl_token_metadata.so
import { Keypair, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { createMint, getOrCreateAssociatedTokenAccount, getAccount, mintTo } from "@solana/spl-token";
import { SolanaChain, DEVNET } from "../keeper/chain.js";
import { Keeper } from "../keeper/keeper.js";
import { makeGetJson } from "../core/http.js";
import { verifyRound } from "../core/verify.js";
import { formatScaled } from "../core/dec.js";
import { quoteSwap, minOutput } from "../vendor/pm-amm-helpers.ts";

const RPC = process.env.RPC ?? "http://127.0.0.1:8899";
const asset = process.env.ASSET ?? "SOL";
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const ok = (cond, msg) => { if (!cond) { console.error("FAIL:", msg); process.exit(1); } log("ok  ", msg); };

const keeperKp = Keypair.generate();
const alice = Keypair.generate(); // bets UP
const bob = Keypair.generate(); // bets DOWN
const boot = new SolanaChain({ rpcUrl: RPC, programId: DEVNET.programId, usdcMint: DEVNET.usdcMint, keypair: keeperKp });
for (const kp of [keeperKp, alice, bob]) await boot.connection.confirmTransaction(await boot.connection.requestAirdrop(kp.publicKey, 20 * LAMPORTS_PER_SOL));
const mint = await createMint(boot.connection, keeperKp, keeperKp.publicKey, null, 6);
for (const kp of [keeperKp, alice, bob]) {
  const ata = await getOrCreateAssociatedTokenAccount(boot.connection, keeperKp, mint, kp.publicKey);
  await mintTo(boot.connection, keeperKp, mint, ata.address, keeperKp, 1_000_000_000);
}
const cfg = { rpcUrl: RPC, programId: DEVNET.programId, usdcMint: mint.toBase58() };
const chain = (kp) => new SolanaChain({ ...cfg, keypair: kp });
const keeperChain = chain(keeperKp);
const getJson = makeGetJson();
const keeper = new Keeper({ chain: keeperChain, getJson, log });

log("1. keeper opens a", asset, "5m round from live exchange prices");
const now0 = await keeperChain.nowTs();
const made = await keeper.ensureRound(asset, "5m", now0);
ok(made.action === "created", `round created: ${made.name}`);
ok((await keeper.ensureRound(asset, "5m", now0 + 1)).action === "exists", "asking again does not create a duplicate");
const rounds = await keeperChain.listRounds();
ok(rounds.length === 1 && rounds[0].round.asset === asset, "listRounds sees exactly our round");
await keeperChain.createRound({ name: "not a referee market", durationSecs: 320, depositUsdc: 10 });
ok((await keeperChain.listRounds()).length === 1, "markets that are not Referee rounds are ignored");

log("2. two traders bet opposite ways");
const pda = made.pda;
const bet = async (kp, dir, usdc) => {
  const c = chain(kp);
  const m = await c.fetchMarket(pda);
  const raw = usdc * 1_000_000;
  const q = quoteSwap(m, dir, raw);
  await c.client.send.swap(new (await import("@solana/web3.js")).PublicKey(pda), dir, raw, minOutput(q, 200));
  return q.out;
};
const aliceOut = await bet(alice, "usdcToYes", 20);
const bobOut = await bet(bob, "usdcToNo", 20);
log(`alice got ${aliceOut / 1e6} UP tokens, bob got ${bobOut / 1e6} DOWN tokens`);
ok(aliceOut > 0 && bobOut > 0, "both swaps filled");

log("3. waiting for the round to end and the oracle minute to settle ...");
const round = rounds[0];
let resolved = null;
for (let i = 0; i < 120 && !resolved; i++) {
  await sleep(10);
  const t = await keeperChain.nowTs();
  const out = await keeper.resolveDue(t);
  resolved = out.find((o) => o.action === "resolved") ?? null;
  if (!resolved && i % 6 === 0) log(`  ${Math.max(round.endTs - t, 0)}s to end, last: ${JSON.stringify(out[0] ?? "-")}`);
}
ok(resolved, `keeper resolved: ${resolved?.outcome === "yes" ? "UP" : "DOWN"}`);
ok((await keeper.resolveDue(await keeperChain.nowTs())).length === 0, "a resolved round is not resolved twice");

log("4. independent verifier");
const after = (await keeperChain.listRounds())[0];
const found = await keeperChain.findMemo(pda);
ok(found?.memo?.startsWith("referee/1|"), "evidence memo found in the resolution transaction");
log("   memo:", found.memo);
const verdict = await verifyRound({ name: after.name, startTs: after.startTs, endTs: after.endTs, winningSide: after.winningSide }, getJson, { memo: found.memo });
for (const c of verdict.checks) log(`   [${c.ok === true ? "pass" : c.ok === false ? "FAIL" : "n/a "}] ${c.text}`);
ok(verdict.status === "verified", "verifier says: verified");

log("5. the winner is paid");
const winner = resolved.outcome === "yes" ? alice : bob;
const loser = resolved.outcome === "yes" ? bob : alice;
const wc = chain(winner);
const { PublicKey } = await import("@solana/web3.js");
const ata = (await getOrCreateAssociatedTokenAccount(wc.connection, winner, mint, winner.publicKey)).address;
const before = Number((await getAccount(wc.connection, ata)).amount);
await wc.client.send.claimWinnings(new PublicKey(pda));
const gained = Number((await getAccount(wc.connection, ata)).amount) - before;
ok(gained > 20_000_000, `winner claimed ${gained / 1e6} mUSDC for a 20 mUSDC bet`);
const lc = chain(loser);
const lata = (await getOrCreateAssociatedTokenAccount(lc.connection, loser, mint, loser.publicKey)).address;
const lbefore = Number((await getAccount(lc.connection, lata)).amount);
await lc.client.send.claimWinnings(new PublicKey(pda)).catch(() => {});
ok(Number((await getAccount(lc.connection, lata)).amount) === lbefore, "the loser's claim pays nothing");
log("PASS  asset", asset, "strike", formatScaled(round.round.strike, 4), "outcome", resolved.outcome === "yes" ? "UP" : "DOWN");
