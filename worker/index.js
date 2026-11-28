// Cloudflare Worker: serves the app, proxies exchange candles, and runs the keeper.
//   GET  /api/status            keeper address, balances, program, limits
//   GET  /api/rounds            Referee rounds on chain, newest first (cached a few seconds)
//   GET  /api/evidence?m=<pda>  the memo posted with a resolution (cached forever once found)
//   GET  /api/venue?u=<url>     allow-listed proxy to the exchange candle APIs (browsers cannot call most of them)
//   POST /api/ensure            {asset, duration}: open a round if none is live. Rate limited.
//   cron every minute           resolve every round that is ready
import { Keypair } from "@solana/web3.js";
import { SolanaChain, DEVNET } from "../keeper/chain.js";
import { Keeper } from "../keeper/keeper.js";
import { makeGetJson } from "../core/http.js";
import { VENUE_HOSTS } from "../core/venues.js";
import { FILES } from "./static.generated.js";
import { claimFaucet, shouldClaim } from "../keeper/faucet.js";

const json = (data, init = {}) =>
  new Response(JSON.stringify(data, (_, v) => (typeof v === "bigint" ? v.toString() : v)), {
    ...init,
    headers: { "content-type": "application/json", "access-control-allow-origin": "*", ...(init.headers ?? {}) },
  });

function build(env) {
  const keypair = env.KEEPER_SECRET ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(env.KEEPER_SECRET))) : null;
  const cfg = { rpcUrl: env.RPC_URL || DEVNET.rpc, programId: env.PROGRAM_ID || DEVNET.programId, usdcMint: env.USDC_MINT || DEVNET.usdcMint };
  const chain = new SolanaChain(keypair ? { ...cfg, keypair } : { ...cfg, authority: env.KEEPER_PUBKEY });
  const keeper = keypair ? new Keeper({ chain, getJson: makeGetJson(), config: { depositUsdc: Number(env.DEPOSIT_USDC || 50) }, log: (m) => console.log(m) }) : null;
  return { chain, keeper, writable: !!keypair, cfg };
}

// Small per-isolate caches. Public devnet RPC rate-limits shared Cloudflare IPs, so reads are coalesced.
const cache = new Map();
async function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  if (hit?.pending) return hit.pending;
  const pending = fn().then(
    (value) => (cache.set(key, { at: Date.now(), value }), value),
    (err) => { if (hit) return hit.value; cache.delete(key); throw err; },
  );
  cache.set(key, { ...(hit ?? { at: 0 }), pending });
  return pending;
}

let lastEnsure = 0;
let faucet = { at: 0, message: "not asked yet" };

async function handle(request, env, ctx) {
  const url = new URL(request.url);
  const app = build(env);

  if (url.pathname === "/api/venue") {
    const target = new URL(url.searchParams.get("u") ?? "");
    if (!VENUE_HOSTS.has(target.host) || target.protocol !== "https:") return json({ error: "host not allowed" }, { status: 400 });
    const data = await cached("v:" + target.href, 8000, () => makeGetJson()(target.href));
    return json(data, { headers: { "cache-control": "public, max-age=8" } });
  }

  if (url.pathname === "/api/status") {
    // Can the keeper reach its RPC from Cloudflare? (api.devnet.solana.com refuses Cloudflare's addresses.)
    const rpc = await cached("rpc", 60000, () => app.chain.connection.getSlot("confirmed").then(() => ({ ok: true }), (e) => ({ ok: false, error: String(e?.message ?? e).replace(/\s+/g, " ").slice(0, 120) })));
    const bal = app.writable && rpc.ok ? await cached("bal", 15000, () => app.chain.balances()).catch(() => null) : null;
    return json({ authority: app.chain.authority, writable: app.writable, keeperRpc: rpc, balances: bal, programId: app.cfg.programId, usdcMint: app.cfg.usdcMint, rpc: app.cfg.rpcUrl, cluster: "devnet", faucet });
  }

  if (url.pathname === "/api/rounds") {
    const rounds = await cached("rounds", 4000, () => app.chain.listRounds());
    return json({ rounds, now: Math.floor(Date.now() / 1000) });
  }

  if (url.pathname === "/api/evidence") {
    const pda = url.searchParams.get("m") ?? "";
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(pda)) return json({ error: "bad market" }, { status: 400 });
    const found = await cached("ev:" + pda, 60 * 60 * 1000, () => app.chain.findMemo(pda));
    return json(found ?? { memo: null });
  }

  if (url.pathname === "/api/ensure" && request.method === "POST") {
    if (!app.keeper) return json({ error: "keeper not configured" }, { status: 503 });
    const body = await request.json().catch(() => ({}));
    if (Date.now() - lastEnsure < 20000) return json({ action: "skipped", reason: "a round was just opened, try again in a few seconds" }, { status: 429 });
    lastEnsure = Date.now();
    const result = await app.keeper.ensureRound(String(body.asset), String(body.duration), await app.chain.nowTs());
    cache.delete("rounds");
    return json(result);
  }

  const file = FILES[url.pathname === "/" ? "/index.html" : url.pathname];
  if (!file) return new Response("not found", { status: 404 });
  return new Response(file.body, { headers: { "content-type": file.type, "cache-control": "public, max-age=60" } });
}

export default {
  async fetch(request, env, ctx) {
    try {
      return await handle(request, env, ctx);
    } catch (e) {
      return json({ error: String(e?.message ?? e).slice(0, 300) }, { status: 500 });
    }
  },
  async scheduled(_event, env, ctx) {
    const app = build(env);
    if (!app.keeper) return;
    ctx.waitUntil(
      (async () => {
        const bal = await app.chain.balances().catch(() => null);
        if (bal && shouldClaim(bal, faucet.at, Date.now())) {
          const r = await claimFaucet(app.chain.authority);
          faucet = { at: Date.now(), message: r.message, ok: r.ok };
          console.log("keeper faucet:", r.message);
        }
        const out = await app.keeper.resolveDue(await app.chain.nowTs());
        if (out.length) console.log(JSON.stringify(out.map(({ memo, ...o }) => o)));
      })().catch((e) => console.error("keeper error", String(e?.message ?? e))),
    );
  },
};
