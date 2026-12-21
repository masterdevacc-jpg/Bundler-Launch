import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";
import { newAutomationJob, type AutomationConfig, type AutomationJob } from "./policy.ts";

function statePath(): string {
  return process.env.AUTOMATION_STATE?.trim() || "state/automations.json";
}

function load(): AutomationJob[] {
  if (!existsSync(statePath())) return [];
  return JSON.parse(readFileSync(statePath(), "utf8")) as AutomationJob[];
}

function save(jobs: AutomationJob[]): void {
  mkdirSync(dirname(statePath()), { recursive: true });
  writeFileSync(statePath(), JSON.stringify(jobs, null, 2));
}

export function listAutomations(): AutomationJob[] {
  return load().sort((a, b) => b.createdAt - a.createdAt);
}

export function getAutomation(id: string): AutomationJob | null {
  return load().find((job) => job.id === id) ?? null;
}

export function createAutomation(config: AutomationConfig, now = Date.now()): AutomationJob {
  const jobs = load();
  const job = newAutomationJob(randomUUID(), config, now);
  jobs.push(job);
  save(jobs);
  return job;
}

export function saveAutomation(job: AutomationJob): void {
  const jobs = load();
  const index = jobs.findIndex((candidate) => candidate.id === job.id);
  if (index < 0) throw new Error("Automation no longer exists.");
  jobs[index] = job;
  save(jobs);
}

export function mutateAutomation(id: string, action: "pause" | "resume" | "cancel", now = Date.now()): AutomationJob {
  const job = getAutomation(id);
  if (!job) throw new Error("Automation not found.");
  if (action === "cancel") job.status = "cancelled";
  if (action === "pause" && job.status === "active") job.status = "paused";
  if (action === "resume" && job.status === "paused") {
    job.status = "active";
    job.nextActionAt = Math.max(now, job.nextActionAt);
    job.errors = 0;
  }
  saveAutomation(job);
  return job;
}
