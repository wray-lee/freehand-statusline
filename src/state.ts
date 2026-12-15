// Small state file under the cache dir: last hook runs for diagnostics and `doctor`.

import * as fs from "node:fs";
import * as path from "node:path";
import { cacheDir } from "./config.ts";

export interface HookRunRecord {
  event: string;
  session: string;
  status: string;
  lines: string[];
  titleWritten: boolean;
  updatedAt: number;
}

function stateFile(): string {
  return path.join(cacheDir(), "hook-state.json");
}

export function recordHookRun(record: HookRunRecord): void {
  const file = stateFile();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let state: { runs: HookRunRecord[]; last?: HookRunRecord; count: number } = { runs: [], count: 0 };
  try {
    state = JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch {
    // fresh
  }
  const runs = Array.isArray(state.runs) ? state.runs : [];
  runs.push(record);
  state = { runs: runs.slice(-50), last: record, count: (state.count ?? 0) + 1 };
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2) + "\n", "utf-8");
  fs.renameSync(tmp, file);
}

export function readHookState(): { runs: HookRunRecord[]; last?: HookRunRecord; count: number } | null {
  try {
    return JSON.parse(fs.readFileSync(stateFile(), "utf-8"));
  } catch {
    return null;
  }
}

export function clearHookState(): void {
  try {
    fs.unlinkSync(stateFile());
  } catch {
    // ignore
  }
}
