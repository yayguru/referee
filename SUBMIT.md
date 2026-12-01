# Submission texts: Solana "Perps and Prediction Markets" hackathon

Form: https://hackathons.solana.com/hackathons/perps-and-prediction-markets (submissions open 1 Dec 2026, close **8 Dec 2026 16:00 ET = 22:00 Madrid/Warsaw**). Every field on the form is optional; fill all of them.
Main track: $50,000 (1st $9,900, 2nd $9,000, 3rd $8,500, 4th $8,000, 5th $7,500, 6th $7,100), judged by the Solana Foundation across every submission. Plus $1,000 PREDICT Spark bounty (investment, not a grant). Late submissions are rejected.

## Project name
Referee

## One-liner (tagline)
Prediction markets on pm-AMM whose result anyone can re-derive from six public exchanges, in their own browser.

## Short description (≈ 300 characters)
Referee runs 5 and 15 minute SOL/BTC/ETH price rounds on the pm-AMM. When a round ends, the keeper resolves it and attaches its evidence (strike, end minute, every exchange's price, hash) to the same transaction. The page re-checks the result against Kraken, Coinbase, Bitstamp, KuCoin, Gate and Crypto.com and shows a verified or mismatch badge.

## Full description
**The problem.** pm-AMM gives outcome tokens a fair automated market, but a market is only as honest as whoever resolves it, and the program lets the creator call `resolveMarket` with no proof. Players have to trust a stranger's server.

**What Referee does.** It makes the resolver *checkable* instead of trusted.
* Every round is a pm-AMM market named with its full terms: `REF1 SOL>=70.4900 @1795883280 5m` (asset, strike, the exact minute the strike came from, length). Terms cannot be edited after creation.
* The price rule is fixed and public: the open of the one-minute candle from six exchanges (Kraken, Coinbase, Bitstamp, KuCoin, Gate, Crypto.com; chosen because every one answers from Cloudflare and most regions, unlike Binance and OKX), outliers beyond 1 % dropped, at least 3 must agree, median of the rest. If fewer than 3 agree there is no price and **nothing is resolved**. All arithmetic is exact (BigInt, 8 decimals).
* The strike is read from the last completed minute; the result from the first minute boundary at or after the market end, read once that minute is over so every candle is final. UP if end >= strike.
* The keeper's `resolveMarket` transaction carries a Memo with the strike, end minute, the median, each venue's price and a hash.
* Anyone can verify, in the page or with `npm run verify -- <market>`: the memo is audited against the exchanges (each price must match exactly, three must re-check, the outcome must hold on the prices you confirmed yourself, omitted exchanges must not change it) and compared with the chain. A flipped result, a moved strike or missing evidence turns the badge red. If the exchanges cannot be reached the answer is "cannot re-check", never "verified".

**Why pm-AMM.** Short rounds make the AMM's time-decaying liquidity the point: L_eff shrinks as the round runs out, so prices sharpen toward the end exactly when the outcome becomes knowable, and the creator earns half of the 2 % fee for running honest rounds. An order book would be empty on 5-minute markets; LMSR needs a funded subsidy per market.

**Honest limits.** The keeper is still a single key and the program has no on-chain dispute step, so Referee makes a wrong result provable rather than impossible. Next: resolver bonds on a small escrow program, and an on-chain adapter that accepts a resolution only with a multi-venue proof.

**Tested.** 35 offline tests on real recorded exchange responses (parsing, median, outlier and quorum rules, forged strike, flipped result, tampered memo, safety caps, keeper state machine). A full local-validator run with the real pm-AMM binary and live exchange data: create, two opposite bets, resolve with evidence, independent verification, winner paid, loser not paid.

## Links
* Repository: https://github.com/yayguru/referee (MIT)
* Live demo (Solana devnet): https://referee.merjkerm.workers.dev
* Pitch video (3 min): <paste after recording, script in DEMO-VIDEO.md>
* Technical video (5 min): <paste after recording, script in DEMO-VIDEO.md>

## Tech used
Solana devnet, pm-AMM program `GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y` via `@pm-amm/sdk`, Memo program, Cloudflare Workers (cron keeper), plain ES modules, esbuild, headless Chrome for UI checks.

## Sponsor tracks (up to 3)
* **Best use of the pm-AMM by PREDICT Spark ($1,000 investment).** Eligible (pm-AMM is the core). Its biggest judging weight is traction, which a one-week devnet project will not have: tick it only if you want the extra shot, it costs nothing.
* OrbitFlare: no judging, it is a free-RPC perk. Mention OrbitFlare in the description if you used their RPC.

## Team
Solo. GitHub: yayguru.

## Before pressing Submit (2 minutes)
1. Open the live demo and click "Open a round" for SOL · 5m. It needs the keeper to have devnet SOL (the faucet starts dripping on 1 Dec). Wait about 7 minutes and confirm a finished round shows a green "verified" badge.
2. `git clone https://github.com/yayguru/referee && cd referee && npm install && npm test` is green.
3. Paste the two video links (or leave them empty, the fields are optional).
