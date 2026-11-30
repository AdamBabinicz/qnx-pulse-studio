import type {
  BuildAutoFixResult,
  BuildDiagnostic,
  BuildDiffLine,
  BuildRuleId,
  BuildSeverity,
  BuildValidationResult,
  SarifLevel,
  SarifLog,
  SarifResult,
  SarifRule,
} from "../types/qnx";

export interface BuildRuleCopy {
  title: string;
  detail: string;
  suggestion: string;
}

const DEFAULT_RULE_COPY: Record<BuildRuleId, BuildRuleCopy> = {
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

export const BUILDFILE_PRESETS = {
  validQnx8: `# QNX 8.0.0 x86_64 QEMU Target Buildfile
[virtual=x86_64,multiboot] .bootstrap = {
    startup-x86 -v
    PATH=/proc/boot:/system/bin LD_LIBRARY_PATH=/proc/boot:/system/lib procnto-smp-instr -v
}

[+script] .script = {
    display_msg "Booting QNX 8.0 Pulse Studio Target..."
    slogger2 -U 21:21
    pci-server --bus-scan-limit=1
    devc-ser8250 -e -b115200
    reopen /dev/ser1

    # QNX 8.0 io-sock networking stack (virtio-net-pci)
    io-sock -d vtnet_pci
    waitfor /dev/socket 5
    ifconfig vtnet0 up

    # Native Pulse Telemetry Agent & Resource Manager
    /system/bin/qnx-pulse-agent &
    [+session] ksh &
}

libc.so
libslog2.so
libsocket.so
lib/dll/devs-vtnet_pci.so=lib/dll/devs-vtnet_pci.so
[perms=0755] bin/qnx-pulse-agent=qnx-pulse-agent`,

  legacyBroken: `# Legacy QNX 7.x Buildfile (Needs Migration to QNX 8.0)
[virtual=x86_64,multiboot] .bootstrap = {
    startup-x86 -v
    PATH=/proc/boot:/system/xbin procnto-smp-instr -v
}

[+script] .script = {
    display_msg "Starting legacy network stack..."
    io-pkt-v6-hc -d e1000
    /system/xbin/my-sensor-daemon &
    [+session] ksh &
}

libc.so
lib/dll/devnp-e1000.so=lib/dll/devnp-e1000.so
[perms=0777] bin/startup-helper.sh={
#!/bin/sh
echo "unsafe world-writable script"
}`,

  minimalIfs: `# Minimal QNX 8.0 Embedded Boot Image
[virtual=aarch64le,raw] .bootstrap = {
    startup-bcm2712 -v
    PATH=/proc/boot:/system/bin LD_LIBRARY_PATH=/proc/boot:/system/lib procnto-smp-instr
}

[+script] .script = {
    slogger2
    devc-serpl011 -e
    reopen /dev/ser1
    [+session] ksh &
}

libc.so
libslog2.so`,
} as const;

export function interpolateTemplate(
  template: string,
  params?: Record<string, string | number>,
): string {
  if (!params) {
    return template;
  }
  return template.replace(/\{(\w+)\}/g, (_, key: string) =>
    key in params ? String(params[key]) : `{${key}}`,
  );
}

export function validateQnxBuild(content: string): BuildValidationResult {
  const normalized = content.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const trimmedAll = normalized.trim();

  if (!trimmedAll) {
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

  const diagnostics: BuildDiagnostic[] = [];
  const activeLines: Array<{ line: number; text: string }> = [];

  let braceBalance = 0;
  let firstUnclosedLine = 0;

  lines.forEach((rawLine, idx) => {
    const lineNum = idx + 1;
    const noComment = rawLine.replace(/#.*$/, "").trim();
    if (!noComment) {
      return;
    }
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

  const rawScore = 100 - errorCount * 25 - warningCount * 10;
  const score = Math.max(0, Math.min(100, rawScore));

  let detectedProfile: BuildValidationResult["detectedProfile"] = "unknown";
  if (hasLegacyNet || /\/system\/xbin\b|\bxbin\//i.test(joined)) {
    detectedProfile = "legacy-qnx7";
  } else if (hasIoSock || hasPulseAgent || /devs-vtnet_pci\.so/i.test(joined)) {
    detectedProfile = "qnx8";
  } else if (hasProcnto || hasScript) {
    detectedProfile = "minimal";
  }

  return {
    valid: errorCount === 0,
    score,
    lineCount: lines.length,
    errorCount,
    warningCount,
    infoCount,
    detectedProfile,
    diagnostics,
  };
}

export function computeLineDiff(
  beforeSource: string,
  afterSource: string,
): BuildDiffLine[] {
  const a = beforeSource.replace(/\r\n/g, "\n").split("\n");
  const b = afterSource.replace(/\r\n/g, "\n").split("\n");
  const m = a.length;
  const n = b.length;

  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    new Array<number>(n + 1).fill(0),
  );

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const diff: BuildDiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      diff.push({ type: "context", lineNum: j + 1, text: b[j] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      diff.push({ type: "removed", lineNum: i + 1, text: a[i] });
      i++;
    } else {
      diff.push({ type: "added", lineNum: j + 1, text: b[j] });
      j++;
    }
  }
  while (i < m) {
    diff.push({ type: "removed", lineNum: i + 1, text: a[i] });
    i++;
  }
  while (j < n) {
    diff.push({ type: "added", lineNum: j + 1, text: b[j] });
    j++;
  }
  return diff;
}

export function autoFixQnxBuild(content: string): BuildAutoFixResult {
  const normalized = content.replace(/\r\n/g, "\n");
  if (!normalized.trim()) {
    return {
      fixedSource: content,
      changed: false,
      appliedRuleIds: [],
      diff: [],
    };
  }

  const applied = new Set<BuildRuleId>();
  const rawLines = normalized.split("\n");
  const outLines: string[] = [];

  for (const raw of rawLines) {
    let line = raw;

    // 1. Replace legacy /system/xbin and xbin/ with QNX 8.0.2+ bin paths
    if (/\/system\/xbin\b|\bxbin\//i.test(line)) {
      line = line
        .replace(/\/system\/xbin\b/gi, "/system/bin")
        .replace(/\bxbin\//gi, "bin/");
      applied.add("QNX8_LEGACY_XBIN");
    }

    // 2. Replace world-writable permissions [perms=0777] / [perms=0666] / chmod 777
    if (
      /\[[^\]]*perms\s*=\s*0?(?:777|666)\b[^\]]*\]|\bchmod\s+0?777\b/i.test(
        line,
      )
    ) {
      line = line
        .replace(/(perms\s*=\s*)0?777\b/gi, "$10755")
        .replace(/(perms\s*=\s*)0?666\b/gi, "$10644")
        .replace(/\bchmod\s+0?777\b/gi, "chmod 0755");
      applied.add("QNX_PERM_WORLD_WRITABLE");
    }

    // 3. Migrate legacy io-pkt* commands & devnp-* drivers to QNX 8.0 io-sock + vtnet_pci
    if (/\bio-pkt(?:-v[46](?:-hc)?)?\b/i.test(line)) {
      const indent = line.match(/^(\s*)/)?.[1] ?? "";
      line = `${indent}io-sock -d vtnet_pci`;
      applied.add("QNX8_LEGACY_IOPKT");
      applied.add("QNX_QEMU_E1000_HINT");
      outLines.push(line);
      if (!normalized.includes("waitfor /dev/socket")) {
        outLines.push(`${indent}waitfor /dev/socket 5`);
      }
      continue;
    }

    if (/\bdevnp-[\w.-]+\.so\b/i.test(line)) {
      const indent = line.match(/^(\s*)/)?.[1] ?? "";
      if (/e1000/i.test(line)) {
        applied.add("QNX_QEMU_E1000_HINT");
      }
      line = `${indent}lib/dll/devs-vtnet_pci.so=lib/dll/devs-vtnet_pci.so`;
      applied.add("QNX8_LEGACY_IOPKT");
    } else if (/\bdevs-e1000\.so\b|\b-d\s+e1000\b/i.test(line)) {
      line = line
        .replace(/\bdevs-e1000\.so\b/gi, "devs-vtnet_pci.so")
        .replace(/-d\s+e1000\b/gi, "-d vtnet_pci");
      applied.add("QNX_QEMU_E1000_HINT");
    }

    outLines.push(line);
  }

  // 4. Check script + slogger2 & required shared libraries
  let interim = outLines.join("\n");
  const hasProcnto = /\bprocnto/i.test(interim);
  const hasScript = /\[\s*\+?script\s*\]|\.script\s*=/i.test(interim);
  const hasSlogger2 = /\bslogger2\b/i.test(interim);

  if (hasProcnto && hasScript && !hasSlogger2) {
    const injected: string[] = [];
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
      applied.add("QNX_MISSING_SLOGGER2");
      interim = outLines.join("\n");
    }
  }

  if (/\bslogger2\b/i.test(interim) && !/\blibslog2\.so\b/i.test(interim)) {
    outLines.push("libslog2.so");
    applied.add("QNX_MISSING_SLOGGER2");
  }

  if (/\bio-sock\b/i.test(interim) && !/\blibsocket\.so\b/i.test(interim)) {
    outLines.push("libsocket.so");
    applied.add("QNX8_LEGACY_IOPKT");
  }

  // 5. Balance braces cleanly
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
            applied.add("QNX_UNMATCHED_CLOSE_BRACE");
          }
          balance = 0;
        }
      }
    }
  }
  while (balance > 0) {
    outLines.push("}");
    balance--;
    applied.add("QNX_UNCLOSED_OPEN_BRACE");
  }

  const fixedSource = outLines.join("\n");
  return {
    fixedSource,
    changed: fixedSource !== normalized,
    appliedRuleIds: Array.from(applied),
    diff: computeLineDiff(normalized, fixedSource),
  };
}

function severityToSarifLevel(severity: BuildSeverity): SarifLevel {
  if (severity === "error") return "error";
  if (severity === "warning") return "warning";
  return "note";
}

export function exportBuildSarif(
  content: string,
  artifactUri = "system.build",
  ruleCopy?: Partial<Record<BuildRuleId, BuildRuleCopy>>,
): SarifLog {
  const validation = validateQnxBuild(content);
  const rulesMap = new Map<BuildRuleId, SarifRule>();
  const results: SarifResult[] = [];

  for (const diag of validation.diagnostics) {
    const copy = ruleCopy?.[diag.ruleId] ?? DEFAULT_RULE_COPY[diag.ruleId];
    const level = severityToSarifLevel(diag.severity);
    const detail = interpolateTemplate(copy.detail, diag.params);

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
