import { Keypair, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { AnchorProvider } from "@anchor-lang/core";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import { PmAmmClient } from "@pm-amm/sdk";
import bs58 from "bs58";
import { PollingConnection } from "../keeper/pollconn.js";
import { SolanaChain } from "../keeper/chain.js";
import { floorMinute, priceAt } from "../core/oracle.js";
import { makeProxyGetJson } from "../core/http.js";
import { formatScaled } from "../core/dec.js";
import { ASSETS } from "../core/venues.js";
import { DURATIONS, question } from "../core/round.js";
import { verifyRound } from "../core/verify.js";
import { fetchMarkets, marketState, minOutput, quoteSwap } from "../vendor/pm-amm-helpers.ts";

const FAUCET = "https://pm-amm-devnet.vercel.app/api/faucet";
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const getJson = makeProxyGetJson();
const api = (path, init) => fetch(path, init).then((r) => r.json());
const short = (s) => `${s.slice(0, 4)}…${s.slice(-4)}`;
const now = () => Math.floor(Date.now() / 1000);
const explorer = (kind, id) => `https://explorer.solana.com/${kind}/${id}?cluster=devnet`;

const S = { status: null, rounds: [], markets: new Map(), verdicts: new Map(), wallet: null, balances: null, client: null, readClient: null, busy: new Set(), msg: new Map(), memos: new Map(), chain: null };

// ---------- wallet (devnet burner kept in localStorage; play money only) ----------
function loadWallet() {
  const saved = localStorage.getItem("referee-burner");
  let kp;
  try { kp = saved ? Keypair.fromSecretKey(bs58.decode(saved)) : null; } catch { kp = null; }
  if (!kp) { kp = Keypair.generate(); localStorage.setItem("referee-burner", bs58.encode(kp.secretKey)); }
  return kp;
}
function signerWallet(kp) {
  const sign = (tx) => (tx.partialSign ? tx.partialSign(kp) : tx.sign([kp]), tx);
  return { publicKey: kp.publicKey, payer: kp, signTransaction: async (tx) => sign(tx), signAllTransactions: async (txs) => txs.map(sign) };
}
async function refreshBalances() {
  const c = S.client.connection, owner = S.wallet.publicKey;
  const ata = getAssociatedTokenAddressSync(new PublicKey(S.status.usdcMint), owner);
  const [lamports, usdc] = await Promise.all([c.getBalance(owner), c.getTokenAccountBalance(ata).then((b) => Number(b.value.uiAmount ?? 0)).catch(() => 0)]);
  S.balances = { sol: lamports / LAMPORTS_PER_SOL, usdc };
  renderWallet();
}
async function fund() {
  $("fund-msg").textContent = "asking the pm-AMM faucet…";
  try {
    const res = await fetch(FAUCET, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet: S.wallet.publicKey.toBase58(), role: "player" }) });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error ?? `faucet ${res.status}`);
    await S.client.connection.confirmTransaction(body.signature, "confirmed");
    $("fund-msg").textContent = `received ${body.amount} mUSDC${body.sol ? ` and ${body.sol} SOL` : ""}`;
  } catch (e) { $("fund-msg").textContent = `faucet said: ${e.message}`; }
  await refreshBalances();
}
function renderWallet() {
  const b = S.balances;
  $("wallet-box").innerHTML = `
    <div class="card"><div class="mono">${esc(S.wallet.publicKey.toBase58())}</div>
    <p>${b ? `${b.sol.toFixed(4)} SOL · ${b.usdc.toFixed(2)} mUSDC` : "…"} <span class="muted">(devnet, play money)</span></p>
    <p class="muted">A wallet lives in this browser, so there is nothing to install. Trading needs a little SOL for fees and mUSDC; the pm-AMM faucet gives both to players.</p>
    <button id="fund-btn">Get test funds</button> <button id="export-btn">Show secret key</button> <button id="reset-btn">New wallet</button>
    <p id="fund-msg" class="muted"></p></div>`;
  $("fund-btn").onclick = fund;
  $("export-btn").onclick = () => { $("fund-msg").innerHTML = `Base58 secret key, import it into Phantom if you like: <span class="mono">${esc(localStorage.getItem("referee-burner"))}</span>`; };
  $("reset-btn").onclick = () => { if (confirm("Forget this wallet? Its tokens are lost unless you saved the key.")) { localStorage.removeItem("referee-burner"); location.reload(); } };
}

