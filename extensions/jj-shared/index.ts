import fs from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import type { ExtensionAPI } from "@mariozechner/pi-coding-agent";
import { Text } from "@mariozechner/pi-tui";
import { Type } from "@sinclair/typebox";
import { loadSuiteConfig } from "./lib/config.js";
import { buildDoctorReport, renderDoctorReport, type DoctorReport } from "./lib/doctor.js";
import { ensureSuiteDirs, getSuitePaths } from "./lib/paths.js";
import { addRepo, getRecentActivity, initializeRegistry, listAttentionItems, listRepos, rebuildSnapshotsFromEventLog, registrySummary } from "./lib/registry.js";

function formatPaths(cwd: string): string {
  const paths = getSuitePaths(cwd);
  return [
    "# jj suite paths",
    "",
    `- root: ${paths.root}`,
    `- config: ${paths.configPath}`,
    `- project config: ${paths.projectConfigPath ?? "(none)"}`,
    `- metadata: ${paths.metadataPath}`,
    `- state: ${paths.stateDir}`,
    `- runtime: ${paths.runtimeDir}`,
    `- locks: ${paths.locksDir}`,
    `- logs: ${paths.logsDir}`,
    `- event log: ${paths.eventLogPath}`,
  ].join("\n");
}

function resolveRepoRoot(cwd: string): string {
  const result = spawnSync("jj", ["root"], { cwd, encoding: "utf8", stdio: "pipe" });
  if (result.status === 0 && result.stdout.trim()) return result.stdout.trim();
  return cwd;
}

async function buildRepoInput(cwd: string, providedName?: string) {
  const rootPath = resolveRepoRoot(cwd);
  const canonicalPath = await fs.realpath(rootPath).catch(() => rootPath);
  return {
    name: providedName?.trim() || path.basename(rootPath),
    rootPath,
    canonicalPath,
  };
}

function renderDoctorPreview(details: DoctorReport | undefined, theme: any): string {
  if (!details) return theme.fg("muted", "No doctor report");

  const lines: string[] = [];
  lines.push(theme.fg("toolTitle", theme.bold("jj_suite_doctor")));
  lines.push(theme.fg("dim", details.cwd));
  lines.push("");

  for (const [name, result] of Object.entries(details.checks)) {
    const icon = result.ok ? theme.fg("success", "✓") : theme.fg("error", "✗");
    lines.push(`${icon} ${theme.fg("accent", name)} ${theme.fg("muted", result.message)}`);
  }

  return lines.join("\n");
}

