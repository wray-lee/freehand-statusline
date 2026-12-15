// Core widgets: model, effort, session info, custom text and commands.

import { execSync } from "node:child_process";
import { getModelDisplayName, resolveEffort, formatEffort } from "../metrics.ts";
import { formatTokens } from "../format.ts";
import type { RenderContext, Settings, WidgetItem } from "../types.ts";
import { metaStr, rawOrLabeled, type Widget } from "./shared.ts";

export const ModelWidget: Widget = {
  type: "model",
  displayName: "Model",
  description: "Displays the model name",
  category: "Core",
  defaultColor: "cyan",
  supportsRawValue: true,
  render(item, ctx) {
    if (ctx.isPreview) {
      const n = getModelDisplayName(ctx.data) || "gpt-6.1-sol";
      return rawOrLabeled(item, "Model: ", n);
    }
    const name = getModelDisplayName(ctx.data) || "unknown";
    const short = name.replace(/\s*\(.*\)$/, "");
    return rawOrLabeled(item, "Model: ", short);
  },
};

export const ThinkingEffortWidget: Widget = {
  type: "thinking-effort",
  displayName: "Thinking Effort",
  description: "Displays the reasoning effort level",
  category: "Core",
  defaultColor: "magenta",
  supportsRawValue: true,
  render(item, ctx) {
    if (ctx.isPreview) return rawOrLabeled(item, "Thinking: ", "high");
    const effort = formatEffort(resolveEffort(ctx.data));
    return rawOrLabeled(item, "Thinking: ", effort);
  },
};

export const SessionNameWidget: Widget = {
  type: "session-name",
  displayName: "Session Name",
  description: "Displays the session title",
  category: "Session",
  defaultColor: "cyan",
  supportsRawValue: true,
  render(item, ctx) {
    if (ctx.isPreview) return rawOrLabeled(item, "Session: ", "my-session");
    const title = ctx.data.freehand?.title?.trim();
    if (title) return rawOrLabeled(item, "Session: ", title);
    const id = ctx.data.session_id || ctx.data.freehand?.sessionShort;
    if (id) return rawOrLabeled(item, "Session: ", id);
    return null;
  },
};

export const VersionWidget: Widget = {
  type: "version",
  displayName: "Version",
  description: "Shows the Freehand version",
  category: "Core",
  defaultColor: "gray",
  supportsRawValue: true,
  render(item, ctx) {
    if (ctx.isPreview) return rawOrLabeled(item, "", "0.1.5");
    const version = ctx.data.version || ctx.data.freehand?.freehandVersion;
    if (!version) return null;
    return item.rawValue ? version : `v${version}`;
  },
};

export const OutputStyleWidget: Widget = {
  type: "output-style",
  displayName: "Output Style",
  description: "Shows the session mode (interactive/headless)",
  category: "Core",
  defaultColor: "cyan",
  supportsRawValue: true,
  render(item, ctx) {
    const fh = ctx.data.freehand;
    if (!fh) return null;
    const name = fh.interactive ? "interactive" : "headless";
    return rawOrLabeled(item, "Style: ", name);
  },
};

export const CustomTextWidget: Widget = {
  type: "custom-text",
  displayName: "Custom Text",
  description: "Displays user-defined custom text",
  category: "Custom",
  defaultColor: "white",
  render(item) {
    return item.customText ?? "";
  },
};

export const CustomSymbolWidget: Widget = {
  type: "custom-symbol",
  displayName: "Custom Symbol",
  description: "Displays a custom symbol or emoji",
  category: "Custom",
  defaultColor: "white",
  render(item) {
    return item.customSymbol ?? "";
  },
};