// ---------- oracle cards ----------
async function refreshOracle() {
  const t0 = floorMinute(now());
  const cards = await Promise.all(Object.keys(ASSETS).map(async (a) => {
    let q = await priceAt(getJson, a, t0);
    let t = t0;
    if (!q.ok && now() - t0 < 25) { t = t0 - 60; q = await priceAt(getJson, a, t); }
    return { a, t, q };
  }));
  $("oracle-cards").innerHTML = cards.map(({ a, t, q }) => {
    const chips = Object.entries(q.answers).map(([id, v]) => `<span class="${v === null ? "miss" : q.dropped?.includes(id) ? "drop" : ""}">${id} ${v === null ? "–" : formatScaled(v, 2)}</span>`).join("");
    return `<div class="card"><div class="muted">${ASSETS[a].name} · ${a}/USD · minute ${new Date(t * 1000).toISOString().slice(11, 16)} UTC</div>
      <div class="big">${q.ok ? "$" + formatScaled(q.price, 4) : "no price"}</div>
      <div class="venues">${chips}</div>${q.ok ? "" : `<div class="muted">${esc(q.reason)}: Referee would not resolve on this.</div>`}</div>`;
  }).join("");
}

// ---------- rounds ----------
async function refreshRounds() {
  // Read the chain straight from this browser: the public devnet RPC rejects Cloudflare's addresses and rate-limits shared ones.
  S.rounds = await S.chain.listRounds();
  const live = S.rounds.filter((r) => r.winningSide === 0 && r.endTs > now());
  if (live.length) {
    const ms = await fetchMarkets(S.readClient, live.map((r) => new PublicKey(r.pda)));
    live.forEach((r, i) => ms[i] && S.markets.set(r.pda, ms[i]));
  }
  renderRounds();
  for (const r of S.rounds) if (r.endTs <= now() && !S.verdicts.has(r.pda) && !S.busy.has(r.pda)) verify(r);
}
async function verify(r) {
  S.busy.add(r.pda);
  try {
    let memo;
    if (r.winningSide !== 0) memo = S.memos.get(r.pda) ?? (await S.chain.findMemo(r.pda))?.memo ?? null;
    if (memo) S.memos.set(r.pda, memo);
    const v = await verifyRound(r, getJson, { memo });
    if (v.status !== "pending") S.verdicts.set(r.pda, { ...v, memoText: memo, at: now() });
  } catch (e) { S.verdicts.set(r.pda, { status: "unverifiable", checks: [{ ok: null, text: String(e.message ?? e) }], at: now() }); }
  S.busy.delete(r.pda);
  renderRounds();
}
const badge = (v, r) => {
  if (r.winningSide === 0) return `<span class="badge warn">waiting for keeper</span>`;
  if (!v) return `<span class="badge pend">checking…</span>`;
  return { verified: `<span class="badge ok">✓ verified</span>`, mismatch: `<span class="badge bad">✗ mismatch</span>`, unverifiable: `<span class="badge warn">? cannot re-check now</span>` }[v.status] ?? "";
};
function renderRounds() {
  if (document.activeElement?.tagName === "INPUT" && $("live").contains(document.activeElement)) return; // do not eat typing
  const live = S.rounds.filter((r) => r.winningSide === 0 && r.endTs > now());
  const done = S.rounds.filter((r) => !live.includes(r)).slice(0, 12);
  $("live").innerHTML = live.length ? live.map(liveCard).join("") : `<div class="muted">No live round. Open one above.</div>`;
  $("done").innerHTML = done.length ? done.map(doneCard).join("") : `<div class="muted">Nothing finished yet.</div>`;
  document.querySelectorAll("[data-buy]").forEach((b) => (b.onclick = () => buy(b.dataset.pda, b.dataset.buy)));
  document.querySelectorAll("[data-claim]").forEach((b) => (b.onclick = () => claim(b.dataset.claim)));
  for (const r of done) if (r.winningSide !== 0) fillClaim(r);
}
function liveCard(r) {
  const m = S.markets.get(r.pda);
  const st = m ? marketState(m) : null;
  const up = st ? Math.round(st.price * 100) : 50;
  const left = Math.max(r.endTs - now(), 0);
  const amt = Number(document.getElementById("amt-" + r.pda)?.value ?? 10);
  return `<div class="round"><div><div class="q">${esc(question(r.round, r.endTs))}</div>
    <div class="meta">strike $${formatScaled(r.round.strike, 4)} · ${r.round.duration} · ends in <span class="cd" data-end="${r.endTs}">${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}</span> · <a href="${explorer("address", r.pda)}" target="_blank">${short(r.pda)}</a></div></div>
    <div><span class="badge pend">UP ${up}% · DOWN ${100 - up}%</span></div>
    <div class="pricebar"><i style="width:${up}%"></i></div>
    <div class="acts"><input id="amt-${r.pda}" type="number" min="1" step="1" value="${Number.isFinite(amt) ? amt : 10}"> <span class="muted">mUSDC</span>
      <button class="up" data-buy="usdcToYes" data-pda="${r.pda}">Bet UP</button><button class="down" data-buy="usdcToNo" data-pda="${r.pda}">Bet DOWN</button>
      <span id="msg-${r.pda}" class="muted">${esc(S.msg.get(r.pda) ?? "")}</span></div></div>`;
}
function doneCard(r) {
  const v = S.verdicts.get(r.pda);
  const side = r.winningSide === 1 ? "UP" : r.winningSide === 2 ? "DOWN" : "—";
  const checks = v ? `<ul class="checks">${v.checks.map((c) => `<li class="${c.ok === true ? "p" : c.ok === false ? "f" : "n"}">${c.ok === true ? "✓" : c.ok === false ? "✗" : "?"} ${esc(c.text)}</li>`).join("")}</ul>` : "";
  return `<div class="round"><div><div class="q">${esc(question(r.round, r.endTs))}</div>
    <div class="meta">${r.winningSide ? `result <b>${side}</b>` : "not resolved yet"} · strike $${formatScaled(r.round.strike, 4)} · <a href="${explorer("address", r.pda)}" target="_blank">${short(r.pda)}</a></div></div>
    <div>${badge(v, r)}</div>${checks}
    ${v?.memoText ? `<div class="memo">memo: ${esc(v.memoText)}</div>` : ""}
    <div class="acts" id="claim-${r.pda}"></div></div>`;
}

