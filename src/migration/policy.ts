export const MIGRATION_MODES = ["hold", "staggered"] as const;
export type MigrationMode = (typeof MIGRATION_MODES)[number];

export type MigrationConfig = {
  mode?: unknown;
  minDelayBlocks?: unknown;
  maxDelayBlocks?: unknown;
};

export type ResolvedMigrationConfig = {
  mode: MigrationMode;
  minDelayBlocks: number;
  maxDelayBlocks: number;
};

export function resolveMigrationConfig(config: MigrationConfig): ResolvedMigrationConfig {
  const mode = config.mode ?? "hold";
  if (mode === "sameBlock" || mode === "transfer") {
    throw new Error(`${mode} is disabled because it creates rotation or insider-distribution fingerprints`);
  }
  if (!MIGRATION_MODES.includes(mode as MigrationMode)) {
    throw new Error(`Unsupported migration mode: ${String(mode)}`);
  }

  const minDelayBlocks = config.minDelayBlocks === undefined ? 60 : Number(config.minDelayBlocks);
  const maxDelayBlocks = config.maxDelayBlocks === undefined ? 240 : Number(config.maxDelayBlocks);
  if (!Number.isInteger(minDelayBlocks) || minDelayBlocks < 60) {
    throw new Error("minDelayBlocks must be an integer of at least 60");
  }
  if (!Number.isInteger(maxDelayBlocks) || maxDelayBlocks < minDelayBlocks || maxDelayBlocks > 500) {
    throw new Error("maxDelayBlocks must be between minDelayBlocks and 500");
  }

  return { mode: mode as MigrationMode, minDelayBlocks, maxDelayBlocks };
}

export function nextDelayBlocks(config: ResolvedMigrationConfig): number {
  if (config.mode === "hold") return 0;
  const span = config.maxDelayBlocks - config.minDelayBlocks + 1;
  return config.minDelayBlocks + Math.floor(Math.random() * span);
}

export function migrationFailure(reading: {
  bundlerPct: number | null;
  snipersPct: number | null;
  insidersPct: number | null;
  topHolderPct: number | null;
  rotationPct?: number | null;
  launchTool?: string | null;
  note?: string;
}, bundlerGreenPct = 5): string | null {
  if (reading.bundlerPct === null || reading.snipersPct === null || reading.insidersPct === null || reading.topHolderPct === null) {
    return `detector unavailable; do not continue blind (${reading.note ?? "no detail"})`;
  }
  if (reading.launchTool) return `launch-tool fingerprint detected: ${reading.launchTool}`;
  if ((reading.rotationPct ?? 0) > 0) return `same-block rotation detected: ${reading.rotationPct}%`;
  if (reading.insidersPct > 0) return `insiders non-zero: ${reading.insidersPct}%`;
  if (reading.topHolderPct > 15) return `top-holder concentration above 15%: ${reading.topHolderPct}%`;
  if (reading.bundlerPct > bundlerGreenPct) return `bundler above ${bundlerGreenPct}%: ${reading.bundlerPct}%`;
  return null;
}
