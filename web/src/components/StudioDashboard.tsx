"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  History,
  Play,
  ShieldCheck,
  Sparkles,
  WifiOff,
  X,
} from "lucide-react";
import { BUILTIN_REPLAY_PRESETS } from "@/data/replaySamples";
import { getDictionary } from "@/i18n";
import {
  DEFAULT_TARGET_URL,
  fetchQnxTelemetry,
  runPrioInversionLab,
  sendQnxFault,
  sendQnxReset,
  sendQnxStress,
} from "@/lib/qnxClient";
import { DEFAULT_SLA_THRESHOLDS, evaluateSlaGate } from "@/lib/slaAndCopilot";
import type {
  ConnectionStatus,
  CopilotActionType,
  DataSourceMode,
  LocaleCode,
  QnxTelemetry,
  TelemetrySampleEnvelope,
  ThemeMode,
} from "@/types/qnx";
import { BuildValidatorPanel } from "./BuildValidatorPanel";
import { ControlsAndLogs } from "./ControlsAndLogs";
import { MetricsOverview } from "./MetricsOverview";
import { ProcessInspector } from "./ProcessInspector";
import {
  ReplayComparePanel,
  type ReplaySelectionId,
} from "./ReplayComparePanel";
import { TopBar, type StudioTab } from "./TopBar";

type TourStepId = "fault" | "stress" | "baseline" | "validator";
const TOUR_STEP_IDS: readonly TourStepId[] = [
  "fault",
  "stress",
  "baseline",
  "validator",
];

function isLocalBrowserHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return (
    h === "localhost" ||
    h === "127.0.0.1" ||
    h === "::1" ||
    h === "[::1]" ||
    h.endsWith(".local")
  );
}

interface StudioDashboardProps {
  initialDataSource?: DataSourceMode;
}

