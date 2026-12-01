import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const webRoot = path.resolve(__dirname, "..");

function loadTsModule(tsFilePath) {
  const source = fs.readFileSync(tsFilePath, "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const mod = { exports: {} };
  const require = createRequire(tsFilePath);
  const fn = new Function(
    "exports",
    "require",
    "module",
    "__filename",
    "__dirname",
    outputText,
  );
  fn(mod.exports, require, mod, tsFilePath, path.dirname(tsFilePath));
  return mod.exports;
}

function collectKeys(obj, prefix = "") {
  const keys = [];
  for (const key of Object.keys(obj).sort()) {
    const full = prefix ? `${prefix}.${key}` : key;
    const val = obj[key];
    if (val && typeof val === "object" && !Array.isArray(val)) {
      keys.push(...collectKeys(val, full));
    } else {
      keys.push(full);
    }
  }
  return keys;
}

function walkFiles(dir, exts) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(fullPath, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      results.push(fullPath);
    }
  }
  return results;
}

const validator = loadTsModule(
  path.join(webRoot, "src", "lib", "buildValidator.ts"),
);
const slaAndCopilot = loadTsModule(
  path.join(webRoot, "src", "lib", "slaAndCopilot.ts"),
);
const replaySamples = loadTsModule(
  path.join(webRoot, "src", "data", "replaySamples.ts"),
);
const qnxClient = loadTsModule(
  path.join(webRoot, "src", "lib", "qnxClient.ts"),
);

const en = JSON.parse(
  fs.readFileSync(path.join(webRoot, "src", "i18n", "en.json"), "utf8"),
);
const pl = JSON.parse(
  fs.readFileSync(path.join(webRoot, "src", "i18n", "pl.json"), "utf8"),
);

test("QNX 8.0 valid preset passes with score 100", () => {
  const res = validator.validateQnxBuild(validator.BUILDFILE_PRESETS.validQnx8);
  assert.equal(res.valid, true);
  assert.equal(res.errorCount, 0);
  assert.equal(res.warningCount, 0);
  assert.equal(res.score, 100);
  assert.equal(res.detectedProfile, "qnx8");
});

test("Legacy QNX 7 broken preset detects io-pkt, xbin, perms=777, and e1000", () => {
  const res = validator.validateQnxBuild(
    validator.BUILDFILE_PRESETS.legacyBroken,
  );
  assert.equal(res.valid, false);
  assert.equal(res.detectedProfile, "legacy-qnx7");
  const ids = res.diagnostics.map((d) => d.ruleId);
  assert.ok(ids.includes("QNX8_LEGACY_IOPKT"));
  assert.ok(ids.includes("QNX8_LEGACY_XBIN"));
  assert.ok(ids.includes("QNX_PERM_WORLD_WRITABLE"));
  assert.ok(ids.includes("QNX_QEMU_E1000_HINT"));
  assert.ok(ids.includes("QNX_MISSING_SLOGGER2"));
});

test("autoFixQnxBuild upgrades legacyBroken preset cleanly and is idempotent", () => {
  const fix1 = validator.autoFixQnxBuild(
    validator.BUILDFILE_PRESETS.legacyBroken,
  );
  assert.equal(fix1.changed, true);
  assert.ok(fix1.appliedRuleIds.includes("QNX8_LEGACY_IOPKT"));
  assert.ok(fix1.appliedRuleIds.includes("QNX8_LEGACY_XBIN"));
  assert.ok(fix1.appliedRuleIds.includes("QNX_PERM_WORLD_WRITABLE"));
  assert.ok(fix1.diff.some((d) => d.type === "added"));
  assert.ok(fix1.diff.some((d) => d.type === "removed"));

  const after = validator.validateQnxBuild(fix1.fixedSource);
  assert.equal(after.valid, true);
  assert.equal(after.errorCount, 0);
  assert.equal(after.warningCount, 0);
  assert.equal(after.score, 100);
  assert.equal(after.detectedProfile, "qnx8");

  const fix2 = validator.autoFixQnxBuild(fix1.fixedSource);
  assert.equal(fix2.changed, false);
});

