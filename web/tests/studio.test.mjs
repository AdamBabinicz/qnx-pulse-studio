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
