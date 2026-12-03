import type {
  PerfettoTraceDocument,
  PerfettoTraceEvent,
  PrioInvApiResponse,
  QnxProxyPayload,
  QnxTelemetry,
} from "../types/qnx";

export const DEFAULT_TARGET_URL = "http://127.0.0.1:8080";
export const LAN_PRESET_URL = "http://192.168.1.50:8080";

export async function fetchQnxTelemetry(
  targetUrl: string,
): Promise<QnxProxyPayload> {
  const res = await fetch(
    `/api/qnx?target=${encodeURIComponent(targetUrl.trim() || DEFAULT_TARGET_URL)}`,
    { cache: "no-store" },
  );
  return (await res.json()) as QnxProxyPayload;
}

export async function sendQnxStress(
  targetUrl: string,
  sec = 10,
  prio = 9,
): Promise<boolean> {
  const res = await fetch("/api/qnx", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ target: targetUrl, action: "stress", sec, prio }),
  });
  return res.ok;
}

export async function sendQnxFault(
  targetUrl: string,
  enabled?: boolean,
): Promise<boolean> {
  const res = await fetch("/api/qnx", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ target: targetUrl, action: "fault", enabled }),
  });
  return res.ok;
}

export async function sendQnxReset(targetUrl: string): Promise<boolean> {
  const res = await fetch("/api/qnx", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ target: targetUrl, action: "reset" }),
  });
  return res.ok;
}

export async function runPrioInversionLab(
  targetUrl: string,
  inherit?: boolean,
): Promise<PrioInvApiResponse> {
  const body =
    typeof inherit === "boolean"
      ? { target: targetUrl, action: "prio-inv", mode: "single", inherit }
      : { target: targetUrl, action: "prio-inv", mode: "both" };
  const res = await fetch("/api/qnx", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return (await res.json()) as PrioInvApiResponse;
}

export function formatUptime(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (h > 0) {
    return `${h}h ${String(m).padStart(2, "0")}m ${String(s).padStart(2, "0")}s`;
  }
  return `${m}m ${String(s).padStart(2, "0")}s`;
}

export function formatUs(us: number): string {
  if (!Number.isFinite(us)) {
    return "—";
  }
  if (Math.abs(us) >= 1_000_000) {
    return `${(us / 1_000_000).toFixed(2)} s`;
  }
  if (Math.abs(us) >= 1_000) {
    return `${(us / 1_000).toFixed(2)} ms`;
  }
  return `${us.toFixed(1)} µs`;
}

export function formatKbToMb(kb: number): string {
  return `${(kb / 1024).toFixed(1)} MB`;
}

export function formatCyclesGhz(cps: number): string {
  if (!cps || cps <= 0) {
    return "—";
  }
  return `${(cps / 1_000_000_000).toFixed(2)} GHz`;
}

export function formatLogTime(timestampMs: number): string {
  if (!timestampMs) {
    return "--:--:--";
  }
  const d = new Date(timestampMs);
  if (Number.isNaN(d.getTime())) {
    return "--:--:--";
  }
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  const ss = String(d.getUTCSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss} UTC`;
}

export function downloadTelemetryTrace(
  telemetry: QnxTelemetry,
  targetUrl: string,
): void {
  const envelope = {
    exportedAt: new Date().toISOString(),
    targetUrl,
    telemetry,
  };
  const blob = new Blob([JSON.stringify(envelope, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `qnx-pulse-trace-${Date.now()}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function safeDurationUs(value: number | undefined, fallback = 1): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return fallback;
  }
  return Number(Math.max(1, value).toFixed(2));
}

