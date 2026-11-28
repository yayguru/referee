# Referee

**Live demo: https://referee.merjkerm.workers.dev** (Solana devnet, play money)

Prediction markets on Solana (the pm-AMM program) whose result anyone can **re-derive from six public exchanges, in their own browser**.

Referee opens short rounds like *"Will SOL be at or above $70.4900 at 14:35 UTC?"*. When a round ends, a keeper calls `resolveMarket` **and attaches the evidence in the same transaction** (a Memo with the strike, the end minute, the median and every exchange's price). The page, or `npm run verify`, then re-checks the result against Kraken, Coinbase, Bitstamp, KuCoin, Gate and Crypto.com and shows a green or red badge.

> pm-AMM's weakest point is that the market creator alone decides the outcome. Referee does not remove that power, because the program cannot be changed from outside. It removes the *secrecy*: a wrong result is provable by anyone, from public data, with no access to Referee's servers.

![status](https://img.shields.io/badge/tests-35%20offline-brightgreen) ![license](https://img.shields.io/badge/license-MIT-blue)

## The rule (all of it)

1. **Price at a minute `t`.** Take the *open* of the one-minute candle starting at `t` from each of six venues. Drop any venue more than 1.00 % away from the median. Need at least 3 left, otherwise **there is no price and nothing is resolved**. The price is the median of the rest. All arithmetic is exact (`BigInt`, 8 decimals), never floats.
2. **Strike.** The price at the last *completed* minute before the round opens (at most 240 s before the market starts), rounded to 4 decimals, written into the market name: `REF1 SOL>=70.4900 @1795883280 5m`.
3. **Result.** The price at the first minute boundary at or after the market's end, read after that minute is over so every candle is final. `UP` (YES) if it is `>=` the strike, else `DOWN` (NO).
4. **Evidence.** `referee/1|SOL|s=<strike minute>|k=<strike>|e=<end minute>|p=<end price>|o=UP|v=kraken:..,coinbase:..,...|h=<sha256 prefix>` in the same transaction as `resolveMarket`.

The verifier audits that evidence, because which exchanges a checker can reach differs by region and rate limit:

* every price in the memo for an exchange the checker can reach must match that exchange **exactly** (candles are facts), and at least 3 must re-check;
* the memo's own arithmetic (outliers, median, UP/DOWN) must hold, and the outcome must also hold using **only the prices the checker confirmed itself**;
* exchanges the checker can reach but the memo left out must not be able to change the result (if they could, the answer is "undecidable", not a verdict);
* the strike must be within 0.50 % of the exchanges (it is a visible term of the bet), the round length must match its name, the memo hash must be intact and agree with the chain.

Anything that cannot be re-checked is reported as "cannot re-check", never as "verified".

## Try it in 30 seconds (no keys, no network to Solana)

```bash
git clone https://github.com/yayguru/referee && cd referee
npm install
npm test                     # 35 offline tests on real recorded exchange data
npm run verify -- --demo     # a pass and three forgeries (flipped result, moved strike, missing evidence)
```

Verify a real round on devnet from your own machine, calling the exchanges directly:

```bash
npm run verify -- <market address>
```

## What is where

| Path | What |
|---|---|
| `core/` | The rule: `oracle.js` (median of venues), `round.js` (names, strike, decide), `evidence.js` (memo), `verify.js`. Pure, no I/O. Runs in the keeper, the browser and the CLI. |
| `keeper/` | `keeper.js` state machine with safety caps; `chain.js` Solana adapter (pm-AMM SDK); `faucet.js` keeps the keeper funded from the pm-AMM faucet. |
| `worker/` | Cloudflare Worker: serves the app, allow-listed exchange proxy for browsers (most exchanges send no CORS), cron every minute resolves ready rounds. |
| `web/` | The page. A burner wallet is created in the browser so there is nothing to install. |
| `cli/` | `verify.mjs`, `keeper-once.mjs`. |
| `scripts/` | `e2e-local.mjs` (full flow on a local validator with the real program), `ui-check.mjs` (headless Chrome smoke test), `local-stack.mjs`, `build-web.mjs`. |
| `tests/` | Offline tests + recorded exchange responses in `tests/fixtures/`. |

## Tests, honestly

* `npm test` runs offline (try it with the network off). It covers parsing each exchange's real response format, the median and outlier rules, "fewer than 3 venues means no price", name round trips, forged strike / flipped result / missing or tampered memo, safety caps, and the keeper state machine against an in-memory chain.
* `npm run e2e:local` runs the **whole flow on a local `solana-test-validator` with the real pm-AMM program binary** and live exchange data: create round, two traders bet opposite ways, wait for the end, the keeper resolves with evidence, the independent verifier says *verified*, the winner is paid and the loser is not. It takes about 8 minutes because the shortest pm-AMM market is 5 minutes. A recorded run is in [`docs/e2e-local-run.txt`](docs/e2e-local-run.txt); setup is in `scripts/e2e-local.mjs`.
* `scripts/ui-check.mjs` loads the page in headless Chrome against `wrangler dev`, places a bet with a funded local wallet and prints what the page shows.

## What the verifier caught while building it

The first version read the candle of the minute that was still running. A round it created showed a strike of `70.4985` (median of four venues, one had not traded yet); a minute later the same rule gave `70.4900` (median of five). The page turned that round red by itself. The fix is in the rule above: only completed minutes are used, for the strike and for the result.

## Run it yourself

```bash
npm run build && npx wrangler dev                       # needs a KEEPER_SECRET in .dev.vars for writes (see scripts/local-stack.mjs)
npx wrangler secret put KEEPER_SECRET                   # JSON array of the keeper's secret key
npx wrangler secret put RPC_URL                         # see note below
npm run deploy
```

**RPC note.** `api.devnet.solana.com` answers browsers but rejects Cloudflare Workers' addresses (HTTP 403 "Your IP or provider is blocked"). The page therefore reads the chain directly from the visitor's browser. For the Worker's keeper (cron, opening rounds) set `RPC_URL` to any devnet RPC that accepts Cloudflare (a free Helius or Alchemy devnet URL works), or run `npm run keeper:once` from any machine.

**Keeper funding.** Opening a round costs about 0.04 SOL plus 20 mUSDC of seed liquidity. The keeper tops itself up from the pm-AMM faucet (once an hour); that faucet only drips devnet SOL during the hackathon window.

## Limits

* Binance and OKX are not used even though they are the biggest venues: they geo-block (Binance answers HTTP 451 to Cloudflare's US data centres), so the set of exchanges would depend on who is asking.
* The keeper is still one key. Referee makes a wrong result *detectable and provable*, not impossible; the pm-AMM program has no on-chain dispute step.
* Resolution is 70 to 130 seconds after the oracle minute (it waits for the minute to be over).
* Three assets and two lengths (5 m, 15 m). Exchange candle APIs are the data source; if fewer than three agree, a round simply stays open.
* Devnet only. Play money.

## Next steps

Resolver bonds on a small escrow program; an on-chain adapter in pm-AMM that accepts a resolution only together with a signed multi-venue proof; more assets.

## License

MIT. `vendor/pm-amm-helpers.ts` is from the pm-AMM builder kit (MIT).
