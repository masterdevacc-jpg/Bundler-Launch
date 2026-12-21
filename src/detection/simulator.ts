import { PublicKey } from "@solana/web3.js";
import { assertDetectorReadable, readDetector, type DetectorReading } from "../detector.ts";
import { recordScoreMirror } from "../db/postgres.ts";

export type DetectionScore = {
  scorePct: number;
  status: "clean" | "review";
  reasons: string[];
  reading: DetectorReading;
};

export function scoreDetection(reading: DetectorReading): DetectionScore {
  assertDetectorReadable(reading);
  const reasons: string[] = [];
  let score = 0;
  const add = (value: number | null, reason: string): void => {
    if (value !== null && value > 0) {
      score = Math.max(score, value);
      reasons.push(reason);
    }
  };
  add(reading.bundlerPct, "Bundled holdings detected");
  add(reading.snipersPct, "Sniper holdings detected");
  add(reading.insidersPct, "Insider holdings detected");
  add(reading.rotationPct, "Same-block rotation detected");
  if ((reading.topHolderPct ?? 0) > 15) {
    score = Math.max(score, reading.topHolderPct!);
    reasons.push("Top-holder concentration exceeds 15%");
  }
  if (reading.launchTool) reasons.push(`Launch-tool fingerprint: ${reading.launchTool}`);
  if (reading.launchTool) score = Math.max(score, 100);
  return { scorePct: Math.min(100, score), status: reasons.length ? "review" : "clean", reasons, reading };
}

export async function simulateDetection(mint: string): Promise<DetectionScore> {
  new PublicKey(mint);
  const record = (result: DetectionScore): DetectionScore => {
    void recordScoreMirror(mint, result).catch(() => false);
    return result;
  };
  if (process.env.WEB_SIMULATION === "1") {
    return record(scoreDetection({
      bundlerPct: 0,
      snipersPct: 0,
      insidersPct: 0,
      topHolderPct: 0,
      freshPct: 0,
      devPct: 0,
      rugScore: 0,
      rotationPct: 0,
      launchTool: null,
      source: "simulation",
      note: "Simulated clean reading",
    }));
  }
  return record(scoreDetection(await readDetector(mint)));
}
