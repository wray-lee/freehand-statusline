// Export and import of configuration files, ccstatusline-compatible:
// - exportConfig writes the current settings JSON with an `exportedBy` marker
// - validateImportFile parses, checks the version, migrates old formats and normalizes
// - applyImport replaces everything or merges only the keys present in the file
//
// Supported formats: freehand-statusline settings, ccstatusline v1/v2/v3 settings, and
// files exported by either tool.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { CURRENT_VERSION, normalizeSettings, loadSettings } from "./config.ts";
import type { Settings } from "./types.ts";

export const IMPORT_EXCLUDED_KEYS = ["installation", "version", "updatemessage", "exportedBy", "source"];

/** Newest config version we can read. ccstatusline 2.2.34 exports v4; its extra fields
 * (cache TTLs, metadata.hide) are a superset of v3 and are tolerated/understood. */
export const MAX_SUPPORTED_CONFIG_VERSION = 4;

export function expandPath(p: string): string {
  if (!p) return p;
  if (p === "~") return os.homedir();
  if (p.startsWith("~/")) return path.join(os.homedir(), p.slice(2));
  return path.resolve(p);
}

export function defaultExportPath(): string {
  return path.join(os.homedir(), "freehand-statusline-config.json");
}

export function exportConfig(settings: Settings, filePath: string, version: string): string {
  const expanded = expandPath(filePath);
  fs.mkdirSync(path.dirname(expanded), { recursive: true });
  const data: Record<string, unknown> = { ...settings, version: CURRENT_VERSION, exportedBy: `freehand-statusline@${version}` };
  delete data.source;
  fs.writeFileSync(expanded, JSON.stringify(data, null, 2) + "\n", "utf-8");
  return expanded;
}

export interface ImportValidation {
  status: "valid" | "invalid";
  reason?: string;
  data?: Settings;
  presentKeys?: string[];
  filePath?: string;
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function validateImportFile(filePath: string): ImportValidation {
  const expanded = expandPath(filePath);
  let raw: string;
  try {
    raw = fs.readFileSync(expanded, "utf-8");
  } catch {
    return { status: "invalid", reason: `Cannot read file: ${expanded}` };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { status: "invalid", reason: "File is not valid JSON" };
  }
  if (!isObj(parsed)) {
    return { status: "invalid", reason: "Config must be a JSON object" };
  }
  if (typeof parsed.version === "number" && parsed.version > MAX_SUPPORTED_CONFIG_VERSION) {
    return {
      status: "invalid",
      reason: `Config version ${parsed.version} is newer than supported version ${MAX_SUPPORTED_CONFIG_VERSION}`,
    };
  }
  if (parsed.lines !== undefined && !Array.isArray(parsed.lines)) {
    return { status: "invalid", reason: "Invalid config format: `lines` must be an array" };
  }
  const data = normalizeSettings(parsed);
  const presentKeys = Object.keys(parsed).filter((k) => k in data);
  return { status: "valid", data, presentKeys, filePath: expanded };
}

export function applyImport(
  current: Settings,
  imported: Settings,
  mode: "replace" | "merge",
  presentKeys: string[] = Object.keys(imported),
): Settings {
  const mergeKeys = new Set(presentKeys);
  const cleaned = Object.fromEntries(
    Object.entries(imported).filter(([k]) => !IMPORT_EXCLUDED_KEYS.includes(k) && (mode === "replace" || mergeKeys.has(k))),
  );
  if (mode === "replace") {
    const base = normalizeSettings(cleaned);
    if (current.installation) base.installation = current.installation;
    return base;
  }
  // merge only the keys the file actually supplied, keeping display/installation of the current config
  const merged: Record<string, unknown> = { ...current, ...cleaned };
  if (!("display" in cleaned)) merged.display = current.display;
  return normalizeSettings(merged);
}

export interface ImportChange {
  key: string;
  from: string;
  to: string;
}

export function previewImportChanges(current: Settings, validation: ImportValidation, mode: "replace" | "merge"): ImportChange[] {
  if (validation.status !== "valid" || !validation.data) return [];
  const next = applyImport(current, validation.data, mode, validation.presentKeys);
  const changes: ImportChange[] = [];
  const keys = new Set([...Object.keys(current), ...Object.keys(next)]);
  for (const key of keys) {
    if (IMPORT_EXCLUDED_KEYS.includes(key) || key === "source") continue;
    const a = JSON.stringify((current as any)[key] ?? null);
    const b = JSON.stringify((next as any)[key] ?? null);
    if (a !== b) changes.push({ key, from: summary(a), to: summary(b) });
  }
  return changes;
}

function summary(v: string): string {
  const s = v.length > 60 ? v.slice(0, 57) + "..." : v;
  return s;
}

/** Import the user's ccstatusline settings into freehand-statusline's own settings file. */
export function importCcstatuslineSettings(target: string): { ok: boolean; message: string; path: string } {
  const cc = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"), "ccstatusline", "settings.json");
  if (!fs.existsSync(cc)) {
    return { ok: false, message: `No ccstatusline settings at ${cc}`, path: cc };
  }
  const v = validateImportFile(cc);
  if (v.status !== "valid" || !v.data) {
    return { ok: false, message: `Could not import ${cc}: ${v.reason}`, path: cc };
  }
  const data: Record<string, unknown> = { ...v.data };
  delete data.source;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify({ ...data, version: CURRENT_VERSION }, null, 2) + "\n", "utf-8");
  return { ok: true, message: `Imported ${cc} into ${target}`, path: target };
}

export { loadSettings };
