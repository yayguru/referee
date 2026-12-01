// Live smoke test on Solana devnet with the keeper key. Opens one round and, with --wait, follows it to a verified result.
//   KEEPER_KEYPAIR=.secrets/keeper.json npm run smoke:devnet -- [--wait] [--asset SOL] [--duration 5m]
// Needs devnet SOL (about 0.05) and 60 mUSDC on the keeper. The pm-AMM faucet gives mUSDC any time and SOL during the hackathon.
import { Keypair } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { SolanaChain, DEVNET } from "../keeper/chain.js";
import { Keeper } from "../keeper/keeper.js";
import { claimFaucet } from "../keeper/faucet.js";
import { makeGetJson } from "../core/http.js";
import { verifyRound } from "../core/verify.js";

const arg = (n, d) => (process.argv.includes(n) ? process.argv[process.argv.indexOf(n) + 1] : d);
const file = process.env.KEEPER_KEYPAIR ?? ".secrets/keeper.json";
const keypair = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(file, "utf8"))));
const chain = new SolanaChain({ rpcUrl: process.env.RPC_URL ?? DEVNET.rpc, programId: DEVNET.programId, usdcMint: DEVNET.usdcMint, keypair });
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const getJson = makeGetJson();
const keeper = new Keeper({ chain, getJson, log });
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));

log("keeper", chain.authority);
let bal = await chain.balances();
log(`balance ${bal.sol.toFixed(4)} SOL, ${bal.usdc} mUSDC`);
if (bal.sol < 0.3 || bal.usdc < 150) {
  const f = await claimFaucet(chain.authority);
  log("faucet:", f.message);
  await sleep(3);
  bal = await chain.balances();
  log(`balance ${bal.sol.toFixed(4)} SOL, ${bal.usdc} mUSDC`);
}
const opened = await keeper.ensureRound(arg("--asset", "SOL"), arg("--duration", "5m"), await chain.nowTs());
log("ensureRound:", JSON.stringify(opened, (_, v) => typeof v === "bigint" ? v.toString() : v));
if (opened.action === "skipped") { log("NOT RUN: the keeper cannot open a round yet (see reason). Re-run once it is funded."); process.exit(3); }
const pda = opened.pda ?? opened.round.pda;
log(`https://explorer.solana.com/address/${pda}?cluster=devnet`);
if (!process.argv.includes("--wait")) process.exit(0);

for (let i = 0; i < 200; i++) {
  const out = await keeper.resolveDue(await chain.nowTs());
  const r = (await chain.listRounds()).find((x) => x.pda === pda);
  if (r?.winningSide) {
    const found = await chain.findMemo(pda);
    const v = await verifyRound(r, getJson, { memo: found?.memo ?? null });
    for (const c of v.checks) log(`[${c.ok === true ? "pass" : c.ok === false ? "FAIL" : "n/a"}] ${c.text}`);
    log(v.status === "verified" ? "PASS: resolved and independently verified" : "FAIL: " + v.status);
    process.exit(v.status === "verified" ? 0 : 1);
  }
  if (i % 6 === 0) log("waiting…", out[0]?.reason ?? "");
  await sleep(10);
}
log("timeout"); process.exit(1);
