#!/usr/bin/env node
/**
 * QNX Pulse Studio — Zero-dependency Real-Time Determinism SLA Gate CLI.
 * Evaluates live QEMU/board telemetry (--target) or exported JSON traces (--file)
 * against hard real-time thresholds. Exit codes: 0 = PASS, 1 = SLA FAIL, 2 = ERROR.
 */

import fs from "node:fs";
import path from "node:path";

const DEFAULT_THRESHOLDS = {
  maxIpcP99Us: 500,
  maxIpcEwmaUs: 250,
  maxRtMissRatio: 0.01,
  maxRtJitterMaxUs: 10000,
};

function printHelp() {
  console.log(`Usage:
  node scripts/qnx-sla-gate.mjs --target http://127.0.0.1:8080 [options]
  node scripts/qnx-sla-gate.mjs --file samples/qnx8-baseline.json [options]

Options:
  --target <url>            Live qnx-pulse-agent base URL
  --file <path>             Offline telemetry JSON trace path
  --token <secret>          Optional X-Pulse-Token (or env PULSE_API_TOKEN)
  --max-p99-us <num>        Max IPC P99 latency in us (default: ${DEFAULT_THRESHOLDS.maxIpcP99Us})
  --max-ewma-us <num>       Max IPC EWMA latency in us (default: ${DEFAULT_THRESHOLDS.maxIpcEwmaUs})
  --max-rt-miss-ratio <num> Max SCHED_FIFO deadline miss ratio 0..1 (default: ${DEFAULT_THRESHOLDS.maxRtMissRatio})
  --max-rt-jitter-us <num>  Max SCHED_FIFO wakeup jitter in us (default: ${DEFAULT_THRESHOLDS.maxRtJitterMaxUs})
  --json                    Print structured JSON output
  -h, --help                Show help`);
}

