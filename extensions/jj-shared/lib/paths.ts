import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface SuitePaths {
  root: string;
  configPath: string;
  projectConfigPath: string | null;
  stateDir: string;
  runtimeDir: string;
  logsDir: string;
  eventLogPath: string;
}

function findNearestProjectConfig(startDir: string): string | null {
  let current = startDir;

  while (true) {
    const candidate = path.join(current, ".pi", "jj-suite.json");
    if (fs.existsSync(candidate)) return candidate;

    const parent = path.dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

export function getSuitePaths(cwd: string): SuitePaths {
  const root = path.join(os.homedir(), ".pi", "agent", "jj-suite");
  return {
    root,
    configPath: path.join(root, "config.json"),
    projectConfigPath: findNearestProjectConfig(cwd),
    stateDir: path.join(root, "state"),
    runtimeDir: path.join(root, "runtime"),
    logsDir: path.join(root, "logs"),
    eventLogPath: path.join(root, "state", "event-log.jsonl"),
  };
}

export function ensureSuiteDirs(paths: SuitePaths): void {
  [paths.root, paths.stateDir, paths.runtimeDir, paths.logsDir].forEach((dir) => {
    fs.mkdirSync(dir, { recursive: true });
  });

  if (!fs.existsSync(paths.eventLogPath)) {
    fs.writeFileSync(paths.eventLogPath, "", "utf8");
  }
}