export default function jjSharedExtension(pi: ExtensionAPI) {
  pi.registerTool({
    name: "jj_suite_doctor",
    label: "JJ Suite Doctor",
    description: "Inspect shared jj suite storage, metadata, config, and local command availability.",
    promptSnippet: "Inspect jj suite shared paths, metadata, and doctor checks.",
    parameters: Type.Object({
      cwd: Type.Optional(Type.String({ description: "Directory to inspect. Defaults to current cwd." })),
    }),
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const cwd = params.cwd ?? ctx.cwd;
      const paths = getSuitePaths(cwd);
      await ensureSuiteDirs(paths);
      await initializeRegistry(cwd);
      const config = await loadSuiteConfig(cwd);
      const report = await buildDoctorReport(cwd, paths, config);

      return {
        content: [{ type: "text", text: renderDoctorReport(report) }],
        details: report,
      };
    },
    renderCall(args, theme) {
      return new Text(
        `${theme.fg("toolTitle", theme.bold("jj_suite_doctor"))}\n${theme.fg("dim", args.cwd || ".")}`,
        0,
        0,
      );
    },
    renderResult(result, options, theme) {
      const details = result.details as DoctorReport | undefined;
      if (!details || options.expanded) {
        const text = result.content.find((item) => item.type === "text");
        return new Text(text?.type === "text" ? text.text : "(no output)", 0, 0);
      }
      return new Text(renderDoctorPreview(details, theme), 0, 0);
    },
  });

  pi.registerTool({
    name: "jj_suite_registry_summary",
    label: "JJ Suite Registry Summary",
    description: "Summarize the shared jj-suite registry, attention items, and recent activity.",
    promptSnippet: "Inspect jj suite registry counts, attention items, and recent activity.",
    parameters: Type.Object({
      cwd: Type.Optional(Type.String({ description: "Directory to inspect. Defaults to current cwd." })),
      activityLimit: Type.Optional(Type.Number({ description: "Recent activity rows to include", default: 8 })),
    }),
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const cwd = params.cwd ?? ctx.cwd;
      await initializeRegistry(cwd);
      const [summary, attention, activity] = await Promise.all([
        registrySummary(cwd),
        listAttentionItems(cwd),
        getRecentActivity(cwd, params.activityLimit ?? 8),
      ]);

      const lines = [
        "# jj suite registry summary",
        "",
        `- repos: ${summary.repos}`,
        `- workspaces: ${summary.workspaces}`,
        `- work items: ${summary.workItems}`,
        `- active runs: ${summary.activeRuns}`,
        `- review links: ${summary.reviewLinks}`,
        `- last seq: ${summary.lastSeq}`,
        "",
        "## Attention",
        ...(attention.length > 0
          ? attention.slice(0, 10).map((item) => `- [${item.attention}] ${item.workItem.title}`)
          : ["- None"]),
        "",
        "## Recent activity",
        ...(activity.length > 0 ? activity.map((item) => `- ${item.message}`) : ["- None"]),
      ];

      return {
        content: [{ type: "text", text: lines.join("\n") }],
        details: { summary, attentionCount: attention.length, activityCount: activity.length },
      };
    },
  });

  pi.registerCommand("jj-suite-paths", {
    description: "Show shared jj suite paths",
    handler: async (_args, ctx) => {
      ctx.ui.notify("Shared jj suite paths copied into the editor", "info");
      ctx.ui.setEditorText(formatPaths(ctx.cwd));
    },
  });

  pi.registerCommand("jj-suite-doctor", {
    description: "Run doctor checks for the shared jj suite layer",
    handler: async (_args, ctx) => {
      const prompt = "Use the jj_suite_doctor tool and summarize any missing prerequisites or setup issues.";
      if (ctx.isIdle()) pi.sendUserMessage(prompt);
      else pi.sendUserMessage(prompt, { deliverAs: "followUp" });
      ctx.ui.notify("Queued jj suite doctor", "info");
    },
  });

  pi.registerCommand("jj-suite-summary", {
    description: "Summarize shared jj suite registry state",
    handler: async (_args, ctx) => {
      const prompt = "Use the jj_suite_registry_summary tool and summarize the current suite state and anything that needs attention.";
      if (ctx.isIdle()) pi.sendUserMessage(prompt);
      else pi.sendUserMessage(prompt, { deliverAs: "followUp" });
      ctx.ui.notify("Queued jj suite summary", "info");
    },
  });

  pi.registerCommand("jj-suite-repo-add", {
    description: "Register the current jj repo in the shared registry",
    handler: async (args, ctx) => {
      const input = await buildRepoInput(ctx.cwd, args.trim() || undefined);
      const repo = await addRepo(ctx.cwd, input, { source: "shared", processId: process.pid });
      ctx.ui.notify(`Registered repo ${repo.name}`, "success");
      ctx.ui.setEditorText(`# registered repo\n\n- name: ${repo.name}\n- root: ${repo.rootPath}`);
    },
  });

  pi.registerCommand("jj-suite-repos", {
    description: "List registered repos from the shared registry",
    handler: async (_args, ctx) => {
      const repos = await listRepos(ctx.cwd, true);
      const text = [
        "# jj suite repos",
        "",
        ...(repos.length > 0 ? repos.map((repo) => `- ${repo.name}${repo.archived ? " [archived]" : ""} — ${repo.rootPath}`) : ["- None"]),
      ].join("\n");
      ctx.ui.setEditorText(text);
      ctx.ui.notify(`Listed ${repos.length} repos`, "info");
    },
  });

  pi.registerCommand("jj-suite-rebuild", {
    description: "Rebuild jj suite snapshots from the event log",
    handler: async (_args, ctx) => {
      const result = await rebuildSnapshotsFromEventLog(ctx.cwd);
      ctx.ui.notify(`Rebuilt ${result.eventCount} events`, "success");
      ctx.ui.setEditorText(`# jj suite rebuild\n\n- events: ${result.eventCount}\n- last seq: ${result.lastSeq}`);
    },
  });

  pi.on("session_start", async (_event, ctx) => {
    await initializeRegistry(ctx.cwd);
    const summary = await registrySummary(ctx.cwd);
    ctx.ui.setStatus(
      "jj-suite",
      ctx.ui.theme.fg("accent", `suite:r${summary.repos}/w${summary.workspaces}/t${summary.workItems}`),
    );
  });
}
