import fs from "node:fs";
import path from "node:path";
import os from "node:os";

export interface SuitePaths {
  root: string;
  configPath: string;
  projectConfigPath: string | null;
  stateDir: string;
  metadataPath: string;
  eventLogPath: string;
  snapshotsDir: string;
  snapshotPaths: {
    repos: string;
    workspaces: string;
    workItems: string;
    agentRuns: string;
    reviewLinks: string;
    activity: string;
    indices: string;
  };
  runtimeDir: string;
  pidDir: string;
  heartbeatDir: string;
  sessionBindingDir: string;
  locksDir: string;
  logsDir: string;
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
  const snapshotsDir = path.join(root, "state", "snapshots");
  return {
    root,
    configPath: path.join(root, "config.json"),
    projectConfigPath: findNearestProjectConfig(cwd),
    stateDir: path.join(root, "state"),
    metadataPath: path.join(root, "state", "metadata.json"),
    eventLogPath: path.join(root, "state", "event-log.jsonl"),
    snapshotsDir,
    snapshotPaths: {
      repos: path.join(snapshotsDir, "repos.json"),
      workspaces: path.join(snapshotsDir, "workspaces.json"),
      workItems: path.join(snapshotsDir, "work-items.json"),
      agentRuns: path.join(snapshotsDir, "agent-runs.json"),
      reviewLinks: path.join(snapshotsDir, "review-links.json"),
      activity: path.join(snapshotsDir, "activity.json"),
      indices: path.join(snapshotsDir, "indices.json"),
    },
    runtimeDir: path.join(root, "runtime"),
    pidDir: path.join(root, "runtime", "pids"),
    heartbeatDir: path.join(root, "runtime", "heartbeats"),
    sessionBindingDir: path.join(root, "runtime", "sessions"),
    locksDir: path.join(root, "locks"),
    logsDir: path.join(root, "logs"),
  };
}

export async function ensureSuiteDirs(paths: SuitePaths): Promise<void> {
  await Promise.all(
    [
      paths.root,
      paths.stateDir,
      paths.snapshotsDir,
      paths.runtimeDir,
      paths.pidDir,
      paths.heartbeatDir,
      paths.sessionBindingDir,
      paths.locksDir,
      paths.logsDir,
    ].map(async (dir) => fs.promises.mkdir(dir, { recursive: true })),
  );

  if (!fs.existsSync(paths.eventLogPath)) {
    await fs.promises.writeFile(paths.eventLogPath, "", "utf8");
  }
}
