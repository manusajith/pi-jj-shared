import { spawnSync } from "node:child_process";
import fs from "node:fs";
import type { SuiteConfig } from "./config.js";
import type { SuitePaths } from "./paths.js";

interface CheckResult {
  ok: boolean;
  message: string;
}

export interface DoctorReport {
  cwd: string;
  paths: SuitePaths;
  config: SuiteConfig;
  checks: {
    pi: CheckResult;
    jj: CheckResult;
    suiteRoot: CheckResult;
    eventLog: CheckResult;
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

export function buildDoctorReport(cwd: string, paths: SuitePaths, config: SuiteConfig): DoctorReport {
  return {
    cwd,
    paths,
    config,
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
    "## Checks",
  ];

  for (const [name, result] of Object.entries(report.checks)) {
    lines.push(`- ${result.ok ? "OK" : "FAIL"} ${name}: ${result.message}`);
  }

  return lines.join("\n");
}
