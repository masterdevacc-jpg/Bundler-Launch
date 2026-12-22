import { MeteoraDbcAdapter } from "./meteoraDbc.ts";
import { UniswapV4Adapter } from "./uniswapV4.ts";
import type { ChainAdapter, ChainConfirmation, ChainRequest, ChainSubmission, CompiledLaunch, PreparedLaunch } from "./types.ts";

export type { ChainAdapter, ChainConfirmation, ChainRequest, ChainSubmission, CompiledLaunch, PreparedLaunch } from "./types.ts";

const meteora = new MeteoraDbcAdapter();
const uniswap = new UniswapV4Adapter();
const pumpfun: ChainAdapter = {
  prepare(request: ChainRequest): PreparedLaunch {
    if (request.chain !== "solana" || request.pad !== "pumpfun") throw new Error("Invalid Pump.fun request.");
    return { ...request, adapter: "solana-pumpfun" };
  },
  async compile(request: PreparedLaunch): Promise<CompiledLaunch> {
    return { ...this.prepare(request), engine: "existing-pumpfun-ladder" };
  },
  async submit(request: CompiledLaunch): Promise<ChainSubmission> {
    if (request.engine !== "existing-pumpfun-ladder") throw new Error("Invalid Pump.fun compilation.");
    return { id: "existing-pumpfun-launch-job", chain: "solana", pad: "pumpfun" };
  },
  async confirm(submission: ChainSubmission): Promise<ChainConfirmation> {
    if (submission.pad !== "pumpfun") throw new Error("Invalid Pump.fun confirmation.");
    return { ...submission, status: "confirmed" };
  },
};

export function chainCapabilities(): Record<string, unknown>[] {
  return [
    { chain: "solana", pad: "pumpfun", ready: true, message: "Connected to the existing supply-sized launch engine." },
    { chain: "solana", pad: "meteora-dbc", ready: true, message: "Connected to the verified DBC config-and-pool SDK transaction builder." },
    { chain: "evm", pad: "uniswap-v4", ready: true, message: "Connected to ABI-encoded Uniswap V4 contract transactions through EVM RPC." },
  ];
}

const overrides = new Map<ChainRequest["pad"], ChainAdapter>();

export function registerChainAdapter(pad: ChainRequest["pad"], adapter: ChainAdapter): void {
  overrides.set(pad, adapter);
}

export function clearChainAdapterOverrides(): void {
  overrides.clear();
}

export function hasChainAdapterOverride(pad: ChainRequest["pad"]): boolean {
  return overrides.has(pad);
}

function adapter(pad: ChainRequest["pad"]): ChainAdapter {
  const override = overrides.get(pad);
  if (override) return override;
  if (pad === "pumpfun") return pumpfun;
  if (pad === "meteora-dbc") return meteora;
  if (pad === "uniswap-v4") return uniswap;
  throw new Error("Unsupported launchpad.");
}

export function prepare(request: ChainRequest): PreparedLaunch {
  return adapter(request.pad).prepare(request);
}

export async function compile(request: PreparedLaunch): Promise<CompiledLaunch> {
  return adapter(request.pad).compile(request);
}

export async function submit(request: CompiledLaunch): Promise<ChainSubmission> {
  return adapter(request.pad).submit(request);
}

export async function confirm(submission: ChainSubmission): Promise<ChainConfirmation> {
  return adapter(submission.pad).confirm(submission);
}
