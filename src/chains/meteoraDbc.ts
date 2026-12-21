import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { NATIVE_MINT } from "@solana/spl-token";
import {
  ActivationType,
  BaseFeeMode,
  buildCurveWithCustomSqrtPrices,
  CollectFeeMode,
  createSqrtPrices,
  DammV2BaseFeeMode,
  DammV2DynamicFeeMode,
  DynamicBondingCurveClient,
  MigratedCollectFeeMode,
  MigrationFeeOption,
  MigrationOption,
  TokenAuthorityOption,
  TokenDecimal,
  TokenType,
} from "@meteora-ag/dynamic-bonding-curve-sdk";
import { connection as defaultConnection } from "../rpc/connection.ts";
import type { ChainAdapter, ChainConfirmation, ChainRequest, ChainSubmission, CompiledLaunch, PreparedLaunch } from "./types.ts";

function keypair(value: unknown, label: string): Keypair {
  if (!Array.isArray(value) || value.length !== 64) throw new Error(`Meteora DBC requires ${label} as a 64-byte secret key.`);
  return Keypair.fromSecretKey(Uint8Array.from(value as number[]));
}

function text(payload: Record<string, unknown>, field: "name" | "symbol" | "uri"): string {
  const value = payload[field];
  if (typeof value !== "string" || !value.trim()) throw new Error(`Meteora DBC requires token ${field}.`);
  return value.trim();
}

export class MeteoraDbcAdapter implements ChainAdapter {
  constructor(private readonly connection: Connection = defaultConnection) {}

  prepare(request: ChainRequest): PreparedLaunch {
    if (request.chain !== "solana" || request.pad !== "meteora-dbc") throw new Error("Invalid Meteora DBC request.");
    keypair(request.payload.payerSecret, "payerSecret");
    keypair(request.payload.configSecret, "configSecret");
    keypair(request.payload.baseMintSecret, "baseMintSecret");
    text(request.payload, "name");
    text(request.payload, "symbol");
    text(request.payload, "uri");
    return { ...request, adapter: "meteora-dbc" };
  }

  async compile(request: PreparedLaunch): Promise<CompiledLaunch> {
    this.prepare(request);
    const payer = keypair(request.payload.payerSecret, "payerSecret");
    const config = keypair(request.payload.configSecret, "configSecret");
    const baseMint = keypair(request.payload.baseMintSecret, "baseMintSecret");
    const sqrtPrices = createSqrtPrices([0.000000001, 0.00000000105, 0.000000002, 0.000001], TokenDecimal.SIX, TokenDecimal.NINE);
    const curveConfig = buildCurveWithCustomSqrtPrices({
      token: {
        tokenType: TokenType.SPLToken,
        tokenBaseDecimal: TokenDecimal.SIX,
        tokenQuoteDecimal: TokenDecimal.NINE,
        tokenAuthorityOption: TokenAuthorityOption.PartnerUpdateAuthority,
        totalTokenSupply: 1_000_000_000,
        leftover: 1_000,
      },
      fee: {
        baseFeeParams: {
          baseFeeMode: BaseFeeMode.FeeSchedulerExponential,
          feeSchedulerParam: { startingFeeBps: 9000, endingFeeBps: 120, numberOfPeriod: 60, totalDuration: 60 },
        },
        dynamicFeeEnabled: true,
        collectFeeMode: CollectFeeMode.QuoteToken,
        creatorTradingFeePercentage: 0,
        poolCreationFee: 1,
        enableFirstSwapWithMinFee: false,
      },
      migration: {
        migrationOption: MigrationOption.MET_DAMM_V2,
        migrationFeeOption: MigrationFeeOption.Customizable,
        migrationFee: { feePercentage: 10, creatorFeePercentage: 50 },
        migratedPoolFee: {
          collectFeeMode: MigratedCollectFeeMode.QuoteToken,
          dynamicFee: DammV2DynamicFeeMode.Enabled,
          poolFeeBps: 120,
          baseFeeMode: DammV2BaseFeeMode.FeeTimeSchedulerLinear,
        },
      },
      liquidityDistribution: {
        partnerLiquidityPercentage: 0,
        partnerPermanentLockedLiquidityPercentage: 100,
        creatorLiquidityPercentage: 0,
        creatorPermanentLockedLiquidityPercentage: 0,
      },
      lockedVesting: {
        totalLockedVestingAmount: 0,
        numberOfVestingPeriod: 0,
        cliffUnlockAmount: 0,
        totalVestingDuration: 0,
        cliffDurationFromMigrationTime: 0,
      },
      activationType: ActivationType.Timestamp,
      sqrtPrices,
      liquidityWeights: [2, 1, 1],
    });
    const client = new DynamicBondingCurveClient(this.connection, "confirmed");
    const transaction = await client.partner.createConfigAndPool({
      payer: payer.publicKey,
      config: config.publicKey,
      feeClaimer: payer.publicKey,
      leftoverReceiver: payer.publicKey,
      quoteMint: NATIVE_MINT,
      ...curveConfig,
      preCreatePoolParam: {
        baseMint: baseMint.publicKey,
        name: text(request.payload, "name"),
        symbol: text(request.payload, "symbol"),
        uri: text(request.payload, "uri"),
        poolCreator: payer.publicKey,
      },
    });
    transaction.feePayer = payer.publicKey;
    transaction.recentBlockhash = (await this.connection.getLatestBlockhash("confirmed")).blockhash;
    transaction.sign(payer, config, baseMint);
    return { ...request, engine: "meteora-dbc", rawTransaction: transaction.serialize().toString("base64") };
  }

  async submit(request: CompiledLaunch): Promise<ChainSubmission> {
    if (request.engine !== "meteora-dbc" || !request.rawTransaction) throw new Error("Compile the Meteora DBC transaction before submitting.");
    const signature = await this.connection.sendRawTransaction(Buffer.from(request.rawTransaction, "base64"), { skipPreflight: false });
    return { id: signature, chain: "solana", pad: "meteora-dbc" };
  }

  async confirm(submission: ChainSubmission): Promise<ChainConfirmation> {
    if (submission.pad !== "meteora-dbc") throw new Error("Invalid Meteora DBC confirmation.");
    await this.connection.confirmTransaction(submission.id, "confirmed");
    return { ...submission, status: "confirmed" };
  }
}

export function meteoraPublicKey(secret: unknown): PublicKey {
  return keypair(secret, "secret").publicKey;
}
