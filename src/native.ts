// Freehand's own status-line command (FreeHand #739): a JSON payload on stdin, the first stdout
// line shown above the footer. This is the supported channel; the hooks below are the fallback
// for Freehand versions that predate it.
//
// The config key is `footer_command`, not `status_line`: in Freehand a `status_line` key may be
// the older boolean (a model-visible note in a session's own config.json), and writing an object
// there would change that meaning for new sessions.

import * as fs from "node:fs";

import type { FreehandEvent } from "./freehand.ts";
import { readFreehandSession } from "./freehand.ts";
import { renderAllLines } from "./renderer.ts";
import type { RenderContext, Settings } from "./types.ts";

/** The keys Freehand #739 writes on stdin (`ui.py: status_payload`). */
export interface NativeStatusPayload {
  session?: string;
  cwd?: string;
  model?: string;
  provider?: string;
  effort?: string | null;
  last_context_tokens?: number;
  context_window?: number | null;
  input_tokens?: number;
  output_tokens?: number;
  cost_usd?: number;
  elapsed_s?: number | null;
  status?: string | null;
  [key: string]: unknown;
}

export function parseNativePayload(input: string): NativeStatusPayload {
  const trimmed = input.trim();
  if (!trimmed) return {};
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as NativeStatusPayload) : {};
  } catch {
    return {};
  }
}

/**
 * The same event shape the hooks read, carrying the payload's live values so the session reader
 * prefers them over what it last wrote to disk.
 */
export function eventFromNative(payload: NativeStatusPayload): FreehandEvent {
  const event: FreehandEvent = { event: "status_line" };
  for (const key of [
    "session",
    "cwd",
    "model",
    "provider",
    "effort",
    "last_context_tokens",
    "context_window",
    "input_tokens",
    "output_tokens",
    "cost_usd",
    "elapsed_s",
    "status",
  ]) {
    const value = payload[key];
    if (value !== undefined && value !== null) event[key] = value;
  }
  return event;
}

/** The terminal width the payload was rendered for: Freehand clips to its own width, so 0 = no clipping. */
export function nativeWidth(explicit?: number): number {
  if (explicit && explicit > 0) return explicit;
  const env = Number(process.env.COLUMNS);
  if (Number.isFinite(env) && env > 0) return env;
  const cols = process.stdout.columns;
  return Number.isFinite(cols) && cols > 0 ? cols : 0;
}

export interface NativeRenderOptions {
  width?: number;
  isPreview?: boolean;
}

/**
 * Render the status line for one payload and return what Freehand should show: the first line,
 * ANSI kept. An empty string tells Freehand to show no row.
 */
export function renderNativeStatusLine(
  payload: NativeStatusPayload,
  settings: Settings,
  opts: NativeRenderOptions = {},
): string {
  const event = eventFromNative(payload);
  const sessionId = typeof payload.session === "string" && payload.session ? payload.session : null;
  let context: RenderContext;
  if (sessionId) {
    const s = readFreehandSession(sessionId, event);
    context = {
      data: s.data,
      terminalWidth: nativeWidth(opts.width),
      isPreview: Boolean(opts.isPreview),
      gitCacheTtlSeconds: settings.gitCacheTtlSeconds,
      freehand: s.extras,
    };
  } else {
    const cwd = typeof payload.cwd === "string" && payload.cwd ? payload.cwd : process.cwd();
    context = {
      data: { cwd, workspace: { current_dir: cwd, project_dir: cwd }, model: payload.model },
      terminalWidth: nativeWidth(opts.width),
      isPreview: Boolean(opts.isPreview),
      gitCacheTtlSeconds: settings.gitCacheTtlSeconds,
    };
  }
  const rendered = renderAllLines(settings, context);
  // A Freehand with #862 reads every non-empty stdout line (up to footer_command.max_lines), so
  // `display.nativeLines` prints them as separate rows; every other Freehand shows the first line
  // only, so the configured lines are joined onto it instead of being dropped.
  const maxRows = settings.display.nativeLines ?? 0;
  if (maxRows > 0) {
    return rendered.lines.slice(0, maxRows).map((line) => line.trimEnd()).join("\n").trim();
  }
  const separator = settings.display.nativeJoin ?? "";
  const text = separator ? rendered.lines.join(separator) : rendered.lines[0] ?? "";
  return text.replace(/[\r\n]+/g, " ").trim();
}

/** Read the whole payload Freehand writes on stdin (it closes it, so this is one blocking read). */
export function readNativeStdin(): string {
  try {
    return fs.readFileSync(0, "utf-8");
  } catch {
    return "";
  }
}

/** The mode a `--mode` flag or the probe selected. */
export type InstallMode = "auto" | "native" | "hooks";
