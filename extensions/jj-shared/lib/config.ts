import os from "node:os";
import path from "node:path";
import { readJsonIfExists } from "./json.js";
import { SUITE_SCHEMA_VERSION } from "./types.js";
import { getSuitePaths } from "./paths.js";

export interface SuiteConfig {
  schemaVersion: number;
  defaultBase: string;
  dashboardEnabled: boolean;
  workspaceRoot: string;
  preferSideBySide: boolean;
  minSideBySideWidth: number;
}

const DEFAULT_CONFIG: SuiteConfig = {
  schemaVersion: SUITE_SCHEMA_VERSION,
  defaultBase: "main",
  dashboardEnabled: true,
  workspaceRoot: path.join(os.homedir(), "workspaces"),
  preferSideBySide: true,
  minSideBySideWidth: 140,
};

function expandHome(input: string): string {
  if (input === "~") return os.homedir();
  if (input.startsWith("~/")) return path.join(os.homedir(), input.slice(2));
  return input;
}

export async function loadSuiteConfig(cwd: string): Promise<SuiteConfig> {
  const paths = getSuitePaths(cwd);
  const globalConfig = await readJsonIfExists<Partial<SuiteConfig>>(paths.configPath, {});
  const projectConfig = paths.projectConfigPath
    ? await readJsonIfExists<Partial<SuiteConfig>>(paths.projectConfigPath, {})
    : {};

  const merged = {
    ...DEFAULT_CONFIG,
    ...globalConfig,
    ...projectConfig,
  };

  return {
    ...merged,
    workspaceRoot: expandHome(merged.workspaceRoot),
  };
}
