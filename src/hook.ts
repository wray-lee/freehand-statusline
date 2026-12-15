// The Freehand hook entry point: JSON event on stdin -> render -> deliver.
// Always exits 0; hook failures must never break a Freehand turn.

import * as fs from "node:fs";
import { loadSettings } from "./config.ts";
import { latestSession, readFreehandSession, type FreehandEvent } from "./freehand.ts";
import { renderAllLines } from "./renderer.ts";
import { deliver, type OutputResult } from "./output.ts";
import { recordHookRun } from "./state.ts";
import type { RenderContext, StatusData } from "./types.ts";

export interface RunHookOptions {
  input?: string;
  ttyPath?: string | null;
  noOutput?: boolean;
  explicitConfig?: string;
}

export function parseEvent(input: string): FreehandEvent {
  const trimmed = input.trim();
  if (!trimmed) return {};
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === "object" ? (parsed as FreehandEvent) : {};
  } catch {
    return {};
  }
}

export function resolveSessionId(event: FreehandEvent, explicit?: string): string | null {
  if (explicit) return explicit;
  if (typeof event.session === "string" && event.session) return event.session;
  if (typeof event.session_id === "string" && event.session_id) return event.session_id;
  const dir = process.env.FREEHAND_SESSION;
  if (dir) {
    const base = dir.replace(/[\\/]+$/, "").split(/[\\/]/).pop();
    if (base) return base;
  }
  return latestSession(typeof event.cwd === "string" ? event.cwd : undefined);
}

export function buildContext(
  event: FreehandEvent,
  sessionId: string,
  width?: number,
): { context: RenderContext; sessionTitle?: string } {
  const session = readFreehandSession(sessionId, event);
  const context: RenderContext = {
    data: session.data,
    terminalWidth: width,
    isPreview: false,
    gitCacheTtlSeconds: 5,
    freehand: session.extras,
  };
  return { context, sessionTitle: session.extras.title || undefined };
}

export function runHook(opts: RunHookOptions = {}): OutputResult & { lines: string[]; sessionId: string | null } {
  const notes: string[] = [];
  let event: FreehandEvent = {};
  try {
    const raw = opts.input !== undefined ? opts.input : readStdinSync();
    event = parseEvent(raw);
  } catch (err) {
    notes.push(`stdin: ${err}`);
  }

  const loaded = loadSettings(opts.explicitConfig);
  const settings = loaded.settings;
  const sessionId = resolveSessionId(event);
  if (!sessionId) {
    return { files: [], titleWritten: false, tmuxUpdated: false, notes: [...notes, "no session found"], lines: [], sessionId: null };
  }
  let context: RenderContext;
  let sessionTitle: string | undefined;
  try {
    const built = buildContext(event, sessionId, process.stdout.columns || undefined);
    context = built.context;
    sessionTitle = built.sessionTitle;
    context.gitCacheTtlSeconds = settings.gitCacheTtlSeconds;
  } catch (err) {
    return { files: [], titleWritten: false, tmuxUpdated: false, notes: [...notes, `session: ${err}`], lines: [], sessionId };
  }

  const rendered = renderAllLines(settings, context);
  const result: OutputResult = { files: [], titleWritten: false, tmuxUpdated: false, notes };
  if (!opts.noOutput) {
    try {
      const delivered = deliver(
        rendered.lines,
        rendered.plainLines,
        settings.display,
        sessionId,
        sessionTitle,
        opts.ttyPath,
      );
      Object.assign(result, delivered);
      result.notes = [...notes, ...delivered.notes];
    } catch (err) {
      result.notes.push(`deliver: ${err}`);
    }
  }
  try {
    recordHookRun({
      event: event.event || "unknown",
      session: sessionId,
      status: context.freehand?.status || "",
      lines: rendered.plainLines,
      titleWritten: result.titleWritten,
      updatedAt: Date.now(),
    });
  } catch {
    // state is best effort
  }
  return { ...result, lines: rendered.plainLines, sessionId };
}

function readStdinSync(): string {
  try {
    return fs.readFileSync(0, "utf-8");
  } catch {
    return "";
  }
}

export function hookMain(explicitConfig?: string): number {
  try {
    runHook({ explicitConfig });
  } catch (err) {
    // Never fail the host turn.
    try {
      fs.appendFileSync(
        `${process.env.HOME || "/tmp"}/.cache/freehand-statusline/hook-errors.log`,
        `${new Date().toISOString()} ${err instanceof Error ? err.stack || err.message : String(err)}\n`,
      );
    } catch {
      // ignore
    }
  }
  return 0;
}
