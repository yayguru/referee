// Run one keeper pass from the command line: resolve whatever is ready, optionally open a round.
//   KEEPER_KEYPAIR=/path/keeper.json [RPC_URL=...] npm run keeper:once -- [--open SOL:5m]
import { Keypair } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { SolanaChain, DEVNET } from "../keeper/chain.js";
import { Keeper } from "../keeper/keeper.js";
import { makeGetJson } from "../core/http.js";

const file = process.env.KEEPER_KEYPAIR;
if (!file) { console.error("set KEEPER_KEYPAIR to a Solana keypair json file"); process.exit(2); }
const keypair = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(file, "utf8"))));
const chain = new SolanaChain({ rpcUrl: process.env.RPC_URL ?? DEVNET.rpc, programId: DEVNET.programId, usdcMint: process.env.USDC_MINT ?? DEVNET.usdcMint, keypair });
const keeper = new Keeper({ chain, getJson: makeGetJson(), log: console.log });
const t = await chain.nowTs();
console.log("resolved:", JSON.stringify((await keeper.resolveDue(t)).map(({ memo, ...o }) => o)));
const open = process.argv.indexOf("--open");
if (open !== -1) { const [a, d] = process.argv[open + 1].split(":"); console.log("open:", JSON.stringify(await keeper.ensureRound(a, d, t))); }
