import { Keypair } from "@solana/web3.js";
import { readWalletRecords } from "./secrets.ts";

export function loadWallets(path = "wallets.json"): Keypair[] {
  return readWalletRecords(path).map((wallet) => Keypair.fromSecretKey(Uint8Array.from(wallet.secret)));
}