export function StudioDashboard({
  initialDataSource = "live",
}: StudioDashboardProps) {
  const [locale, setLocale] = useState<LocaleCode>("en");
  const [theme, setTheme] = useState<ThemeMode>("dark");
  const [activeTab, setActiveTab] = useState<StudioTab>("telemetry");
  const [dataSource, setDataSource] =
    useState<DataSourceMode>(initialDataSource);
  const [modeResolved, setModeResolved] = useState<boolean>(
    initialDataSource === "replay",
  );
  const [targetUrl, setTargetUrl] = useState<string>(DEFAULT_TARGET_URL);
  const [pollingPaused, setPollingPaused] = useState<boolean>(false);
  const [telemetry, setTelemetry] = useState<QnxTelemetry | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [rttMs, setRttMs] = useState<number>(0);
  const [offlineReason, setOfflineReason] = useState<string | null>(null);
  const [actionPending, setActionPending] = useState<boolean>(false);
  const [prioLabPending, setPrioLabPending] = useState<boolean>(false);
  const [replayPresetId, setReplayPresetId] =
    useState<ReplaySelectionId>("stress");
  const [uploadedTrace, setUploadedTrace] =
    useState<TelemetrySampleEnvelope | null>(null);
  const [tourStep, setTourStep] = useState<number | null>(null);

  const initialModeResolvedRef = useRef<boolean>(
    initialDataSource === "replay",
  );

  const dict = getDictionary(locale);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);

  useEffect(() => {
    let active = true;
    void Promise.resolve().then(() => {
      if (!active) return;
      const params = new URLSearchParams(window.location.search);
      const presetParam = params.get("preset");
      if (
        presetParam === "baseline" ||
        presetParam === "stress" ||
        presetParam === "fault"
      ) {
        setReplayPresetId(presetParam);
      }
      const modeParam = params.get("mode");
      if (modeParam === "live" || modeParam === "replay") {
        initialModeResolvedRef.current = true;
        setModeResolved(true);
        setDataSource(modeParam);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const handleDataSourceChange = useCallback((mode: DataSourceMode) => {
    initialModeResolvedRef.current = true;
    setModeResolved(true);
    setDataSource(mode);
    if (mode === "live") {
      setTourStep(null);
    }
  }, []);

  const handleLoadBaseline = useCallback(() => {
    initialModeResolvedRef.current = true;
    setModeResolved(true);
    setDataSource("replay");
    setActiveTab("telemetry");
    setReplayPresetId("baseline");
  }, []);

  const applyTourStep = useCallback((index: number) => {
    const stepId = TOUR_STEP_IDS[index];
    if (!stepId) return;
    initialModeResolvedRef.current = true;
    setModeResolved(true);
    setDataSource("replay");
    setTourStep(index);
    if (stepId === "validator") {
      setActiveTab("validator");
      return;
    }
    setActiveTab("telemetry");
    setReplayPresetId(stepId);
  }, []);

  const pollTarget = useCallback(async (url: string): Promise<boolean> => {
    try {
      const payload = await fetchQnxTelemetry(url);
      if (payload.ok && payload.telemetry) {
        setTelemetry(payload.telemetry);
        setStatus("connected");
        setRttMs(payload.rttMs);
        setOfflineReason(null);
        return true;
      }
      setStatus("offline");
      setRttMs(payload.rttMs);
      setOfflineReason(payload.error ?? null);
      return false;
    } catch (err) {
      setStatus("error");
      setOfflineReason(err instanceof Error ? err.message : "Network error");
      return false;
    }
  }, []);

  useEffect(() => {
    if (dataSource !== "live") {
      return;
    }

    let active = true;
    let timer: number | undefined;

    const startPolling = async () => {
      if (!initialModeResolvedRef.current) {
        initialModeResolvedRef.current = true;
        await Promise.resolve();
        if (!active) return;

        setModeResolved(true);

        const params = new URLSearchParams(window.location.search);
        const modeParam = params.get("mode");
        const presetParam = params.get("preset");

        if (
          presetParam === "baseline" ||
          presetParam === "stress" ||
          presetParam === "fault"
        ) {
          setReplayPresetId(presetParam);
        }

        const isLocal = isLocalBrowserHost(window.location.hostname);
        if (modeParam === "replay" || (!isLocal && modeParam !== "live")) {
          setDataSource("replay");
          return;
        }
      }

      const run = async () => {
        try {
          const payload = await fetchQnxTelemetry(targetUrl);
          if (!active) return;
          if (payload.ok && payload.telemetry) {
            setTelemetry(payload.telemetry);
            setStatus("connected");
            setRttMs(payload.rttMs);
            setOfflineReason(null);
          } else {
            setStatus("offline");
            setRttMs(payload.rttMs);
            setOfflineReason(payload.error ?? null);
          }
        } catch (err) {
          if (!active) return;
          setStatus("error");
          setOfflineReason(
            err instanceof Error ? err.message : "Network error",
          );
        }
      };

      void run();

      if (!pollingPaused && active) {
        timer = window.setInterval(() => {
          void run();
        }, 1000);
      }
    };

    void startPolling();

    return () => {
      active = false;
      if (timer !== undefined) {
        window.clearInterval(timer);
      }
    };
  }, [dataSource, targetUrl, pollingPaused]);

  const handleRefresh = useCallback(() => {
    setStatus("connecting");
    void pollTarget(targetUrl);
  }, [pollTarget, targetUrl]);

  const handleTriggerStress = useCallback(
    async (prio: number) => {
      if (dataSource !== "live") return;
      setActionPending(true);
      try {
        await sendQnxStress(targetUrl, 10, prio);
        await pollTarget(targetUrl);
      } finally {
        setActionPending(false);
      }
    },
    [dataSource, pollTarget, targetUrl],
  );

  const handleToggleFault = useCallback(async () => {
    if (dataSource !== "live") return;
    setActionPending(true);
    try {
      await sendQnxFault(targetUrl, !(telemetry?.fault_injected ?? false));
      await pollTarget(targetUrl);
    } finally {
      setActionPending(false);
    }
  }, [dataSource, pollTarget, targetUrl, telemetry?.fault_injected]);

  const handleResetStats = useCallback(async () => {
    if (dataSource !== "live") return;
    setActionPending(true);
    try {
      await sendQnxReset(targetUrl);
      await pollTarget(targetUrl);
    } finally {
      setActionPending(false);
    }
  }, [dataSource, pollTarget, targetUrl]);

  const handleRunPrioLab = useCallback(async () => {
    if (dataSource !== "live") return;
    setPrioLabPending(true);
    try {
      await runPrioInversionLab(targetUrl);
      await pollTarget(targetUrl);
    } finally {
      setPrioLabPending(false);
    }
  }, [dataSource, pollTarget, targetUrl]);

  const handleCopilotAction = useCallback(
    async (action: CopilotActionType) => {
      if (dataSource !== "live") return;
      if (action === "clearFault") {
        setActionPending(true);
        try {
          await sendQnxFault(targetUrl, false);
          await pollTarget(targetUrl);
        } finally {
          setActionPending(false);
        }
        return;
      }
      if (action === "resetStats") {
        await handleResetStats();
        return;
      }
      if (action === "runPrioLab") {
        await handleRunPrioLab();
      }
    },
    [dataSource, handleResetStats, handleRunPrioLab, pollTarget, targetUrl],
  );

  const replayTelemetry =
    replayPresetId === "uploaded" && uploadedTrace
      ? uploadedTrace.telemetry
      : (BUILTIN_REPLAY_PRESETS.find((p) => p.id === replayPresetId)?.envelope
          .telemetry ?? BUILTIN_REPLAY_PRESETS[0].envelope.telemetry);

  const activeTelemetry = dataSource === "replay" ? replayTelemetry : telemetry;

  const slaPassed = activeTelemetry
    ? evaluateSlaGate(activeTelemetry, DEFAULT_SLA_THRESHOLDS).passed
    : null;

  const isExpectedStressFail =
    dataSource === "replay" &&
    slaPassed === false &&
    (replayPresetId === "stress" || replayPresetId === "fault");

  const activeTraceLabel =
    dataSource === "live"
      ? dict.kpi.liveSourceLabel
      : replayPresetId === "baseline"
        ? `A: ${dict.replay.presetBaseline}`
        : replayPresetId === "stress"
          ? `B: ${dict.replay.presetStress}`
          : replayPresetId === "fault"
            ? `B: ${dict.replay.presetFault}`
            : (uploadedTrace?.label ?? "Uploaded Trace");

  const activeTourStepId =
    tourStep !== null ? TOUR_STEP_IDS[tourStep] : undefined;

  return (
    <div className="min-h-screen overflow-x-clip bg-slate-50 text-slate-900 transition-colors dark:bg-slate-950 dark:text-slate-100">
      <TopBar
        dict={dict}
        locale={locale}
        onLocaleChange={setLocale}
        theme={theme}
        onToggleTheme={() =>
          setTheme((prev) => (prev === "dark" ? "light" : "dark"))
        }
        activeTab={activeTab}
        onTabChange={setActiveTab}
        dataSource={dataSource}
        onDataSourceChange={handleDataSourceChange}
        targetUrl={targetUrl}
        onTargetUrlChange={setTargetUrl}
        status={status}
        rttMs={rttMs}
        slaPassed={slaPassed}
        isExpectedStressFail={isExpectedStressFail}
        onLoadBaseline={handleLoadBaseline}
        modeResolved={modeResolved}
        pollingPaused={pollingPaused}
        onTogglePause={() => setPollingPaused((p) => !p)}
        onRefresh={handleRefresh}
        procCount={activeTelemetry?.procs.length ?? 0}
      />

      <main className="mx-auto w-full max-w-7xl space-y-5 px-4 py-6 sm:px-6">
        {/* Guided Story Tour Bar */}
        {tourStep !== null && activeTourStepId && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-cyan-500/40 bg-cyan-500/10 p-4 text-xs text-slate-900 shadow-xs dark:text-slate-100">
            <div className="flex min-w-0 flex-1 items-start gap-3">
              <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-cyan-600 dark:text-cyan-400" />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="rounded bg-cyan-600 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white dark:bg-cyan-400 dark:text-slate-950">
                    {dict.tour.stepPrefix} {tourStep + 1}/{TOUR_STEP_IDS.length}
                  </span>
                  <h3 className="font-semibold text-slate-900 dark:text-white">
                    {dict.tour.steps[activeTourStepId].title}
                  </h3>
                </div>
                <p className="text-slate-700 dark:text-slate-300">
                  {dict.tour.steps[activeTourStepId].body}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={tourStep === 0}
                onClick={() => applyTourStep(tourStep - 1)}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-semibold text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-40 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                <span>{dict.tour.prevBtn}</span>
              </button>

              {tourStep < TOUR_STEP_IDS.length - 1 ? (
                <button
                  type="button"
                  onClick={() => applyTourStep(tourStep + 1)}
                  className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-3 py-1.5 font-semibold text-white transition-colors hover:bg-slate-800 dark:bg-cyan-500 dark:text-slate-950 dark:hover:bg-cyan-400"
                >
                  <span>{dict.tour.nextBtn}</span>
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setTourStep(null)}
                  className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-3 py-1.5 font-semibold text-white transition-colors hover:bg-emerald-500 dark:bg-emerald-500 dark:text-slate-950"
                >
                  <span>{dict.tour.finishBtn}</span>
                </button>
              )}

              <button
                type="button"
                aria-label={dict.tour.closeBtn}
                onClick={() => setTourStep(null)}
                className="rounded-md border border-slate-300 bg-white p-1.5 text-slate-600 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Zero-VM Offline Replay Onboarding Banner */}
        {dataSource === "replay" &&
          tourStep === null &&
          activeTab !== "validator" && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-cyan-500/30 bg-cyan-500/5 p-4 text-xs text-slate-800 dark:text-slate-200">
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <History className="mt-0.5 h-4 w-4 shrink-0 text-cyan-600 dark:text-cyan-400" />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-slate-900 dark:text-white">
                    {dict.connection.replayBannerTitle}
                  </p>
                  <p className="mt-0.5 text-slate-600 dark:text-slate-300">
                    {dict.connection.replayBannerHint}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => applyTourStep(0)}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 dark:bg-cyan-500 dark:text-slate-950 dark:hover:bg-cyan-400"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>{dict.tour.startBtn}</span>
                </button>
                {replayPresetId !== "baseline" && (
                  <button
                    type="button"
                    onClick={handleLoadBaseline}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-white px-3 py-2 text-xs font-semibold text-emerald-700 transition-colors hover:bg-emerald-50 dark:bg-slate-900 dark:text-emerald-300 dark:hover:bg-slate-800"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    <span>{dict.sla.loadBaselineBtn}</span>
                  </button>
                )}
              </div>
            </div>
          )}

        {dataSource === "live" &&
          modeResolved &&
          (status === "offline" || status === "error") &&
          activeTab !== "validator" && (
            <div className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-900 dark:text-amber-200">
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold">
                    {dict.connection.offlineTitle}
                  </p>
                  <p className="mt-0.5 text-amber-800/90 dark:text-amber-200/80">
                    {dict.connection.offlineHint}
                  </p>
                  {offlineReason && (
                    <p className="mt-1 break-all font-mono text-[11px] opacity-80">
                      {targetUrl} — {offlineReason}
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => handleDataSourceChange("replay")}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-white px-3 py-2 text-xs font-semibold text-cyan-800 transition-colors hover:bg-cyan-50 dark:bg-slate-900 dark:text-cyan-300 dark:hover:bg-slate-800"
              >
                <History className="h-3.5 w-3.5" />
                <span>{dict.connection.switchReplayBtn}</span>
              </button>
            </div>
          )}

        {activeTab === "telemetry" && (
          <>
            {dataSource === "replay" && (
              <ReplayComparePanel
                dict={dict}
                selectedId={replayPresetId}
                uploadedTrace={uploadedTrace}
                onSelectTrace={setReplayPresetId}
                onUploadTrace={(env) => {
                  setUploadedTrace(env);
                  setReplayPresetId("uploaded");
                }}
              />
            )}

            <MetricsOverview
              dict={dict}
              telemetry={activeTelemetry}
              activeTraceLabel={activeTraceLabel}
              isExpectedStressFail={isExpectedStressFail}
              onLoadBaseline={handleLoadBaseline}
              canMutateTarget={dataSource === "live" && status === "connected"}
              actionBusy={actionPending || prioLabPending}
              onCopilotAction={handleCopilotAction}
            />

            <ControlsAndLogs
              dict={dict}
              telemetry={activeTelemetry}
              targetUrl={dataSource === "replay" ? "offline-replay" : targetUrl}
              isReplay={dataSource === "replay"}
              actionPending={actionPending}
              prioLabPending={prioLabPending}
              onSwitchToLive={() => handleDataSourceChange("live")}
              onTriggerStress={handleTriggerStress}
              onToggleFault={handleToggleFault}
              onRunPrioLab={handleRunPrioLab}
              onResetStats={handleResetStats}
            />
          </>
        )}

        {activeTab === "processes" && (
          <ProcessInspector
            dict={dict}
            procs={activeTelemetry?.procs ?? []}
            procTotal={activeTelemetry?.proc_total}
          />
        )}

        {activeTab === "validator" && <BuildValidatorPanel dict={dict} />}
      </main>
    </div>
  );
}
