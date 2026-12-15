// Environment widgets: current working dir, terminal width, memory.

import * as os from "node:os";
import * as path from "node:path";
import { formatBytes, formatRawOrLabeled } from "../format.ts";
import { flagOn, metaStr, type Widget } from "./shared.ts";

function homeDir(): string {
  return process.env.HOME || os.homedir();
}

function abbreviateHome(p: string): string {
  const home = homeDir();
  if (p === home) return "~";
  if (p.startsWith(home + "/") || p.startsWith(home + "\\")) return "~" + p.slice(home.length);
  return p;
}

function fishAbbreviate(p: string): string {
  const home = homeDir();
  let normalized = p;
  if (p === home || p.startsWith(home + "/") || p.startsWith(home + "\\")) {
    normalized = "~" + p.slice(home.length);
  }
  const parts = normalized.split(/[\\/]+/).filter(Boolean);
  const abbreviated = parts.map((part, i) => {
    if (i === 0 || i === parts.length - 1) return part;
    if (part.startsWith(".") && part.length > 1) return "." + part[1];
    return part[0]!;
  });
  if (normalized.startsWith("~")) return abbreviated.join("/");
  if (normalized.startsWith("/")) return "/" + abbreviated.join("/");
  return abbreviated.join("/");
}

function segmentPath(p: string, segments: number): string {
  const parts = p.split(/[\\/]+/).filter(Boolean);
  if (segments <= 0 || parts.length <= segments) return p;
  return ".../" + parts.slice(-segments).join("/");
}

export const CurrentWorkingDirWidget: Widget = {
  type: "current-working-dir",
  displayName: "Current Working Dir",
  description: "Shows the current working directory",
  category: "Environment",
  defaultColor: "blue",
  supportsRawValue: true,
  render(item, ctx) {
    const segments = metaStr(item, "segments") ? parseInt(metaStr(item, "segments")!, 10) : undefined;
    const fish = flagOn(item, "fishStyle");
    const abbrHome = flagOn(item, "abbreviateHome");
    const glyph = metaStr(item, "glyph") ?? "";

    let p: string;
    if (ctx.isPreview) {
      p = fish ? "~/D/P/my-project" : "/Users/example/Documents/Projects/my-project";
    } else {
      p = ctx.data.workspace?.current_dir || ctx.data.cwd || process.cwd();
    }
    if (!fish) {
      if (abbrHome) p = abbreviateHome(p);
      if (segments && segments > 0) p = segmentPath(p, segments);
    } else {
      p = fishAbbreviate(p);
    }
    const text = item.rawValue ? p : p;
    if (glyph) {
      return item.rawValue ? p : `${glyph} ${text}`;
    }
    return text;
  },
};

export const TerminalWidthWidget: Widget = {
  type: "terminal-width",
  displayName: "Terminal Width",
  description: "Shows the current terminal width in columns",
  category: "Environment",
  defaultColor: "gray",
  supportsRawValue: true,
  render(item, ctx) {
    const width = ctx.terminalWidth ?? (process.stdout.columns || 0);
    if (ctx.isPreview) return formatRawOrLabeled(item.rawValue, "Term: ", width ? String(width) : "??");
    if (!width) return null;
    return formatRawOrLabeled(item.rawValue, "Term: ", String(width));
  },
};

export const FreeMemoryWidget: Widget = {
  type: "free-memory",
  displayName: "Memory Usage",
  description: "Shows system memory usage (used/total)",
  category: "Environment",
  defaultColor: "cyan",
  supportsRawValue: true,
  render(item, ctx) {
    if (ctx.isPreview) return formatRawOrLabeled(item.rawValue, "Mem: ", "12.4G/16.0G");
    const total = os.totalmem();
    const free = os.freemem();
    const used = total - free;
    const value = `${formatBytes(used)}/${formatBytes(total)}`;
    return formatRawOrLabeled(item.rawValue, "Mem: ", value);
  },
};

export const HostnameWidget: Widget = {
  type: "hostname",
  displayName: "Hostname",
  description: "Shows the machine hostname",
  category: "Environment",
  defaultColor: "gray",
  supportsRawValue: true,
  render(item) {
    return os.hostname();
  },
};

export const ShellWidget: Widget = {
  type: "shell",
  displayName: "Shell",
  description: "Shows the shell environment variable",
  category: "Environment",
  defaultColor: "gray",
  supportsRawValue: true,
  render(item) {
    return process.env.SHELL ? path.basename(process.env.SHELL) : null;
  },
};
