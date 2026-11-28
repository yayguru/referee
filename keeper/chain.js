// Solana side of the keeper: list Referee rounds, create one, resolve one with evidence.
import { AnchorProvider, Wallet } from "@anchor-lang/core";
import { PublicKey, TransactionInstruction } from "@solana/web3.js";
import { PmAmmClient } from "@pm-amm/sdk";
import { decodeName } from "../core/round.js";
import { PollingConnection } from "./pollconn.js";

export const MEMO_PROGRAM = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
export const DEVNET = {
  rpc: "https://api.devnet.solana.com",
  programId: "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y",
  usdcMint: "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ",
};
const MARKET_ACCOUNT_SIZE = 443;

export const memoIx = (text) => new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [], data: new TextEncoder().encode(text) });

/** Decode the market-name byte field into a string. */
const nameOf = (bytes) => new TextDecoder().decode(Uint8Array.from(bytes).subarray(0, bytes.indexOf(0) === -1 ? bytes.length : bytes.indexOf(0)));

/** Normalize an on-chain market for the rest of the app: plain numbers, no BN. */
export function toRound(pda, a) {
  const name = nameOf(a.name);
  return {
    pda: pda.toBase58(),
    name,
    round: decodeName(name),
    authority: a.authority.toBase58(),
    startTs: a.startTs.toNumber(),
    endTs: a.endTs.toNumber(),
    winningSide: a.winningSide,
    resolved: a.resolved,
  };
}

export class SolanaChain {
  /**
   * @param {{rpcUrl:string, programId:string, usdcMint:string, keypair?:import("@solana/web3.js").Keypair, authority?:string}} cfg
   * With a keypair the chain can write; without, it is read-only (`authority` filters whose rounds to list).
   */
  constructor(cfg) {
    this.cfg = cfg;
    this.connection = new PollingConnection(cfg.rpcUrl, "confirmed");
    const programId = new PublicKey(cfg.programId);
    const mint = new PublicKey(cfg.usdcMint);
    if (cfg.keypair) {
      const provider = new AnchorProvider(this.connection, new Wallet(cfg.keypair), { commitment: "confirmed" });
      this.client = PmAmmClient.fromProvider(provider, programId, mint);
      this.authority = cfg.keypair.publicKey.toBase58();
    } else {
      this.client = PmAmmClient.readOnly(this.connection, programId, mint, { commitment: "confirmed" });
      this.authority = cfg.authority ?? null;
    }
  }

  async nowTs() {
    const slot = await this.connection.getSlot("confirmed");
    return (await this.connection.getBlockTime(slot)) ?? Math.floor(Date.now() / 1000);
  }

  /** Every Referee round created by this chain's authority, newest first. */
  async listRounds() {
    // Filter on the keeper's address at the RPC, so a busy hackathon program does not mean a huge download.
    const filters = [{ dataSize: MARKET_ACCOUNT_SIZE }];
    if (this.authority) filters.push({ memcmp: { offset: 8, bytes: this.authority } });
    const all = await this.client.accounts.market.all(filters);
    return all
      .map(({ publicKey, account }) => toRound(publicKey, account))
      .filter((r) => r.round && (!this.authority || r.authority === this.authority))
      .sort((a, b) => b.startTs - a.startTs);
  }

  async fetchMarket(pda) {
    return this.client.fetchMarket(new PublicKey(pda));
  }

  async balances() {
    const sol = (await this.connection.getBalance(new PublicKey(this.authority))) / 1e9;
    let usdc = 0;
    try {
      const { getAssociatedTokenAddressSync } = await import("@solana/spl-token");
      const ata = getAssociatedTokenAddressSync(new PublicKey(this.cfg.usdcMint), new PublicKey(this.authority));
      usdc = Number((await this.connection.getTokenAccountBalance(ata)).value.uiAmount ?? 0);
    } catch {}
    return { sol, usdc };
  }

  async createRound({ name, durationSecs, depositUsdc, initialPriceBps = 5000 }) {
    const { marketId, marketPda, signature } = await this.client.send.createMarket({ name, durationSecs, initialPriceBps, depositUsdc });
    return { marketId, pda: marketPda, signature };
  }

  /** Resolve and attach the evidence memo in the same transaction. */
  async resolve(pda, side, memo) {
    const market = new PublicKey(pda);
    const signer = this.client.walletPubkey();
    const ix = await this.client.ix.resolveMarket({ signer, market, side });
    return this.client.sendIxs([memoIx(memo), ix]);
  }

  /** The Referee memo posted when a market was resolved, found through the market's own history. */
  async findMemo(pda) {
    const sigs = await this.connection.getSignaturesForAddress(new PublicKey(pda), { limit: 12 }, "confirmed");
    for (const s of sigs) {
      if (s.err) continue;
      const tx = await this.connection.getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
      for (const ix of tx?.transaction.message.instructions ?? []) {
        if (ix.programId.equals(MEMO_PROGRAM) && typeof ix.parsed === "string" && ix.parsed.startsWith("referee/1|")) return { memo: ix.parsed, signature: s.signature };
      }
    }
    return null;
  }
}
