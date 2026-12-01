export type ThemeMode = "light" | "dark";
export type LocaleCode = "en" | "pl";
export type ConnectionStatus =
  | "connecting"
  | "connected"
  | "offline"
  | "error"
  | "replay";
export type DataSourceMode = "live" | "replay";

export interface QnxProcEntry {
  pid: number;
  name: string;
  threads: number;
  priority: number;
  policy: "FIFO" | "RR" | "OTHER" | "SPORADIC" | "UNKNOWN";
  cpu_pct?: number;
  cpu_ms?: number;
}

export interface QnxSlogEntry {
  timestamp_ms: number;
  severity: number;
  message: string;
}

export interface QnxTelemetry {
  agent_version: string;
  dev_path: string;
  os_version: string;
  arch: string;
  hostname: string;
  timestamp_ms: number;
  uptime_sec: number;
  cycles_per_sec: number;
  ipc: {
    samples: number;
    avg_us: number;
    min_us: number;
    max_us: number;
    p50_us?: number;
    p99_us: number;
    ewma_us?: number;
    history_us: number[];
  };
  pulse?: {
    samples: number;
    avg_us: number;
    p99_us: number;
  };
  scheduler: {
    rt_policy: string;
    rt_priority: number;
    rt_jitter_avg_us: number;
    rt_jitter_max_us: number;
    rt_last_signed_us?: number;
    rt_periods?: number;
    rt_deadline_misses?: number;
    rt_miss_ratio?: number;
    norm_policy: string;
    norm_priority: number;
    norm_jitter_avg_us: number;
    norm_jitter_max_us: number;
    norm_last_signed_us?: number;
    norm_periods?: number;
    norm_deadline_misses?: number;
    norm_miss_ratio?: number;
    deadline_threshold_us?: number;
  };
  prio_inversion?: {
    runs: number;
    last_inherit: boolean;
    none_us: number;
    inherit_us: number;
    last_us: number;
  };
  resmgr_reads: number;
  devctl_calls?: number;
  stress_active: boolean;
  stress_remaining_sec: number;
  stress_priority?: number;
  fault_injected: boolean;
  memory: {
    free_kb: number;
    total_kb: number;
  };
  proc_total?: number;
  procs: QnxProcEntry[];
  slogs: QnxSlogEntry[];
}

export interface QnxProxyPayload {
  ok: boolean;
  targetUrl: string;
  fetchedAtMs: number;
  rttMs: number;
  telemetry?: QnxTelemetry;
  error?: string;
}

export interface PrioInvApiResponse {
  ok: boolean;
  mode?: "both" | "single";
  inherit?: boolean;
  blocked_us?: number;
  none_us?: number;
  inherit_us?: number;
  speedup?: number;
  error?: string;
}

export interface TelemetrySampleEnvelope {
  id?: string;
  label?: string;
  exportedAt: string;
  targetUrl: string;
  telemetry: QnxTelemetry;
}

export interface SlaThresholds {
  maxIpcP99Us: number;
  maxIpcEwmaUs: number;
  maxRtMissRatio: number;
  maxRtJitterMaxUs: number;
}

export interface SlaCheckItem {
  id: "ipcP99" | "ipcEwma" | "rtMissRatio" | "rtJitterMax";
  passed: boolean;
  actual: number;
  limit: number;
  unit: string;
}

export interface SlaEvaluation {
  passed: boolean;
  passCount: number;
  totalCount: number;
  checks: SlaCheckItem[];
}

export type CopilotActionType =
  | "clearFault"
  | "resetStats"
  | "runPrioLab"
  | "none";

export interface CopilotFinding {
  id:
    | "ipcStall"
    | "otherStarvation"
    | "prioInversion"
    | "rtOverrun"
    | "highProcessCpu"
    | "healthy";
  severity: "critical" | "warning" | "info" | "ok";
  metricSummary: string;
  evidence: string[];
  qnxApi: string;
  sourcePath: string;
  fixSnippet?: string;
  actionType: CopilotActionType;
}

export type BuildSeverity = "error" | "warning" | "info";

export type BuildRuleId =
  | "QNX_UNMATCHED_CLOSE_BRACE"
  | "QNX8_LEGACY_IOPKT"
  | "QNX8_LEGACY_XBIN"
  | "QNX_PERM_WORLD_WRITABLE"
  | "QNX_QEMU_E1000_HINT"
  | "QNX_UNCLOSED_OPEN_BRACE"
  | "QNX_MISSING_PROCNTO"
  | "QNX_MISSING_SCRIPT"
  | "QNX_MISSING_SLOGGER2"
  | "QNX8_IOSOCK_NO_DRIVER"
  | "QNX8_MODERN_NET_OK";

export interface BuildDiagnostic {
  ruleId: BuildRuleId;
  line: number;
  severity: BuildSeverity;
  snippet: string;
  params?: Record<string, string | number>;
}

export interface BuildValidationResult {
  valid: boolean;
  score: number;
  lineCount: number;
  errorCount: number;
  warningCount: number;
  infoCount: number;
  detectedProfile: "qnx8" | "legacy-qnx7" | "minimal" | "unknown";
  diagnostics: BuildDiagnostic[];
}

export interface BuildDiffLine {
  type: "context" | "removed" | "added";
  lineNum: number | null;
  text: string;
}

export interface BuildAutoFixResult {
  fixedSource: string;
  changed: boolean;
  appliedRuleIds: BuildRuleId[];
  diff: BuildDiffLine[];
}

export interface PerfettoTraceEvent {
  name: string;
  cat: string;
  ph: "X" | "i" | "C" | "M";
  ts: number;
  dur?: number;
  pid: number;
  tid: number;
  s?: "g" | "p" | "t";
  args?: Record<string, string | number | boolean>;
}

export interface PerfettoTraceDocument {
  displayTimeUnit: "ns" | "ms";
  traceEvents: PerfettoTraceEvent[];
}

export type SarifLevel = "error" | "warning" | "note";

export interface SarifRule {
  id: BuildRuleId;
  name: string;
  shortDescription: { text: string };
  fullDescription: { text: string };
  help: { text: string };
  defaultConfiguration: { level: SarifLevel };
}

export interface SarifResult {
  ruleId: BuildRuleId;
  level: SarifLevel;
  message: { text: string };
  locations: Array<{
    physicalLocation: {
      artifactLocation: { uri: string };
      region: {
        startLine: number;
        snippet?: { text: string };
      };
    };
  }>;
}

export interface SarifLog {
  $schema: string;
  version: "2.1.0";
  runs: Array<{
    tool: {
      driver: {
        name: string;
        version: string;
        informationUri: string;
        rules: SarifRule[];
      };
    };
    results: SarifResult[];
  }>;
}
