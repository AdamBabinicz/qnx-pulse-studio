"use client";

import {
  Activity,
  AlertTriangle,
  Bot,
  CheckCircle2,
  Clock,
  Cpu,
  GitCompareArrows,
  HardDrive,
  Info,
  Code2,
  FileCode2,
  ShieldAlert,
  ShieldCheck,
  Zap,
} from "lucide-react";
import type { Dictionary } from "@/i18n";
import {
  formatCyclesGhz,
  formatKbToMb,
  formatUptime,
  formatUs,
} from "@/lib/qnxClient";
import {
  DEFAULT_SLA_THRESHOLDS,
  diagnoseTelemetry,
  evaluateSlaGate,
} from "@/lib/slaAndCopilot";
import type {
  CopilotActionType,
  QnxTelemetry,
  SlaCheckItem,
} from "@/types/qnx";

interface MetricsOverviewProps {
  dict: Dictionary;
  telemetry: QnxTelemetry | null;
  activeTraceLabel?: string;
  isExpectedStressFail?: boolean;
  onLoadBaseline?: () => void;
  canMutateTarget?: boolean;
  actionBusy?: boolean;
  onCopilotAction?: (action: CopilotActionType) => void;
}

export function MetricsOverview({
  dict,
  telemetry,
  activeTraceLabel,
  isExpectedStressFail = false,
  onLoadBaseline,
  canMutateTarget = false,
  actionBusy = false,
  onCopilotAction,
}: MetricsOverviewProps) {
  const history = telemetry?.ipc.history_us ?? [];
  const maxHist = history.length > 0 ? Math.max(...history, 1) : 1;

  const memTotal = telemetry?.memory.total_kb ?? 0;
  const memFree = telemetry?.memory.free_kb ?? 0;
  const memUsedPct =
    memTotal > 0
      ? Math.max(0, Math.min(100, ((memTotal - memFree) / memTotal) * 100))
      : 0;

  const ipcP50 = telemetry?.ipc.p50_us ?? telemetry?.ipc.avg_us ?? 0;
  const ipcEwma = telemetry?.ipc.ewma_us ?? telemetry?.ipc.avg_us ?? 0;

  const rtAvg = telemetry?.scheduler.rt_jitter_avg_us ?? 0;
  const rtMax = telemetry?.scheduler.rt_jitter_max_us ?? 0;
  const rtPeriods = telemetry?.scheduler.rt_periods ?? 0;
  const rtMisses = telemetry?.scheduler.rt_deadline_misses ?? 0;
  const rtMissRatio =
    telemetry?.scheduler.rt_miss_ratio ??
    (rtPeriods > 0 ? rtMisses / rtPeriods : 0);

  const normAvg = telemetry?.scheduler.norm_jitter_avg_us ?? 0;
  const normMax = telemetry?.scheduler.norm_jitter_max_us ?? 0;
  const normPeriods = telemetry?.scheduler.norm_periods ?? 0;
  const normMisses = telemetry?.scheduler.norm_deadline_misses ?? 0;
  const normMissRatio =
    telemetry?.scheduler.norm_miss_ratio ??
    (normPeriods > 0 ? normMisses / normPeriods : 0);

  const jitterScaleMax = Math.max(rtMax, normMax, rtAvg, normAvg, 1);

  const pi = telemetry?.prio_inversion;
  const piHasRuns = Boolean(pi && pi.runs > 0 && pi.none_us > 0);
  const piMaxUs = piHasRuns
    ? Math.max(pi?.none_us ?? 0, pi?.inherit_us ?? 0, 1)
    : 1;
  const piSpeedup =
    piHasRuns && pi && pi.inherit_us > 0 ? pi.none_us / pi.inherit_us : 0;

  const sla = telemetry
    ? evaluateSlaGate(telemetry, DEFAULT_SLA_THRESHOLDS)
    : null;
  const findings = telemetry ? diagnoseTelemetry(telemetry) : [];

  const chartW = 640;
  const chartH = 180;
  const padX = 16;
  const padY = 18;
  const plotW = chartW - padX * 2;
  const plotH = chartH - padY * 2;

  const polyPoints = history
    .map((val, idx) => {
      const x =
        history.length > 1
          ? padX + (idx / (history.length - 1)) * plotW
          : padX + plotW / 2;
      const y = padY + plotH - (val / maxHist) * plotH;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");

  const slaLabelMap: Record<SlaCheckItem["id"], string> = {
    ipcP99: dict.sla.checkIpcP99,
    ipcEwma: dict.sla.checkIpcEwma,
    rtMissRatio: dict.sla.checkRtMissRatio,
    rtJitterMax: dict.sla.checkRtJitterMax,
  };

  const copilotActionLabel = (action: CopilotActionType): string => {
    if (action === "clearFault") return dict.copilot.actionClearFault;
    if (action === "resetStats") return dict.copilot.actionResetStats;
    if (action === "runPrioLab") return dict.copilot.actionRunPrioLab;
    return "";
  };

  return (
    <section className="space-y-4">
      {/* KPI Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {/* IPC Latency */}
        <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-xs font-medium text-slate-500 dark:text-slate-400">
              {dict.kpi.ipcAvg}
            </span>
            <Zap
              className={`h-4 w-4 shrink-0 ${
                telemetry?.fault_injected
                  ? "text-rose-500"
                  : "text-cyan-600 dark:text-cyan-400"
              }`}
            />
          </div>
          {activeTraceLabel && (
            <span className="mt-1 inline-block max-w-full truncate rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-cyan-700 dark:text-cyan-300">
              {dict.kpi.activeSourcePrefix}: {activeTraceLabel}
            </span>
          )}
          <div className="mt-2 flex flex-wrap items-baseline gap-2">
            <span className="font-mono text-2xl font-bold text-slate-900 dark:text-white">
              {telemetry ? formatUs(telemetry.ipc.avg_us) : "—"}
            </span>
            {telemetry?.fault_injected && (
              <span className="rounded bg-rose-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-rose-600 dark:text-rose-400">
                FAULT
              </span>
            )}
          </div>
          <p className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
            {telemetry
              ? `${dict.kpi.p50} ${formatUs(ipcP50)} · ${dict.kpi.ewma} ${formatUs(ipcEwma)} · ${dict.charts.p99} ${formatUs(telemetry.ipc.p99_us)}`
              : dict.kpi.ipcSub}
          </p>
        </div>

        {/* RT Jitter */}
        <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-xs font-medium text-slate-500 dark:text-slate-400">
              {dict.kpi.rtJitter}
            </span>
            <Activity
              className={`h-4 w-4 shrink-0 ${
                telemetry?.stress_active
                  ? "text-amber-500"
                  : "text-emerald-600 dark:text-emerald-400"
              }`}
            />
          </div>
          {activeTraceLabel && (
            <span className="mt-1 inline-block max-w-full truncate rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-cyan-700 dark:text-cyan-300">
              {dict.kpi.activeSourcePrefix}: {activeTraceLabel}
            </span>
          )}
          <div className="mt-2 flex flex-wrap items-baseline gap-2">
            <span className="font-mono text-2xl font-bold text-slate-900 dark:text-white">
              {telemetry ? formatUs(rtAvg) : "—"}
            </span>
            {telemetry?.stress_active && (
              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                STRESS P{telemetry.stress_priority ?? 9} ·{" "}
                {telemetry.stress_remaining_sec}s
              </span>
            )}
          </div>
          <p className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
            {telemetry
              ? `FIFO ${rtMisses}/${rtPeriods} miss · OTHER ${normMisses}/${normPeriods} miss`
              : dict.kpi.rtSub}
          </p>
        </div>

        {/* Memory Free */}
        <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {dict.kpi.memory}
            </span>
            <HardDrive className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400" />
          </div>
          <div className="mt-2 flex flex-wrap items-baseline gap-2">
            <span className="font-mono text-2xl font-bold text-slate-900 dark:text-white">
              {telemetry ? formatKbToMb(memFree) : "—"}
            </span>
            {telemetry && (
              <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                / {formatKbToMb(memTotal)}
              </span>
            )}
          </div>
          <p className="mt-1 font-mono text-[10px] text-slate-500 dark:text-slate-400">
            {dict.kpi.memorySub}
          </p>
          <div className="mt-2">
            <svg
              viewBox="0 0 100 6"
              preserveAspectRatio="none"
              className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"
              aria-hidden="true"
            >
              <rect
                x={0}
                y={0}
                width={memUsedPct}
                height={6}
                rx={3}
                className="fill-indigo-600 dark:fill-indigo-400"
              />
            </svg>
          </div>
        </div>

        {/* Resource Manager & Native Pulses */}
        <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {dict.kpi.resmgr}
            </span>
            <ShieldAlert className="h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400" />
          </div>
          <div className="mt-2 flex flex-wrap items-baseline gap-2">
            <span className="font-mono text-2xl font-bold text-slate-900 dark:text-white">
              {telemetry?.pulse
                ? formatUs(telemetry.pulse.avg_us)
                : telemetry
                  ? telemetry.resmgr_reads
                  : "—"}
            </span>
            <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
              {telemetry?.pulse
                ? `${dict.kpi.pulseAvg} (${telemetry.pulse.samples})`
                : (telemetry?.dev_path ?? "/dev/qnxpulse")}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3 w-3" />
              {telemetry ? formatUptime(telemetry.uptime_sec) : "—"}
            </span>
            <span className="inline-flex items-center gap-1">
              <Cpu className="h-3 w-3" />
              {telemetry ? formatCyclesGhz(telemetry.cycles_per_sec) : "—"}
            </span>
            {telemetry?.pulse && (
              <span>P99 {formatUs(telemetry.pulse.p99_us)}</span>
            )}
            {telemetry && (
              <span>
                {telemetry.resmgr_reads} {dict.kpi.resmgrReads} ·{" "}
                {telemetry.devctl_calls ?? 0} {dict.kpi.devctlCalls}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* IPC Latency Sparkline + Bars */}
        <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900 lg:col-span-2">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  {dict.charts.ipcTitle}
                </h2>
                {activeTraceLabel && (
                  <span className="rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-cyan-700 dark:text-cyan-300">
                    {activeTraceLabel}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {dict.charts.ipcSubtitle}
              </p>
            </div>
            {telemetry && (
              <div className="flex flex-wrap gap-3 font-mono text-xs">
                <span className="text-slate-500 dark:text-slate-400">
                  {dict.charts.samples}:{" "}
                  <strong className="text-slate-900 dark:text-white">
                    {telemetry.ipc.samples.toLocaleString("en-US")}
                  </strong>
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  {dict.charts.max}:{" "}
                  <strong className="text-slate-900 dark:text-white">
                    {formatUs(telemetry.ipc.max_us)}
                  </strong>
                </span>
              </div>
            )}
          </div>

          <div className="mt-4 rounded-lg border border-slate-100 bg-slate-50 p-2 dark:border-slate-800 dark:bg-slate-950/60">
            {history.length > 0 ? (
              <svg
                viewBox={`0 0 ${chartW} ${chartH}`}
                className="h-44 w-full"
                role="img"
                aria-label={dict.charts.ipcTitle}
              >
                {/* Gridlines */}
                {[0.25, 0.5, 0.75, 1].map((ratio) => {
                  const y = padY + plotH - ratio * plotH;
                  return (
                    <line
                      key={ratio}
                      x1={padX}
                      y1={y}
                      x2={chartW - padX}
                      y2={y}
                      strokeDasharray="4 4"
                      className="stroke-slate-200 dark:stroke-slate-800"
                    />
                  );
                })}
                {/* Bars */}
                {history.map((val, idx) => {
                  const barSlot = plotW / Math.max(history.length, 1);
                  const barW = Math.max(4, barSlot * 0.55);
                  const x =
                    history.length > 1
                      ? padX + (idx / (history.length - 1)) * plotW - barW / 2
                      : padX + plotW / 2 - barW / 2;
                  const barH = Math.max(2, (val / maxHist) * plotH);
                  const y = padY + plotH - barH;
                  return (
                    <rect
                      key={`${idx}-${val}`}
                      x={x}
                      y={y}
                      width={barW}
                      height={barH}
                      rx={2}
                      className={
                        telemetry?.fault_injected
                          ? "fill-rose-500/25 dark:fill-rose-400/25"
                          : "fill-cyan-500/20 dark:fill-cyan-400/20"
                      }
                    />
                  );
                })}
                {/* Polyline trend */}
                <polyline
                  fill="none"
                  strokeWidth={2.5}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={polyPoints}
                  className={
                    telemetry?.fault_injected
                      ? "stroke-rose-600 dark:stroke-rose-400"
                      : "stroke-cyan-600 dark:stroke-cyan-400"
                  }
                />
                {/* Data points */}
                {history.map((val, idx) => {
                  const cx =
                    history.length > 1
                      ? padX + (idx / (history.length - 1)) * plotW
                      : padX + plotW / 2;
                  const cy = padY + plotH - (val / maxHist) * plotH;
                  return (
                    <circle
                      key={`pt-${idx}`}
                      cx={cx}
                      cy={cy}
                      r={2.8}
                      className={
                        telemetry?.fault_injected
                          ? "fill-rose-600 dark:fill-rose-400"
                          : "fill-cyan-600 dark:fill-cyan-300"
                      }
                    />
                  );
                })}
              </svg>
            ) : (
              <div className="flex h-44 items-center justify-center text-xs text-slate-500 dark:text-slate-400">
                {dict.charts.noData}
              </div>
            )}
          </div>

          {telemetry && (
            <div className="mt-3 grid grid-cols-2 gap-2 text-center font-mono text-xs sm:grid-cols-3 xl:grid-cols-6">
              <div className="rounded-md bg-slate-100 px-2 py-1.5 dark:bg-slate-800/70">
                <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                  {dict.charts.min}
                </span>
                <span className="font-semibold text-slate-900 dark:text-white">
                  {formatUs(telemetry.ipc.min_us)}
                </span>
              </div>
              <div className="rounded-md bg-slate-100 px-2 py-1.5 dark:bg-slate-800/70">
                <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                  {dict.charts.p50}
                </span>
                <span className="font-semibold text-slate-900 dark:text-white">
                  {formatUs(ipcP50)}
                </span>
              </div>
              <div className="rounded-md bg-slate-100 px-2 py-1.5 dark:bg-slate-800/70">
                <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                  {dict.charts.avg}
                </span>
                <span className="font-semibold text-slate-900 dark:text-white">
                  {formatUs(telemetry.ipc.avg_us)}
                </span>
              </div>
              <div className="rounded-md bg-slate-100 px-2 py-1.5 dark:bg-slate-800/70">
                <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                  {dict.charts.ewma}
                </span>
                <span className="font-semibold text-slate-900 dark:text-white">
                  {formatUs(ipcEwma)}
                </span>
              </div>
              <div className="rounded-md bg-slate-100 px-2 py-1.5 dark:bg-slate-800/70">
                <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                  {dict.charts.p99}
                </span>
                <span className="font-semibold text-slate-900 dark:text-white">
                  {formatUs(telemetry.ipc.p99_us)}
                </span>
              </div>
              <div className="rounded-md bg-slate-100 px-2 py-1.5 dark:bg-slate-800/70">
                <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                  {dict.charts.max}
                </span>
                <span className="font-semibold text-slate-900 dark:text-white">
                  {formatUs(telemetry.ipc.max_us)}
                </span>
              </div>
            </div>
          )}
        </div>

        {/* Real-Time Scheduler Comparison */}
        <div className="flex min-w-0 flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              {dict.charts.schedTitle}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {dict.charts.schedSubtitle}
            </p>

            <div className="mt-5 space-y-5">
              {/* SCHED_FIFO */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                    {dict.charts.fifoLabel}
                  </span>
                  <span className="font-mono text-slate-600 dark:text-slate-300">
                    {telemetry ? formatUs(rtAvg) : "—"}
                  </span>
                </div>
                <svg
                  viewBox="0 0 240 14"
                  preserveAspectRatio="none"
                  className="h-3 w-full overflow-hidden rounded bg-slate-100 dark:bg-slate-800"
                >
                  <rect
                    x={0}
                    y={0}
                    width={(rtAvg / jitterScaleMax) * 240}
                    height={14}
                    rx={3}
                    className="fill-emerald-500 dark:fill-emerald-400"
                  />
                </svg>
                <div className="flex flex-wrap justify-between gap-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  <span>
                    {dict.charts.avgLabel}: {formatUs(rtAvg)}
                  </span>
                  <span>
                    {dict.charts.maxLabel}: {formatUs(rtMax)}
                  </span>
                </div>
                <div className="flex flex-wrap justify-between gap-1 font-mono text-[11px]">
                  <span className="text-slate-500 dark:text-slate-400">
                    {dict.charts.periods}: {rtPeriods}
                  </span>
                  <span
                    className={
                      rtMisses > 0
                        ? "font-semibold text-rose-600 dark:text-rose-400"
                        : "font-semibold text-emerald-600 dark:text-emerald-400"
                    }
                  >
                    {dict.charts.misses}: {rtMisses} (
                    {(rtMissRatio * 100).toFixed(1)}%)
                  </span>
                </div>
              </div>

              {/* SCHED_OTHER */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-mono font-semibold text-amber-700 dark:text-amber-400">
                    {dict.charts.otherLabel}
                  </span>
                  <span className="font-mono text-slate-600 dark:text-slate-300">
                    {telemetry ? formatUs(normAvg) : "—"}
                  </span>
                </div>
                <svg
                  viewBox="0 0 240 14"
                  preserveAspectRatio="none"
                  className="h-3 w-full overflow-hidden rounded bg-slate-100 dark:bg-slate-800"
                >
                  <rect
                    x={0}
                    y={0}
                    width={(normAvg / jitterScaleMax) * 240}
                    height={14}
                    rx={3}
                    className="fill-amber-500 dark:fill-amber-400"
                  />
                </svg>
                <div className="flex flex-wrap justify-between gap-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  <span>
                    {dict.charts.avgLabel}: {formatUs(normAvg)}
                  </span>
                  <span>
                    {dict.charts.maxLabel}: {formatUs(normMax)}
                  </span>
                </div>
                <div className="flex flex-wrap justify-between gap-1 font-mono text-[11px]">
                  <span className="text-slate-500 dark:text-slate-400">
                    {dict.charts.periods}: {normPeriods}
                  </span>
                  <span
                    className={
                      normMisses > 0
                        ? "font-semibold text-amber-600 dark:text-amber-400"
                        : "text-slate-500 dark:text-slate-400"
                    }
                  >
                    {dict.charts.misses}: {normMisses} (
                    {(normMissRatio * 100).toFixed(1)}%)
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-5 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2.5 font-mono text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
            <div className="flex justify-between gap-2">
              <span>{dict.charts.osArchLabel}</span>
              <span className="truncate font-semibold text-slate-900 dark:text-slate-200">
                {telemetry
                  ? `${telemetry.os_version} (${telemetry.arch})`
                  : "—"}
              </span>
            </div>
            <div className="mt-1 flex justify-between gap-2">
              <span>{dict.charts.hostnameLabel}</span>
              <span className="truncate font-semibold text-slate-900 dark:text-slate-200">
                {telemetry ? telemetry.hostname : "—"}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Priority Inversion Lab & Determinism SLA Gate */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Priority Inversion Lab */}
        <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex items-start gap-2.5">
              <GitCompareArrows className="mt-0.5 h-4 w-4 shrink-0 text-cyan-600 dark:text-cyan-400" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  {dict.charts.prioInvTitle}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {dict.charts.prioInvSubtitle}
                </p>
              </div>
            </div>
            {piHasRuns && piSpeedup > 0 && (
              <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-xs font-bold text-emerald-700 dark:text-emerald-300">
                {dict.charts.prioInvSpeedup}: {piSpeedup.toFixed(2)}x
              </span>
            )}
          </div>

          {piHasRuns && pi ? (
            <div className="mt-4 space-y-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between font-mono text-xs">
                  <span className="font-semibold text-rose-700 dark:text-rose-400">
                    {dict.charts.prioInvNone}
                  </span>
                  <span className="font-bold text-slate-900 dark:text-white">
                    {formatUs(pi.none_us)}
                  </span>
                </div>
                <svg
                  viewBox="0 0 240 12"
                  preserveAspectRatio="none"
                  className="h-3 w-full overflow-hidden rounded bg-slate-100 dark:bg-slate-800"
                >
                  <rect
                    x={0}
                    y={0}
                    width={(pi.none_us / piMaxUs) * 240}
                    height={12}
                    rx={3}
                    className="fill-rose-500 dark:fill-rose-400"
                  />
                </svg>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between font-mono text-xs">
                  <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                    {dict.charts.prioInvInherit}
                  </span>
                  <span className="font-bold text-slate-900 dark:text-white">
                    {formatUs(pi.inherit_us)}
                  </span>
                </div>
                <svg
                  viewBox="0 0 240 12"
                  preserveAspectRatio="none"
                  className="h-3 w-full overflow-hidden rounded bg-slate-100 dark:bg-slate-800"
                >
                  <rect
                    x={0}
                    y={0}
                    width={(pi.inherit_us / piMaxUs) * 240}
                    height={12}
                    rx={3}
                    className="fill-emerald-500 dark:fill-emerald-400"
                  />
                </svg>
              </div>
            </div>
          ) : (
            <div className="mt-4 rounded-lg border border-dashed border-slate-200 bg-slate-50 px-4 py-6 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
              {dict.charts.prioInvNotRun}
            </div>
          )}
        </div>

        {/* Determinism SLA Gate */}
        <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex items-start gap-2.5">
              {sla?.passed ? (
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : isExpectedStressFail ? (
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              ) : (
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
              )}
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  {dict.sla.title}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {dict.sla.subtitle}
                </p>
              </div>
            </div>
            {sla && (
              <span
                className={`rounded-md border px-2 py-0.5 font-mono text-xs font-bold ${
                  sla.passed
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : isExpectedStressFail
                      ? "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                      : "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                }`}
              >
                {sla.passed
                  ? dict.sla.passBadge
                  : isExpectedStressFail
                    ? dict.sla.failExpectedBadge
                    : dict.sla.failBadge}{" "}
                ({sla.passCount}/{sla.totalCount})
              </span>
            )}
          </div>

          {sla && !sla.passed && isExpectedStressFail && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
              <span className="min-w-0 flex-1">
                {dict.sla.expectedStressNote}
              </span>
              {onLoadBaseline && (
                <button
                  type="button"
                  onClick={onLoadBaseline}
                  className="shrink-0 rounded-md border border-emerald-500/40 bg-white px-2.5 py-1 font-mono text-[11px] font-semibold text-emerald-700 transition-colors hover:bg-emerald-50 dark:bg-slate-900 dark:text-emerald-300 dark:hover:bg-slate-800"
                >
                  {dict.sla.loadBaselineBtn}
                </button>
              )}
            </div>
          )}

          {sla ? (
            <div className="mt-4 space-y-3">
              {sla.checks.map((chk) => {
                const ratioPct =
                  chk.limit > 0
                    ? Math.min(100, Math.max(4, (chk.actual / chk.limit) * 100))
                    : 100;
                const actualText =
                  chk.unit === "%"
                    ? `${chk.actual.toFixed(2)}%`
                    : formatUs(chk.actual);
                const limitText =
                  chk.unit === "%"
                    ? `${chk.limit.toFixed(2)}%`
                    : formatUs(chk.limit);

                return (
                  <div key={chk.id} className="space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-slate-700 dark:text-slate-200">
                        {slaLabelMap[chk.id]}
                      </span>
                      <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                        <strong
                          className={
                            chk.passed
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-rose-600 dark:text-rose-400"
                          }
                        >
                          {actualText}
                        </strong>{" "}
                        / {dict.sla.limitPrefix} {limitText}
                      </span>
                    </div>
                    <svg
                      viewBox="0 0 240 8"
                      preserveAspectRatio="none"
                      className="h-2 w-full overflow-hidden rounded bg-slate-100 dark:bg-slate-800"
                    >
                      <rect
                        x={0}
                        y={0}
                        width={(ratioPct / 100) * 240}
                        height={8}
                        rx={2}
                        className={
                          chk.passed
                            ? "fill-emerald-500 dark:fill-emerald-400"
                            : "fill-rose-500 dark:fill-rose-400"
                        }
                      />
                    </svg>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="mt-4 rounded-lg border border-dashed border-slate-200 bg-slate-50 px-4 py-6 text-center text-xs text-slate-500 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
              {dict.charts.noData}
            </div>
          )}
        </div>
      </div>

      {/* Pulse Copilot Diagnostics */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-start gap-2.5">
          <Bot className="mt-0.5 h-4 w-4 shrink-0 text-cyan-600 dark:text-cyan-400" />
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              {dict.copilot.title}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {dict.copilot.subtitle}
            </p>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
          {findings.map((finding) => {
            const copy = dict.copilot.findings[finding.id];
            const cardColors =
              finding.severity === "critical"
                ? "border-rose-500/30 bg-rose-500/5"
                : finding.severity === "warning"
                  ? "border-amber-500/30 bg-amber-500/5"
                  : finding.severity === "info"
                    ? "border-cyan-500/30 bg-cyan-500/5"
                    : "border-emerald-500/30 bg-emerald-500/5";
            const icon =
              finding.severity === "critical" ? (
                <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
              ) : finding.severity === "warning" ? (
                <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              ) : finding.severity === "info" ? (
                <Info className="h-4 w-4 shrink-0 text-cyan-600 dark:text-cyan-400" />
              ) : (
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              );

            return (
              <div
                key={finding.id}
                className={`flex flex-col justify-between gap-2.5 rounded-lg border p-3.5 ${cardColors}`}
              >
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {icon}
                      <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                        {copy.title}
                      </h3>
                    </div>
                    <span className="rounded bg-black/5 px-1.5 py-0.5 font-mono text-[10px] text-slate-700 dark:bg-white/10 dark:text-slate-200">
                      {finding.metricSummary}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    {copy.detail}
                  </p>

                  {finding.evidence.length > 0 && (
                    <div className="rounded-md border border-slate-200/80 bg-white/70 p-2 dark:border-slate-800 dark:bg-slate-950/60">
                      <span className="block text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                        {dict.copilot.evidenceLabel}
                      </span>
                      <ul className="mt-1 space-y-0.5 font-mono text-[10.5px] text-slate-700 dark:text-slate-300">
                        {finding.evidence.map((ev) => (
                          <li key={ev} className="break-words">
                            {ev}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px]">
                    <span className="inline-flex items-center gap-1 rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 text-cyan-800 dark:text-cyan-300">
                      <Code2 className="h-3 w-3 shrink-0" />
                      {dict.copilot.qnxApiLabel}: {finding.qnxApi}
                    </span>
                    <span className="inline-flex items-center gap-1 rounded border border-slate-300 bg-slate-100 px-1.5 py-0.5 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                      <FileCode2 className="h-3 w-3 shrink-0" />
                      {dict.copilot.sourceLabel}: {finding.sourcePath}
                    </span>
                  </div>

                  {finding.fixSnippet && (
                    <div className="rounded-md border border-slate-200 bg-slate-900 p-2 text-slate-100 dark:border-slate-700 dark:bg-slate-950">
                      <span className="block text-[10px] font-semibold uppercase tracking-wide text-cyan-400">
                        {dict.copilot.patchLabel}
                      </span>
                      <pre className="mt-1 overflow-x-auto font-mono text-[10.5px] leading-relaxed">
                        {finding.fixSnippet}
                      </pre>
                    </div>
                  )}

                  <p className="text-[11px] font-medium text-slate-700 dark:text-slate-200">
                    {copy.recommendation}
                  </p>
                </div>

                {canMutateTarget &&
                  onCopilotAction &&
                  finding.actionType !== "none" && (
                    <div className="pt-1">
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={() => onCopilotAction(finding.actionType)}
                        className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 transition-colors hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800"
                      >
                        {copilotActionLabel(finding.actionType)}
                      </button>
                    </div>
                  )}

                {!canMutateTarget &&
                  onLoadBaseline &&
                  finding.severity !== "ok" &&
                  finding.actionType !== "none" && (
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={onLoadBaseline}
                        className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 transition-colors hover:bg-emerald-500/20 dark:text-emerald-300"
                      >
                        <ShieldCheck className="h-3.5 w-3.5" />
                        <span>{dict.copilot.replayVerifyBtn}</span>
                      </button>
                    </div>
                  )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Native QNX 8.0 Kernel & Tooling Proof Strip */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-start gap-2.5">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                {dict.proof.title}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {dict.proof.subtitle}
              </p>
            </div>
          </div>
          <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
            {telemetry?.os_version ?? dict.proof.badge}
          </span>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { label: dict.proof.items.resmgr, src: "qnx-agent/src/resmgr.c" },
            {
              label: dict.proof.items.devctl,
              src: "qnx-agent/src/pulse_devctl.h",
            },
            { label: dict.proof.items.ipc, src: "qnx-agent/src/ipc_bench.c" },
            { label: dict.proof.items.clock, src: "qnx-agent/src/ipc_bench.c" },
            { label: dict.proof.items.sched, src: "qnx-agent/src/ipc_bench.c" },
            { label: dict.proof.items.pi, src: "qnx-agent/src/ipc_bench.c" },
            {
              label: dict.proof.items.proc,
              src: "qnx-agent/src/proc_and_slog.c",
            },
            { label: dict.proof.items.mcp, src: "mcp/qnx-pulse-mcp.mjs" },
          ].map((item) => (
            <div
              key={item.label}
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 dark:border-slate-800 dark:bg-slate-950/60"
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span className="truncate">{item.label}</span>
              </div>
              <div className="mt-0.5 truncate font-mono text-[10px] text-slate-500 dark:text-slate-400">
                {item.src}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
