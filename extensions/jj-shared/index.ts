import type { ExtensionAPI } from "@mariozechner/pi-coding-agent";
import { Text } from "@mariozechner/pi-tui";
import { Type } from "@sinclair/typebox";
import { loadSuiteConfig } from "./lib/config.js";
import { buildDoctorReport, renderDoctorReport, type DoctorReport } from "./lib/doctor.js";
import { ensureSuiteDirs, getSuitePaths } from "./lib/paths.js";

function formatPaths(cwd: string): string {
  const paths = getSuitePaths(cwd);
  return [
    "# jj suite paths",
    "",
    `- root: ${paths.root}`,
    `- config: ${paths.configPath}`,
    `- project config: ${paths.projectConfigPath ?? "(none)"}`,
    `- state: ${paths.stateDir}`,
    `- runtime: ${paths.runtimeDir}`,
    `- logs: ${paths.logsDir}`,
    `- event log: ${paths.eventLogPath}`,
  ].join("\n");
}

function renderReport(details: DoctorReport | undefined, theme: any): string {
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
    description: "Inspect shared jj suite storage, config, and local command availability.",
    promptSnippet: "Inspect jj suite shared paths and doctor checks.",
    parameters: Type.Object({
      cwd: Type.Optional(Type.String({ description: "Directory to inspect. Defaults to current cwd." })),
    }),
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const cwd = params.cwd ?? ctx.cwd;
      const paths = getSuitePaths(cwd);
      ensureSuiteDirs(paths);
      const config = loadSuiteConfig(cwd);
      const report = buildDoctorReport(cwd, paths, config);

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
      return new Text(renderReport(details, theme), 0, 0);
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
      if (ctx.isIdle()) {
        pi.sendUserMessage(prompt);
      } else {
        pi.sendUserMessage(prompt, { deliverAs: "followUp" });
      }
      ctx.ui.notify("Queued jj suite doctor", "info");
    },
  });

  pi.on("session_start", async (_event, ctx) => {
    ensureSuiteDirs(getSuitePaths(ctx.cwd));
    ctx.ui.setStatus("jj-suite", ctx.ui.theme.fg("accent", "jj-suite:shared"));
  });
}
