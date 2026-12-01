import type {
  CopilotFinding,
  QnxTelemetry,
  SlaCheckItem,
  SlaEvaluation,
  SlaThresholds,
} from "../types/qnx";

export const DEFAULT_SLA_THRESHOLDS: SlaThresholds = {
  maxIpcP99Us: 500,
  maxIpcEwmaUs: 250,
  maxRtMissRatio: 0.01,
  maxRtJitterMaxUs: 10000,
};

export function evaluateSlaGate(
  telemetry: QnxTelemetry,
  thresholds: SlaThresholds = DEFAULT_SLA_THRESHOLDS,
): SlaEvaluation {
  const ipcP99 = telemetry.ipc.p99_us ?? 0;
  const ipcEwma = telemetry.ipc.ewma_us ?? telemetry.ipc.avg_us ?? 0;
  const rtPeriods = telemetry.scheduler.rt_periods ?? 0;
  const rtMisses = telemetry.scheduler.rt_deadline_misses ?? 0;
  const rtMissRatio =
    telemetry.scheduler.rt_miss_ratio ??
    (rtPeriods > 0 ? rtMisses / rtPeriods : 0);
  const rtJitterMax = telemetry.scheduler.rt_jitter_max_us ?? 0;

  const checks: SlaCheckItem[] = [
    {
      id: "ipcP99",
      passed: ipcP99 <= thresholds.maxIpcP99Us,
      actual: ipcP99,
      limit: thresholds.maxIpcP99Us,
      unit: "us",
    },
    {
      id: "ipcEwma",
      passed: ipcEwma <= thresholds.maxIpcEwmaUs,
      actual: ipcEwma,
      limit: thresholds.maxIpcEwmaUs,
      unit: "us",
    },
    {
      id: "rtMissRatio",
      passed: rtMissRatio <= thresholds.maxRtMissRatio,
      actual: Number((rtMissRatio * 100).toFixed(3)),
      limit: Number((thresholds.maxRtMissRatio * 100).toFixed(3)),
      unit: "%",
    },
    {
      id: "rtJitterMax",
      passed: rtJitterMax <= thresholds.maxRtJitterMaxUs,
      actual: rtJitterMax,
      limit: thresholds.maxRtJitterMaxUs,
      unit: "us",
    },
  ];

  const passCount = checks.filter((c) => c.passed).length;
  return {
    passed: passCount === checks.length,
    passCount,
    totalCount: checks.length,
    checks,
  };
}

function fmtUsCompact(us: number): string {
  if (us >= 1_000_000) return `${(us / 1_000_000).toFixed(2)}s`;
  if (us >= 1_000) return `${(us / 1_000).toFixed(1)}ms`;
  return `${us.toFixed(1)}us`;
}

