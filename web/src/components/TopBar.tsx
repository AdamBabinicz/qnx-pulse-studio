"use client";

import {
  Activity,
  Cpu,
  FileCode2,
  Globe,
  History,
  Moon,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sun,
} from "lucide-react";
import { SUPPORTED_LOCALES, type Dictionary } from "@/i18n";
import { DEFAULT_TARGET_URL, LAN_PRESET_URL } from "@/lib/qnxClient";
import type {
  ConnectionStatus,
  DataSourceMode,
  LocaleCode,
  ThemeMode,
} from "@/types/qnx";

export type StudioTab = "telemetry" | "processes" | "validator";

interface TopBarProps {
  dict: Dictionary;
  locale: LocaleCode;
  onLocaleChange: (locale: LocaleCode) => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  activeTab: StudioTab;
  onTabChange: (tab: StudioTab) => void;
  dataSource: DataSourceMode;
  onDataSourceChange: (mode: DataSourceMode) => void;
  targetUrl: string;
  onTargetUrlChange: (url: string) => void;
  status: ConnectionStatus;
  rttMs: number;
  slaPassed: boolean | null;
  isExpectedStressFail?: boolean;
  onLoadBaseline?: () => void;
  modeResolved?: boolean;
  pollingPaused: boolean;
  onTogglePause: () => void;
  onRefresh: () => void;
  procCount: number;
}

