// Reads a Freehand session (meta.json, config.json, session.json, log/journal.jsonl) and
// normalizes it into the same status-JSON shape ccstatusline widgets consume.

import * as fs from "node:fs";
import * as path from "node:path";
import { freehandHome } from "./config.ts";
import type { FreehandExtras, StatusData } from "./types.ts";

export interface FreehandEvent {
  event?: string;
  session?: string;
  session_id?: string;
  cwd?: string;
  command?: string;
  exit_code?: number;
  duration_s?: number;
  status?: string;
  elapsed_s?: number;
  [key: string]: unknown;
}

export function sessionsDir(): string {
  return path.join(freehandHome(), "sessions");
}

function readJson<T = any>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf-8")) as T;
  } catch {
    return null;
  }
}

interface JournalSummary {
  lastModelCall: Record<string, any> | null;
  lastToolResult: Record<string, any> | null;
  lastToolCall: Record<string, any> | null;
  lastUser: Record<string, any> | null;
  lastAssistant: Record<string, any> | null;
  lastTurnEnd: Record<string, any> | null;
  modelCalls: number;
  toolCalls: number;
  compactions: number;
  compactionsAuto: number;
  compactionsManual: number;
  tokensReclaimed: number;
  turns: number;
}

function summarizeJournal(file: string): JournalSummary {
  const out: JournalSummary = {
    lastModelCall: null,
    lastToolResult: null,
    lastToolCall: null,
    lastUser: null,
    lastAssistant: null,
    lastTurnEnd: null,
    modelCalls: 0,
    toolCalls: 0,
    compactions: 0,
    compactionsAuto: 0,
    compactionsManual: 0,
    tokensReclaimed: 0,
    turns: 0,
  };
  let text = "";
  try {
    const st = fs.statSync(file);
    const maxBytes = 4 * 1024 * 1024;
    if (st.size > maxBytes) {
      const fd = fs.openSync(file, "r");
      const buf = Buffer.alloc(maxBytes);
      fs.readSync(fd, buf, 0, maxBytes, st.size - maxBytes);
      fs.closeSync(fd);
      text = buf.toString("utf-8");
      const nl = text.indexOf("\n");
      if (nl >= 0) text = text.slice(nl + 1);
    } else {
      text = fs.readFileSync(file, "utf-8");
    }
  } catch {
    return out;
  }
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    let e: Record<string, any>;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    switch (e.kind) {
      case "model_call":
        out.lastModelCall = e;
        if (!e.purpose) out.modelCalls++;
        break;
      case "tool_call":
        out.lastToolCall = e;
        out.toolCalls++;
        break;
      case "tool_result":
        out.lastToolResult = e;
        break;
      case "user":
        out.lastUser = e;
        break;
      case "assistant":
        out.lastAssistant = e;
        break;
      case "turn_end":
        out.lastTurnEnd = e;
        break;
      case "compaction": {
        out.compactions++;
        if (e.fallback || e.reason === "auto") out.compactionsAuto++;
        else out.compactionsManual++;
        const before = Number(e.tokens_before) || 0;
        const after = Number(e.estimated_tokens_after) || 0;
        if (before > after) out.tokensReclaimed += before - after;
        break;
      }
    }
  }
  return out;
}

function basenameSafe(p: string): string {
  return path.basename(p.replace(/[\\/]+$/, "")) || p;
}

/** Find the newest session in the directory (used when no session id is given). */
export function latestSession(cwd?: string): string | null {
  try {
    const dirs = fs.readdirSync(sessionsDir());
    let best: { id: string; mtime: number } | null = null;
    for (const id of dirs) {
      const dir = path.join(sessionsDir(), id);
      let meta: any = null;
      try {
        meta = JSON.parse(fs.readFileSync(path.join(dir, ".state", "meta.json"), "utf-8"));
      } catch {
        // no meta yet
      }
      let session: any = null;
      try {
        session = JSON.parse(fs.readFileSync(path.join(dir, "session.json"), "utf-8"));
      } catch {
        // ignore
      }
      if (cwd && session?.cwd && path.resolve(session.cwd) !== path.resolve(cwd)) continue;
      let mtime = 0;
      try {
        mtime = fs.statSync(path.join(dir, ".state", "meta.json")).mtimeMs;
      } catch {
        try {
          mtime = fs.statSync(dir).mtimeMs;
        } catch {
          // ignore
        }
      }
      if (!best || mtime > best.mtime) best = { id, mtime };
    }
    return best?.id ?? null;
  } catch {
    return null;
  }
}