// ---------- trading ----------
async function buy(pda, dir) {
  const msg = $("msg-" + pda), amt = Number($("amt-" + pda).value);
  const set = (t) => { S.msg.set(pda, t); if (msg) msg.textContent = t; };
  try {
    if (!(amt > 0)) throw new Error("enter an amount");
    const m = await S.client.fetchMarket(new PublicKey(pda));
    const raw = Math.round(amt * 1e6), q = quoteSwap(m, dir, raw);
    set(`buying ~${(q.out / 1e6).toFixed(2)} ${dir === "usdcToYes" ? "UP" : "DOWN"} tokens (each pays 1 mUSDC if right, fee ${(q.fee / 1e6).toFixed(2)})…`);
    await S.client.send.swap(new PublicKey(pda), dir, raw, minOutput(q, 200));
    set("done ✓");
  } catch (e) { set(String(e.message ?? e).slice(0, 140)); }
  refreshBalances();
}
async function winningBalance(r) {
  const m = await S.client.fetchMarket(new PublicKey(r.pda));
  const mint = r.winningSide === 1 ? m.yesMint : m.noMint;
  try { return Number((await S.client.connection.getTokenAccountBalance(getAssociatedTokenAddressSync(mint, S.wallet.publicKey))).value.uiAmount ?? 0); } catch { return 0; }
}
async function fillClaim(r) {
  const el = $("claim-" + r.pda);
  if (!el || el.dataset.filled) return;
  el.dataset.filled = "1";
  const bal = await winningBalance(r).catch(() => 0);
  if (bal > 0) el.innerHTML = `<button data-claim="${r.pda}">Claim ${bal.toFixed(2)} mUSDC</button><span id="cm-${r.pda}" class="muted"></span>`, el.querySelector("button").onclick = () => claim(r.pda);
}
async function claim(pda) {
  const msg = $("cm-" + pda);
  try { msg.textContent = " claiming…"; await S.client.send.claimWinnings(new PublicKey(pda)); msg.textContent = " paid ✓"; } catch (e) { msg.textContent = " " + String(e.message ?? e).slice(0, 120); }
  refreshBalances();
}

