"use client";

import {
  Activity,
  Clock,
  Cpu,
  HardDrive,
  ShieldAlert,
  Zap,
} from "lucide-react";
import type { Dictionary } from "@/i18n";
import { formatCyclesGhz, formatKbToMb, formatUptime } from "@/lib/qnxClient";
import type { QnxTelemetry } from "@/types/qnx";

interface MetricsOverviewProps {
  dict: Dictionary;
  telemetry: QnxTelemetry | null;
}

export function MetricsOverview({ dict, telemetry }: MetricsOverviewProps) {
  const history = telemetry?.ipc.history_us ?? [];
  const maxHist = history.length > 0 ? Math.max(...history, 1) : 1;

  const memTotal = telemetry?.memory.total_kb ?? 0;
  const memFree = telemetry?.memory.free_kb ?? 0;
  const memUsedPct =
    memTotal > 0
      ? Math.max(0, Math.min(100, ((memTotal - memFree) / memTotal) * 100))
      : 0;

  const rtAvg = telemetry?.scheduler.rt_jitter_avg_us ?? 0;
  const rtMax = telemetry?.scheduler.rt_jitter_max_us ?? 0;
  const normAvg = telemetry?.scheduler.norm_jitter_avg_us ?? 0;
  const normMax = telemetry?.scheduler.norm_jitter_max_us ?? 0;
  const jitterScaleMax = Math.max(rtMax, normMax, rtAvg, normAvg, 1);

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

  return (
    <section className="space-y-4">
      {/* KPI Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {/* IPC Latency */}
        <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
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
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-bold text-slate-900 dark:text-white">
              {telemetry ? `${telemetry.ipc.avg_us.toFixed(1)} µs` : "—"}
            </span>
            {telemetry?.fault_injected && (
              <span className="rounded bg-rose-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-rose-600 dark:text-rose-400">
                FAULT
              </span>
            )}
          </div>
          <p className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
            {telemetry
              ? `${dict.charts.min} ${telemetry.ipc.min_us.toFixed(1)} · ${dict.charts.p99} ${telemetry.ipc.p99_us.toFixed(1)} µs`
              : dict.kpi.ipcSub}
          </p>
        </div>

        {/* RT Jitter */}
        <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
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
          <div className="mt-2 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-bold text-slate-900 dark:text-white">
              {telemetry ? `${rtAvg.toFixed(1)} µs` : "—"}
            </span>
            {telemetry?.stress_active && (
              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                STRESS {telemetry.stress_remaining_sec}s
              </span>
            )}
          </div>
          <p className="mt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
            {telemetry
              ? `FIFO ${rtAvg.toFixed(0)} µs vs OTHER ${normAvg.toFixed(0)} µs`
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

        {/* Resource Manager & Target Meta */}
        <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
              {dict.kpi.resmgr}
            </span>
            <ShieldAlert className="h-4 w-4 shrink-0 text-teal-600 dark:text-teal-400" />
          </div>
          <div className="mt-2 flex flex-wrap items-baseline gap-2">
            <span className="font-mono text-2xl font-bold text-slate-900 dark:text-white">
              {telemetry ? telemetry.resmgr_reads : "—"}
            </span>
            <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
              {telemetry?.dev_path ?? "/dev/qnxpulse"}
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
          </div>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* IPC Latency Sparkline + Bars */}
        <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900 lg:col-span-2">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                {dict.charts.ipcTitle}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {dict.charts.ipcSubtitle}
              </p>
            </div>
            {telemetry && (
              <div className="flex flex-wrap gap-3 font-mono text-xs">
                <span className="text-slate-500 dark:text-slate-400">
                  {dict.charts.samples}:{" "}
                  <strong className="text-slate-900 dark:text-white">
                    {telemetry.ipc.samples.toLocaleString()}
                  </strong>
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  {dict.charts.max}:{" "}
                  <strong className="text-slate-900 dark:text-white">
                    {telemetry.ipc.max_us.toFixed(1)} µs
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
            <div className="mt-3 grid grid-cols-2 gap-2 text-center font-mono text-xs sm:grid-cols-4">
              <div className="rounded-md bg-slate-100 px-2 py-1.5 dark:bg-slate-800/70">
                <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                  {dict.charts.min}
                </span>
                <span className="font-semibold text-slate-900 dark:text-white">
                  {telemetry.ipc.min_us.toFixed(1)} µs
                </span>
              </div>
              <div className="rounded-md bg-slate-100 px-2 py-1.5 dark:bg-slate-800/70">
                <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                  {dict.charts.avg}
                </span>
                <span className="font-semibold text-slate-900 dark:text-white">
                  {telemetry.ipc.avg_us.toFixed(1)} µs
                </span>
              </div>
              <div className="rounded-md bg-slate-100 px-2 py-1.5 dark:bg-slate-800/70">
                <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                  {dict.charts.p99}
                </span>
                <span className="font-semibold text-slate-900 dark:text-white">
                  {telemetry.ipc.p99_us.toFixed(1)} µs
                </span>
              </div>
              <div className="rounded-md bg-slate-100 px-2 py-1.5 dark:bg-slate-800/70">
                <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                  {dict.charts.max}
                </span>
                <span className="font-semibold text-slate-900 dark:text-white">
                  {telemetry.ipc.max_us.toFixed(1)} µs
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
                    {telemetry ? `${rtAvg.toFixed(1)} µs` : "—"}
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
                <div className="flex justify-between font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  <span>
                    {dict.charts.avgLabel}: {rtAvg.toFixed(1)} µs
                  </span>
                  <span>
                    {dict.charts.maxLabel}: {rtMax.toFixed(1)} µs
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
                    {telemetry ? `${normAvg.toFixed(1)} µs` : "—"}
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
                <div className="flex justify-between font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  <span>
                    {dict.charts.avgLabel}: {normAvg.toFixed(1)} µs
                  </span>
                  <span>
                    {dict.charts.maxLabel}: {normMax.toFixed(1)} µs
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-5 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2.5 font-mono text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
            <div className="flex justify-between">
              <span>OS / Arch</span>
              <span className="font-semibold text-slate-900 dark:text-slate-200">
                {telemetry
                  ? `${telemetry.os_version} (${telemetry.arch})`
                  : "—"}
              </span>
            </div>
            <div className="mt-1 flex justify-between">
              <span>Hostname</span>
              <span className="font-semibold text-slate-900 dark:text-slate-200">
                {telemetry ? telemetry.hostname : "—"}
              </span>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