export function diagnoseTelemetry(telemetry: QnxTelemetry): CopilotFinding[] {
  const findings: CopilotFinding[] = [];

  const p50 = telemetry.ipc.p50_us ?? telemetry.ipc.min_us ?? 0;
  const p99 = telemetry.ipc.p99_us ?? 0;
  const ewma = telemetry.ipc.ewma_us ?? telemetry.ipc.avg_us ?? 0;
  const devctlCount = telemetry.devctl_calls ?? 0;

  if (
    telemetry.fault_injected ||
    (p99 > 1000 && p99 > Math.max(p50, 1) * 10) ||
    ewma > 500
  ) {
    const tailRatio = (p99 / Math.max(p50, 1)).toFixed(0);
    findings.push({
      id: "ipcStall",
      severity: "critical",
      metricSummary: `P50=${fmtUsCompact(p50)} -> P99=${fmtUsCompact(p99)} (EWMA ${fmtUsCompact(ewma)})`,
      evidence: [
        `E1: IPC P99=${fmtUsCompact(p99)} (${tailRatio}x above P50 ${fmtUsCompact(p50)}, limit 500.0us)`,
        `E2: IPC EWMA=${fmtUsCompact(ewma)} (fault_injected=${String(telemetry.fault_injected)})`,
        `E3: /dev/qnxpulse samples=${telemetry.ipc.samples}, devctl_calls=${devctlCount}`,
      ],
      qnxApi: "MsgSend() / MsgReceive() / MsgReply()",
      sourcePath: "qnx-agent/src/ipc_bench.c",
      fixSnippet:
        "- usleep(15000); /* blocking handler stall */\n+ MsgReply(rcvid, EOK, &rep, sizeof(rep)); /* non-blocking fast path */",
      actionType: telemetry.fault_injected ? "clearFault" : "resetStats",
    });
  }

  const rtMiss = telemetry.scheduler.rt_deadline_misses ?? 0;
  const rtPeriods = telemetry.scheduler.rt_periods ?? 0;
  const rtMax = telemetry.scheduler.rt_jitter_max_us ?? 0;
  const rtPrio = telemetry.scheduler.rt_priority;

  if (rtMiss > 0) {
    findings.push({
      id: "rtOverrun",
      severity: "critical",
      metricSummary: `FIFO misses=${rtMiss}/${rtPeriods}, max=${fmtUsCompact(rtMax)}`,
      evidence: [
        `E1: SCHED_FIFO (prio ${rtPrio}) missed ${rtMiss}/${rtPeriods} periods`,
        `E2: Max wakeup jitter=${fmtUsCompact(rtMax)} (SLA limit 10.0ms)`,
      ],
      qnxApi: "ClockCycles() / timer_create(CLOCK_MONOTONIC)",
      sourcePath: "qnx-agent/src/ipc_bench.c",
      fixSnippet:
        "struct sched_param sp = { .sched_priority = 20 };\npthread_setschedparam(pthread_self(), SCHED_FIFO, &sp);",
      actionType: "resetStats",
    });
  }

  const normMiss = telemetry.scheduler.norm_deadline_misses ?? 0;
  const normPeriods = telemetry.scheduler.norm_periods ?? 0;
  const normMax = telemetry.scheduler.norm_jitter_max_us ?? 0;
  const normPrio = telemetry.scheduler.norm_priority;

  if (normMiss > 0 && rtMiss === 0) {
    findings.push({
      id: "otherStarvation",
      severity: "warning",
      metricSummary: `OTHER misses=${normMiss}/${normPeriods} (max ${fmtUsCompact(normMax)}) vs FIFO=0`,
      evidence: [
        `E1: SCHED_OTHER (prio ${normPrio}) misses=${normMiss}/${normPeriods}, max=${fmtUsCompact(normMax)}`,
        `E2: SCHED_FIFO (prio ${rtPrio}) misses=0/${rtPeriods} under identical CPU load`,
        `E3: stress_active=${String(telemetry.stress_active)} (prio=${telemetry.stress_priority ?? 9})`,
      ],
      qnxApi: "sched_setscheduler(..., SCHED_FIFO) / ThreadCtl()",
      sourcePath: "qnx-agent/src/ipc_bench.c",
      fixSnippet:
        "- pthread_setschedparam(tid, SCHED_OTHER, &low_sp);\n+ pthread_setschedparam(tid, SCHED_FIFO, &rt_prio20_sp);",
      actionType: "resetStats",
    });
  }

  const pi = telemetry.prio_inversion;
  if (pi && pi.none_us > 0 && pi.inherit_us > 0) {
    const speedup = pi.none_us / pi.inherit_us;
    if (speedup >= 2) {
      findings.push({
        id: "prioInversion",
        severity: "info",
        metricSummary: `PRIO_NONE=${fmtUsCompact(pi.none_us)} -> PRIO_INHERIT=${fmtUsCompact(pi.inherit_us)} (${speedup.toFixed(1)}x)`,
        evidence: [
          `E1: PTHREAD_PRIO_NONE blocked High (22) for ${fmtUsCompact(pi.none_us)}`,
          `E2: PTHREAD_PRIO_INHERIT reduced block to ${fmtUsCompact(pi.inherit_us)} (${speedup.toFixed(2)}x speedup)`,
          `E3: CPU-0 pinned Medium (15) preemption verified across ${pi.runs} lab run(s)`,
        ],
        qnxApi: "pthread_mutexattr_setprotocol(&attr, PTHREAD_PRIO_INHERIT)",
        sourcePath: "qnx-agent/src/ipc_bench.c",
        fixSnippet:
          "- pthread_mutexattr_setprotocol(&attr, PTHREAD_PRIO_NONE);\n+ pthread_mutexattr_setprotocol(&attr, PTHREAD_PRIO_INHERIT);",
        actionType: "runPrioLab",
      });
    }
  }

  const hotProc = [...telemetry.procs]
    .filter((p) => p.pid > 1 && (p.cpu_pct ?? 0) >= 25)
    .sort((a, b) => (b.cpu_pct ?? 0) - (a.cpu_pct ?? 0))[0];

  if (hotProc) {
    findings.push({
      id: "highProcessCpu",
      severity: "info",
      metricSummary: `${hotProc.name} (pid ${hotProc.pid}): ${(hotProc.cpu_pct ?? 0).toFixed(1)}% CPU`,
      evidence: [
        `E1: pid=${hotProc.pid} (${hotProc.name}) cpu=${(hotProc.cpu_pct ?? 0).toFixed(1)}%`,
        `E2: policy=${hotProc.policy} prio=${hotProc.priority} threads=${hotProc.threads}`,
      ],
      qnxApi: "devctl(fd, DCMD_PROC_INFO, &info, ...)",
      sourcePath: "qnx-agent/src/proc_and_slog.c",
      actionType: "none",
    });
  }

  if (findings.length === 0) {
    findings.push({
      id: "healthy",
      severity: "ok",
      metricSummary: `IPC P99=${fmtUsCompact(p99)}, RT misses=${rtMiss}/${rtPeriods}`,
      evidence: [
        `E1: IPC P50=${fmtUsCompact(p50)}, P99=${fmtUsCompact(p99)}, EWMA=${fmtUsCompact(ewma)}`,
        `E2: SCHED_FIFO misses=${rtMiss}/${rtPeriods}, max_jitter=${fmtUsCompact(rtMax)}`,
        `E3: /dev/qnxpulse reads=${telemetry.resmgr_reads}, devctl_calls=${devctlCount}`,
      ],
      qnxApi: "ClockCycles() + /dev/qnxpulse devctl() ABI v1",
      sourcePath: "qnx-agent/src/resmgr.c",
      actionType: "none",
    });
  }

  return findings;
}