export const CustomCommandWidget: Widget = {
  type: "custom-command",
  displayName: "Custom Command",
  description: "Executes a shell command and displays its output",
  category: "Custom",
  defaultColor: "white",
  supportsRawValue: true,
  render(item, ctx) {
    if (ctx.isPreview) {
      const p = item.commandPath || "";
      return p ? `[cmd: ${p.slice(0, 20)}]` : "[No command]";
    }
    if (!item.commandPath) return null;
    try {
      const input = JSON.stringify(
        ctx.terminalWidth ? { ...ctx.data, terminal_width: ctx.terminalWidth } : ctx.data,
      );
      const out = execSync(item.commandPath, {
        input,
        encoding: "utf-8",
        timeout: item.timeout ?? 1000,
        stdio: ["pipe", "pipe", "ignore"],
        shell: "/bin/sh",
      });
      const text = out.replace(/\r?\n$/, "");
      return text || null;
    } catch (err: any) {
      if (err?.code === "ETIMEDOUT" || err?.signal === "SIGTERM") return "[Timeout]";
      if (err?.status === 127 || err?.code === "ENOENT") return "[Cmd not found]";
      if (typeof err?.status === "number") return `[Exit: ${err.status}]`;
      return "[Error]";
    }
  },
};

export const LinkWidget: Widget = {
  type: "link",
  displayName: "Link",
  description: "Displays a clickable OSC 8 hyperlink",
  category: "Custom",
  defaultColor: "cyan",
  supportsRawValue: true,
  render(item) {
    const url = metaStr(item, "url") || "";
    const text = metaStr(item, "text") || url;
    if (!url) return item.rawValue ? text : `Link: ${text}`;
    const shown = item.rawValue ? text : `Link: ${text}`;
    return `\x1B]8;;${url}\x1B\\${shown}\x1B]8;;\x1B\\`;
  },
};

export const SeparatorWidget: Widget = {
  type: "separator",
  displayName: "Separator",
  description: "A separator character between widgets",
  category: "Layout",
  defaultColor: "gray",
  render() {
    return "";
  },
};

export const FlexSeparatorWidget: Widget = {
  type: "flex-separator",
  displayName: "Flex Separator",
  description: "Expands to fill available terminal width",
  category: "Layout",
  defaultColor: "gray",
  render() {
    return "";
  },
};

export const FreehandSessionWidget: Widget = {
  type: "freehand-session",
  displayName: "Freehand Session",
  description: "Shows the Freehand session id",
  category: "Session",
  defaultColor: "brightBlack",
  supportsRawValue: true,
  render(item, ctx) {
    const id = ctx.data.freehand?.sessionShort || ctx.data.session_id;
    if (!id) return null;
    return rawOrLabeled(item, "Session ID: ", id);
  },
};

export const FreehandTurnsWidget: Widget = {
  type: "freehand-turns",
  displayName: "Freehand Turns",
  description: "Shows Freehand turn and model-call counts",
  category: "Session",
  defaultColor: "yellow",
  supportsRawValue: true,
  render(item, ctx) {
    const fh = ctx.data.freehand;
    if (!fh) return null;
    const value = `${fh.turns} turns (${fh.modelCalls} calls)`;
    return rawOrLabeled(item, "Turns: ", value);
  },
};

export const FreehandToolsWidget: Widget = {
  type: "freehand-tools",
  displayName: "Freehand Tools",
  description: "Shows Freehand tool-call count",
  category: "Session",
  defaultColor: "green",
  supportsRawValue: true,
  render(item, ctx) {
    const fh = ctx.data.freehand;
    if (!fh) return null;
    return rawOrLabeled(item, "Tools: ", `${fh.toolCalls}`);
  },
};

export const FreehandProviderWidget: Widget = {
  type: "freehand-provider",
  displayName: "Freehand Provider",
  description: "Shows the Freehand provider/auth mode",
  category: "Session",
  defaultColor: "blue",
  supportsRawValue: true,
  render(item, ctx) {
    const fh = ctx.data.freehand;
    if (!fh || !fh.provider) return null;
    const label = fh.auth && fh.auth !== "auto" ? `${fh.provider} · ${fh.auth}` : fh.provider;
    return rawOrLabeled(item, "Provider: ", label);
  },
};

