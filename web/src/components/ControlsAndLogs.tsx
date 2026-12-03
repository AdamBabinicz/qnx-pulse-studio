"use client";

import { useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Download,
  Flame,
  GitCompareArrows,
  Radio,
  RotateCcw,
  Terminal,
} from "lucide-react";
import type { Dictionary } from "@/i18n";
import {
  downloadPerfettoTrace,
  downloadTelemetryTrace,
  formatLogTime,
} from "@/lib/qnxClient";
import type { QnxTelemetry } from "@/types/qnx";

interface ControlsAndLogsProps {
  dict: Dictionary;
  telemetry: QnxTelemetry | null;
  targetUrl: string;
  isReplay: boolean;
  actionPending: boolean;
  prioLabPending: boolean;
  onSwitchToLive?: () => void;
  onTriggerStress: (prio: number) => void;
  onToggleFault: () => void;
  onRunPrioLab: () => void;
  onResetStats: () => void;
}

export function ControlsAndLogs({
  dict,
  telemetry,
  targetUrl,
  isReplay,
  actionPending,
  prioLabPending,
  onSwitchToLive,
  onTriggerStress,
  onToggleFault,
  onRunPrioLab,
  onResetStats,
}: ControlsAndLogsProps) {
  const [stressPrio, setStressPrio] = useState<9 | 10>(10);
  const slogs = telemetry ? [...telemetry.slogs].reverse() : [];
  const controlsDisabled = isReplay || !telemetry || actionPending;

  const getSeverityBadge = (severity: number) => {
    if (severity <= 1) {
      return {
        label: dict.slogs.severityCritical,
        cls: "bg-rose-600/15 text-rose-700 border-rose-500/30 dark:text-rose-300",
      };
    }
    if (severity === 2) {
      return {
        label: dict.slogs.severityError,
        cls: "bg-rose-500/15 text-rose-700 border-rose-500/30 dark:text-rose-300",
      };
    }
    if (severity === 3) {
      return {
        label: dict.slogs.severityWarning,
        cls: "bg-amber-500/15 text-amber-700 border-amber-500/30 dark:text-amber-300",
      };
    }
    return {
      label: dict.slogs.severityInfo,
      cls: "bg-cyan-500/10 text-cyan-700 border-cyan-500/30 dark:text-cyan-300",
    };
  };

  return (
    <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      {/* Interactive Target Controls */}
      <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            {dict.controls.title}
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {dict.controls.subtitle}
          </p>

          {isReplay && (
            <div className="mt-3 space-y-2 rounded-lg border border-cyan-500/30 bg-cyan-500/10 p-3 text-xs text-cyan-900 dark:text-cyan-200">
              <p className="font-medium leading-relaxed">
                {dict.controls.replayNotice}
              </p>
              {onSwitchToLive && (
                <button
                  type="button"
                  onClick={onSwitchToLive}
                  className="inline-flex items-center gap-1.5 rounded-md border border-cyan-500/40 bg-white px-2.5 py-1 text-[11px] font-semibold text-cyan-800 transition-colors hover:bg-cyan-50 dark:bg-slate-900 dark:text-cyan-300 dark:hover:bg-slate-800"
                >
                  <Radio className="h-3 w-3" />
                  <span>{dict.connection.switchLiveBtn}</span>
                </button>
              )}
            </div>
          )}

          {/* Stress RR Priority selector (9 vs 10 E3 Starvation) */}
          <div className="mt-4 space-y-1.5">
            <span className="block text-[11px] font-medium text-slate-600 dark:text-slate-300">
              {dict.controls.stressPrioLabel}
            </span>
            <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-slate-200 bg-slate-100 p-1 dark:border-slate-800 dark:bg-slate-950">
              <button
                type="button"
                disabled={isReplay}
                onClick={() => setStressPrio(9)}
                className={`rounded-md px-2 py-1.5 text-[11px] font-semibold transition-colors disabled:opacity-50 ${
                  stressPrio === 9
                    ? "bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                }`}
              >
                {dict.controls.stressPrio9}
              </button>
              <button
                type="button"
                disabled={isReplay}
                onClick={() => setStressPrio(10)}
                className={`rounded-md px-2 py-1.5 text-[11px] font-semibold transition-colors disabled:opacity-50 ${
                  stressPrio === 10
                    ? "bg-white text-amber-700 shadow-xs dark:bg-slate-800 dark:text-amber-300"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                }`}
              >
                {dict.controls.stressPrio10}
              </button>
            </div>
          </div>

          <div className="mt-3 space-y-2">
            <button
              type="button"
              disabled={controlsDisabled || Boolean(telemetry?.stress_active)}
              onClick={() => onTriggerStress(stressPrio)}
              className={`flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                telemetry?.stress_active
                  ? "border border-amber-500/40 bg-amber-500/15 text-amber-800 dark:text-amber-300"
                  : "bg-slate-900 text-white hover:bg-slate-800 dark:bg-cyan-500 dark:text-slate-950 dark:hover:bg-cyan-400"
              }`}
            >
              <Flame className="h-4 w-4" />
              <span>
                {telemetry?.stress_active
                  ? `${dict.controls.stressActive} (P${telemetry.stress_priority ?? stressPrio} · ${telemetry.stress_remaining_sec}s)`
                  : dict.controls.stressBtn}
              </span>
            </button>

            <button
              type="button"
              disabled={controlsDisabled || prioLabPending}
              onClick={onRunPrioLab}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-4 py-2 text-xs font-semibold text-cyan-800 transition-colors hover:bg-cyan-500/20 disabled:cursor-not-allowed disabled:opacity-50 dark:text-cyan-300"
            >
              <GitCompareArrows className="h-4 w-4" />
              <span>
                {prioLabPending
                  ? dict.controls.prioLabRunning
                  : dict.controls.prioLabBtn}
              </span>
            </button>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                disabled={controlsDisabled}
                onClick={onToggleFault}
                className={`flex w-full items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                  telemetry?.fault_injected
                    ? "border-rose-500/40 bg-rose-500/15 text-rose-700 hover:bg-rose-500/20 dark:text-rose-300"
                    : "border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800"
                }`}
              >
                {telemetry?.fault_injected ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">
                      {dict.controls.faultDisable}
                    </span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                    <span className="truncate">
                      {dict.controls.faultEnable}
                    </span>
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={controlsDisabled}
                onClick={onResetStats}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{dict.controls.resetBtn}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button
                type="button"
                disabled={!telemetry}
                onClick={() =>
                  telemetry && downloadTelemetryTrace(telemetry, targetUrl)
                }
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <Download className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{dict.controls.exportBtn}</span>
              </button>

              <button
                type="button"
                disabled={!telemetry}
                onClick={() =>
                  telemetry && downloadPerfettoTrace(telemetry, targetUrl)
                }
                className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-teal-500/30 bg-teal-500/10 px-3 py-2 text-xs font-semibold text-teal-800 transition-colors hover:bg-teal-500/20 disabled:cursor-not-allowed disabled:opacity-50 dark:text-teal-300"
              >
                <Activity className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  {dict.controls.exportPerfettoBtn}
                </span>
              </button>
            </div>
          </div>
        </div>

        <p className="mt-4 rounded-md border border-slate-100 bg-slate-50 px-3 py-2 font-mono text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-400">
          {dict.controls.devCommandHint}
        </p>
      </div>

      {/* Live slog2 Stream */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900 lg:col-span-2">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              {dict.slogs.title}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {dict.slogs.subtitle}
            </p>
          </div>
          <Terminal className="h-4 w-4 text-slate-400" aria-hidden="true" />
        </div>

        <div className="mt-4 max-h-72 overflow-y-auto rounded-lg border border-slate-100 bg-slate-50 p-2 font-mono text-xs dark:border-slate-800 dark:bg-slate-950/70">
          {slogs.length === 0 ? (
            <div className="flex h-36 items-center justify-center text-slate-600 dark:text-slate-400">
              {dict.slogs.empty}
            </div>
          ) : (
            <ul className="divide-y divide-slate-200/70 dark:divide-slate-800/80">
              {slogs.map((entry, idx) => {
                const sev = getSeverityBadge(entry.severity);
                return (
                  <li
                    key={`${entry.timestamp_ms}-${idx}`}
                    className="flex flex-wrap items-center gap-2 px-2 py-2"
                  >
                    <span className="text-[11px] text-slate-600 dark:text-slate-400">
                      {formatLogTime(entry.timestamp_ms)}
                    </span>
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${sev.cls}`}
                    >
                      {sev.label}
                    </span>
                    <span className="flex-1 break-all text-slate-800 dark:text-slate-200">
                      {entry.message}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
