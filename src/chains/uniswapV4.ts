import { Interface, JsonRpcProvider, Wallet, type Provider } from "ethers";
import type { ChainAdapter, ChainConfirmation, ChainRequest, ChainSubmission, CompiledLaunch, PreparedLaunch } from "./types.ts";

function abi(payload: Record<string, unknown>): ConstructorParameters<typeof Interface>[0] {
  const value = payload.abi;
  if (typeof value === "string") {
    try { return JSON.parse(value) as ConstructorParameters<typeof Interface>[0]; }
    catch { return [value]; }
  }
  if (Array.isArray(value)) return value as ConstructorParameters<typeof Interface>[0];
  throw new Error("Uniswap V4 requires the approved launch contract ABI.");
}

function required(payload: Record<string, unknown>, field: string): string {
  const value = payload[field];
  if (typeof value !== "string" || !value.trim()) throw new Error(`Uniswap V4 requires ${field}.`);
  return value.trim();
}

export class UniswapV4Adapter implements ChainAdapter {
  constructor(private provider?: Provider) {}

  private rpc(): Provider {
    if (!this.provider) {
      const url = process.env.EVM_RPC_URL?.trim();
      if (!url) throw new Error("Uniswap V4 requires EVM_RPC_URL.");
      this.provider = new JsonRpcProvider(url);
    }
    return this.provider;
  }

  prepare(request: ChainRequest): PreparedLaunch {
    if (request.chain !== "evm" || request.pad !== "uniswap-v4") throw new Error("Invalid Uniswap V4 request.");
    abi(request.payload);
    required(request.payload, "functionName");
    required(request.payload, "to");
    required(request.payload, "privateKey");
    if (!Array.isArray(request.payload.args)) throw new Error("Uniswap V4 requires contract function args.");
    return { ...request, adapter: "uniswap-v4" };
  }

  async compile(request: PreparedLaunch): Promise<CompiledLaunch> {
    this.prepare(request);
    const provider = this.rpc();
    const contract = new Interface(abi(request.payload));
    const functionName = required(request.payload, "functionName");
    const data = contract.encodeFunctionData(functionName, request.payload.args as unknown[]);
    const wallet = new Wallet(required(request.payload, "privateKey"), provider);
    const to = required(request.payload, "to");
    const chainId = request.payload.chainId === undefined ? (await provider.getNetwork()).chainId : BigInt(request.payload.chainId as number | string);
    const gasLimit = request.payload.gasLimit === undefined
      ? await provider.estimateGas({ from: wallet.address, to, data })
      : BigInt(request.payload.gasLimit as number | string);
    const nonce = request.payload.nonce === undefined ? await provider.getTransactionCount(wallet.address, "latest") : Number(request.payload.nonce);
    const rawTransaction = await wallet.signTransaction({
      to,
      data,
      chainId,
      gasLimit,
      nonce,
      value: BigInt((request.payload.value as number | string | undefined) ?? 0),
    });
    return { ...request, engine: "uniswap-v4", rawTransaction };
  }

  async submit(request: CompiledLaunch): Promise<ChainSubmission> {
    if (request.engine !== "uniswap-v4" || !request.rawTransaction) throw new Error("Compile the Uniswap V4 transaction before submitting.");
    const response = await this.rpc().broadcastTransaction(request.rawTransaction);
    return { id: response.hash, chain: "evm", pad: "uniswap-v4" };
  }

  async confirm(submission: ChainSubmission): Promise<ChainConfirmation> {
    if (submission.pad !== "uniswap-v4") throw new Error("Invalid Uniswap V4 confirmation.");
    const receipt = await this.rpc().getTransactionReceipt(submission.id);
    if (!receipt || receipt.status !== 1) throw new Error("Uniswap V4 transaction is not confirmed.");
    return { ...submission, status: "confirmed" };
  }
}
