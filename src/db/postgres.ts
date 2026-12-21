import "dotenv/config";
import { Pool } from "pg";

let pool: Pool | null = null;
let initialized: Promise<void> | null = null;

export function postgresStatus(): { configured: boolean; message: string } {
  const configured = Boolean(process.env.DATABASE_URL?.trim());
  return { configured, message: configured ? "PostgreSQL persistence is configured." : "Using local persistent state. Connect DATABASE_URL for PostgreSQL." };
}

function client(): Pool {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) throw new Error("DATABASE_URL is not configured");
  pool ??= new Pool({ connectionString, max: 5 });
  return pool;
}

async function initialize(): Promise<void> {
  await client().query(`
    CREATE TABLE IF NOT EXISTS launches (
      id TEXT PRIMARY KEY,
      status TEXT NOT NULL,
      mint TEXT,
      payload JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL
    );
    CREATE TABLE IF NOT EXISTS wallets (
      address TEXT PRIMARY KEY,
      payload JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS funding_events (
      id BIGSERIAL PRIMARY KEY,
      payload JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS scores (
      id BIGSERIAL PRIMARY KEY,
      mint TEXT NOT NULL,
      payload JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS pnl (
      id BIGSERIAL PRIMARY KEY,
      wallet TEXT NOT NULL,
      mint TEXT NOT NULL,
      payload JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);
}

async function ready(): Promise<boolean> {
  if (!process.env.DATABASE_URL?.trim()) return false;
  initialized ??= initialize();
  await initialized;
  return true;
}

export async function recordLaunchMirror(job: { id: string; status: string; mint: string | null; createdAt: string; updatedAt: string }): Promise<boolean> {
  if (!await ready()) return false;
  await client().query(
    `INSERT INTO launches (id, status, mint, payload, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, mint = EXCLUDED.mint, payload = EXCLUDED.payload, updated_at = EXCLUDED.updated_at`,
    [job.id, job.status, job.mint, JSON.stringify(job), job.createdAt, job.updatedAt],
  );
  return true;
}

export async function recordWalletMirror(wallet: { address: string; [key: string]: unknown }): Promise<boolean> {
  if (!await ready()) return false;
  await client().query(
    `INSERT INTO wallets (address, payload, updated_at) VALUES ($1, $2, NOW())
     ON CONFLICT (address) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()`,
    [wallet.address, JSON.stringify(wallet)],
  );
  return true;
}

export async function recordFundingEventMirror(event: Record<string, unknown>): Promise<boolean> {
  if (!await ready()) return false;
  await client().query(`INSERT INTO funding_events (payload) VALUES ($1)`, [JSON.stringify(event)]);
  return true;
}

export async function recordScoreMirror(mint: string, score: Record<string, unknown>): Promise<boolean> {
  if (!await ready()) return false;
  await client().query(`INSERT INTO scores (mint, payload) VALUES ($1, $2)`, [mint, JSON.stringify(score)]);
  return true;
}

export async function recordPnlMirror(wallet: string, mint: string, result: Record<string, unknown>): Promise<boolean> {
  if (!await ready()) return false;
  await client().query(`INSERT INTO pnl (wallet, mint, payload) VALUES ($1, $2, $3)`, [wallet, mint, JSON.stringify(result)]);
  return true;
}