export interface FreehandSession {
  sessionId: string;
  sessionDir: string;
  cwd: string;
  data: StatusData;
  extras: FreehandExtras;
  raw: {
    meta: Record<string, any>;
    session: Record<string, any>;
    config: Record<string, any>;
    journal: JournalSummary;
  };
}

export function readFreehandSession(
  sessionId: string,
  event: FreehandEvent = {},
  cwdFallback?: string,
): FreehandSession {
  const dir = path.join(sessionsDir(), sessionId);
  const meta = readJson<Record<string, any>>(path.join(dir, ".state", "meta.json")) ?? {};
  const session = readJson<Record<string, any>>(path.join(dir, "session.json")) ?? {};
  const config = readJson<Record<string, any>>(path.join(dir, "config.json")) ?? {};
  const journal = summarizeJournal(path.join(dir, "log", "journal.jsonl"));

  const cwd = event.cwd || session.cwd || cwdFallback || process.cwd();
  // A status_line payload (FreeHand #739) carries the live values; meta.json is what a hook last saw.
  const pick = (live: unknown, stored: unknown) => (live !== undefined && live !== null ? live : stored);
  const modelName = String(pick(event.model, config.model) || "unknown");
  const effort = pick(event.effort, config.reasoning_effort) ?? null;
  const window = Number(pick(event.context_window, config.context_window)) || null;
  const lastContext = Number(pick(event.last_context_tokens, meta.last_context_tokens)) || 0;
  const totalInput = Number(pick(event.input_tokens, meta.input_tokens)) || 0;
  const totalOutput = Number(pick(event.output_tokens, meta.output_tokens)) || 0;
  const cachedTotal = Number(meta.cached_tokens) || 0;
  const cacheWriteTotal = Number(meta.cache_write_tokens) || 0;
  const reasoningTotal = Number(meta.reasoning_tokens) || 0;

  const lastCall = journal.lastModelCall;
  const lastInput = Number(lastCall?.input_tokens ?? lastContext) || 0;
  const lastCached = Number(lastCall?.cached_tokens ?? 0) || 0;
  const lastCacheWrite = Number(lastCall?.cache_write_tokens ?? 0) || 0;
  const lastOutput = Number(lastCall?.output_tokens ?? 0) || 0;
  const lastUncached = Math.max(0, lastInput - lastCached - lastCacheWrite);

  const liveCost = pick(event.cost_usd, undefined);
  const costKnown = liveCost !== undefined ? typeof liveCost === "number"
    : meta.cost_known !== false && typeof meta.cost_usd === "number";
  const elapsedS = Number(meta.elapsed_s ?? event.elapsed_s) || 0;
  const t0 = Number(meta.t0) || 0;
  const nowSec = Date.now() / 1000;
  const liveElapsed = t0 > 0 ? Math.max(elapsedS, nowSec - t0) : elapsedS;
  const lastLatency = Number(lastCall?.latency_s ?? meta.model_latency_s ?? 0) || 0;
  const totalLatency = Number(meta.model_latency_s) || 0;

  const usedPct = window && lastContext ? Math.min(100, (lastContext / window) * 100) : null;
  const status = String(event.status ?? (event.event === "post_turn" ? meta.status ?? "idle" : meta.status ?? "idle"));

  const extras: FreehandExtras = {
    session: sessionId,
    sessionShort: sessionId.length > 18 ? sessionId.slice(-18) : sessionId,
    provider: String(pick(event.provider, config.provider) ?? ""),
    auth: String(meta.auth ?? config.auth ?? ""),
    apiBase: String(config.api_base ?? ""),
    status,
    title: String(session.title ?? ""),
    turns: Number(meta.turn) || 0,
    modelCalls: Number(meta.model_calls) || journal.modelCalls,
    toolCalls: Number(meta.tool_calls) || journal.toolCalls,
    bashCalls: Number(meta.bash_calls) || 0,
    patches: Number(meta.patches) || 0,
    compactions: journal.compactions,
    compactionsAuto: journal.compactionsAuto,
    compactionsManual: journal.compactionsManual,
    tokensReclaimed: journal.tokensReclaimed,
    costKnown,
    modelLatencyS: totalLatency,
    elapsedS: Math.round(liveElapsed),
    turnElapsedS: Number(event.elapsed_s) || 0,
    lastLatencyS: lastLatency,
    lastExitCode: journal.lastToolResult ? Number(journal.lastToolResult.exit_code ?? 0) : null,
    lastCommand: journal.lastToolCall?.args ? extractCommand(journal.lastToolCall.args) : "",
    reasoningTokens: reasoningTotal,
    outputSpeed: lastLatency > 0 ? lastOutput / lastLatency : 0,
    inputSpeed: lastLatency > 0 ? lastInput / lastLatency : 0,
    totalSpeed: lastLatency > 0 ? (lastInput + lastOutput) / lastLatency : 0,
    interactive: Boolean(session.interactive),
    sessionDir: dir,
    event: String(event.event ?? ""),
    updatedAt: Date.now(),
    freehandVersion: String(meta.version ?? ""),
    lastModel: String(lastCall?.model ?? modelName),
    cacheReadTokens: lastCached,
    cacheWriteTokens: lastCacheWrite,
    sessionInputTokens: totalInput,
    cachedSessionTokens: cachedTotal,
    cacheWriteSessionTokens: cacheWriteTotal,
    sessionOutputTokens: totalOutput,
    compactionThreshold: Number(config.compaction?.threshold_tokens) || undefined,
  };

  const data: StatusData = {
    hook_event_name: event.event,
    session_id: sessionId,
    transcript_path: path.join(dir, "transcript.json"),
    cwd,
    model: modelName,
    workspace: { current_dir: cwd, project_dir: session.project || cwd },
    version: String(meta.version ?? ""),
    effort: { level: effort },
    cost: {
      total_cost_usd: costKnown ? Number(liveCost ?? meta.cost_usd) || 0 : undefined,
      total_duration_ms: Math.round(liveElapsed * 1000),
    },
    context_window: {
      context_window_size: window,
      total_input_tokens: totalInput,
      total_output_tokens: totalOutput,
      current_usage: {
        input_tokens: lastUncached,
        output_tokens: lastOutput,
        cache_creation_input_tokens: lastCacheWrite,
        cache_read_input_tokens: lastCached,
      },
      used_percentage: usedPct,
      remaining_percentage: usedPct === null ? null : 100 - usedPct,
    },
    freehand: extras,
  };

  return { sessionId, sessionDir: dir, cwd, data, extras, raw: { meta, session, config, journal } };
}

