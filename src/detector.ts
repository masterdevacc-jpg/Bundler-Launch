import "dotenv/config";

const TRACKER_BASE = "https://data.solanatracker.io";
const DEFADE_BASE = "https://api.defade.org/v1";
const LEGACY_TRENCH = "https://trench.bot/api/bundle";
const LEGACY_ISIT = "https://api.isitbundled.com/check";

export type DetectorReading = {
  bundlerPct: number | null;
  snipersPct: number | null;
  insidersPct: number | null;
  topHolderPct: number | null;
  freshPct: number | null;
  devPct: number | null;
  rugScore: number | null;
  rotationPct: number | null;
  launchTool: string | null;
  source: string;
  note: string;
};

type SourceReading = Omit<DetectorReading, "source" | "note">;
const emptyReading = (): SourceReading => ({
  bundlerPct: null, snipersPct: null, insidersPct: null, topHolderPct: null,
  freshPct: null, devPct: null, rugScore: null, rotationPct: null, launchTool: null,
});

function num(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function getJson(base: string, path: string, keyEnv: string, timeoutMs = 60_000): Promise<any> {
  const apiKey = process.env[keyEnv];
  if (!apiKey) throw new Error(`${keyEnv} is not configured`);
  const response = await fetch(`${base}${path}`, {
    headers: { "x-api-key": apiKey },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`${keyEnv} returned HTTP ${response.status}`);
  return response.json();
}

async function readSolanaTracker(mint: string): Promise<SourceReading> {
  const data = await getJson(TRACKER_BASE, `/tokens/${encodeURIComponent(mint)}`, "SOLANA_TRACKER_API_KEY");
  const risk = data?.risk ?? {};
  return {
    ...emptyReading(),
    bundlerPct: num(risk.bundlers?.totalPercentage),
    snipersPct: num(risk.snipers?.totalPercentage),
    insidersPct: num(risk.insiders?.totalPercentage),
    topHolderPct: num(risk.top10),
    freshPct: num(risk.fresh?.totalPercentage),
    devPct: num(risk.dev?.percentage),
    rugScore: num(risk.score),
  };
}

async function readDefade(mint: string): Promise<SourceReading> {
  const [bundles, holders] = await Promise.all([
    getJson(DEFADE_BASE, `/bundles-pro/${encodeURIComponent(mint)}`, "DEFADE_API_KEY", 150_000),
    getJson(DEFADE_BASE, `/holders/${encodeURIComponent(mint)}`, "DEFADE_API_KEY"),
  ]);
  const launchPlatform = bundles?.summary?.launchPlatform;
  const rotation = bundles?.summary?.sameBlockRotation;
  return {
    ...emptyReading(),
    bundlerPct: num(bundles?.summary?.bundledPct),
    topHolderPct: num(holders?.concentration?.top10),
    rotationPct: num(rotation?.pct),
    launchTool: launchPlatform?.label ?? null,
  };
}

async function readLegacy(mint: string): Promise<SourceReading> {
  const [trench, isit] = await Promise.all([
    fetch(`${LEGACY_TRENCH}?mint=${encodeURIComponent(mint)}`, { signal: AbortSignal.timeout(10_000) }),
    fetch(`${LEGACY_ISIT}?mint=${encodeURIComponent(mint)}`, { signal: AbortSignal.timeout(10_000) }),
  ]);
  if (!trench.ok || !isit.ok) throw new Error("legacy detector unavailable");
  const trenchData: any = await trench.json();
  const isitData: any = await isit.json();
  return {
    ...emptyReading(),
    bundlerPct: num(trenchData.bundlerPercentage ?? trenchData.bundler_pct),
    snipersPct: num(trenchData.sniperPercentage ?? trenchData.snipers_pct),
    insidersPct: num(trenchData.insiderPercentage ?? trenchData.insiders_pct),
    topHolderPct: num(isitData.topHolderConcentration ?? isitData.top_holder_pct),
  };
}

function maxValue(current: number | null, next: number | null): number | null {
  if (current === null) return next;
  if (next === null) return current;
  return Math.max(current, next);
}

function merge(target: SourceReading, source: SourceReading): void {
  target.bundlerPct = maxValue(target.bundlerPct, source.bundlerPct);
  target.snipersPct = maxValue(target.snipersPct, source.snipersPct);
  target.insidersPct = maxValue(target.insidersPct, source.insidersPct);
  target.topHolderPct = maxValue(target.topHolderPct, source.topHolderPct);
  target.freshPct = maxValue(target.freshPct, source.freshPct);
  target.devPct = maxValue(target.devPct, source.devPct);
  target.rugScore = maxValue(target.rugScore, source.rugScore);
  target.rotationPct = maxValue(target.rotationPct, source.rotationPct);
  if (!target.launchTool && source.launchTool) target.launchTool = source.launchTool;
}

export async function readDetector(mint: string): Promise<DetectorReading> {
  const sources = [
    ["solana-tracker", () => readSolanaTracker(mint)],
    ["defade", () => readDefade(mint)],
    ["legacy", () => readLegacy(mint)],
  ] as const;
  const settled = await Promise.allSettled(sources.map(([, read]) => read()));
  const merged = emptyReading();
  const succeeded: string[] = [];
  const failed: string[] = [];

  settled.forEach((result, index) => {
    if (result.status === "fulfilled") {
      succeeded.push(sources[index][0]);
      merge(merged, result.value);
    } else {
      failed.push(`${sources[index][0]}: ${errorText(result.reason)}`);
    }
  });

  return {
    ...merged,
    source: succeeded.length ? succeeded.join(" + ") : "none",
    note: succeeded.length
      ? `live reading; conservative maximum across sources${failed.length ? `; unavailable: ${failed.join(" | ")}` : ""}`
      : `all scanner sources failed: ${failed.join(" | ")}`,
  };
}

export function assertDetectorReadable(reading: DetectorReading): void {
  const missing = [
    reading.bundlerPct,
    reading.snipersPct,
    reading.insidersPct,
    reading.topHolderPct,
  ].some((value) => value === null);
  if (missing) throw new Error(`Detector result is incomplete; fail closed: ${reading.note}`);
}
