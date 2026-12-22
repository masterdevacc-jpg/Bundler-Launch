import "dotenv/config";
import { Connection } from "@solana/web3.js";
import { withFailover } from "./failover.ts";

const FALLBACK_RPC = "https://api.mainnet-beta.solana.com";

export const RPC_URL = process.env.HELIUS_URL?.trim() || FALLBACK_RPC;
export const STANDBY_RPC_URL = process.env.TRITON_URL?.trim() || null;

const primary = new Connection(RPC_URL, "confirmed");
export const connection = STANDBY_RPC_URL
  ? withFailover(primary, new Connection(STANDBY_RPC_URL, "confirmed"))
  : primary;