test("Unclosed brace and empty input are handled safely", () => {
  const emptyRes = validator.validateQnxBuild("   \n  ");
  assert.equal(emptyRes.valid, false);
  assert.equal(emptyRes.score, 0);

  const unclosedRes = validator.validateQnxBuild(
    "[+script] .script = {\n  slogger2\n",
  );
  assert.equal(unclosedRes.valid, false);
  assert.ok(
    unclosedRes.diagnostics.some((d) => d.ruleId === "QNX_UNCLOSED_OPEN_BRACE"),
  );
});

test("Template interpolation replaces placeholders cleanly", () => {
  const out = validator.interpolateTemplate("Missing {count} brace(s)", {
    count: 3,
  });
  assert.equal(out, "Missing 3 brace(s)");
});

test("exportBuildSarif produces spec-compliant SARIF 2.1.0 output", () => {
  const sarif = validator.exportBuildSarif(
    validator.BUILDFILE_PRESETS.legacyBroken,
    "qnx-vm/ifs.build",
    en.rules,
  );
  assert.equal(sarif.version, "2.1.0");
  assert.ok(sarif.$schema.includes("sarif-2.1.0"));
  assert.equal(sarif.runs.length, 1);

  const run = sarif.runs[0];
  assert.ok(run.tool.driver.rules.length >= 4);
  assert.ok(
    run.results.some(
      (r) =>
        r.ruleId === "QNX8_LEGACY_IOPKT" &&
        r.level === "error" &&
        r.locations[0].physicalLocation.artifactLocation.uri ===
          "qnx-vm/ifs.build" &&
        r.locations[0].physicalLocation.region.startLine >= 1,
    ),
  );
  assert.ok(
    run.results.some(
      (r) => r.ruleId === "QNX8_LEGACY_XBIN" && r.level === "warning",
    ),
  );

  const validSarif = validator.exportBuildSarif(
    validator.BUILDFILE_PRESETS.validQnx8,
  );
  assert.equal(
    validSarif.runs[0].results.filter((r) => r.level === "error").length,
    0,
  );
});

test("Built-in QNX 8.0 sample traces load cleanly", () => {
  assert.equal(replaySamples.BUILTIN_REPLAY_PRESETS.length, 3);
  for (const preset of replaySamples.BUILTIN_REPLAY_PRESETS) {
    assert.ok(preset.envelope.telemetry.ipc.samples > 0);
    assert.ok((preset.envelope.telemetry.scheduler.rt_periods ?? 0) > 0);
    assert.ok(preset.envelope.telemetry.procs.length > 0);
  }
});

test("buildPerfettoTrace converts telemetry into Chrome/Perfetto traceEvents", () => {
  const stressBase = replaySamples.BUILTIN_REPLAY_PRESETS.find(
    (p) => p.id === "stress",
  ).envelope.telemetry;
  const telemetryWithDevctl = {
    ...stressBase,
    devctl_calls: 7,
  };

  const doc = qnxClient.buildPerfettoTrace(
    telemetryWithDevctl,
    "http://127.0.0.1:8080",
  );
  assert.equal(doc.displayTimeUnit, "ns");
  assert.ok(Array.isArray(doc.traceEvents));
  assert.ok(
    doc.traceEvents.some((e) => e.ph === "M" && e.name === "process_name"),
  );
  assert.ok(
    doc.traceEvents.some(
      (e) => e.ph === "X" && e.cat === "qnx.ipc" && e.dur >= 1,
    ),
  );
  assert.ok(
    doc.traceEvents.some((e) => e.ph === "X" && e.cat === "qnx.pi_lab"),
  );
  const resmgrCounter = doc.traceEvents.find(
    (e) => e.ph === "C" && e.name === "ResMgr /dev/qnxpulse I/O",
  );
  assert.ok(resmgrCounter);
  assert.equal(resmgrCounter.args.devctl_calls, 7);
});

test("evaluateSlaGate passes baseline trace and fails fault-stall trace", () => {
  const baseline = replaySamples.BUILTIN_REPLAY_PRESETS.find(
    (p) => p.id === "baseline",
  ).envelope.telemetry;
  const fault = replaySamples.BUILTIN_REPLAY_PRESETS.find(
    (p) => p.id === "fault",
  ).envelope.telemetry;

  const baseEval = slaAndCopilot.evaluateSlaGate(baseline);
  assert.equal(baseEval.passed, true);
  assert.equal(baseEval.passCount, baseEval.totalCount);

  const faultEval = slaAndCopilot.evaluateSlaGate(fault);
  assert.equal(faultEval.passed, false);
  const p99Check = faultEval.checks.find((c) => c.id === "ipcP99");
  assert.equal(p99Check.passed, false);
});

