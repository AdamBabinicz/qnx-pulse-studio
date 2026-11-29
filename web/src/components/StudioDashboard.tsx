"use client";

import { useCallback, useEffect, useState } from "react";
import { WifiOff } from "lucide-react";
import { getDictionary } from "@/i18n";
import {
  DEFAULT_TARGET_URL,
  fetchQnxTelemetry,
  sendQnxFault,
  sendQnxStress,
} from "@/lib/qnxClient";
import type {
  ConnectionStatus,
  LocaleCode,
  QnxTelemetry,
  ThemeMode,
} from "@/types/qnx";
import { BuildValidatorPanel } from "./BuildValidatorPanel";
import { ControlsAndLogs } from "./ControlsAndLogs";
import { MetricsOverview } from "./MetricsOverview";
import { ProcessInspector } from "./ProcessInspector";
import { TopBar, type StudioTab } from "./TopBar";

export function StudioDashboard() {
  const [locale, setLocale] = useState<LocaleCode>("en");
  const [theme, setTheme] = useState<ThemeMode>("dark");
  const [activeTab, setActiveTab] = useState<StudioTab>("telemetry");
  const [targetUrl, setTargetUrl] = useState<string>(DEFAULT_TARGET_URL);
  const [pollingPaused, setPollingPaused] = useState<boolean>(false);

  const [telemetry, setTelemetry] = useState<QnxTelemetry | null>(null);
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [rttMs, setRttMs] = useState<number>(0);
  const [offlineReason, setOfflineReason] = useState<string | null>(null);
  const [actionPending, setActionPending] = useState<boolean>(false);

  const dict = getDictionary(locale);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);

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
    let active = true;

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
        setOfflineReason(err instanceof Error ? err.message : "Network error");
      }
    };

    void run();

    if (pollingPaused) {
      return () => {
        active = false;
      };
    }

    const timer = window.setInterval(() => {
      void run();
    }, 1000);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [targetUrl, pollingPaused]);

  const handleRefresh = useCallback(() => {
    setStatus("connecting");
    void pollTarget(targetUrl);
  }, [pollTarget, targetUrl]);

  const handleTriggerStress = useCallback(async () => {
    setActionPending(true);
    try {
      await sendQnxStress(targetUrl, 10);
      await pollTarget(targetUrl);
    } finally {
      setActionPending(false);
    }
  }, [pollTarget, targetUrl]);

  const handleToggleFault = useCallback(async () => {
    setActionPending(true);
    try {
      await sendQnxFault(targetUrl, !(telemetry?.fault_injected ?? false));
      await pollTarget(targetUrl);
    } finally {
      setActionPending(false);
    }
  }, [pollTarget, targetUrl, telemetry?.fault_injected]);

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
        targetUrl={targetUrl}
        onTargetUrlChange={setTargetUrl}
        status={status}
        rttMs={rttMs}
        pollingPaused={pollingPaused}
        onTogglePause={() => setPollingPaused((p) => !p)}
        onRefresh={handleRefresh}
        procCount={telemetry?.procs.length ?? 0}
      />

      <main className="mx-auto w-full max-w-7xl space-y-5 px-4 py-6 sm:px-6">
        {(status === "offline" || status === "error") &&
          activeTab !== "validator" && (
            <div className="flex items-start gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-900 dark:text-amber-200">
              <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{dict.connection.offlineTitle}</p>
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
          )}

        {activeTab === "telemetry" && (
          <>
            <MetricsOverview dict={dict} telemetry={telemetry} />
            <ControlsAndLogs
              dict={dict}
              telemetry={telemetry}
              targetUrl={targetUrl}
              actionPending={actionPending}
              onTriggerStress={handleTriggerStress}
              onToggleFault={handleToggleFault}
            />
          </>
        )}

        {activeTab === "processes" && (
          <ProcessInspector dict={dict} procs={telemetry?.procs ?? []} />
        )}

        {activeTab === "validator" && <BuildValidatorPanel dict={dict} />}
      </main>
    </div>
  );
}
