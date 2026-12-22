import { nextDelayBlocks, type ResolvedMigrationConfig } from "./policy.ts";

export type PendingBuyTiming = {
  pendingBuySlot: number | null;
  pendingBuyDelayBlocks: number | null;
};

export function ensurePendingBuyTiming(timing: PendingBuyTiming, config: ResolvedMigrationConfig, currentSlot: number): { slot: number; delayBlocks: number } {
  if (timing.pendingBuySlot !== null && timing.pendingBuyDelayBlocks !== null) {
    return { slot: timing.pendingBuySlot, delayBlocks: timing.pendingBuyDelayBlocks };
  }
  return { slot: currentSlot, delayBlocks: nextDelayBlocks(config) };
}

export function remainingPendingBuyBlocks(timing: PendingBuyTiming, currentSlot: number): number {
  if (timing.pendingBuySlot === null || timing.pendingBuyDelayBlocks === null) return 0;
  return Math.max(0, timing.pendingBuySlot + timing.pendingBuyDelayBlocks - currentSlot);
}