function extractCommand(args: unknown): string {
  if (typeof args !== "string") return "";
  try {
    const parsed = JSON.parse(args);
    if (parsed && typeof parsed.command === "string") return parsed.command.split("\n")[0]!.slice(0, 120);
  } catch {
    // raw string
  }
  return args.split("\n")[0]!.slice(0, 120);
}

/** Build a StatusData object for previews / tests without touching a real session. */
export function sampleStatusData(overrides: Partial<StatusData> = {}): StatusData {
  const sessionId = "20261215-140843-1a2b3c";
  const cwd = process.cwd();
  const extras: FreehandExtras = {
    session: sessionId,
    sessionShort: sessionId.slice(-18),
    provider: "openai-chat",
    auth: "api_key",
    apiBase: "https://api.openai.com/v1",
    status: "idle",
    title: "Refactor the status line renderer",
    turns: 18,
    modelCalls: 42,
    toolCalls: 76,
    bashCalls: 58,
    patches: 4,
    compactions: 2,
    compactionsAuto: 1,
    compactionsManual: 1,
    tokensReclaimed: 120000,
    costKnown: true,
    modelLatencyS: 124.2,
    elapsedS: 3800,
    turnElapsedS: 42.1,
    lastLatencyS: 3.2,
    lastExitCode: 0,
    lastCommand: "bun test",
    reasoningTokens: 2400,
    outputSpeed: 62.5,
    inputSpeed: 8300,
    totalSpeed: 8362.5,
    interactive: true,
    sessionDir: path.join(sessionsDir(), sessionId),
    event: "post_turn",
    updatedAt: Date.now(),
    freehandVersion: "0.1.5",
    lastModel: "gpt-6.1-sol",
    cacheReadTokens: 22000,
    cacheWriteTokens: 1200,
    sessionInputTokens: 152000,
    cachedSessionTokens: 132000,
    cacheWriteSessionTokens: 4800,
    sessionOutputTokens: 3400,
    compactionThreshold: 500000,
  };
  return {
    session_id: sessionId,
    cwd,
    model: "gpt-6.1-sol",
    workspace: { current_dir: cwd, project_dir: cwd },
    version: "0.1.5",
    effort: { level: "high" },
    cost: { total_cost_usd: 2.45, total_duration_ms: 3800 * 1000 },
    context_window: {
      context_window_size: 200000,
      total_input_tokens: 152000,
      total_output_tokens: 3400,
      current_usage: {
        input_tokens: 9000,
        output_tokens: 1200,
        cache_creation_input_tokens: 1200,
        cache_read_input_tokens: 22000,
      },
      used_percentage: 9.3,
      remaining_percentage: 90.7,
    },
    freehand: extras,
    ...overrides,
  };
}
