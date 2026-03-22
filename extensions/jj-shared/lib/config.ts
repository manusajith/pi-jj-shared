import fs from "node:fs";
import { getSuitePaths } from "./paths.js";

export interface SuiteConfig {
  defaultBase: string;
  workspaceRoot?: string;
  dashboardEnabled: boolean;
}

const DEFAULT_CONFIG: SuiteConfig = {
  defaultBase: "main",
  dashboardEnabled: true,
};

function readJsonIfExists(filePath: string | null): Partial<SuiteConfig> {
  if (!filePath || !fs.existsSync(filePath)) return {};

  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as Partial<SuiteConfig>;
  } catch {
    return {};
  }
}

export function loadSuiteConfig(cwd: string): SuiteConfig {
  const paths = getSuitePaths(cwd);
  const globalConfig = readJsonIfExists(paths.configPath);
  const projectConfig = readJsonIfExists(paths.projectConfigPath);

  return {
    ...DEFAULT_CONFIG,
    ...globalConfig,
    ...projectConfig,
  };
}