export function buildPerfettoTrace(
  telemetry: QnxTelemetry,
  targetUrl = DEFAULT_TARGET_URL,
): PerfettoTraceDocument {
  const events: PerfettoTraceEvent[] = [
    {
      name: "process_name",
      cat: "__metadata",
      ph: "M",
      ts: 0,
      pid: 1,
      tid: 0,
      args: {
        name: `QNX 8.0 Microkernel IPC (${telemetry.hostname} / ${telemetry.arch})`,
        targetUrl,
      },
    },
    {
      name: "thread_name",
      cat: "__metadata",
      ph: "M",
      ts: 0,
      pid: 1,
      tid: 1,
      args: { name: "MsgSend / MsgReply Burst (ClockCycles)" },
    },
    {
      name: "thread_name",
      cat: "__metadata",
      ph: "M",
      ts: 0,
      pid: 1,
      tid: 2,
      args: { name: "MsgSendPulse Async Probe" },
    },
    {
      name: "process_name",
      cat: "__metadata",
      ph: "M",
      ts: 0,
      pid: 2,
      tid: 0,
      args: { name: "QNX Real-Time Scheduler (10 ms Probe)" },
    },
    {
      name: "thread_name",
      cat: "__metadata",
      ph: "M",
      ts: 0,
      pid: 2,
      tid: 1,
      args: {
        name: `${telemetry.scheduler.rt_policy} (prio ${telemetry.scheduler.rt_priority})`,
      },
    },
    {
      name: "thread_name",
      cat: "__metadata",
      ph: "M",
      ts: 0,
      pid: 2,
      tid: 2,
      args: {
        name: `${telemetry.scheduler.norm_policy} (prio ${telemetry.scheduler.norm_priority})`,
      },
    },
    {
      name: "process_name",
      cat: "__metadata",
      ph: "M",
      ts: 0,
      pid: 3,
      tid: 0,
      args: { name: "QNX Priority Inversion Lab (CPU 0)" },
    },
    {
      name: "thread_name",
      cat: "__metadata",
      ph: "M",
      ts: 0,
      pid: 3,
      tid: 1,
      args: { name: "PRIO_NONE vs PTHREAD_PRIO_INHERIT" },
    },
    {
      name: "process_name",
      cat: "__metadata",
      ph: "M",
      ts: 0,
      pid: 4,
      tid: 0,
      args: { name: `QNX Counters & slog2 (${telemetry.dev_path})` },
    },
    {
      name: "thread_name",
      cat: "__metadata",
      ph: "M",
      ts: 0,
      pid: 4,
      tid: 1,
      args: { name: "slog2 Ring Buffer" },
    },
  ];

  const history = telemetry.ipc.history_us ?? [];
  let cursorUs = 0;
  history.forEach((sampleUs, idx) => {
    const dur = safeDurationUs(sampleUs, 1);
    events.push({
      name: `IPC Burst #${idx + 1}`,
      cat: telemetry.fault_injected ? "qnx.ipc.fault" : "qnx.ipc",
      ph: "X",
      ts: cursorUs,
      dur,
      pid: 1,
      tid: 1,
      args: {
        latency_us: sampleUs,
        p50_us: telemetry.ipc.p50_us ?? telemetry.ipc.avg_us,
        p99_us: telemetry.ipc.p99_us,
        ewma_us: telemetry.ipc.ewma_us ?? telemetry.ipc.avg_us,
        fault_injected: telemetry.fault_injected,
      },
    });
    cursorUs += Math.max(500, Math.round(dur + 250));
  });

  if (telemetry.pulse) {
    events.push({
      name: "MsgSendPulse Avg Latency",
      cat: "qnx.pulse",
      ph: "X",
      ts: 0,
      dur: safeDurationUs(telemetry.pulse.avg_us, 1),
      pid: 1,
      tid: 2,
      args: {
        samples: telemetry.pulse.samples,
        avg_us: telemetry.pulse.avg_us,
        p99_us: telemetry.pulse.p99_us,
      },
    });
    events.push({
      name: "MsgSendPulse P99 Tail",
      cat: "qnx.pulse",
      ph: "X",
      ts: Math.max(
        100,
        Math.round(safeDurationUs(telemetry.pulse.avg_us, 1) + 50),
      ),
      dur: safeDurationUs(telemetry.pulse.p99_us, 1),
      pid: 1,
      tid: 2,
      args: {
        samples: telemetry.pulse.samples,
        p99_us: telemetry.pulse.p99_us,
      },
    });
  }

  events.push({
    name: `${telemetry.scheduler.rt_policy} Avg Wakeup Jitter`,
    cat: "qnx.scheduler.rt",
    ph: "X",
    ts: 0,
    dur: safeDurationUs(telemetry.scheduler.rt_jitter_avg_us, 1),
    pid: 2,
    tid: 1,
    args: {
      priority: telemetry.scheduler.rt_priority,
      periods: telemetry.scheduler.rt_periods ?? 0,
      deadline_misses: telemetry.scheduler.rt_deadline_misses ?? 0,
      miss_ratio: telemetry.scheduler.rt_miss_ratio ?? 0,
    },
  });

  events.push({
    name: `${telemetry.scheduler.rt_policy} Max Wakeup Jitter`,
    cat: "qnx.scheduler.rt",
    ph: "X",
    ts: 10_000,
    dur: safeDurationUs(telemetry.scheduler.rt_jitter_max_us, 1),
    pid: 2,
    tid: 1,
    args: {
      max_jitter_us: telemetry.scheduler.rt_jitter_max_us,
    },
  });

  events.push({
    name: `${telemetry.scheduler.norm_policy} Avg Wakeup Jitter`,
    cat: "qnx.scheduler.norm",
    ph: "X",
    ts: 0,
    dur: safeDurationUs(telemetry.scheduler.norm_jitter_avg_us, 1),
    pid: 2,
    tid: 2,
    args: {
      priority: telemetry.scheduler.norm_priority,
      periods: telemetry.scheduler.norm_periods ?? 0,
      deadline_misses: telemetry.scheduler.norm_deadline_misses ?? 0,
      miss_ratio: telemetry.scheduler.norm_miss_ratio ?? 0,
    },
  });

  events.push({
    name: `${telemetry.scheduler.norm_policy} Max Wakeup Jitter`,
    cat: "qnx.scheduler.norm",
    ph: "X",
    ts: 10_000,
    dur: safeDurationUs(telemetry.scheduler.norm_jitter_max_us, 1),
    pid: 2,
    tid: 2,
    args: {
      max_jitter_us: telemetry.scheduler.norm_jitter_max_us,
      stress_active: telemetry.stress_active,
      stress_priority: telemetry.stress_priority ?? 0,
    },
  });

  if ((telemetry.scheduler.norm_deadline_misses ?? 0) > 0) {
    events.push({
      name: "SCHED_OTHER Starvation Detected",
      cat: "qnx.scheduler.alert",
      ph: "i",
      ts: 10_000,
      pid: 2,
      tid: 2,
      s: "t",
      args: {
        misses: telemetry.scheduler.norm_deadline_misses ?? 0,
        periods: telemetry.scheduler.norm_periods ?? 0,
      },
    });
  }

  const pi = telemetry.prio_inversion;
  if (pi && pi.runs > 0 && pi.none_us > 0) {
    const noneDur = safeDurationUs(pi.none_us, 1);
    const inheritDur = safeDurationUs(pi.inherit_us, 1);
    events.push({
      name: "PTHREAD_PRIO_NONE (Priority Inversion)",
      cat: "qnx.pi_lab",
      ph: "X",
      ts: 0,
      dur: noneDur,
      pid: 3,
      tid: 1,
      args: {
        blocked_us: pi.none_us,
        runs: pi.runs,
      },
    });
    if (pi.inherit_us > 0) {
      events.push({
        name: "PTHREAD_PRIO_INHERIT (Mitigated)",
        cat: "qnx.pi_lab",
        ph: "X",
        ts: Math.round(noneDur + 2_000),
        dur: inheritDur,
        pid: 3,
        tid: 1,
        args: {
          blocked_us: pi.inherit_us,
          speedup_x: Number((pi.none_us / pi.inherit_us).toFixed(2)),
        },
      });
    }
  }

  events.push(
    {
      name: "IPC P99 Latency (us)",
      cat: "qnx.counter",
      ph: "C",
      ts: 0,
      pid: 4,
      tid: 0,
      args: { value: telemetry.ipc.p99_us },
    },
    {
      name: "IPC EWMA Latency (us)",
      cat: "qnx.counter",
      ph: "C",
      ts: 0,
      pid: 4,
      tid: 0,
      args: { value: telemetry.ipc.ewma_us ?? telemetry.ipc.avg_us },
    },
    {
      name: "Free RAM (MB)",
      cat: "qnx.counter",
      ph: "C",
      ts: 0,
      pid: 4,
      tid: 0,
      args: { value: Number((telemetry.memory.free_kb / 1024).toFixed(2)) },
    },
    {
      name: "ResMgr /dev/qnxpulse I/O",
      cat: "qnx.counter",
      ph: "C",
      ts: 0,
      pid: 4,
      tid: 0,
      args: {
        reads: telemetry.resmgr_reads,
        devctl_calls: telemetry.devctl_calls ?? 0,
      },
    },
  );

  const slogs = telemetry.slogs ?? [];
  const baseLogMs = slogs[0]?.timestamp_ms ?? telemetry.timestamp_ms;
  slogs.forEach((entry) => {
    const offsetUs = Math.max(0, (entry.timestamp_ms - baseLogMs) * 1000);
    events.push({
      name: entry.message,
      cat: "qnx.slog2",
      ph: "i",
      ts: offsetUs,
      pid: 4,
      tid: 1,
      s: "t",
      args: {
        severity: entry.severity,
        timestamp_ms: entry.timestamp_ms,
      },
    });
  });

  return {
    displayTimeUnit: "ns",
    traceEvents: events,
  };
}

export function downloadPerfettoTrace(
  telemetry: QnxTelemetry,
  targetUrl: string,
): void {
  const doc = buildPerfettoTrace(telemetry, targetUrl);
  const blob = new Blob([JSON.stringify(doc, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `qnx-pulse-perfetto-${Date.now()}.perfetto.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