export interface AbDeltaRow {
  key:
    | "ipcP50"
    | "ipcP99"
    | "ipcEwma"
    | "pulseAvg"
    | "rtMisses"
    | "normMisses"
    | "normMaxJitter";
  baseline: number;
  candidate: number;
  delta: number;
  unit: string;
}

export function computeAbComparison(
  baseline: QnxTelemetry,
  candidate: QnxTelemetry,
): AbDeltaRow[] {
  const bP50 = baseline.ipc.p50_us ?? baseline.ipc.avg_us;
  const cP50 = candidate.ipc.p50_us ?? candidate.ipc.avg_us;
  const bP99 = baseline.ipc.p99_us;
  const cP99 = candidate.ipc.p99_us;
  const bEwma = baseline.ipc.ewma_us ?? baseline.ipc.avg_us;
  const cEwma = candidate.ipc.ewma_us ?? candidate.ipc.avg_us;
  const bPulse = baseline.pulse?.avg_us ?? 0;
  const cPulse = candidate.pulse?.avg_us ?? 0;
  const bRtMiss = baseline.scheduler.rt_deadline_misses ?? 0;
  const cRtMiss = candidate.scheduler.rt_deadline_misses ?? 0;
  const bNormMiss = baseline.scheduler.norm_deadline_misses ?? 0;
  const cNormMiss = candidate.scheduler.norm_deadline_misses ?? 0;
  const bNormMax = baseline.scheduler.norm_jitter_max_us;
  const cNormMax = candidate.scheduler.norm_jitter_max_us;

  return [
    {
      key: "ipcP50",
      baseline: bP50,
      candidate: cP50,
      delta: cP50 - bP50,
      unit: "us",
    },
    {
      key: "ipcP99",
      baseline: bP99,
      candidate: cP99,
      delta: cP99 - bP99,
      unit: "us",
    },
    {
      key: "ipcEwma",
      baseline: bEwma,
      candidate: cEwma,
      delta: cEwma - bEwma,
      unit: "us",
    },
    {
      key: "pulseAvg",
      baseline: bPulse,
      candidate: cPulse,
      delta: cPulse - bPulse,
      unit: "us",
    },
    {
      key: "rtMisses",
      baseline: bRtMiss,
      candidate: cRtMiss,
      delta: cRtMiss - bRtMiss,
      unit: "",
    },
    {
      key: "normMisses",
      baseline: bNormMiss,
      candidate: cNormMiss,
      delta: cNormMiss - bNormMiss,
      unit: "",
    },
    {
      key: "normMaxJitter",
      baseline: bNormMax,
      candidate: cNormMax,
      delta: cNormMax - bNormMax,
      unit: "us",
    },
  ];
}
