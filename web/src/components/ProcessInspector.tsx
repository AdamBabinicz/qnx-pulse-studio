"use client";

import { useState } from "react";
import { ArrowUpDown, Cpu, Info, Search } from "lucide-react";
import type { Dictionary } from "@/i18n";
import type { QnxProcEntry } from "@/types/qnx";

type SortKey = "cpu_pct" | "cpu_ms" | "priority" | "threads" | "pid";

interface ProcessInspectorProps {
  dict: Dictionary;
  procs: QnxProcEntry[];
  procTotal?: number;
}

export function ProcessInspector({
  dict,
  procs,
  procTotal,
}: ProcessInspectorProps) {
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("cpu_pct");
  const [sortAsc, setSortAsc] = useState(false);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc((prev) => !prev);
    } else {
      setSortKey(key);
      setSortAsc(key === "pid");
    }
  };

  const q = query.trim().toLowerCase();
  const filtered = q
    ? procs.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          String(p.pid).includes(q) ||
          p.policy.toLowerCase().includes(q),
      )
    : procs;

  const sorted = [...filtered].sort((a, b) => {
    const valA =
      sortKey === "cpu_pct"
        ? (a.cpu_pct ?? 0)
        : sortKey === "cpu_ms"
          ? (a.cpu_ms ?? 0)
          : sortKey === "priority"
            ? a.priority
            : sortKey === "threads"
              ? a.threads
              : a.pid;
    const valB =
      sortKey === "cpu_pct"
        ? (b.cpu_pct ?? 0)
        : sortKey === "cpu_ms"
          ? (b.cpu_ms ?? 0)
          : sortKey === "priority"
            ? b.priority
            : sortKey === "threads"
              ? b.threads
              : b.pid;

    if (valA === valB) {
      return a.pid - b.pid;
    }
    return sortAsc ? valA - valB : valB - valA;
  });

  const totalThreads = procs.reduce((acc, p) => acc + p.threads, 0);

  const policyClass = (policy: QnxProcEntry["policy"]) => {
    switch (policy) {
      case "FIFO":
        return "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300";
      case "RR":
        return "border-cyan-500/30 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300";
      default:
        return "border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300";
    }
  };

  const formatCpuMs = (ms?: number) => {
    if (typeof ms !== "number" || !Number.isFinite(ms)) {
      return "—";
    }
    return `${ms.toLocaleString("en-US")} ms`;
  };

  const countDisplay =
    typeof procTotal === "number" && procTotal > procs.length
      ? `${procs.length} / ${procTotal}`
      : `${procs.length}`;

  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            {dict.procs.title}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {dict.procs.subtitle}
          </p>
        </div>

        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
            <Cpu className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
            <span>
              {dict.procs.countLabel}: {countDisplay} ({totalThreads}{" "}
              {dict.procs.threads.toLowerCase()})
            </span>
          </span>

          <div className="flex w-full items-center rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-800 dark:bg-slate-950 sm:w-auto">
            <Search className="mr-1.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={dict.procs.searchPlaceholder}
              aria-label={dict.procs.searchPlaceholder}
              className="w-full bg-transparent text-xs text-slate-900 outline-none placeholder:text-slate-400 dark:text-slate-100 sm:w-52"
            />
          </div>
        </div>
      </div>

      <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 font-mono text-[11px] uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
              <th className="px-4 py-2.5">
                <button
                  type="button"
                  onClick={() => toggleSort("pid")}
                  className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                >
                  <span>{dict.procs.pid}</span>
                  <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th className="px-4 py-2.5">{dict.procs.binary}</th>
              <th className="px-4 py-2.5 text-right">
                <button
                  type="button"
                  onClick={() => toggleSort("threads")}
                  className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                >
                  <span>{dict.procs.threads}</span>
                  <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th className="px-4 py-2.5 text-right">
                <button
                  type="button"
                  onClick={() => toggleSort("priority")}
                  className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                >
                  <span>{dict.procs.priority}</span>
                  <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th className="px-4 py-2.5">{dict.procs.policy}</th>
              <th className="px-4 py-2.5 text-right">
                <button
                  type="button"
                  onClick={() => toggleSort("cpu_pct")}
                  className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                >
                  <span>{dict.procs.cpuPct}</span>
                  <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
              <th className="px-4 py-2.5 text-right">
                <button
                  type="button"
                  onClick={() => toggleSort("cpu_ms")}
                  className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white"
                >
                  <span>{dict.procs.cpuMs}</span>
                  <ArrowUpDown className="h-3 w-3" />
                </button>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {sorted.length === 0 ? (
              <tr>
                <td
                  colSpan={7}
                  className="px-4 py-8 text-center text-slate-500 dark:text-slate-400"
                >
                  {dict.procs.empty}
                </td>
              </tr>
            ) : (
              sorted.map((proc) => {
                const cpuPct = Math.max(0, Math.min(100, proc.cpu_pct ?? 0));
                return (
                  <tr
                    key={proc.pid}
                    className="transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  >
                    <td className="px-4 py-2 font-mono text-slate-500 dark:text-slate-400">
                      {proc.pid}
                    </td>
                    <td className="px-4 py-2 font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {proc.name}
                    </td>
                    <td className="px-4 py-2 text-right font-mono text-slate-700 dark:text-slate-300">
                      {proc.threads}
                    </td>
                    <td className="px-4 py-2 text-right font-mono text-slate-700 dark:text-slate-300">
                      {proc.priority}
                    </td>
                    <td className="px-4 py-2">
                      <span
                        className={`inline-block rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${policyClass(proc.policy)}`}
                      >
                        {proc.policy}
                      </span>
                    </td>
                    <td className="px-4 py-2 text-right font-mono text-slate-800 dark:text-slate-200">
                      <div className="inline-flex items-center justify-end gap-2">
                        <svg
                          viewBox="0 0 60 6"
                          preserveAspectRatio="none"
                          className="hidden h-1.5 w-14 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800 sm:block"
                          aria-hidden="true"
                        >
                          <rect
                            x={0}
                            y={0}
                            width={(cpuPct / 100) * 60}
                            height={6}
                            rx={3}
                            className={
                              proc.pid === 1
                                ? "fill-slate-400 dark:fill-slate-500"
                                : cpuPct >= 25
                                  ? "fill-amber-500 dark:fill-amber-400"
                                  : "fill-cyan-500 dark:fill-cyan-400"
                            }
                          />
                        </svg>
                        <span>
                          {typeof proc.cpu_pct === "number"
                            ? `${proc.cpu_pct.toFixed(2)}%`
                            : "—"}
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-2 text-right font-mono text-slate-600 dark:text-slate-400">
                      {formatCpuMs(proc.cpu_ms)}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <p className="mt-3 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
        <Info className="h-3.5 w-3.5 shrink-0 text-slate-400" />
        <span>{dict.procs.idleNote}</span>
      </p>
    </section>
  );
}
