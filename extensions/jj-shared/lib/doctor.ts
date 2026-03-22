import { spawnSync } from "node:child_process";
import fs from "node:fs";
import type { SuiteConfig } from "./config.js";
import type { SuitePaths } from "./paths.js";
import { loadRegistryState, registrySummary } from "./registry.js";

interface CheckResult {
  ok: boolean;
  message: string;
}

export interface DoctorReport {
  cwd: string;
  paths: SuitePaths;
  config: SuiteConfig;
  summary: {
    repos: number;
    workspaces: number;
    workItems: number;
    activeRuns: number;
    reviewLinks: number;
    lastSeq: number;
  };
  checks: {
    pi: CheckResult;
    jj: CheckResult;
    suiteRoot: CheckResult;
    eventLog: CheckResult;
    metadata: CheckResult;
    projectConfig: CheckResult;
  };
}

function commandExists(command: string): CheckResult {
  const result = spawnSync(command, ["--version"], { encoding: "utf8", stdio: "pipe" });
  return {
    ok: result.status === 0,
    message: result.status === 0 ? `${command} available` : `${command} not available on PATH`,
  };
}

export async function buildDoctorReport(cwd: string, paths: SuitePaths, config: SuiteConfig): Promise<DoctorReport> {
  const { metadata } = await loadRegistryState(cwd);
  return {
    cwd,
    paths,
    config,
    summary: await registrySummary(cwd),
    checks: {
      pi: commandExists(process.env.PI_JJ_SHARED_PI_CMD || "pi"),
      jj: commandExists("jj"),
      suiteRoot: {
        ok: fs.existsSync(paths.root),
        message: fs.existsSync(paths.root) ? "suite root exists" : "suite root missing",
      },
      eventLog: {
        ok: fs.existsSync(paths.eventLogPath),
        message: fs.existsSync(paths.eventLogPath) ? "event log exists" : "event log missing",
      },
      metadata: {
        ok: metadata.schemaVersion > 0,
        message: `schema=${metadata.schemaVersion} seq=${metadata.lastSeq}`,
      },
      projectConfig: {
        ok: Boolean(paths.projectConfigPath),
        message: paths.projectConfigPath ? `found ${paths.projectConfigPath}` : "no project config found",
      },
    },
  };
}

export function renderDoctorReport(report: DoctorReport): string {
  const lines = [
    "# jj suite doctor",
    "",
    `- cwd: ${report.cwd}`,
    `- suite root: ${report.paths.root}`,
    `- default base: ${report.config.defaultBase}`,
    "",
    "## Summary",
    `- repos: ${report.summary.repos}`,
    `- workspaces: ${report.summary.workspaces}`,
    `- work items: ${report.summary.workItems}`,
    `- active runs: ${report.summary.activeRuns}`,
    `- review links: ${report.summary.reviewLinks}`,
    `- last seq: ${report.summary.lastSeq}`,
    "",
    "## Checks",
  ];

  for (const [name, result] of Object.entries(report.checks)) {
    lines.push(`- ${result.ok ? "OK" : "FAIL"} ${name}: ${result.message}`);
  }

  return lines.join("\n");
}
