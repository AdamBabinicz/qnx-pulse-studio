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

const RULE_COPY = {
  QNX_UNMATCHED_CLOSE_BRACE: {
    title: "Unexpected closing brace '}'",
    detail: "Found '}' without a matching opening '{' block.",
    suggestion:
      "Remove the stray '}' or verify inline script block boundaries.",
  },
  QNX8_LEGACY_IOPKT: {
    title: "Legacy QNX 7 networking stack (io-pkt / devnp-*)",
    detail:
      "QNX 8.0 removed io-pkt and devnp-* drivers in favor of the FreeBSD-based io-sock stack.",
    suggestion:
      "Replace with 'io-sock' and matching 'devs-*.so' / 'mods-*.so' drivers (e.g. devs-vtnet_pci.so).",
  },
  QNX8_LEGACY_XBIN: {
    title: "Deprecated /system/xbin path (QNX 8.0.2+)",
    detail:
      "QNX SDP 8.0.2+ consolidated target binaries into /system/bin; /system/xbin may not exist.",
    suggestion:
      "Update references from /system/xbin to /system/bin and 'bin/<binary>'.",
  },
  QNX_PERM_WORLD_WRITABLE: {
    title: "World-writable permission (777 / 666)",
    detail:
      "Any unprivileged process can overwrite this binary or script in the target image.",
    suggestion:
      "Restrict permissions to [perms=0755] for executables or [perms=0644] for data files.",
  },
  QNX_QEMU_E1000_HINT: {
    title: "Intel e1000 NIC driver specified",
    detail:
      "Default QNX 8.0 mkqnximage QEMU scripts expect virtio-net (vtnet0 / devs-vtnet_pci.so).",
    suggestion:
      "If booting in QEMU with mkqnximage defaults, use devs-vtnet_pci.so and '-device virtio-net-pci'.",
  },
  QNX_UNCLOSED_OPEN_BRACE: {
    title: "Unclosed buildfile block '{'",
    detail:
      "{count} opening brace(s) lack a closing '}'. mkifs will fail to parse the image.",
    suggestion:
      "Add matching '}' at the end of the .bootstrap, .script, or inline file block.",
  },
  QNX_MISSING_PROCNTO: {
    title: "No procnto microkernel entry detected",
    detail:
      "Bootable IFS images require procnto (e.g. procnto-smp-instr) inside the .bootstrap block.",
    suggestion:
      "If this is a full IFS buildfile, add procnto-smp-instr to .bootstrap (ignore for partial snippets).",
  },
  QNX_MISSING_SCRIPT: {
    title: "Missing [+script] startup section",
    detail:
      "Microkernel boots, but no startup script is defined to launch drivers or shell.",
    suggestion:
      "Add a '[+script] .script = { ... }' block with slogger2, serial driver, and shell.",
  },
  QNX_MISSING_SLOGGER2: {
    title: "slogger2 daemon not started in boot script",
    detail:
      "QNX drivers, io-sock, and slog2f() telemetry rely on slogger2 for structured logging.",
    suggestion:
      "Start 'slogger2' early inside your [+script] block and include libslog2.so.",
  },
  QNX8_IOSOCK_NO_DRIVER: {
    title: "io-sock launched without explicit network driver",
    detail:
      "Ensure matching devs-*.so or mods-*.so driver modules are included in the image.",
    suggestion:
      "Add e.g. 'io-sock -d vtnet_pci' and include 'lib/dll/devs-vtnet_pci.so'.",
  },
  QNX8_MODERN_NET_OK: {
    title: "Modern QNX 8.0 io-sock stack detected",
    detail: "Buildfile uses QNX 8.0 io-sock networking architecture.",
    suggestion:
      "Verify 'waitfor /dev/socket' before invoking ifconfig or starting network daemons.",
  },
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
  const devctlCalls = telemetry.devctl_calls ?? 0;

  if (
    telemetry.fault_injected ||
    (p99 > 1000 && p99 > Math.max(p50, 1) * 10) ||
    ewma > 500
  ) {
    const tailRatio = (p99 / Math.max(p50, 1)).toFixed(0);
    findings.push({
      id: "ipcStall",
      severity: "critical",
      summary: `IPC stall: P50=${p50.toFixed(1)}us -> P99=${p99.toFixed(1)}us, EWMA=${ewma.toFixed(1)}us`,
      evidence: [
        `E1: IPC P99=${p99.toFixed(1)}us (${tailRatio}x above P50 ${p50.toFixed(1)}us, limit 500.0us)`,
        `E2: IPC EWMA=${ewma.toFixed(1)}us (fault_injected=${String(Boolean(telemetry.fault_injected))})`,
        `E3: /dev/qnxpulse samples=${telemetry.ipc?.samples ?? 0}, devctl_calls=${devctlCalls}`,
      ],
      qnxApi: "MsgSend() / MsgReceive() / MsgReply()",
      sourcePath: "qnx-agent/src/ipc_bench.c",
      fixSnippet:
        "- usleep(15000); /* blocking handler stall */\n+ MsgReply(rcvid, EOK, &rep, sizeof(rep)); /* non-blocking fast path */",
      remediation: telemetry.fault_injected
        ? "Clear fault injection via qnx_toggle_fault(enabled=false)."
        : "Audit MsgReceive/MsgReply handlers for blocking syscalls or lock contention.",
    });
  }

  const rtMiss = telemetry.scheduler?.rt_deadline_misses ?? 0;
  const rtPeriods = telemetry.scheduler?.rt_periods ?? 0;
  const rtJitterMax = telemetry.scheduler?.rt_jitter_max_us ?? 0;
  if (rtMiss > 0) {
    findings.push({
      id: "rtOverrun",
      severity: "critical",
      summary: `SCHED_FIFO misses=${rtMiss}/${rtPeriods}, maxJitter=${rtJitterMax.toFixed(1)}us`,
      evidence: [
        `E1: SCHED_FIFO (prio ${telemetry.scheduler?.rt_priority ?? 20}) missed ${rtMiss}/${rtPeriods} periods`,
        `E2: Max wakeup jitter=${rtJitterMax.toFixed(1)}us (SLA limit 10000.0us)`,
      ],
      qnxApi: "ClockCycles() / timer_create(CLOCK_MONOTONIC)",
      sourcePath: "qnx-agent/src/ipc_bench.c",
      fixSnippet:
        "struct sched_param sp = { .sched_priority = 20 };\npthread_setschedparam(pthread_self(), SCHED_FIFO, &sp);",
      remediation:
        "Reset counters after boot warmup or eliminate host TCG timer stalls.",
    });
  }

  const normMiss = telemetry.scheduler?.norm_deadline_misses ?? 0;
  const normPeriods = telemetry.scheduler?.norm_periods ?? 0;
  const normMax = telemetry.scheduler?.norm_jitter_max_us ?? 0;
  if (normMiss > 0 && rtMiss === 0) {
    findings.push({
      id: "otherStarvation",
      severity: "warning",
      summary: `SCHED_OTHER misses=${normMiss}/${normPeriods} while SCHED_FIFO stayed at 0 misses`,
      evidence: [
        `E1: SCHED_OTHER (prio ${telemetry.scheduler?.norm_priority ?? 9}) misses=${normMiss}/${normPeriods}, max=${normMax.toFixed(1)}us`,
        `E2: SCHED_FIFO (prio ${telemetry.scheduler?.rt_priority ?? 20}) misses=0/${rtPeriods} under identical CPU load`,
        `E3: stress_active=${String(Boolean(telemetry.stress_active))} (prio=${telemetry.stress_priority ?? 9})`,
      ],
      qnxApi: "sched_setscheduler(..., SCHED_FIFO) / ThreadCtl()",
      sourcePath: "qnx-agent/src/ipc_bench.c",
      fixSnippet:
        "- pthread_setschedparam(tid, SCHED_OTHER, &low_sp);\n+ pthread_setschedparam(tid, SCHED_FIFO, &rt_prio20_sp);",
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
      evidence: [
        `E1: PTHREAD_PRIO_NONE blocked High (22) for ${(pi.none_us / 1000).toFixed(2)}ms`,
        `E2: PTHREAD_PRIO_INHERIT reduced block to ${(pi.inherit_us / 1000).toFixed(2)}ms (${speedup.toFixed(2)}x speedup)`,
        `E3: CPU-0 pinned Medium (15) preemption verified across ${pi.runs ?? 1} lab run(s)`,
      ],
      qnxApi: "pthread_mutexattr_setprotocol(&attr, PTHREAD_PRIO_INHERIT)",
      sourcePath: "qnx-agent/src/ipc_bench.c",
      fixSnippet:
        "- pthread_mutexattr_setprotocol(&attr, PTHREAD_PRIO_NONE);\n+ pthread_mutexattr_setprotocol(&attr, PTHREAD_PRIO_INHERIT);",
      remediation:
        "Use PTHREAD_PRIO_INHERIT on all shared mutexes crossing priority bands.",
    });
  }

  if (findings.length === 0) {
    findings.push({
      id: "healthy",
      severity: "ok",
      summary: `Nominal RT envelope: IPC P99=${p99.toFixed(1)}us, FIFO misses=${rtMiss}/${rtPeriods}`,
      evidence: [
        `E1: IPC P50=${p50.toFixed(1)}us, P99=${p99.toFixed(1)}us, EWMA=${ewma.toFixed(1)}us`,
        `E2: SCHED_FIFO misses=${rtMiss}/${rtPeriods}, maxJitter=${rtJitterMax.toFixed(1)}us`,
        `E3: /dev/qnxpulse reads=${telemetry.resmgr_reads ?? 0}, devctl_calls=${devctlCalls}`,
      ],
      qnxApi: "ClockCycles() + /dev/qnxpulse devctl() ABI v1",
      sourcePath: "qnx-agent/src/resmgr.c",
      remediation: "No remediation required.",
    });
  }

  return findings;
}

