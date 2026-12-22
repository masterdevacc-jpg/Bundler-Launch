import { resolve } from "node:path";

export type LaunchStyle = "fastest" | "balanced" | "safest";
export type LaunchChain = "solana" | "evm";
export type LaunchPad = "pumpfun" | "meteora-dbc" | "uniswap-v4";

export type SimpleLaunchInput = {
  name: string;
  symbol: string;
  ownership: number;
  style: LaunchStyle;
  chain: LaunchChain;
  pad: LaunchPad;
};

const STYLE_TIMING: Record<LaunchStyle, { ladderBlocks: number; walletsPerBlock: number }> = {
  fastest: { ladderBlocks: 2, walletsPerBlock: 3 },
  balanced: { ladderBlocks: 16, walletsPerBlock: 1 },
  safest: { ladderBlocks: 36, walletsPerBlock: 1 },
};

export function parseSimpleLaunchInput(value: unknown): SimpleLaunchInput {
  if (!value || typeof value !== "object") throw new Error("Enter the token details and try again.");
  const body = value as Record<string, unknown>;
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const symbol = typeof body.symbol === "string" ? body.symbol.trim().toUpperCase() : "";
  const ownership = typeof body.ownership === "number" ? body.ownership : Number(body.ownership);
  const style = body.style;
  const chain = (body.chain === undefined ? "solana" : body.chain) as LaunchChain;
  const pad = (body.pad === undefined ? "pumpfun" : body.pad) as LaunchPad;
  if (name.length === 0 || name.length > 40) throw new Error("Enter a token name up to 40 characters.");
  if (!/^[A-Z0-9]{1,10}$/.test(symbol)) throw new Error("Enter a ticker using 1 to 10 letters or numbers.");
  if (!Number.isInteger(ownership) || ownership < 1 || ownership > 60) throw new Error("Ownership must be between 1% and 60%.");
  if (style !== "fastest" && style !== "balanced" && style !== "safest") throw new Error("Choose a valid launch style.");
  if (chain !== "solana" && chain !== "evm") throw new Error("Choose a supported chain.");
  if ((chain === "solana" && pad !== "pumpfun" && pad !== "meteora-dbc") || (chain === "evm" && pad !== "uniswap-v4")) throw new Error("Choose a valid launchpad for this chain.");
  return { name, symbol, ownership, style, chain, pad };
}

export function buildLaunchConfig(base: Record<string, unknown>, input: SimpleLaunchInput, root: string): Record<string, unknown> {
  const config: Record<string, unknown> = {
    ...base,
    ...STYLE_TIMING[input.style],
    name: input.name,
    symbol: input.symbol,
    targetSupplyPct: input.ownership,
    chain: input.chain,
    pad: input.pad,
    block0Buyers: 0,
    migrationMode: "hold",
    imagePath: resolve(root, "assets", "test.png"),
  };
  // A live launch must generate unique metadata and its own block placement.
  delete config.metadataUri;
  delete config.ladderBlockOrder;
  return config;
}