export function TopBar({
  dict,
  locale,
  onLocaleChange,
  theme,
  onToggleTheme,
  activeTab,
  onTabChange,
  dataSource,
  onDataSourceChange,
  targetUrl,
  onTargetUrlChange,
  status,
  rttMs,
  slaPassed,
  isExpectedStressFail = false,
  onLoadBaseline,
  modeResolved = true,
  pollingPaused,
  onTogglePause,
  onRefresh,
  procCount,
}: TopBarProps) {
  const statusStyles: Record<
    ConnectionStatus,
    { dot: string; text: string; label: string }
  > = {
    connected: {
      dot: "bg-emerald-500",
      text: "text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border-emerald-500/30",
      label: `${dict.connection.connected} · ${rttMs}ms`,
    },
    connecting: {
      dot: modeResolved ? "bg-amber-500 animate-pulse" : "bg-slate-400",
      text: modeResolved
        ? "text-amber-700 dark:text-amber-300 bg-amber-500/10 border-amber-500/30"
        : "text-slate-600 dark:text-slate-300 bg-slate-500/10 border-slate-500/30",
      label: modeResolved
        ? dict.connection.connecting
        : dict.connection.initializing,
    },
    offline: {
      dot: "bg-rose-500",
      text: "text-rose-700 dark:text-rose-300 bg-rose-500/10 border-rose-500/30",
      label: dict.connection.offline,
    },
    error: {
      dot: "bg-rose-500",
      text: "text-rose-700 dark:text-rose-300 bg-rose-500/10 border-rose-500/30",
      label: dict.connection.error,
    },
    replay: {
      dot: "bg-cyan-500",
      text: "text-cyan-700 dark:text-cyan-300 bg-cyan-500/10 border-cyan-500/30",
      label: dict.connection.replay,
    },
  };

  const effectiveStatus: ConnectionStatus =
    dataSource === "replay" ? "replay" : status;
  const currentStatus = statusStyles[effectiveStatus];

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur dark:border-slate-800 dark:bg-slate-950/95">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-3 px-4 py-3 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Brand */}
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-cyan-600 dark:text-cyan-400">
              <Activity className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-base font-bold tracking-tight text-slate-900 dark:text-white sm:text-lg">
                  {dict.app.title}
                </h1>
                <span className="rounded border border-cyan-600/30 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-cyan-700 dark:text-cyan-300">
                  {dict.app.badge}
                </span>
              </div>
              <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                {dict.app.subtitle}
              </p>
            </div>
          </div>

          {/* Right controls: Mode Toggle + Status + SLA + Language + Theme */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Live Target vs Offline Replay toggle */}
            <div className="inline-flex items-center rounded-md border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-800 dark:bg-slate-900">
              <button
                type="button"
                onClick={() => onDataSourceChange("live")}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-semibold transition-colors ${
                  dataSource === "live"
                    ? "bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-cyan-300"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                }`}
              >
                <Radio className="h-3.5 w-3.5" />
                <span>{dict.connection.modeLive}</span>
              </button>
              <button
                type="button"
                onClick={() => onDataSourceChange("replay")}
                className={`inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-semibold transition-colors ${
                  dataSource === "replay"
                    ? "bg-white text-cyan-700 shadow-xs dark:bg-slate-800 dark:text-cyan-300"
                    : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                }`}
              >
                <History className="h-3.5 w-3.5" />
                <span>{dict.connection.modeReplay}</span>
              </button>
            </div>

            {/* Connection / Replay badge */}
            <div
              className={`inline-flex items-center gap-2 rounded-md border px-2.5 py-1 font-mono text-xs font-medium ${currentStatus.text}`}
            >
              <span
                className={`h-2 w-2 shrink-0 rounded-full ${currentStatus.dot}`}
              />
              <span>{currentStatus.label}</span>
            </div>

            {/* SLA Gate quick status */}
            {slaPassed !== null && (
              <div className="inline-flex flex-wrap items-center gap-1.5">
                <div
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 font-mono text-[11px] font-bold ${
                    slaPassed
                      ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                      : isExpectedStressFail
                        ? "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                        : "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                  }`}
                >
                  {slaPassed ? (
                    <ShieldCheck className="h-3.5 w-3.5" />
                  ) : (
                    <ShieldAlert className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {slaPassed
                      ? dict.sla.passBadge
                      : isExpectedStressFail
                        ? dict.sla.failExpectedBadge
                        : dict.sla.failBadge}
                  </span>
                </div>

                {!slaPassed && isExpectedStressFail && onLoadBaseline && (
                  <button
                    type="button"
                    onClick={onLoadBaseline}
                    className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 font-mono text-[11px] font-semibold text-emerald-700 transition-colors hover:bg-emerald-500/20 dark:text-emerald-300"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    <span>{dict.sla.loadBaselineBtn}</span>
                  </button>
                )}
              </div>
            )}

            {/* Scalable multi-language selector */}
            <div
              role="group"
              aria-label={dict.language.label}
              className="inline-flex items-center rounded-md border border-slate-200 bg-slate-100 p-0.5 dark:border-slate-800 dark:bg-slate-900"
            >
              <Globe
                aria-hidden="true"
                className="mx-1.5 h-3.5 w-3.5 text-slate-500 dark:text-slate-400"
              />
              {SUPPORTED_LOCALES.map((loc) => {
                const active = locale === loc.code;
                return (
                  <button
                    key={loc.code}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onLocaleChange(loc.code)}
                    className={`rounded px-2 py-1 font-mono text-xs font-semibold transition-colors ${
                      active
                        ? "bg-white text-slate-900 shadow-xs dark:bg-slate-800 dark:text-white"
                        : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                    }`}
                  >
                    {loc.label}
                  </button>
                );
              })}
            </div>

            {/* Light / Dark theme toggle */}
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={dict.theme.toggleLabel}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              {theme === "dark" ? (
                <>
                  <Sun className="h-3.5 w-3.5 text-amber-400" />
                  <span>{dict.theme.light}</span>
                </>
              ) : (
                <>
                  <Moon className="h-3.5 w-3.5 text-slate-700" />
                  <span>{dict.theme.dark}</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Navigation + Target Connection Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-2.5 dark:border-slate-800/80">
          <nav
            className="flex flex-wrap items-center gap-1.5"
            aria-label={dict.nav.ariaLabel}
          >
            <button
              type="button"
              onClick={() => onTabChange("telemetry")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                activeTab === "telemetry"
                  ? "bg-slate-900 text-white dark:bg-cyan-500 dark:text-slate-950"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-900 dark:hover:text-white"
              }`}
            >
              <Activity className="h-3.5 w-3.5" />
              <span>{dict.nav.telemetry}</span>
            </button>

            <button
              type="button"
              onClick={() => onTabChange("processes")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                activeTab === "processes"
                  ? "bg-slate-900 text-white dark:bg-cyan-500 dark:text-slate-950"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-900 dark:hover:text-white"
              }`}
            >
              <Cpu className="h-3.5 w-3.5" />
              <span>{dict.nav.processes}</span>
              {procCount > 0 && (
                <span className="rounded bg-black/10 px-1.5 py-0.5 font-mono text-[10px] dark:bg-white/15">
                  {procCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => onTabChange("validator")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                activeTab === "validator"
                  ? "bg-slate-900 text-white dark:bg-cyan-500 dark:text-slate-950"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-900 dark:hover:text-white"
              }`}
            >
              <FileCode2 className="h-3.5 w-3.5" />
              <span>{dict.nav.buildValidator}</span>
            </button>
          </nav>

          {/* Target IP / URL Bar (only active in Live mode) */}
          {dataSource === "live" && (
            <div className="flex w-full flex-wrap items-center gap-1.5 sm:w-auto">
              <div className="flex basis-full items-center rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-800 dark:bg-slate-900 sm:basis-auto sm:py-1">
                <Server className="mr-1.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                <span className="mr-2 hidden text-[11px] font-medium text-slate-500 dark:text-slate-400 md:inline">
                  {dict.connection.targetLabel}:
                </span>
                <input
                  type="text"
                  value={targetUrl}
                  onChange={(e) => onTargetUrlChange(e.target.value)}
                  placeholder={DEFAULT_TARGET_URL}
                  aria-label={dict.connection.targetLabel}
                  className="min-w-0 flex-1 bg-transparent font-mono text-xs text-slate-900 outline-none placeholder:text-slate-400 dark:text-slate-100 sm:w-48 sm:flex-initial"
                />
              </div>

              <button
                type="button"
                onClick={() => onTargetUrlChange(DEFAULT_TARGET_URL)}
                className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                {dict.connection.presetLocal}
              </button>
              <button
                type="button"
                onClick={() => onTargetUrlChange(LAN_PRESET_URL)}
                className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                {dict.connection.presetLan}
              </button>

              <button
                type="button"
                onClick={onRefresh}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>{dict.connection.connect}</span>
              </button>

              <button
                type="button"
                onClick={onTogglePause}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                {pollingPaused ? (
                  <>
                    <Play className="h-3.5 w-3.5 text-emerald-500" />
                    <span>{dict.connection.resume}</span>
                  </>
                ) : (
                  <>
                    <Pause className="h-3.5 w-3.5 text-amber-500" />
                    <span>{dict.connection.pause}</span>
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