function validateQnxBuild(content) {
  const normalized = content.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  if (!normalized.trim()) {
    return {
      valid: false,
      score: 0,
      lineCount: 0,
      errorCount: 0,
      warningCount: 0,
      infoCount: 0,
      detectedProfile: "unknown",
      diagnostics: [],
    };
  }

  const diagnostics = [];
  const activeLines = [];
  let braceBalance = 0;
  let firstUnclosedLine = 0;

  lines.forEach((raw, idx) => {
    const lineNum = idx + 1;
    const noComment = raw.replace(/#.*$/, "").trim();
    if (!noComment) return;
    activeLines.push({ line: lineNum, text: noComment });

    for (const ch of noComment) {
      if (ch === "{") {
        if (braceBalance === 0) {
          firstUnclosedLine = lineNum;
        }
        braceBalance++;
      } else if (ch === "}") {
        braceBalance--;
        if (braceBalance < 0) {
          diagnostics.push({
            ruleId: "QNX_UNMATCHED_CLOSE_BRACE",
            line: lineNum,
            severity: "error",
            snippet: noComment,
          });
          braceBalance = 0;
        }
      }
    }

    if (/\bio-pkt(?:-v[46](?:-hc)?)?\b|\bdevnp-[\w.-]+/i.test(noComment)) {
      diagnostics.push({
        ruleId: "QNX8_LEGACY_IOPKT",
        line: lineNum,
        severity: "error",
        snippet: noComment,
      });
    }
    if (/\/system\/xbin\b|\bxbin\//i.test(noComment)) {
      diagnostics.push({
        ruleId: "QNX8_LEGACY_XBIN",
        line: lineNum,
        severity: "warning",
        snippet: noComment,
      });
    }
    if (
      /\[[^\]]*perms\s*=\s*0?(?:777|666)\b[^\]]*\]|\bchmod\s+0?777\b/i.test(
        noComment,
      )
    ) {
      diagnostics.push({
        ruleId: "QNX_PERM_WORLD_WRITABLE",
        line: lineNum,
        severity: "error",
        snippet: noComment,
      });
    }
    if (/\b(?:devnp-e1000|devs-e1000|-d\s+e1000)\b/i.test(noComment)) {
      diagnostics.push({
        ruleId: "QNX_QEMU_E1000_HINT",
        line: lineNum,
        severity: "warning",
        snippet: noComment,
      });
    }
  });

  if (braceBalance > 0) {
    diagnostics.push({
      ruleId: "QNX_UNCLOSED_OPEN_BRACE",
      line: firstUnclosedLine || 1,
      severity: "error",
      snippet: lines[(firstUnclosedLine || 1) - 1]?.trim() ?? "{",
      params: { count: braceBalance },
    });
  }

  const joined = activeLines.map((l) => l.text).join("\n");
  const hasProcnto = /\bprocnto/i.test(joined);
  const hasScript = /\[\s*\+?script\s*\]|\.script\s*=/i.test(joined);
  const hasBootstrap = /\[\s*virtual\s*=|\.bootstrap\s*=/i.test(joined);
  const hasSlogger2 = /\bslogger2\b/i.test(joined);
  const hasIoSock = /\bio-sock\b/i.test(joined);
  const hasLegacyNet = /\bio-pkt|\bdevnp-/i.test(joined);
  const hasIoSockDriver =
    /\b(?:devs|mods)-[\w.-]+\.so\b|\bio-sock\s+[^#\n]*-d\s+\w+/i.test(joined);
  const hasPulseAgent = /\bqnx-pulse-agent\b/i.test(joined);

  if ((hasBootstrap || hasScript) && !hasProcnto) {
    diagnostics.push({
      ruleId: "QNX_MISSING_PROCNTO",
      line: 1,
      severity: "warning",
      snippet: activeLines[0]?.text ?? "",
    });
  }
  if (hasProcnto && !hasScript) {
    diagnostics.push({
      ruleId: "QNX_MISSING_SCRIPT",
      line: 1,
      severity: "warning",
      snippet: activeLines[0]?.text ?? "",
    });
  }
  if (hasProcnto && hasScript && !hasSlogger2) {
    diagnostics.push({
      ruleId: "QNX_MISSING_SLOGGER2",
      line: 1,
      severity: "warning",
      snippet: "slogger2",
    });
  }
  if (hasIoSock && !hasIoSockDriver) {
    diagnostics.push({
      ruleId: "QNX8_IOSOCK_NO_DRIVER",
      line: 1,
      severity: "warning",
      snippet: "io-sock",
    });
  }
  if (hasIoSock && !hasLegacyNet) {
    diagnostics.push({
      ruleId: "QNX8_MODERN_NET_OK",
      line: 1,
      severity: "info",
      snippet: "io-sock",
    });
  }

  const errorCount = diagnostics.filter((d) => d.severity === "error").length;
  const warningCount = diagnostics.filter(
    (d) => d.severity === "warning",
  ).length;
  const infoCount = diagnostics.filter((d) => d.severity === "info").length;

  let detectedProfile = "unknown";
  if (hasLegacyNet || /\/system\/xbin\b|\bxbin\//i.test(joined)) {
    detectedProfile = "legacy-qnx7";
  } else if (hasIoSock || hasPulseAgent || /devs-vtnet_pci\.so/i.test(joined)) {
    detectedProfile = "qnx8";
  } else if (hasProcnto || hasScript) {
    detectedProfile = "minimal";
  }

  return {
    valid: errorCount === 0,
    score: Math.max(
      0,
      Math.min(100, 100 - errorCount * 25 - warningCount * 10),
    ),
    lineCount: lines.length,
    errorCount,
    warningCount,
    infoCount,
    detectedProfile,
    diagnostics,
  };
}

function buildSarifReport(validation, artifactUri = "system.build") {
  const rulesMap = new Map();
  const results = [];

  for (const diag of validation.diagnostics) {
    const copy = RULE_COPY[diag.ruleId] ?? {
      title: diag.ruleId,
      detail: diag.ruleId,
      suggestion: "",
    };
    const level =
      diag.severity === "error"
        ? "error"
        : diag.severity === "warning"
          ? "warning"
          : "note";
    const detail = copy.detail.replace(/\{(\w+)\}/g, (_, k) =>
      diag.params && k in diag.params ? String(diag.params[k]) : `{${k}}`,
    );

    if (!rulesMap.has(diag.ruleId)) {
      rulesMap.set(diag.ruleId, {
        id: diag.ruleId,
        name: diag.ruleId,
        shortDescription: { text: copy.title },
        fullDescription: { text: copy.detail },
        help: { text: copy.suggestion },
        defaultConfiguration: { level },
      });
    }

    results.push({
      ruleId: diag.ruleId,
      level,
      message: { text: `${copy.title}: ${detail} (${copy.suggestion})` },
      locations: [
        {
          physicalLocation: {
            artifactLocation: { uri: artifactUri },
            region: {
              startLine: Math.max(1, diag.line),
              ...(diag.snippet ? { snippet: { text: diag.snippet } } : {}),
            },
          },
        },
      ],
    });
  }

  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "QNX Pulse Studio .build Static Analyzer",
            version: "1.0.0",
            informationUri: "https://github.com/AdamBabinicz/qnx-pulse-studio",
            rules: Array.from(rulesMap.values()),
          },
        },
        results,
      },
    ],
  };
}

