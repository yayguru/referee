// web3.js confirms transactions over a WebSocket. That fails on some runtimes (Node 24 behind a
// proxy, Workers). This connection confirms by polling getSignatureStatuses instead.
import { Connection } from "@solana/web3.js";

const RANK = { processed: 1, confirmed: 2, finalized: 3 };

export class PollingConnection extends Connection {
  async confirmTransaction(strategy, commitment) {
    const signature = typeof strategy === "string" ? strategy : strategy.signature;
    const want = commitment || this.commitment || "confirmed";
    for (let i = 0; i < 90; i++) {
      const { value } = await this.getSignatureStatuses([signature], { searchTransactionHistory: true });
      const s = value[0];
      if (s) {
        if (s.err) return { context: { slot: s.slot }, value: { err: s.err } };
        if (RANK[s.confirmationStatus] >= RANK[want]) return { context: { slot: s.slot }, value: { err: null } };
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error("confirmation timeout " + signature);
  }
}