// ---------- opening rounds ----------
function renderOpenButtons() {
  $("open-buttons").innerHTML = Object.keys(ASSETS).flatMap((a) => Object.keys(DURATIONS).map((d) => `<button data-open="${a}:${d}">${a} · ${d}</button>`)).join(" ");
  document.querySelectorAll("[data-open]").forEach((b) => (b.onclick = async () => {
    const [asset, duration] = b.dataset.open.split(":");
    $("open-msg").textContent = "asking the keeper…";
    const res = await api("/api/ensure", { method: "POST", body: JSON.stringify({ asset, duration }) }).catch((e) => ({ error: e.message }));
    $("open-msg").textContent = res.error ? res.error : res.action === "created" ? `opened ${res.name}` : res.action === "exists" ? "a round is already live for that pair" : res.reason;
    refreshRounds();
  }));
}

// ---------- boot ----------
async function boot() {
  S.status = await api("/api/status");
  const conn = new PollingConnection(S.status.rpc, "confirmed");
  const programId = new PublicKey(S.status.programId), mint = new PublicKey(S.status.usdcMint);
  S.chain = new SolanaChain({ rpcUrl: S.status.rpc, programId: S.status.programId, usdcMint: S.status.usdcMint, authority: S.status.authority });
  S.readClient = S.chain.client;
  S.wallet = loadWallet();
  S.client = PmAmmClient.fromProvider(new AnchorProvider(conn, signerWallet(S.wallet), { commitment: "confirmed" }), programId, mint);
  const k = await S.chain.balances().catch(() => null);
  $("status").innerHTML = `Solana devnet · keeper <a href="${explorer("address", S.status.authority ?? "")}" target="_blank">${S.status.authority ? short(S.status.authority) : "n/a"}</a>${k ? ` · ${k.sol.toFixed(2)} SOL, ${k.usdc.toFixed(0)} mUSDC` : ""} · program <a href="${explorer("address", S.status.programId)}" target="_blank">${short(S.status.programId)}</a>`;
  if (S.status.writable && S.status.keeperRpc && !S.status.keeperRpc.ok) $("status").insertAdjacentHTML("afterend", `<div class="status warn">The keeper cannot reach its Solana RPC from Cloudflare (${esc(S.status.keeperRpc.error)}). It needs an RPC_URL that accepts Cloudflare; until then rounds are not opened or resolved by this deployment. Everything below is read straight from the chain by your browser, and <code>npm run keeper:once</code> resolves rounds from any machine.</div>`);
  if (S.status.writable && k && k.sol < 0.08) $("status").insertAdjacentHTML("afterend", `<div class="status warn">The keeper wallet has ${k.sol.toFixed(3)} SOL, not enough to open new rounds. It tops itself up from the pm-AMM faucet, which drips devnet SOL during the hackathon (1–5 Dec 2026). Verification below works either way.</div>`);
  renderWallet(); renderOpenButtons();
  refreshBalances().catch(() => {});
  refreshOracle().catch(() => {});
  await refreshRounds().catch((e) => ($("live").textContent = String(e.message ?? e)));
  setInterval(() => { if (!document.hidden) refreshRounds().catch((e) => ($("open-msg").textContent = "RPC busy, retrying: " + String(e.message ?? e).slice(0, 80))); }, 15000);
  setInterval(() => refreshOracle().catch(() => {}), 20000);
  setInterval(() => document.querySelectorAll(".cd").forEach((e) => { const l = Math.max(Number(e.dataset.end) - now(), 0); e.textContent = `${Math.floor(l / 60)}:${String(l % 60).padStart(2, "0")}`; if (l === 0 && !e.dataset.done) { e.dataset.done = 1; refreshRounds().catch(() => {}); } }), 1000);
}
boot().catch((e) => ($("status").textContent = "failed to start: " + (e.message ?? e)));
