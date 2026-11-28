// Verify a Referee round from the command line, calling the exchanges directly (no proxy, no Referee server).
//   npm run verify -- <market address> [--rpc <url>]     a real round on devnet
//   npm run verify -- --demo                              offline: recorded exchange data, shows a pass and three forgeries
import { PublicKey } from "@solana/web3.js";
import { readFileSync } from "node:fs";
import { SolanaChain, DEVNET, toRound } from "../keeper/chain.js";
import { makeGetJson } from "../core/http.js";
import { verifyRound } from "../core/verify.js";
import { priceAt } from "../core/oracle.js";
import { buildMemo } from "../core/evidence.js";
import { decide, encodeName, roundStrike } from "../core/round.js";
import { formatScaled, parseScaled } from "../core/dec.js";
import { ASSETS, VENUES } from "../core/venues.js";

const args = process.argv.slice(2);
const mark = (c) => (c.ok === true ? "pass" : c.ok === false ? "FAIL" : "n/a ");
const show = (title, v) => { console.log(`\n${title}  ->  ${v.status.toUpperCase()}`); for (const c of v.checks) console.log(`  [${mark(c)}] ${c.text}`); };

if (args.includes("--demo")) {
  const dir = "tests/fixtures/"; // run from the repo root (npm run does)
  const T = Number(readFileSync(dir + "T.txt", "utf8"));
  const fixture = (v, a) => JSON.parse(readFileSync(`${dir}${v}_${a}.json`, "utf8"));
  const getJson = async (url) => {
    const venue = VENUES.find((v) => url.startsWith(`https://${v.host}/`));
    return fixture(venue.id, Object.keys(ASSETS).find((a) => url.includes(ASSETS[a][venue.id])));
  };
  const asset = "BTC", strikeTs = T - 300, startTs = T - 280, endTs = startTs + 300;
  const strike = roundStrike((await priceAt(getJson, asset, strikeTs)).price);
  const end = await priceAt(getJson, asset, T + 60);
  const outcome = decide(strike, end.price);
  const name = encodeName({ asset, strike, strikeTs, duration: "5m" });
  const memo = await buildMemo({ asset, strikeTs, strike, endTs, endOracleTs: T + 60, price: end.price, answers: end.answers, outcome });
  const market = { name, startTs, endTs, winningSide: outcome === "yes" ? 1 : 2 };
  console.log(`Recorded exchange data (real, captured ${new Date(T * 1000).toISOString()}).\nRound: ${name}\nEnd price $${formatScaled(end.price, 4)} -> ${outcome === "yes" ? "UP" : "DOWN"}\nMemo: ${memo}`);
  const now = T + 3600;
  show("1. honest resolution", await verifyRound(market, getJson, { memo, now }));
  show("2. resolver flips the result", await verifyRound({ ...market, winningSide: market.winningSide === 1 ? 2 : 1 }, getJson, { memo, now }));
  show("3. strike moved after the fact", await verifyRound({ ...market, name: encodeName({ asset, strike: strike + parseScaled("500"), strikeTs, duration: "5m" }) }, getJson, { memo, now }));
  show("4. no evidence posted", await verifyRound(market, getJson, { memo: null, now }));
  process.exit(0);
}

const pda = args.find((a) => !a.startsWith("--"));
if (!pda) { console.error("usage: npm run verify -- <market address> [--rpc <url>]  |  npm run verify -- --demo"); process.exit(2); }
const rpc = args.includes("--rpc") ? args[args.indexOf("--rpc") + 1] : DEVNET.rpc;
const chain = new SolanaChain({ rpcUrl: rpc, programId: DEVNET.programId, usdcMint: DEVNET.usdcMint });
const acct = await chain.fetchMarket(new PublicKey(pda));
if (!acct) { console.error("no pm-AMM market at that address"); process.exit(2); }
const r = toRound(new PublicKey(pda), acct);
console.log(`Market ${r.pda}\nName   ${r.name}`);
const found = r.winningSide ? await chain.findMemo(pda) : null;
if (found) console.log(`Memo   ${found.memo}\nTx     ${found.signature}`);
const v = await verifyRound(r, makeGetJson(), { memo: r.winningSide ? (found?.memo ?? null) : undefined });
show("result", v);
process.exit(v.status === "verified" ? 0 : 1);
