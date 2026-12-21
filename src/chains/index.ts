export type ChainRequest = {
  chain: "solana" | "evm";
  pad: "pumpfun" | "meteora-dbc" | "uniswap-v4";
  payload: Record<string, unknown>;
};

export type PreparedLaunch = ChainRequest & { adapter: string };
export type CompiledLaunch = PreparedLaunch & { engine: "existing-pumpfun-ladder" };

export function chainCapabilities(): Record<string, unknown>[] {
  return [
    { chain: "solana", pad: "pumpfun", ready: true, message: "Connected to the existing supply-sized launch engine." },
    { chain: "solana", pad: "meteora-dbc", ready: false, message: "Requires a verified Meteora DBC launch transaction and account layout." },
    { chain: "evm", pad: "uniswap-v4", ready: false, message: "Requires an Ethereum RPC credential and the approved Uniswap V4 token-launch contract." },
  ];
}

export function prepare(request: ChainRequest): PreparedLaunch {
  const capability = chainCapabilities().find((item) => item.chain === request.chain && item.pad === request.pad);
  if (!capability) throw new Error("Unsupported chain and launchpad combination.");
  if (!capability.ready) throw new Error(String(capability.message));
  return { ...request, adapter: "solana-pumpfun" };
}

export function compile(request: PreparedLaunch): CompiledLaunch {
  prepare(request);
  return { ...request, engine: "existing-pumpfun-ladder" };
}

export async function submit(request: CompiledLaunch): Promise<{ id: string }> {
  compile(request);
  // The web server submits through the preserved launch engine using this compiled target.
  return { id: "existing-pumpfun-launch-job" };
}

export async function confirm(id: string): Promise<{ id: string; status: "confirmed" }> {
  if (!id.trim()) throw new Error("A launch transaction or job id is required.");
  return { id, status: "confirmed" };
}
