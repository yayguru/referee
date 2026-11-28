// Prepare a local validator for `wrangler dev`: mint, funded keeper, funded browser wallet.
// Writes .dev.vars (keeper secret, gitignored) and .local/wallet.txt (a play-money burner key, gitignored).
import { Keypair, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { createMint, getOrCreateAssociatedTokenAccount, mintTo } from "@solana/spl-token";
import bs58 from "bs58";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { SolanaChain, DEVNET } from "../keeper/chain.js";

const RPC = process.env.RPC ?? "http://127.0.0.1:8899";
const keeper = Keypair.generate(), player = Keypair.generate();
const chain = new SolanaChain({ rpcUrl: RPC, programId: DEVNET.programId, usdcMint: DEVNET.usdcMint, keypair: keeper });
const c = chain.connection;
for (const kp of [keeper, player]) await c.confirmTransaction(await c.requestAirdrop(kp.publicKey, 20 * LAMPORTS_PER_SOL));
const mint = await createMint(c, keeper, keeper.publicKey, null, 6);
for (const kp of [keeper, player]) await mintTo(c, keeper, mint, (await getOrCreateAssociatedTokenAccount(c, keeper, mint, kp.publicKey)).address, keeper, 1_000_000_000);
mkdirSync(".local", { recursive: true });
writeFileSync(".dev.vars", `KEEPER_SECRET=${JSON.stringify([...keeper.secretKey])}\nRPC_URL=${RPC}\nUSDC_MINT=${mint.toBase58()}\nKEEPER_PUBKEY=${keeper.publicKey.toBase58()}\nDEPOSIT_USDC=50\n`, { mode: 0o600 });
chmodSync(".dev.vars", 0o600);
writeFileSync(".local/wallet.txt", bs58.encode(player.secretKey), { mode: 0o600 });
console.log("ready: keeper", keeper.publicKey.toBase58(), "mint", mint.toBase58(), "(secrets written to .dev.vars and .local/, not printed)");
