#!/usr/bin/env node
/**
 * QNX Pulse Studio — Zero-dependency MCP (Model Context Protocol) stdio server.
 * Speaks JSON-RPC 2.0 (NDJSON over stdin/stdout) with zero external packages.
 */

import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

const DEFAULT_TARGET = process.env.QNX_PULSE_TARGET || "http://127.0.0.1:8080";
const API_TOKEN = process.env.PULSE_API_TOKEN || "";

const SAMPLE_FILES = {
  baseline: path.join(REPO_ROOT, "samples", "qnx8-baseline.json"),
  stress: path.join(REPO_ROOT, "samples", "qnx8-stress-starvation.json"),
  fault: path.join(REPO_ROOT, "samples", "qnx8-fault-stall.json"),
};

function sendMessage(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function sendResult(id, result) {
  sendMessage({ jsonrpc: "2.0", id, result });
}

function sendError(id, code, message) {
  sendMessage({ jsonrpc: "2.0", id, error: { code, message } });
}

async function fetchAgentJson(targetUrl, pathname, method = "GET") {
  const base = (targetUrl || DEFAULT_TARGET).replace(/\/+$/, "");
  const headers = API_TOKEN ? { "X-Pulse-Token": API_TOKEN } : {};
  const res = await fetch(`${base}${pathname}`, {
    method,
    headers,
    signal: AbortSignal.timeout(3500),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`QNX agent HTTP ${res.status}: ${text}`);
  }
  return JSON.parse(text);
}

function loadTelemetrySource({ targetUrl, sampleName }) {
  if (sampleName && SAMPLE_FILES[sampleName]) {
    const raw = JSON.parse(fs.readFileSync(SAMPLE_FILES[sampleName], "utf8"));
    return Promise.resolve({
      source: `sample:${sampleName}`,
      telemetry: raw.telemetry || raw,
    });
  }
  return fetchAgentJson(targetUrl, "/api/telemetry", "GET").then((tel) => ({
    source: targetUrl || DEFAULT_TARGET,
    telemetry: tel,
  }));
}

function evaluateSla(telemetry, overrides = {}) {
  const limits = {
    maxIpcP99Us: Number(overrides.maxIpcP99Us ?? 500),
    maxIpcEwmaUs: Number(overrides.maxIpcEwmaUs ?? 250),
    maxRtMissRatio: Number(overrides.maxRtMissRatio ?? 0.01),
    maxRtJitterMaxUs: Number(overrides.maxRtJitterMaxUs ?? 10000),
  };

  const ipcP99 = Number(telemetry.ipc?.p99_us ?? 0);
  const ipcEwma = Number(telemetry.ipc?.ewma_us ?? telemetry.ipc?.avg_us ?? 0);
  const rtPeriods = Number(telemetry.scheduler?.rt_periods ?? 0);
  const rtMisses = Number(telemetry.scheduler?.rt_deadline_misses ?? 0);
  const rtMissRatio = Number(
    telemetry.scheduler?.rt_miss_ratio ??
      (rtPeriods > 0 ? rtMisses / rtPeriods : 0),
  );
  const rtJitterMax = Number(telemetry.scheduler?.rt_jitter_max_us ?? 0);

  const checks = [
    {
      id: "ipcP99",
      passed: ipcP99 <= limits.maxIpcP99Us,
      actual: ipcP99,
      limit: limits.maxIpcP99Us,
      unit: "us",
    },
    {
      id: "ipcEwma",
      passed: ipcEwma <= limits.maxIpcEwmaUs,
      actual: ipcEwma,
      limit: limits.maxIpcEwmaUs,
      unit: "us",
    },
    {
      id: "rtMissRatio",
      passed: rtMissRatio <= limits.maxRtMissRatio,
      actual: Number((rtMissRatio * 100).toFixed(3)),
      limit: Number((limits.maxRtMissRatio * 100).toFixed(3)),
      unit: "%",
    },
    {
      id: "rtJitterMax",
      passed: rtJitterMax <= limits.maxRtJitterMaxUs,
      actual: rtJitterMax,
      limit: limits.maxRtJitterMaxUs,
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

function diagnoseTelemetry(telemetry) {
  const findings = [];
  const p50 = telemetry.ipc?.p50_us ?? telemetry.ipc?.min_us ?? 0;
  const p99 = telemetry.ipc?.p99_us ?? 0;
  const ewma = telemetry.ipc?.ewma_us ?? telemetry.ipc?.avg_us ?? 0;

  if (
    telemetry.fault_injected ||
    (p99 > 1000 && p99 > Math.max(p50, 1) * 10) ||
    ewma > 500
  ) {
    findings.push({
      id: "ipcStall",
      severity: "critical",
      summary: `IPC stall: P50=${p50.toFixed(1)}us -> P99=${p99.toFixed(1)}us, EWMA=${ewma.toFixed(1)}us`,
      remediation: telemetry.fault_injected
        ? "Clear fault injection via qnx_toggle_fault(enabled=false)."
        : "Audit MsgReceive/MsgReply handlers for blocking syscalls or lock contention.",
    });
  }

  const rtMiss = telemetry.scheduler?.rt_deadline_misses ?? 0;
  const rtPeriods = telemetry.scheduler?.rt_periods ?? 0;
  if (rtMiss > 0) {
    findings.push({
      id: "rtOverrun",
      severity: "critical",
      summary: `SCHED_FIFO misses=${rtMiss}/${rtPeriods}, maxJitter=${(telemetry.scheduler?.rt_jitter_max_us ?? 0).toFixed(1)}us`,
      remediation:
        "Reset counters after boot warmup or eliminate host TCG timer stalls.",
    });
  }

  const normMiss = telemetry.scheduler?.norm_deadline_misses ?? 0;
  const normPeriods = telemetry.scheduler?.norm_periods ?? 0;
  if (normMiss > 0 && rtMiss === 0) {
    findings.push({
      id: "otherStarvation",
      severity: "warning",
      summary: `SCHED_OTHER misses=${normMiss}/${normPeriods} while SCHED_FIFO stayed at 0 misses`,
      remediation:
        "Keep RT control loops at SCHED_FIFO/RR >= 20; isolate batch workloads <= 10.",
    });
  }

  const pi = telemetry.prio_inversion;
  if (
    pi &&
    pi.none_us > 0 &&
    pi.inherit_us > 0 &&
    pi.none_us / pi.inherit_us >= 2
  ) {
    const speedup = pi.none_us / pi.inherit_us;
    findings.push({
      id: "prioInversion",
      severity: "info",
      summary: `PRIO_NONE=${(pi.none_us / 1000).toFixed(2)}ms vs PRIO_INHERIT=${(pi.inherit_us / 1000).toFixed(2)}ms (${speedup.toFixed(2)}x speedup)`,
      remediation:
        "Use PTHREAD_PRIO_INHERIT on all shared mutexes crossing priority bands.",
    });
  }

  if (findings.length === 0) {
    findings.push({
      id: "healthy",
      severity: "ok",
      summary: `Nominal RT envelope: IPC P99=${p99.toFixed(1)}us, FIFO misses=${rtMiss}/${rtPeriods}`,
      remediation: "No remediation required.",
    });
  }
  return findings;
}

function validateAndOptionallyFixBuild(content, applyFix) {
  const validate = (src) => {
    const normalized = src.replace(/\r\n/g, "\n");
    const lines = normalized.split("\n");
    const diagnostics = [];
    let balance = 0;

    lines.forEach((raw, idx) => {
      const noComment = raw.replace(/#.*$/, "").trim();
      if (!noComment) return;
      for (const ch of noComment) {
        if (ch === "{") balance++;
        if (ch === "}") {
          balance--;
          if (balance < 0) {
            diagnostics.push({
              ruleId: "QNX_UNMATCHED_CLOSE_BRACE",
              line: idx + 1,
              severity: "error",
            });
            balance = 0;
          }
        }
      }
      if (/\bio-pkt(?:-v[46](?:-hc)?)?\b|\bdevnp-[\w.-]+/i.test(noComment)) {
        diagnostics.push({
          ruleId: "QNX8_LEGACY_IOPKT",
          line: idx + 1,
          severity: "error",
        });
      }
      if (/\/system\/xbin\b|\bxbin\//i.test(noComment)) {
        diagnostics.push({
          ruleId: "QNX8_LEGACY_XBIN",
          line: idx + 1,
          severity: "warning",
        });
      }
      if (
        /\[[^\]]*perms\s*=\s*0?(?:777|666)\b[^\]]*\]|\bchmod\s+0?777\b/i.test(
          noComment,
        )
      ) {
        diagnostics.push({
          ruleId: "QNX_PERM_WORLD_WRITABLE",
          line: idx + 1,
          severity: "error",
        });
      }
      if (/\b(?:devnp-e1000|devs-e1000|-d\s+e1000)\b/i.test(noComment)) {
        diagnostics.push({
          ruleId: "QNX_QEMU_E1000_HINT",
          line: idx + 1,
          severity: "warning",
        });
      }
    });

    if (balance > 0) {
      diagnostics.push({
        ruleId: "QNX_UNCLOSED_OPEN_BRACE",
        line: 1,
        severity: "error",
      });
    }
    const joined = normalized;
    if (
      /\bprocnto/i.test(joined) &&
      /\[\s*\+?script\s*\]/i.test(joined) &&
      !/\bslogger2\b/i.test(joined)
    ) {
      diagnostics.push({
        ruleId: "QNX_MISSING_SLOGGER2",
        line: 1,
        severity: "warning",
      });
    }
    const errors = diagnostics.filter((d) => d.severity === "error").length;
    const warnings = diagnostics.filter((d) => d.severity === "warning").length;
    return {
      valid: errors === 0,
      score: Math.max(0, 100 - errors * 25 - warnings * 10),
      diagnostics,
    };
  };

  const before = validate(content);
  if (!applyFix) {
    return { before };
  }

  const normalized = content.replace(/\r\n/g, "\n");
  const out = [];
  for (const raw of normalized.split("\n")) {
    let line = raw
      .replace(/\/system\/xbin\b/gi, "/system/bin")
      .replace(/\bxbin\//gi, "bin/")
      .replace(/(perms\s*=\s*)0?777\b/gi, "$10755")
      .replace(/(perms\s*=\s*)0?666\b/gi, "$10644")
      .replace(/\bchmod\s+0?777\b/gi, "chmod 0755");

    if (/\bio-pkt(?:-v[46](?:-hc)?)?\b/i.test(line)) {
      const indent = line.match(/^(\s*)/)?.[1] ?? "";
      out.push(`${indent}io-sock -d vtnet_pci`);
      if (!normalized.includes("waitfor /dev/socket")) {
        out.push(`${indent}waitfor /dev/socket 5`);
      }
      continue;
    }
    if (/\bdevnp-[\w.-]+\.so\b/i.test(line)) {
      const indent = line.match(/^(\s*)/)?.[1] ?? "";
      line = `${indent}lib/dll/devs-vtnet_pci.so=lib/dll/devs-vtnet_pci.so`;
    } else {
      line = line
        .replace(/\bdevs-e1000\.so\b/gi, "devs-vtnet_pci.so")
        .replace(/-d\s+e1000\b/gi, "-d vtnet_pci");
    }
    out.push(line);
  }

  let fixed = out.join("\n");
  if (
    /\bprocnto/i.test(fixed) &&
    /\[\s*\+?script\s*\]/i.test(fixed) &&
    !/\bslogger2\b/i.test(fixed)
  ) {
    fixed = fixed.replace(
      /(\[\s*\+?script\s*\][^\n]*\n)/i,
      "$1    slogger2 -U 21:21\n",
    );
  }
  if (/\bslogger2\b/i.test(fixed) && !/\blibslog2\.so\b/i.test(fixed)) {
    fixed += "\nlibslog2.so";
  }
  if (/\bio-sock\b/i.test(fixed) && !/\blibsocket\.so\b/i.test(fixed)) {
    fixed += "\nlibsocket.so";
  }

  return {
    before,
    fixedSource: fixed,
    after: validate(fixed),
  };
}

const TOOLS = [
  {
    name: "qnx_get_telemetry",
    description:
      "Fetch real-time IPC, scheduler jitter/misses, memory, native pulse latency, and /proc CPU telemetry from a live QNX 8.0 target or built-in real trace sample.",
    inputSchema: {
      type: "object",
      properties: {
        targetUrl: {
          type: "string",
          description: "QNX agent URL (default http://127.0.0.1:8080)",
        },
        sampleName: {
          type: "string",
          enum: ["baseline", "stress", "fault"],
          description:
            "Optional offline QNX 8.0 sample trace to inspect without live VM",
        },
      },
    },
  },
  {
    name: "qnx_evaluate_sla",
    description:
      "Run the QNX real-time determinism SLA Gate (IPC P99, EWMA, RT miss ratio, max RT jitter) on live target telemetry or an offline sample.",
    inputSchema: {
      type: "object",
      properties: {
        targetUrl: { type: "string" },
        sampleName: { type: "string", enum: ["baseline", "stress", "fault"] },
        maxIpcP99Us: { type: "number" },
        maxIpcEwmaUs: { type: "number" },
        maxRtMissRatio: { type: "number" },
        maxRtJitterMaxUs: { type: "number" },
      },
    },
  },
  {
    name: "qnx_copilot_diagnose",
    description:
      "Diagnose IPC stalls, RT deadline misses, SCHED_OTHER starvation, and Priority Inheritance behavior with actionable remediation steps.",
    inputSchema: {
      type: "object",
      properties: {
        targetUrl: { type: "string" },
        sampleName: { type: "string", enum: ["baseline", "stress", "fault"] },
      },
    },
  },
  {
    name: "qnx_trigger_stress",
    description:
      "Trigger bounded SCHED_RR CPU contention on live QNX target (prio 9 = RR contention, prio 10 = E3 starvation vs prio 9/20).",
    inputSchema: {
      type: "object",
      properties: {
        targetUrl: { type: "string" },
        sec: { type: "number", minimum: 1, maximum: 30 },
        prio: { type: "number", minimum: 1, maximum: 25 },
      },
    },
  },
  {
    name: "qnx_toggle_fault",
    description:
      "Enable or disable simulated 15ms IPC server handler stall fault on the live QNX target.",
    inputSchema: {
      type: "object",
      required: ["enabled"],
      properties: {
        targetUrl: { type: "string" },
        enabled: { type: "boolean" },
      },
    },
  },
  {
    name: "qnx_run_prio_inversion_lab",
    description:
      "Execute the native QNX Priority Inversion A/B Lab (PTHREAD_PRIO_NONE vs PTHREAD_PRIO_INHERIT on pinned CPU 0) and return measured speedup.",
    inputSchema: {
      type: "object",
      properties: {
        targetUrl: { type: "string" },
      },
    },
  },
  {
    name: "qnx_reset_stats",
    description:
      "Reset IPC histogram, EWMA, and scheduler deadline miss counters on the live QNX target.",
    inputSchema: {
      type: "object",
      properties: {
        targetUrl: { type: "string" },
      },
    },
  },
  {
    name: "qnx_validate_and_fix_build",
    description:
      "Statically validate a QNX .build file for QNX 8.0 compatibility and optionally auto-fix legacy io-pkt/xbin/perms issues.",
    inputSchema: {
      type: "object",
      required: ["content"],
      properties: {
        content: { type: "string" },
        autoFix: { type: "boolean", default: false },
      },
    },
  },
];

async function handleToolCall(name, args = {}) {
  switch (name) {
    case "qnx_get_telemetry": {
      const data = await loadTelemetrySource(args);
      return data;
    }
    case "qnx_evaluate_sla": {
      const { source, telemetry } = await loadTelemetrySource(args);
      return { source, sla: evaluateSla(telemetry, args) };
    }
    case "qnx_copilot_diagnose": {
      const { source, telemetry } = await loadTelemetrySource(args);
      return {
        source,
        sla: evaluateSla(telemetry),
        findings: diagnoseTelemetry(telemetry),
      };
    }
    case "qnx_trigger_stress": {
      const sec = Math.min(30, Math.max(1, Number(args.sec ?? 5)));
      const prio = Math.min(25, Math.max(1, Number(args.prio ?? 10)));
      return await fetchAgentJson(
        args.targetUrl,
        `/api/stress?sec=${sec}&prio=${prio}`,
        "POST",
      );
    }
    case "qnx_toggle_fault": {
      const enabled = args.enabled ? 1 : 0;
      return await fetchAgentJson(
        args.targetUrl,
        `/api/fault?enabled=${enabled}`,
        "POST",
      );
    }
    case "qnx_run_prio_inversion_lab": {
      return await fetchAgentJson(
        args.targetUrl,
        "/api/prio-inv?mode=both",
        "POST",
      );
    }
    case "qnx_reset_stats": {
      return await fetchAgentJson(args.targetUrl, "/api/reset", "POST");
    }
    case "qnx_validate_and_fix_build": {
      return validateAndOptionallyFixBuild(
        String(args.content || ""),
        Boolean(args.autoFix),
      );
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

async function handleRequest(req) {
  const { id, method, params } = req;
  if (id === undefined || id === null) {
    return;
  }

  try {
    if (method === "initialize") {
      sendResult(id, {
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "qnx-pulse-mcp", version: "1.0.0" },
      });
      return;
    }
    if (method === "ping") {
      sendResult(id, {});
      return;
    }
    if (method === "tools/list") {
      sendResult(id, { tools: TOOLS });
      return;
    }
    if (method === "tools/call") {
      const output = await handleToolCall(params?.name, params?.arguments);
      sendResult(id, {
        content: [{ type: "text", text: JSON.stringify(output, null, 2) }],
      });
      return;
    }
    sendError(id, -32601, `Method not found: ${method}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (method === "tools/call") {
      sendResult(id, {
        isError: true,
        content: [{ type: "text", text: msg }],
      });
    } else {
      sendError(id, -32000, msg);
    }
  }
}

const rl = readline.createInterface({
  input: process.stdin,
  crlfDelay: Infinity,
});

rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  try {
    const req = JSON.parse(trimmed);
    void handleRequest(req);
  } catch (err) {
    console.error("Invalid JSON-RPC line:", err);
  }
});
