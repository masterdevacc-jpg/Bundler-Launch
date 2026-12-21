export type ChainRequest = {
  chain: "solana" | "evm";
  pad: "pumpfun" | "meteora-dbc" | "uniswap-v4";
  payload: Record<string, unknown>;
};

export type PreparedLaunch = ChainRequest & { adapter: string };

export type CompiledLaunch = PreparedLaunch & {
  engine: "existing-pumpfun-ladder" | "meteora-dbc" | "uniswap-v4";
  rawTransaction?: string;
};

export type ChainSubmission = {
  id: string;
  chain: "solana" | "evm";
  pad: "pumpfun" | "meteora-dbc" | "uniswap-v4";
};

export type ChainConfirmation = ChainSubmission & { status: "confirmed" };

export type ChainAdapter = {
  prepare(request: ChainRequest): PreparedLaunch;
  compile(request: PreparedLaunch): Promise<CompiledLaunch>;
  submit(request: CompiledLaunch): Promise<ChainSubmission>;
  confirm(submission: ChainSubmission): Promise<ChainConfirmation>;
};
