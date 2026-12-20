// Shared types: settings (ccstatusline v3 compatible), normalized status payload and render context.

export interface WidgetItem {
  id: string;
  type: string;
  color?: string;
  backgroundColor?: string;
  bold?: boolean;
  dim?: boolean | "parens";
  rawValue?: boolean;
  merge?: boolean | "no-padding";
  character?: string;
  customText?: string;
  customSymbol?: string;
  commandPath?: string;
  timeout?: number;
  preserveColors?: boolean;
  maxWidth?: number;
  excludeFromAutoAlign?: boolean;
  metadata?: Record<string, string>;
}

export interface PowerlineConfig {
  enabled: boolean;
  separators: string[];
  separatorInvertBackground: boolean[];
  startCaps: string[];
  endCaps: string[];
  theme?: string;
  autoAlign: boolean;
  continueThemeAcrossLines: boolean;
}

export interface DisplayConfig {
  /** Write the status line to the terminal title (OSC 2) of the Freehand process. */
  title: boolean;
  /** Join multi-line output in the title; false keeps only the first line. */
  titleAllLines: boolean;
  /** Maximum visible width of the title text. */
  titleMaxWidth: number;
  /** Update tmux options for the managed status bar snippet. */
  tmux: boolean;
  /** Write cached render output (latest.txt / latest.one.txt / .ansi) under the cache dir. */
  cache: boolean;
  /** Show the status line inside Freehand's interactive footer (requires the UI bridge patch). */
  ui: boolean;
  /** Maximum number of status lines shown in the Freehand footer (0 = all). */
  uiMaxLines: number;
  /**
   * Separator that joins the configured lines into the one line Freehand's status-line command
   * shows. "" keeps only the first line. Ignored while nativeLines > 0.
   */
  nativeJoin: string;
  /**
   * How many configured lines Freehand's status-line command prints on separate rows. 0 joins
   * every line into one row (what Freehand before #862 shows); N prints the first N lines as
   * they are, so a Freehand with max_lines support renders them as N rows.
   */
  nativeLines: number;
}

export interface Settings {
  version: number;
  lines: WidgetItem[][];
  flexMode: "full" | "full-minus-40" | "full-until-compact";
  compactThreshold: number;
  colorLevel: number;
  defaultSeparator?: string;
  defaultPadding?: string;
  defaultPaddingSide: "both" | "left" | "right";
  inheritSeparatorColors: boolean;
  overrideBackgroundColor?: string;
  overrideForegroundColor?: string;
  globalBold: boolean;
  minimalistMode: boolean;
  gitCacheTtlSeconds: number;
  powerline: PowerlineConfig;
  display: DisplayConfig;
  installation?: Record<string, unknown>;
  source?: string;
  [key: string]: unknown;
}

export interface CurrentUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_read_input_tokens?: number;
}

export interface FreehandExtras {
  session: string;
  sessionShort: string;
  provider: string;
  auth: string;
  apiBase: string;
  status: string;
  title: string;
  turns: number;
  modelCalls: number;
  toolCalls: number;
  bashCalls: number;
  patches: number;
  compactions: number;
  compactionsAuto: number;
  compactionsManual: number;
  tokensReclaimed: number;
  costKnown: boolean;
  modelLatencyS: number;
  elapsedS: number;
  turnElapsedS: number;
  lastLatencyS: number;
  lastExitCode: number | null;
  lastCommand: string;
  reasoningTokens: number;
  outputSpeed: number;
  inputSpeed: number;
  totalSpeed: number;
  interactive: boolean;
  sessionDir: string;
  event: string;
  updatedAt: number;
  freehandVersion: string;
  lastModel: string;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  sessionInputTokens: number;
  cachedSessionTokens: number;
  cacheWriteSessionTokens: number;
  sessionOutputTokens: number;
  compactionThreshold?: number;
}

export interface StatusData {
  hook_event_name?: string;
  session_id?: string;
  transcript_path?: string;
  cwd?: string;
  model?: string | { id?: string; display_name?: string };
  workspace?: { current_dir?: string; project_dir?: string };
  version?: string;
  output_style?: { name?: string };
  effort?: { level?: string | null } | null;
  cost?: {
    total_cost_usd?: number;
    total_duration_ms?: number;
    total_api_duration_ms?: number;
    total_lines_added?: number;
    total_lines_removed?: number;
  };
  context_window?: {
    context_window_size?: number | null;
    total_input_tokens?: number | null;
    total_output_tokens?: number | null;
    current_usage?: CurrentUsage | number | null;
    used_percentage?: number | null;
    remaining_percentage?: number | null;
  } | null;
  rate_limits?: Record<string, unknown> | null;
  freehand?: FreehandExtras;
  [key: string]: unknown;
}

export interface RenderContext {
  data: StatusData;
  terminalWidth?: number;
  isPreview: boolean;
  gitCacheTtlSeconds: number;
  freehand?: FreehandExtras;
}
