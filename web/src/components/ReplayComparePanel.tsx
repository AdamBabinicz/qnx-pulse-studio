"use client";

import { useRef, useState } from "react";
import { GitCompareArrows, History, Upload } from "lucide-react";
import type { Dictionary } from "@/i18n";
import {
  BUILTIN_REPLAY_PRESETS,
  parseUploadedTraceJson,
} from "@/data/replaySamples";
import { formatUs } from "@/lib/qnxClient";
import { computeAbComparison } from "@/lib/slaAndCopilot";
import type { TelemetrySampleEnvelope } from "@/types/qnx";

export type ReplaySelectionId = "baseline" | "stress" | "fault" | "uploaded";

interface ReplayComparePanelProps {
  dict: Dictionary;
  selectedId: ReplaySelectionId;
  uploadedTrace: TelemetrySampleEnvelope | null;
  onSelectTrace: (id: ReplaySelectionId) => void;
  onUploadTrace: (envelope: TelemetrySampleEnvelope) => void;
}

export function ReplayComparePanel({
  dict,
  selectedId,
  uploadedTrace,
  onSelectTrace,
  onUploadTrace,
}: ReplayComparePanelProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [compareA, setCompareA] = useState<ReplaySelectionId>("baseline");
  const [compareB, setCompareB] = useState<ReplaySelectionId>("stress");

  const presetLabel = (id: "baseline" | "stress" | "fault"): string => {
    if (id === "baseline") return dict.replay.presetBaseline;
    if (id === "stress") return dict.replay.presetStress;
    return dict.replay.presetFault;
  };

  const resolveEnvelope = (
    id: ReplaySelectionId,
  ): TelemetrySampleEnvelope | null => {
    if (id === "uploaded") {
      return uploadedTrace;
    }
    return BUILTIN_REPLAY_PRESETS.find((p) => p.id === id)?.envelope ?? null;
  };

  const handleFileChange = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseUploadedTraceJson(text, file.name);
      if (!parsed) {
        setUploadError(dict.replay.uploadError);
        return;
      }
      setUploadError(null);
      onUploadTrace(parsed);
      setCompareB("uploaded");
    } catch {
      setUploadError(dict.replay.uploadError);
    }
  };

  const envA = resolveEnvelope(compareA);
  const envB = resolveEnvelope(compareB);
  const abRows =
    envA && envB ? computeAbComparison(envA.telemetry, envB.telemetry) : [];

  const availableOptions: Array<{ id: ReplaySelectionId; label: string }> = [
    ...BUILTIN_REPLAY_PRESETS.map((p) => ({
      id: p.id as ReplaySelectionId,
      label: presetLabel(p.id),
    })),
    ...(uploadedTrace
      ? [
          {
            id: "uploaded" as ReplaySelectionId,
            label: uploadedTrace.label ?? "Uploaded Trace",
          },
        ]
      : []),
  ];

  const formatMetric = (value: number, unit: string): string => {
    if (unit === "us") {
      return formatUs(value);
    }
    return String(Math.round(value));
  };

  const formatDelta = (delta: number, unit: string): string => {
    if (delta === 0) {
      return unit === "us" ? "0.0 µs" : "0";
    }
    const sign = delta > 0 ? "+" : "-";
    if (unit === "us") {
      return `${sign}${formatUs(Math.abs(delta))}`;
    }
    return `${sign}${Math.round(Math.abs(delta))}`;
  };

  return (
    <section className="space-y-4 rounded-xl border border-cyan-500/30 bg-white p-5 shadow-xs dark:border-cyan-500/20 dark:bg-slate-900">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <History className="mt-0.5 h-4 w-4 shrink-0 text-cyan-600 dark:text-cyan-400" />
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              {dict.replay.title}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {dict.replay.subtitle}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            onChange={handleFileChange}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <Upload className="h-3.5 w-3.5" />
            <span>{dict.replay.uploadBtn}</span>
          </button>
        </div>
      </div>

      {uploadError && (
        <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-700 dark:text-rose-300">
          {uploadError}
        </div>
      )}

      {/* Trace selector chips */}
      <div className="flex flex-wrap gap-2">
        {BUILTIN_REPLAY_PRESETS.map((preset) => {
          const active = selectedId === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => {
                onSelectTrace(preset.id);
                if (preset.id !== compareA) {
                  setCompareB(preset.id);
                }
              }}
              className={`rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                active
                  ? "border-cyan-500 bg-cyan-500/15 font-semibold text-cyan-900 dark:border-cyan-400 dark:text-cyan-200"
                  : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300 dark:hover:bg-slate-800"
              }`}
            >
              <span className="block">{presetLabel(preset.id)}</span>
              <span className="mt-0.5 block font-mono text-[10px] text-slate-500 dark:text-slate-400">
                P99 {formatUs(preset.envelope.telemetry.ipc.p99_us)} ·{" "}
                {preset.envelope.telemetry.os_version}
              </span>
            </button>
          );
        })}

        {uploadedTrace && (
          <button
            type="button"
            onClick={() => onSelectTrace("uploaded")}
            className={`rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
              selectedId === "uploaded"
                ? "border-cyan-500 bg-cyan-500/15 font-semibold text-cyan-900 dark:border-cyan-400 dark:text-cyan-200"
                : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300 dark:hover:bg-slate-800"
            }`}
          >
            <span className="block">
              {uploadedTrace.label ?? "Uploaded Trace"}
            </span>
            <span className="mt-0.5 block font-mono text-[10px] text-slate-500 dark:text-slate-400">
              P99 {formatUs(uploadedTrace.telemetry.ipc.p99_us)}
            </span>
          </button>
        )}
      </div>

      {/* A/B Trace Comparison Table */}
      <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-950/50">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <GitCompareArrows className="h-4 w-4 text-cyan-600 dark:text-cyan-400" />
            <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-700 dark:text-slate-200">
              {dict.replay.compareTitle}
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
              <span className="font-mono text-[11px]">
                {dict.replay.compareBaseline}:
              </span>
              <select
                value={compareA}
                onChange={(e) =>
                  setCompareA(e.target.value as ReplaySelectionId)
                }
                className="rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              >
                {availableOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
              <span className="font-mono text-[11px]">
                {dict.replay.compareCandidate}:
              </span>
              <select
                value={compareB}
                onChange={(e) =>
                  setCompareB(e.target.value as ReplaySelectionId)
                }
                className="rounded border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
              >
                {availableOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {abRows.length > 0 ? (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[460px] text-left font-mono text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="py-1.5 pr-3 font-medium">
                    {dict.replay.metricLabel}
                  </th>
                  <th className="px-3 py-1.5 text-right font-medium">
                    {dict.replay.compareBaseline}
                  </th>
                  <th className="px-3 py-1.5 text-right font-medium">
                    {dict.replay.compareCandidate}
                  </th>
                  <th className="py-1.5 pl-3 text-right font-medium">
                    {dict.replay.deltaLabel}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                {abRows.map((row) => {
                  const deltaClass =
                    row.delta > 0
                      ? "text-rose-600 dark:text-rose-400 font-semibold"
                      : row.delta < 0
                        ? "text-emerald-600 dark:text-emerald-400 font-semibold"
                        : "text-slate-500 dark:text-slate-400";
                  return (
                    <tr key={row.key}>
                      <td className="py-1.5 pr-3 font-sans text-slate-700 dark:text-slate-200">
                        {dict.replay.rows[row.key]}
                      </td>
                      <td className="px-3 py-1.5 text-right text-slate-700 dark:text-slate-300">
                        {formatMetric(row.baseline, row.unit)}
                      </td>
                      <td className="px-3 py-1.5 text-right font-semibold text-slate-900 dark:text-white">
                        {formatMetric(row.candidate, row.unit)}
                      </td>
                      <td className={`py-1.5 pl-3 text-right ${deltaClass}`}>
                        {formatDelta(row.delta, row.unit)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
            {dict.replay.noComparison}
          </p>
        )}
      </div>
    </section>
  );
}