test("diagnoseTelemetry flags E3 starvation, PI Lab, IPC stall, and healthy baseline", () => {
  const baseline = replaySamples.BUILTIN_REPLAY_PRESETS.find(
    (p) => p.id === "baseline",
  ).envelope.telemetry;
  const stress = replaySamples.BUILTIN_REPLAY_PRESETS.find(
    (p) => p.id === "stress",
  ).envelope.telemetry;
  const fault = replaySamples.BUILTIN_REPLAY_PRESETS.find(
    (p) => p.id === "fault",
  ).envelope.telemetry;

  const baseFindings = slaAndCopilot.diagnoseTelemetry(baseline);
  assert.ok(baseFindings.some((f) => f.id === "healthy"));

  const stressFindings = slaAndCopilot.diagnoseTelemetry(stress);
  assert.ok(stressFindings.some((f) => f.id === "otherStarvation"));
  assert.ok(stressFindings.some((f) => f.id === "prioInversion"));

  const faultFindings = slaAndCopilot.diagnoseTelemetry(fault);
  assert.ok(faultFindings.some((f) => f.id === "ipcStall"));

  for (const finding of [
    ...baseFindings,
    ...stressFindings,
    ...faultFindings,
  ]) {
    assert.ok(
      en.copilot.findings[finding.id],
      `Missing en copilot finding ${finding.id}`,
    );
    assert.ok(
      pl.copilot.findings[finding.id],
      `Missing pl copilot finding ${finding.id}`,
    );
    assert.ok(
      Array.isArray(finding.evidence) && finding.evidence.length >= 2,
      `Missing evidence chain for ${finding.id}`,
    );
    assert.ok(finding.qnxApi && finding.qnxApi.length > 0);
    assert.ok(finding.sourcePath && finding.sourcePath.length > 0);
    assert.equal(
      fs.existsSync(path.join(webRoot, "..", finding.sourcePath)),
      true,
      `Referenced C source does not exist: ${finding.sourcePath}`,
    );
  }
});

test("parseUploadedTraceJson validates trace envelopes and rejects invalid JSON", () => {
  const baselineEnvelope = replaySamples.BUILTIN_REPLAY_PRESETS[0].envelope;
  const parsed = replaySamples.parseUploadedTraceJson(
    JSON.stringify(baselineEnvelope),
    "custom.json",
  );
  assert.ok(parsed);
  assert.equal(parsed.label, "custom.json");
  assert.equal(
    parsed.telemetry.ipc.samples,
    baselineEnvelope.telemetry.ipc.samples,
  );

  assert.equal(replaySamples.parseUploadedTraceJson("{not-json"), null);
  assert.equal(replaySamples.parseUploadedTraceJson('{"hello":"world"}'), null);
});

test("i18n dictionaries en.json and pl.json have 100% key parity", () => {
  assert.deepEqual(collectKeys(en), collectKeys(pl));
});

test("All validator ruleIds exist in i18n dictionaries", () => {
  const expectedRules = [
    "QNX_UNMATCHED_CLOSE_BRACE",
    "QNX8_LEGACY_IOPKT",
    "QNX8_LEGACY_XBIN",
    "QNX_PERM_WORLD_WRITABLE",
    "QNX_QEMU_E1000_HINT",
    "QNX_UNCLOSED_OPEN_BRACE",
    "QNX_MISSING_PROCNTO",
    "QNX_MISSING_SCRIPT",
    "QNX_MISSING_SLOGGER2",
    "QNX8_IOSOCK_NO_DRIVER",
    "QNX8_MODERN_NET_OK",
  ];
  for (const id of expectedRules) {
    assert.ok(en.rules[id], `Missing en.rules.${id}`);
    assert.ok(pl.rules[id], `Missing pl.rules.${id}`);
  }
});

test("Zero inline style={{ occurrences across web/src", () => {
  const files = walkFiles(path.join(webRoot, "src"), [
    ".ts",
    ".tsx",
    ".js",
    ".jsx",
  ]);
  assert.ok(files.length > 0);
  for (const file of files) {
    const content = fs.readFileSync(file, "utf8");
    assert.equal(
      content.includes("style={{"),
      false,
      `Forbidden inline style found in ${path.relative(webRoot, file)}`,
    );
  }
});
