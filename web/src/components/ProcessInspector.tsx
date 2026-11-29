"use client";

import { useState } from "react";
import { Cpu, Search } from "lucide-react";
import type { Dictionary } from "@/i18n";
import type { QnxProcEntry } from "@/types/qnx";

interface ProcessInspectorProps {
  dict: Dictionary;
  procs: QnxProcEntry[];
}

export function ProcessInspector({ dict, procs }: ProcessInspectorProps) {
  const [query, setQuery] = useState("");

  const q = query.trim().toLowerCase();
  const filtered = q
    ? procs.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          String(p.pid).includes(q) ||
          p.policy.toLowerCase().includes(q),
      )
    : procs;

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

        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
            <Cpu className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
            <span>
              {dict.procs.countLabel}: {procs.length} ({totalThreads}{" "}
              {dict.procs.threads.toLowerCase()})
            </span>
          </span>

          <div className="flex items-center rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-800 dark:bg-slate-950">
            <Search className="mr-1.5 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={dict.procs.searchPlaceholder}
              aria-label={dict.procs.searchPlaceholder}
              className="w-52 bg-transparent text-xs text-slate-900 outline-none placeholder:text-slate-400 dark:text-slate-100"
            />
          </div>
        </div>
      </div>

      <div className="mt-4 overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-800">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 font-mono text-[11px] uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400">
              <th className="px-4 py-2.5">{dict.procs.pid}</th>
              <th className="px-4 py-2.5">{dict.procs.binary}</th>
              <th className="px-4 py-2.5 text-right">{dict.procs.threads}</th>
              <th className="px-4 py-2.5 text-right">{dict.procs.priority}</th>
              <th className="px-4 py-2.5">{dict.procs.policy}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {filtered.length === 0 ? (
              <tr>
                <td
                  colSpan={5}
                  className="px-4 py-8 text-center text-slate-500 dark:text-slate-400"
                >
                  {dict.procs.empty}
                </td>
              </tr>
            ) : (
              filtered.map((proc) => (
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
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