function parseArgs(argv) {
  const opts = {
    target: "",
    file: "",
    token: process.env.PULSE_API_TOKEN || "",
    json: false,
    help: false,
    thresholds: { ...DEFAULT_THRESHOLDS },
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for ${arg}`);
      }
      return argv[++i];
    };

    if (arg === "-h" || arg === "--help") {
      opts.help = true;
    } else if (arg === "--json") {
      opts.json = true;
    } else if (arg === "--target") {
      opts.target = next();
    } else if (arg === "--file") {
      opts.file = next();
    } else if (arg === "--token") {
      opts.token = next();
    } else if (arg === "--max-p99-us") {
      opts.thresholds.maxIpcP99Us = Number(next());
    } else if (arg === "--max-ewma-us") {
      opts.thresholds.maxIpcEwmaUs = Number(next());
    } else if (arg === "--max-rt-miss-ratio") {
      opts.thresholds.maxRtMissRatio = Number(next());
    } else if (arg === "--max-rt-jitter-us") {
      opts.thresholds.maxRtJitterMaxUs = Number(next());
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  for (const [k, v] of Object.entries(opts.thresholds)) {
    if (!Number.isFinite(v) || v < 0) {
      throw new Error(`Invalid threshold value for ${k}: ${v}`);
    }
  }

  return opts;
}

function extractTelemetry(raw) {
  if (!raw || typeof raw !== "object") {
    throw new Error("Telemetry payload is not a JSON object.");
  }
  const tel = "telemetry" in raw && raw.telemetry ? raw.telemetry : raw;
  if (!tel.ipc || !tel.scheduler) {
    throw new Error("Invalid telemetry shape: missing 'ipc' or 'scheduler'.");
  }
  return tel;
}

function evaluateSla(telemetry, thresholds) {
  const ipcP99 = Number(telemetry.ipc.p99_us ?? 0);
  const ipcEwma = Number(telemetry.ipc.ewma_us ?? telemetry.ipc.avg_us ?? 0);
  const rtPeriods = Number(telemetry.scheduler.rt_periods ?? 0);
  const rtMisses = Number(telemetry.scheduler.rt_deadline_misses ?? 0);
  const rtMissRatio = Number(
    telemetry.scheduler.rt_miss_ratio ??
      (rtPeriods > 0 ? rtMisses / rtPeriods : 0),
  );
  const rtJitterMax = Number(telemetry.scheduler.rt_jitter_max_us ?? 0);

  const checks = [
    {
      id: "ipcP99",
      label: "IPC P99 Latency (us)",
      passed: ipcP99 <= thresholds.maxIpcP99Us,
      actual: ipcP99,
      limit: thresholds.maxIpcP99Us,
      unit: "us",
    },
    {
      id: "ipcEwma",
      label: "IPC EWMA Latency (us)",
      passed: ipcEwma <= thresholds.maxIpcEwmaUs,
      actual: ipcEwma,
      limit: thresholds.maxIpcEwmaUs,
      unit: "us",
    },
    {
      id: "rtMissRatio",
      label: "SCHED_FIFO Miss Ratio (%)",
      passed: rtMissRatio <= thresholds.maxRtMissRatio,
      actual: Number((rtMissRatio * 100).toFixed(3)),
      limit: Number((thresholds.maxRtMissRatio * 100).toFixed(3)),
      unit: "%",
    },
    {
      id: "rtJitterMax",
      label: "SCHED_FIFO Max Jitter (us)",
      passed: rtJitterMax <= thresholds.maxRtJitterMaxUs,
      actual: rtJitterMax,
      limit: thresholds.maxRtJitterMaxUs,
      unit: "us",
    },
  ];

  const passCount = checks.filter((c) => c.passed).length;
  return {
    passed: passCount === checks.length,
    passCount,
    totalCount: checks.length,
    checks,
  };
}

async function loadTelemetry(opts) {
  if (opts.file) {
    const resolved = path.resolve(opts.file);
    const content = fs.readFileSync(resolved, "utf8");
    return {
      source: resolved,
      telemetry: extractTelemetry(JSON.parse(content)),
    };
  }

  const base = opts.target.replace(/\/+$/, "");
  const endpoint = `${base}/api/telemetry`;
  const headers = opts.token ? { "X-Pulse-Token": opts.token } : {};
  const res = await fetch(endpoint, {
    headers,
    signal: AbortSignal.timeout(3000),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} from ${endpoint}`);
  }
  const payload = await res.json();
  return {
    source: endpoint,
    telemetry: extractTelemetry(payload),
  };
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    printHelp();
    process.exit(2);
  }

  if (opts.help || (!opts.target && !opts.file)) {
    printHelp();
    process.exit(opts.help ? 0 : 2);
  }

  try {
    const { source, telemetry } = await loadTelemetry(opts);
    const result = evaluateSla(telemetry, opts.thresholds);
    const summary = {
      status: result.passed ? "PASS" : "FAIL",
      source,
      targetHost: telemetry.hostname || "unknown",
      osVersion: telemetry.os_version || "unknown",
      arch: telemetry.arch || "unknown",
      passCount: result.passCount,
      totalCount: result.totalCount,
      thresholds: opts.thresholds,
      checks: result.checks,
    };

    if (opts.json) {
      console.log(JSON.stringify(summary, null, 2));
    } else {
      console.log(
        `[QNX SLA GATE] ${summary.status} (${summary.passCount}/${summary.totalCount}) - ${summary.osVersion} (${summary.arch}) @ ${source}`,
      );
      for (const c of result.checks) {
        const mark = c.passed ? "PASS" : "FAIL";
        console.log(
          `  [${mark}] ${c.label}: actual=${c.actual}${c.unit} limit=${c.limit}${c.unit}`,
        );
      }
    }

    process.exit(result.passed ? 0 : 1);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (opts.json) {
      console.log(JSON.stringify({ status: "ERROR", error: msg }, null, 2));
    } else {
      console.error(`[QNX SLA GATE] ERROR: ${msg}`);
    }
    process.exit(2);
  }
}

await main();
