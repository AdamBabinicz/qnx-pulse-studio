"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileCode2,
  FileJson,
  GitCompareArrows,
  Info,
  Trash2,
  Wand2,
  XCircle,
} from "lucide-react";
import type { Dictionary } from "@/i18n";
import {
  autoFixQnxBuild,
  BUILDFILE_PRESETS,
  exportBuildSarif,
  interpolateTemplate,
  validateQnxBuild,
} from "@/lib/buildValidator";
import type {
  BuildAutoFixResult,
  BuildSeverity,
  BuildValidationResult,
} from "@/types/qnx";

interface BuildValidatorPanelProps {
  dict: Dictionary;
}

export function BuildValidatorPanel({ dict }: BuildValidatorPanelProps) {
  const [source, setSource] = useState<string>(BUILDFILE_PRESETS.legacyBroken);
  const [showDiff, setShowDiff] = useState(false);
  const [lastFix, setLastFix] = useState<BuildAutoFixResult | null>(null);
  const [fixFeedback, setFixFeedback] = useState<string | null>(null);

  const result = useMemo(() => validateQnxBuild(source), [source]);
  const previewFix = useMemo(() => autoFixQnxBuild(source), [source]);
  const activeDiff = lastFix?.diff ?? previewFix.diff;

  const handleLoadPreset = (presetText: string) => {
    setSource(presetText);
    setLastFix(null);
    setFixFeedback(null);
    setShowDiff(false);
  };

  const handleAutoFix = () => {
    const fix = autoFixQnxBuild(source);
    setLastFix(fix);
    if (!fix.changed) {
      setFixFeedback(dict.validator.diffNoChanges);
      return;
    }
    setSource(fix.fixedSource);
    setFixFeedback(
      `${dict.validator.autoFixedToast} (${fix.appliedRuleIds.length})`,
    );
    setShowDiff(true);
  };

  const handleDownloadBuild = () => {
    if (!source.trim()) return;
    const blob = new Blob([source], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "qnx8-system.build";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDownloadSarif = () => {
    if (!source.trim()) return;
    const sarif = exportBuildSarif(source, "system.build", dict.rules);
    const blob = new Blob([JSON.stringify(sarif, null, 2)], {
      type: "application/sarif+json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "qnx8-build-report.sarif.json";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const profileLabel = (profile: BuildValidationResult["detectedProfile"]) => {
    switch (profile) {
      case "qnx8":
        return dict.validator.profileQnx8;
      case "legacy-qnx7":
        return dict.validator.profileLegacy;
      case "minimal":
        return dict.validator.profileMinimal;
      default:
        return dict.validator.profileUnknown;
    }
  };

  const severityMeta = (sev: BuildSeverity) => {
    switch (sev) {
      case "error":
        return {
          icon: (
            <XCircle className="h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" />
          ),
          card: "border-rose-500/30 bg-rose-500/5",
          badge: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
        };
      case "warning":
        return {
          icon: (
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          ),
          card: "border-amber-500/30 bg-amber-500/5",
          badge: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
        };
      default:
        return {
          icon: (
            <Info className="h-4 w-4 shrink-0 text-cyan-600 dark:text-cyan-400" />
          ),
          card: "border-cyan-500/30 bg-cyan-500/5",
          badge: "bg-cyan-500/15 text-cyan-700 dark:text-cyan-300",
        };
    }
  };

  const scoreFillClass =
    result.score >= 85
      ? "fill-emerald-500 dark:fill-emerald-400"
      : result.score >= 55
        ? "fill-amber-500 dark:fill-amber-400"
        : "fill-rose-500 dark:fill-rose-400";

  return (
    <section className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              {dict.validator.title}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {dict.validator.subtitle}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleLoadPreset(BUILDFILE_PRESETS.validQnx8)}
              className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
            >
              {dict.validator.presetValid}
            </button>
            <button
              type="button"
              onClick={() => handleLoadPreset(BUILDFILE_PRESETS.legacyBroken)}
              className="rounded-md border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-500/20 dark:text-rose-300"
            >
              {dict.validator.presetBroken}
            </button>
            <button
              type="button"
              onClick={() => handleLoadPreset(BUILDFILE_PRESETS.minimalIfs)}
              className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              {dict.validator.presetMinimal}
            </button>
            <button
              type="button"
              disabled={!source.trim()}
              onClick={handleAutoFix}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-cyan-500 dark:text-slate-950 dark:hover:bg-cyan-400"
            >
              <Wand2 className="h-3.5 w-3.5" />
              <span>{dict.validator.autoFixBtn}</span>
            </button>
            <button
              type="button"
              disabled={!source.trim()}
              onClick={() => setShowDiff((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-md border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1.5 text-xs font-semibold text-cyan-800 transition-colors hover:bg-cyan-500/20 disabled:cursor-not-allowed disabled:opacity-50 dark:text-cyan-300"
            >
              <GitCompareArrows className="h-3.5 w-3.5" />
              <span>
                {showDiff
                  ? dict.validator.hideDiffBtn
                  : dict.validator.showDiffBtn}
              </span>
            </button>
            <button
              type="button"
              disabled={!source.trim()}
              onClick={handleDownloadBuild}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{dict.validator.downloadBtn}</span>
            </button>
            <button
              type="button"
              disabled={!source.trim()}
              onClick={handleDownloadSarif}
              className="inline-flex items-center gap-1 rounded-md border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-1.5 text-xs font-semibold text-indigo-800 hover:bg-indigo-500/20 disabled:cursor-not-allowed disabled:opacity-50 dark:text-indigo-300"
            >
              <FileJson className="h-3.5 w-3.5" />
              <span>{dict.validator.exportSarifBtn}</span>
            </button>
            <button
              type="button"
              onClick={() => handleLoadPreset("")}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{dict.validator.clearBtn}</span>
            </button>
          </div>
        </div>

        {fixFeedback && (
          <div className="mt-3 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-800 dark:text-emerald-200">
            {fixFeedback}
          </div>
        )}

        {showDiff && (
          <div className="mt-4 overflow-hidden rounded-lg border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-950/70">
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-100 px-3 py-2 font-mono text-xs font-semibold text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200">
              <span>{dict.validator.diffTitle}</span>
              <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                {lastFix?.changed || previewFix.changed
                  ? `${activeDiff.filter((d) => d.type === "added").length} + / ${activeDiff.filter((d) => d.type === "removed").length} -`
                  : dict.validator.diffNoChanges}
              </span>
            </div>
            <div className="max-h-64 overflow-y-auto p-2 font-mono text-[11px]">
              {activeDiff.map((line, idx) => {
                const rowClass =
                  line.type === "added"
                    ? "bg-emerald-500/15 text-emerald-900 dark:text-emerald-200"
                    : line.type === "removed"
                      ? "bg-rose-500/15 text-rose-900 dark:text-rose-200"
                      : "text-slate-600 dark:text-slate-400";
                const prefix =
                  line.type === "added"
                    ? "+"
                    : line.type === "removed"
                      ? "-"
                      : " ";
                return (
                  <div
                    key={`${idx}-${line.type}`}
                    className={`flex gap-2 whitespace-pre px-2 py-0.5 ${rowClass}`}
                  >
                    <span className="w-6 shrink-0 select-none text-right opacity-60">
                      {line.lineNum ?? ""}
                    </span>
                    <span className="w-3 shrink-0 select-none font-bold">
                      {prefix}
                    </span>
                    <span className="min-w-0 flex-1 overflow-x-auto">
                      {line.text || " "}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* Buildfile Editor */}
          <div className="flex flex-col">
            <div className="flex items-center justify-between rounded-t-lg border border-b-0 border-slate-200 bg-slate-100 px-3 py-1.5 font-mono text-[11px] text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <FileCode2 className="h-3.5 w-3.5" />
                <span>system.build / ifs.build</span>
              </span>
              <span>
                {result.lineCount} {dict.validator.lines.toLowerCase()}
              </span>
            </div>
            <textarea
              value={source}
              onChange={(e) => {
                setSource(e.target.value);
                setLastFix(null);
                setFixFeedback(null);
              }}
              spellCheck={false}
              rows={18}
              aria-label={dict.validator.editorAriaLabel}
              className="w-full flex-1 resize-y rounded-b-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs leading-relaxed text-slate-900 outline-none focus:border-cyan-500 dark:border-slate-800 dark:bg-slate-950/80 dark:text-slate-100"
            />
          </div>

          {/* Diagnostics & Score */}
          <div className="flex flex-col space-y-3">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950/60">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {dict.validator.scoreLabel}
                  </span>
                  <div className="mt-0.5 font-mono text-2xl font-bold text-slate-900 dark:text-white">
                    {source.trim() ? `${result.score} / 100` : "—"}
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {dict.validator.profileLabel}
                  </span>
                  <div className="mt-1 font-mono text-xs font-semibold text-cyan-700 dark:text-cyan-300">
                    {profileLabel(result.detectedProfile)}
                  </div>
                </div>
              </div>

              <svg
                viewBox="0 0 100 6"
                preserveAspectRatio="none"
                className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"
                aria-hidden="true"
              >
                <rect
                  x={0}
                  y={0}
                  width={source.trim() ? result.score : 0}
                  height={6}
                  rx={3}
                  className={scoreFillClass}
                />
              </svg>

              <div className="mt-3 grid grid-cols-3 gap-2 font-mono text-xs">
                <div className="rounded bg-white px-2.5 py-1.5 text-center dark:bg-slate-900">
                  <span className="text-slate-500 dark:text-slate-400">
                    {dict.validator.errors}:{" "}
                  </span>
                  <strong className="text-rose-600 dark:text-rose-400">
                    {result.errorCount}
                  </strong>
                </div>
                <div className="rounded bg-white px-2.5 py-1.5 text-center dark:bg-slate-900">
                  <span className="text-slate-500 dark:text-slate-400">
                    {dict.validator.warnings}:{" "}
                  </span>
                  <strong className="text-amber-600 dark:text-amber-400">
                    {result.warningCount}
                  </strong>
                </div>
                <div className="rounded bg-white px-2.5 py-1.5 text-center dark:bg-slate-900">
                  <span className="text-slate-500 dark:text-slate-400">
                    {dict.validator.infos}:{" "}
                  </span>
                  <strong className="text-cyan-600 dark:text-cyan-400">
                    {result.infoCount}
                  </strong>
                </div>
              </div>
            </div>

            <div className="max-h-96 space-y-2.5 overflow-y-auto pr-1">
              {!source.trim() ? (
                <div className="rounded-lg border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
                  {dict.validator.emptyPrompt}
                </div>
              ) : result.errorCount === 0 && result.warningCount === 0 ? (
                <div className="flex items-start gap-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-4">
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <div>
                    <h3 className="text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                      {dict.validator.passedTitle}
                    </h3>
                    <p className="mt-1 text-xs text-emerald-800/80 dark:text-emerald-300/80">
                      {dict.validator.passedDetail}
                    </p>
                  </div>
                </div>
              ) : null}

              {result.diagnostics.map((diag, idx) => {
                const meta = severityMeta(diag.severity);
                const copy = dict.rules[diag.ruleId];
                const detailText = interpolateTemplate(
                  copy.detail,
                  diag.params,
                );
                return (
                  <div
                    key={`${diag.ruleId}-${diag.line}-${idx}`}
                    className={`rounded-lg border p-3.5 ${meta.card}`}
                  >
                    <div className="flex items-start gap-2.5">
                      <div className="mt-0.5">{meta.icon}</div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                            {copy.title}
                          </h3>
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${meta.badge}`}
                          >
                            {dict.validator.linePrefix} {diag.line} ·{" "}
                            {diag.ruleId}
                          </span>
                        </div>
                        {diag.snippet && (
                          <pre className="mt-1.5 overflow-x-auto rounded bg-black/5 px-2 py-1 font-mono text-[11px] text-slate-800 dark:bg-black/30 dark:text-slate-200">
                            {diag.snippet}
                          </pre>
                        )}
                        <p className="mt-1.5 text-xs text-slate-700 dark:text-slate-300">
                          {detailText}
                        </p>
                        <p className="mt-1 text-xs font-medium text-slate-900 dark:text-slate-100">
                          <span className="text-slate-500 dark:text-slate-400">
                            {dict.validator.fixPrefix}{" "}
                          </span>
                          {copy.suggestion}
                        </p>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
