export type ThemeMode = "light" | "dark";

export type LocaleCode = "en" | "pl";

export type ConnectionStatus = "connecting" | "connected" | "offline" | "error";

export interface QnxProcEntry {
  pid: number;
  name: string;
  threads: number;
  priority: number;
  policy: "FIFO" | "RR" | "OTHER" | "SPORADIC" | "UNKNOWN";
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
    p99_us: number;
    history_us: number[];
  };
  scheduler: {
    rt_policy: string;
    rt_priority: number;
    rt_jitter_avg_us: number;
    rt_jitter_max_us: number;
    norm_policy: string;
    norm_priority: number;
    norm_jitter_avg_us: number;
    norm_jitter_max_us: number;
  };
  resmgr_reads: number;
  stress_active: boolean;
  stress_remaining_sec: number;
  fault_injected: boolean;
  memory: {
    free_kb: number;
    total_kb: number;
  };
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