function validateAndOptionallyFixBuild(content, applyFix, format = "json") {
  const before = validateQnxBuild(content);
  if (!applyFix) {
    if (format === "sarif") {
      return buildSarifReport(before);
    }
    return { before };
  }

  const normalized = content.replace(/\r\n/g, "\n");
  const outLines = [];
  for (const raw of normalized.split("\n")) {
    let line = raw
      .replace(/\/system\/xbin\b/gi, "/system/bin")
      .replace(/\bxbin\//gi, "bin/")
      .replace(/(perms\s*=\s*)0?777\b/gi, "$10755")
      .replace(/(perms\s*=\s*)0?666\b/gi, "$10644")
      .replace(/\bchmod\s+0?777\b/gi, "chmod 0755");

    if (/\bio-pkt(?:-v[46](?:-hc)?)?\b/i.test(line)) {
      const indent = line.match(/^(\s*)/)?.[1] ?? "";
      outLines.push(`${indent}io-sock -d vtnet_pci`);
      if (!normalized.includes("waitfor /dev/socket")) {
        outLines.push(`${indent}waitfor /dev/socket 5`);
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

    outLines.push(line);
  }

  let interim = outLines.join("\n");
  const hasProcnto = /\bprocnto/i.test(interim);
  const hasScript = /\[\s*\+?script\s*\]|\.script\s*=/i.test(interim);
  const hasSlogger2 = /\bslogger2\b/i.test(interim);

  if (hasProcnto && hasScript && !hasSlogger2) {
    const injected = [];
    let inserted = false;
    for (const line of outLines) {
      injected.push(line);
      if (!inserted && /\[\s*\+?script\s*\]/i.test(line)) {
        injected.push("    slogger2 -U 21:21");
        inserted = true;
      }
    }
    if (inserted) {
      outLines.splice(0, outLines.length, ...injected);
      interim = outLines.join("\n");
    }
  }

  if (/\bslogger2\b/i.test(interim) && !/\blibslog2\.so\b/i.test(interim)) {
    outLines.push("libslog2.so");
  }
  if (/\bio-sock\b/i.test(interim) && !/\blibsocket\.so\b/i.test(interim)) {
    outLines.push("libsocket.so");
  }

  let balance = 0;
  for (let idx = 0; idx < outLines.length; idx++) {
    const clean = outLines[idx].replace(/#.*$/, "");
    for (const ch of clean) {
      if (ch === "{") balance++;
      if (ch === "}") {
        balance--;
        if (balance < 0) {
          if (clean.trim() === "}") {
            outLines.splice(idx, 1);
            idx--;
          }
          balance = 0;
        }
      }
    }
  }
  while (balance > 0) {
    outLines.push("}");
    balance--;
  }

  const fixedSource = outLines.join("\n");
  const after = validateQnxBuild(fixedSource);
  if (format === "sarif") {
    return {
      before: buildSarifReport(before),
      fixedSource,
      after: buildSarifReport(after),
    };
  }
  return {
    before,
    fixedSource,
    after,
  };
}

function safeDur(val, fallback = 1) {
  return typeof val === "number" && Number.isFinite(val) && val > 0
    ? Number(Math.max(1, val).toFixed(2))
    : fallback;
}

function buildPerfettoTrace(telemetry, sourceLabel) {
  const events = [
    {
      name: "process_name",
      cat: "__metadata",
      ph: "M",
      ts: 0,
      pid: 1,
      tid: 0,
      args: {
        name: `QNX 8.0 Microkernel IPC (${telemetry.hostname} / ${telemetry.arch})`,
        source: sourceLabel,
      },
    },
    {
      name: "thread_name",
      cat: "__metadata",
      ph: "M",
      ts: 0,
      pid: 1,
      tid: 1,
      args: { name: "MsgSend / MsgReply Burst (ClockCycles)" },
    },
    {
      name: "process_name",
      cat: "__metadata",
      ph: "M",
      ts: 0,
      pid: 2,
      tid: 0,
      args: { name: "QNX Real-Time Scheduler (10 ms Probe)" },
    },
    {
      name: "process_name",
      cat: "__metadata",
      ph: "M",
      ts: 0,
      pid: 3,
      tid: 0,
      args: { name: "QNX Priority Inversion Lab (CPU 0)" },
    },
  ];

  let cursorUs = 0;
  for (const [idx, sampleUs] of (telemetry.ipc?.history_us ?? []).entries()) {
    const dur = safeDur(sampleUs, 1);
    events.push({
      name: `IPC Burst #${idx + 1}`,
      cat: telemetry.fault_injected ? "qnx.ipc.fault" : "qnx.ipc",
      ph: "X",
      ts: cursorUs,
      dur,
      pid: 1,
      tid: 1,
      args: { latency_us: sampleUs, p99_us: telemetry.ipc?.p99_us ?? 0 },
    });
    cursorUs += Math.max(500, Math.round(dur + 250));
  }

  events.push(
    {
      name: `${telemetry.scheduler?.rt_policy ?? "SCHED_FIFO"} Avg Jitter`,
      cat: "qnx.scheduler.rt",
      ph: "X",
      ts: 0,
      dur: safeDur(telemetry.scheduler?.rt_jitter_avg_us, 1),
      pid: 2,
      tid: 1,
      args: {
        misses: telemetry.scheduler?.rt_deadline_misses ?? 0,
        periods: telemetry.scheduler?.rt_periods ?? 0,
      },
    },
    {
      name: `${telemetry.scheduler?.norm_policy ?? "SCHED_OTHER"} Avg Jitter`,
      cat: "qnx.scheduler.norm",
      ph: "X",
      ts: 0,
      dur: safeDur(telemetry.scheduler?.norm_jitter_avg_us, 1),
      pid: 2,
      tid: 2,
      args: {
        misses: telemetry.scheduler?.norm_deadline_misses ?? 0,
        periods: telemetry.scheduler?.norm_periods ?? 0,
      },
    },
  );

  const pi = telemetry.prio_inversion;
  if (pi && pi.runs > 0 && pi.none_us > 0) {
    const noneDur = safeDur(pi.none_us, 1);
    events.push({
      name: "PTHREAD_PRIO_NONE (Priority Inversion)",
      cat: "qnx.pi_lab",
      ph: "X",
      ts: 0,
      dur: noneDur,
      pid: 3,
      tid: 1,
      args: { blocked_us: pi.none_us },
    });
    if (pi.inherit_us > 0) {
      events.push({
        name: "PTHREAD_PRIO_INHERIT (Mitigated)",
        cat: "qnx.pi_lab",
        ph: "X",
        ts: Math.round(noneDur + 2_000),
        dur: safeDur(pi.inherit_us, 1),
        pid: 3,
        tid: 1,
        args: {
          blocked_us: pi.inherit_us,
          speedup_x: Number((pi.none_us / pi.inherit_us).toFixed(2)),
        },
      });
    }
  }

  events.push({
    name: "ResMgr /dev/qnxpulse I/O",
    cat: "qnx.counter",
    ph: "C",
    ts: 0,
    pid: 4,
    tid: 0,
    args: {
      reads: telemetry.resmgr_reads ?? 0,
      devctl_calls: telemetry.devctl_calls ?? 0,
    },
  });

  return { displayTimeUnit: "ns", traceEvents: events };
}

const TOOLS = [
  {
    name: "qnx_get_telemetry",
    description:
      "Fetch real-time IPC, scheduler jitter/misses, memory, native pulse latency, /dev/qnxpulse devctl_calls, and /proc CPU telemetry from a live QNX 8.0 target or built-in real trace sample.",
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
    name: "qnx_export_perfetto",
    description:
      "Convert live QNX target telemetry or an offline sample into a Perfetto / Chrome Trace JSON document (ui.perfetto.dev compatible).",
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
      "Trigger bounded SCHED_RR CPU contention on live QNX target (prio 1..15; prio 9 = RR contention, prio 10 = E3 starvation vs prio 9/20).",
    inputSchema: {
      type: "object",
      properties: {
        targetUrl: { type: "string" },
        sec: { type: "number", minimum: 1, maximum: 30 },
        prio: { type: "number", minimum: 1, maximum: 15 },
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
      "Statically validate a QNX .build file across all 11 QNX 8.0 rules, optionally auto-fix legacy io-pkt/xbin/perms/braces, and output JSON or SARIF 2.1.0.",
    inputSchema: {
      type: "object",
      required: ["content"],
      properties: {
        content: { type: "string" },
        autoFix: { type: "boolean", default: false },
        format: { type: "string", enum: ["json", "sarif"], default: "json" },
      },
    },
  },
];

async function handleToolCall(name, args = {}) {
  switch (name) {
    case "qnx_get_telemetry": {
      return await loadTelemetrySource(args);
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
    case "qnx_export_perfetto": {
      const { source, telemetry } = await loadTelemetrySource(args);
      return buildPerfettoTrace(telemetry, source);
    }
    case "qnx_trigger_stress": {
      const sec = Math.min(30, Math.max(1, Math.round(Number(args.sec ?? 5))));
      const prio = Math.min(
        15,
        Math.max(1, Math.round(Number(args.prio ?? 10))),
      );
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
        args.format === "sarif" ? "sarif" : "json",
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
