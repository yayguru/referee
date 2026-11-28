# Demo videos

Both videos are optional on the form. Record on a laptop with any screen recorder, 1080p, your own voice (or a TTS voice). ~140 words per minute.
Before recording: open https://referee.merjkerm.workers.dev, click **Open a round** for `SOL · 5m` and for `BTC · 15m`, so a live round and a finished one are on screen (a round takes 5 minutes plus about 2 minutes to resolve). Keep a terminal open in the repo folder.

## 1. Pitch video, 3:00 maximum

| Time | On screen | Say |
|---|---|---|
| 0:00 | Landing page, headline | "Prediction markets are only as honest as whoever resolves them. On pm-AMM, the market creator calls resolve and nobody can see why. Referee changes that: you don't trust the resolver, you check it." |
| 0:25 | Oracle cards (six venue chips per asset) | "This is the whole oracle. Six public exchanges, the open of the one-minute candle, median, and if fewer than three agree there is no price and nothing resolves." |
| 0:55 | A live round card: question, strike, UP/DOWN bar, countdown | "Each round is a pm-AMM market. The terms are in its name: asset, strike, the minute the strike came from, length. Nobody can change them later." |
| 1:15 | Click Bet UP with 10 mUSDC; show wallet balance change | "A wallet is created in the browser, nothing to install. I buy UP tokens with play money through the pm-AMM." |
| 1:40 | A finished round with the green **verified** badge and the checklist | "When the round ends, the keeper resolves it and puts its evidence in the same transaction. Your browser has just recomputed the answer from the exchanges and compared it with the chain." |
| 2:05 | Terminal: `npm run verify -- --demo` | "Here is what a cheating resolver looks like. Flip the result: red. Move the strike after the fact: red. Post no evidence: red." |
| 2:35 | README limits section | "It doesn't make cheating impossible, the program has no dispute step. It makes cheating provable by anyone. Next: resolver bonds and on-chain proofs. Referee, open source, MIT. Thank you." |

## 2. Technical video, 5:00 maximum

| Time | On screen | Say |
|---|---|---|
| 0:00 | Repo tree | "Four layers: `core` is the rule and has no I/O, `keeper` writes to Solana, `worker` serves and runs the cron, `web` is the page. The same `core` code runs in all three places that matter: keeper, browser and CLI." |
| 0:40 | `core/oracle.js` | "The price: open of the one-minute candle from Kraken, Coinbase, Bitstamp, KuCoin, Gate, Crypto.com. I dropped Binance and OKX because they geo-block, so the venue set would depend on who is asking. Exact BigInt math. Drop venues over 100 bps from the median, need three, median of the rest. Fewer than three means no price." |
| 1:30 | `core/round.js`, a market name | "The name is the contract: `REF1 SOL>=70.4900 @minute 5m`. The strike comes from the last completed minute. I learned this the hard way: using the running minute made the venue set differ between creation and verification, and my own verifier flagged it." |
| 2:15 | `core/evidence.js`, memo text | "The memo has strike, end minute, median, every venue's price and a hash. It is attached to `resolveMarket` in the same transaction, so evidence and result cannot be separated." |
| 2:50 | `core/verify.js` + `tests/verify.test.js` | "Verification audits the memo: every price it claims for an exchange I can reach must match exactly, three must re-check, and the outcome must hold on only the prices I confirmed myself. Tests cover a flipped winner, a cherry-picked strike, a stale strike, a memo that disagrees, and exchanges being down, which must give 'cannot re-check', not 'verified'." |
| 3:30 | Terminal: `npm test` (offline) then `npm run e2e:local` output from a previous run | "Thirty-one offline tests on real recorded exchange responses. And a full run on a local validator with the real pm-AMM binary: two traders bet opposite ways, the keeper resolves with evidence, the verifier says verified, the winner is paid and the loser gets nothing." |
| 4:15 | `keeper/keeper.js` caps, `worker/index.js` | "The keeper is a small state machine with limits: live rounds, rounds per day, minimum SOL. It tops itself up from the pm-AMM faucet. Public devnet RPC blocks Cloudflare, so the page reads the chain from the visitor's browser." |
| 4:45 | Live page | "Referee: provable resolution for pm-AMM. Code and live demo in the description." |
