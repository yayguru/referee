// The pm-AMM reference faucet gives 1,000 mUSDC per wallet per hour, and during the hackathon a little devnet SOL.
// The keeper uses it to keep itself running, nothing else.
export const FAUCET_URL = "https://pm-amm-devnet.vercel.app/api/faucet";

/** @returns {Promise<{ok:boolean, usdc?:number, sol?:number, message:string}>} */
export async function claimFaucet(wallet, fetchImpl = globalThis.fetch) {
  try {
    const res = await fetchImpl(FAUCET_URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ wallet }), signal: AbortSignal.timeout(15000) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) return { ok: false, message: `faucet ${res.status}: ${body.error ?? "refused"}` };
    return { ok: true, usdc: body.amount, sol: body.sol, message: `received ${body.amount} mUSDC${body.sol ? ` and ${body.sol} SOL` : " (no SOL dripped)"}` };
  } catch (e) {
    return { ok: false, message: `faucet unreachable: ${String(e?.message ?? e).slice(0, 80)}` };
  }
}

/** Ask when balances are low and the last attempt is over an hour old. Pure decision, easy to test. */
export function shouldClaim({ sol, usdc }, lastAttemptMs, nowMs, { minSol = 0.3, minUsdc = 150 } = {}) {
  return (sol < minSol || usdc < minUsdc) && nowMs - lastAttemptMs > 61 * 60 * 1000;
}