export const FreehandStatusWidget: Widget = {
  type: "freehand-status",
  displayName: "Freehand Status",
  description: "Shows the session status (idle/running/replied)",
  category: "Session",
  defaultColor: "green",
  supportsRawValue: true,
  render(item, ctx) {
    const fh = ctx.data.freehand;
    const status = fh?.status || "idle";
    return rawOrLabeled(item, "Status: ", status);
  },
};

export const FreehandLastToolWidget: Widget = {
  type: "freehand-last-tool",
  displayName: "Freehand Last Command",
  description: "Shows the last shell command and its exit code",
  category: "Session",
  defaultColor: "brightBlack",
  supportsRawValue: true,
  render(item, ctx) {
    const fh = ctx.data.freehand;
    if (!fh || !fh.lastCommand) return null;
    const code = fh.lastExitCode === null ? "" : fh.lastExitCode === 0 ? " ✓" : ` ✗${fh.lastExitCode}`;
    const cmd = fh.lastCommand.length > 40 ? `${fh.lastCommand.slice(0, 37)}...` : fh.lastCommand;
    return rawOrLabeled(item, "Last: ", `${cmd}${code}`);
  },
};

export const FreehandSpeedWidget: Widget = {
  type: "freehand-speed",
  displayName: "Freehand Speed",
  description: "Shows model throughput of the last call (tokens/s)",
  category: "Tokens",
  defaultColor: "cyan",
  supportsRawValue: true,
  render(item, ctx) {
    const fh = ctx.data.freehand;
    if (!fh || !fh.lastLatencyS) return null;
    return rawOrLabeled(item, "Speed: ", `${fh.outputSpeed.toFixed(0)} tok/s`);
  },
};

export const FreehandTokensTotalWidget: Widget = {
  type: "freehand-tokens-session",
  displayName: "Freehand Session Tokens",
  description: "Shows session input/output tokens from Freehand meta",
  category: "Tokens",
  defaultColor: "blue",
  supportsRawValue: true,
  render(item, ctx) {
    const fh = ctx.data.freehand;
    if (!fh) return null;
    return rawOrLabeled(item, "Tokens: ", `${formatTokens(fh.sessionInputTokens)} in / ${formatTokens(fh.sessionOutputTokens)} out`);
  },
};

const DOT_ON = "●";
const DOT_OFF = "○";
const LOCK_NERD = "\uf023";
const UNLOCK_NERD = "\uf09c";

function formatSandbox(enabled: boolean, format: string, nerdFont: boolean, rawValue: boolean): string {
  const stateText = enabled ? "ON" : "OFF";
  const glyph = nerdFont ? (enabled ? LOCK_NERD : UNLOCK_NERD) : enabled ? DOT_ON : DOT_OFF;
  switch (format) {
    case "glyph":
      return rawValue ? glyph : `SB: ${glyph}`;
    case "text":
      return rawValue ? stateText : `SB: ${stateText}`;
    case "word":
      return rawValue ? stateText : `Sandbox: ${stateText}`;
    default:
      return rawValue ? glyph : `SB: ${glyph}`;
  }
}

export const SandboxStatusWidget: Widget = {
  type: "sandbox-status",
  displayName: "Sandbox Status",
  description: "Shows whether command sandboxing is enabled (Freehand runs unsandboxed)",
  category: "Core",
  defaultColor: "green",
  supportsRawValue: true,
  render(item, ctx) {
    if (ctx.isPreview) {
      const format = metaStr(item, "format") || "glyph";
      return formatSandbox(true, format, metaStr(item, "nerdFont") === "true", Boolean(item.rawValue));
    }
    // Freehand does not sandbox commands (see freehand/runtime/shellenv.py); ccstatusline
    // returns null when it has no sandbox config, so hide the widget the same way.
    return null;
  },
};
