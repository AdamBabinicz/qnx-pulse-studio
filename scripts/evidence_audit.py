#!/usr/bin/env python3
"""Zero-dependency Python 3.12 audit for QNX telemetry samples, SLA thresholds, and EVIDENCE.md consistency."""

from __future__ import annotations

import json
import math
import re
import sys
from pathlib import Path

REQUIRED_TEL_KEYS = {
    "agent_version",
    "dev_path",
    "os_version",
    "arch",
    "hostname",
    "timestamp_ms",
    "uptime_sec",
    "cycles_per_sec",
    "ipc",
    "pulse",
    "scheduler",
    "prio_inversion",
    "resmgr_reads",
    "stress_active",
    "fault_injected",
    "memory",
    "procs",
    "slogs",
}

SAMPLE_NAMES = [
    "qnx8-baseline.json",
    "qnx8-stress-starvation.json",
    "qnx8-fault-stall.json",
]

VALID_POLICIES = {"FIFO", "RR", "OTHER"}


class Runner:
    def __init__(self) -> None:
        self.passed = 0
        self.warned = 0
        self.failed = 0

    def ok(self, label: str, detail: str = "") -> None:
        self.passed += 1
        print(f"[PASS] {label}" + (f" - {detail}" if detail else ""))

    def warn(self, label: str, detail: str = "") -> None:
        self.warned += 1
        print(f"[WARN] {label}" + (f" - {detail}" if detail else ""))

    def fail(self, label: str, detail: str = "") -> None:
        self.failed += 1
        print(f"[FAIL] {label}" + (f" - {detail}" if detail else ""))


def find_repo_root(start: Path) -> Path:
    for cand in (start, start.parent):
        if (cand / "samples").is_dir() and (cand / "web").is_dir():
            return cand
    raise SystemExit("Nie znaleziono katalogow samples/ i web/. Uruchom z katalogu repozytorium.")


def eval_sla(tel: dict, limits: dict[str, float]) -> tuple[bool, list[str]]:
    ipc = tel["ipc"]
    sc = tel["scheduler"]
    p99 = float(ipc.get("p99_us", 0.0))
    ewma = float(ipc.get("ewma_us", ipc.get("avg_us", 0.0)))
    rt_periods = float(sc.get("rt_periods", 0) or 0)
    rt_misses = float(sc.get("rt_deadline_misses", 0) or 0)
    rt_ratio = float(sc["rt_miss_ratio"]) if "rt_miss_ratio" in sc else (rt_misses / rt_periods if rt_periods > 0 else 0.0)
    rt_jit = float(sc.get("rt_jitter_max_us", 0.0))

    failures: list[str] = []
    if p99 > limits["maxIpcP99Us"]:
        failures.append(f"ipcP99={p99}>{limits['maxIpcP99Us']}")
    if ewma > limits["maxIpcEwmaUs"]:
        failures.append(f"ipcEwma={ewma}>{limits['maxIpcEwmaUs']}")
    if rt_ratio > limits["maxRtMissRatio"]:
        failures.append(f"rtMissRatio={rt_ratio}>{limits['maxRtMissRatio']}")
    if rt_jit > limits["maxRtJitterMaxUs"]:
        failures.append(f"rtJitterMax={rt_jit}>{limits['maxRtJitterMaxUs']}")
    return len(failures) == 0, failures


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")

    root = find_repo_root(Path.cwd())
    r = Runner()
    loaded: dict[str, dict] = {}

    print("\n=== [1/4] Audyt schematow, niezmiennikow i zgodnosci samples/*.json ===")
    for name in SAMPLE_NAMES:
        cli_path = root / "samples" / name
        web_path = root / "web" / "src" / "data" / "samples" / name

        if not cli_path.is_file() or not web_path.is_file():
            r.fail(f"Brak pliku probki {name}", f"samples={cli_path.is_file()}, web={web_path.is_file()}")
            continue

        try:
            cli_json = json.loads(cli_path.read_text(encoding="utf-8"))
            web_json = json.loads(web_path.read_text(encoding="utf-8"))
        except json.JSONDecodeError as exc:
            r.fail(f"Niepoprawny JSON w {name}", str(exc))
            continue

        if cli_json == web_json:
            r.ok(f"Zgodnosc samples/{name} <-> web/src/data/samples/{name}", "100% identyczny JSON")
        else:
            r.fail(f"Rozjazd JSON miedzy samples/{name} a web/src/data/samples/{name}")

        tel = cli_json.get("telemetry", {})
        missing = sorted(REQUIRED_TEL_KEYS - set(tel.keys()))
        if not missing and tel.get("dev_path") == "/dev/qnxpulse" and tel.get("cycles_per_sec", 0) > 0:
            r.ok(f"Schemat {name}", f"dev_path={tel['dev_path']}, os={tel['os_version']}, arch={tel['arch']}")
        else:
            r.fail(f"Niekompletny schemat {name}", f"missing={missing}")
            continue

        ipc = tel["ipc"]
        ipc_ok = (
            ipc["samples"] > 0
            and len(ipc.get("history_us", [])) > 0
            and ipc["min_us"] <= ipc["p50_us"] <= ipc["p99_us"] <= ipc["max_us"]
            and ipc["min_us"] <= ipc["avg_us"] <= ipc["max_us"]
        )
        if ipc_ok:
            r.ok(
                f"Niezmienniki IPC {name}",
                f"samples={ipc['samples']}, min={ipc['min_us']}, p50={ipc['p50_us']}, p99={ipc['p99_us']}, max={ipc['max_us']}",
            )
        else:
            r.fail(f"Naruszony niezmiennik IPC w {name}", str(ipc))

        sc = tel["scheduler"]
        rt_exp = sc["rt_deadline_misses"] / sc["rt_periods"] if sc["rt_periods"] > 0 else 0.0
        norm_exp = sc["norm_deadline_misses"] / sc["norm_periods"] if sc["norm_periods"] > 0 else 0.0
        if (
            math.isclose(sc["rt_miss_ratio"], rt_exp, abs_tol=1e-5)
            and math.isclose(sc["norm_miss_ratio"], norm_exp, abs_tol=1e-5)
        ):
            r.ok(
                f"Niezmienniki Schedulera {name}",
                f"FIFO={sc['rt_deadline_misses']}/{sc['rt_periods']}, OTHER={sc['norm_deadline_misses']}/{sc['norm_periods']}",
            )
        else:
            r.fail(f"Rozjazd miss_ratio w {name}")

        bad_procs = [
            p.get("name", p.get("pid"))
            for p in tel.get("procs", [])
            if p.get("pid", 0) <= 0
            or p.get("threads", 0) < 1
            or p.get("policy") not in VALID_POLICIES
            or (p.get("cpu_ms") is not None and p["cpu_ms"] < 0)
        ]
        if not bad_procs and len(tel.get("procs", [])) > 0:
            r.ok(f"Procesy i slogi {name}", f"procs={len(tel['procs'])}, slogs={len(tel.get('slogs', []))}")
        else:
            r.fail(f"Bledne wpisy procs w {name}", str(bad_procs))

        loaded[name] = tel

    print("\n=== [2/4] Synchronizacja progow SLA Gate (CLI <-> Web) ===")
    cli_gate = (root / "scripts" / "qnx-sla-gate.mjs").read_text(encoding="utf-8")
    web_gate = (root / "web" / "src" / "lib" / "slaAndCopilot.ts").read_text(encoding="utf-8")
    limits: dict[str, float] = {}
    for key in ("maxIpcP99Us", "maxIpcEwmaUs", "maxRtMissRatio", "maxRtJitterMaxUs"):
        m1 = re.search(rf"{key}\s*:\s*([0-9.]+)", cli_gate)
        m2 = re.search(rf"{key}\s*:\s*([0-9.]+)", web_gate)
        if m1 and m2 and float(m1.group(1)) == float(m2.group(1)):
            limits[key] = float(m1.group(1))
            r.ok(f"Prog SLA {key}", f"CLI == Web == {m1.group(1)}")
        else:
            r.fail(f"Rozjazd progu SLA {key}")

    if len(limits) == 4 and len(loaded) == 3:
        base_ok, base_fail = eval_sla(loaded["qnx8-baseline.json"], limits)
        stress_ok, stress_fail = eval_sla(loaded["qnx8-stress-starvation.json"], limits)
        fault_ok, fault_fail = eval_sla(loaded["qnx8-fault-stall.json"], limits)

        if base_ok:
            r.ok("Werdykt SLA dla qnx8-baseline.json", "PASS (4/4)")
        else:
            r.fail("qnx8-baseline.json powinien przejsc SLA", ", ".join(base_fail))

        if not stress_ok and loaded["qnx8-stress-starvation.json"]["scheduler"]["rt_deadline_misses"] == 0:
            r.ok("Werdykt SLA dla qnx8-stress-starvation.json", f"FAIL zgodnie z planem ({', '.join(stress_fail)})")
        else:
            r.fail("Nieoczekiwany wynik SLA dla qnx8-stress-starvation.json")

        if not fault_ok and loaded["qnx8-fault-stall.json"].get("fault_injected") is True:
            r.ok("Werdykt SLA dla qnx8-fault-stall.json", f"FAIL zgodnie z planem ({', '.join(fault_fail)})")
        else:
            r.fail("Nieoczekiwany wynik SLA dla qnx8-fault-stall.json")

    print("\n=== [3/4] Prawdomownosc liczb w README.md i docs/EVIDENCE.md ===")
    if len(loaded) == 3:
        stress = loaded["qnx8-stress-starvation.json"]
        fault = loaded["qnx8-fault-stall.json"]
        pi = stress["prio_inversion"]
        speedup = f"{pi['none_us'] / pi['inherit_us']:.2f}x"
        none_ms = f"{pi['none_us'] / 1000:.2f} ms"
        inherit_ms = f"{pi['inherit_us'] / 1000:.2f} ms"
        rt_str = f"{stress['scheduler']['rt_deadline_misses']} / {stress['scheduler']['rt_periods']}"
        norm_str = f"{stress['scheduler']['norm_deadline_misses']} / {stress['scheduler']['norm_periods']}"
        fault_p99_ms = f"{fault['ipc']['p99_us'] / 1000:.2f} ms"

        evidence_md = (root / "docs" / "EVIDENCE.md").read_text(encoding="utf-8")
        readme_md = (root / "README.md").read_text(encoding="utf-8")

        for label, val in [
            ("PI Lab speedup (stress capture)", speedup),
            ("PI Lab PRIO_NONE blocking", none_ms),
            ("PI Lab PRIO_INHERIT blocking", inherit_ms),
            ("FIFO misses w stress capture", rt_str),
            ("OTHER misses w stress capture", norm_str),
            ("Fault IPC P99 tail", fault_p99_ms),
        ]:
            if val in evidence_md:
                r.ok(f"docs/EVIDENCE.md zawiera {label}", val)
            else:
                r.fail(f"Brak wyliczonej wartosci '{val}' ({label}) w docs/EVIDENCE.md")

        if speedup in readme_md and fault_p99_ms in readme_md:
            r.ok("README.md zawiera wyliczone liczby z probek", f"{speedup}, {fault_p99_ms}")
        else:
            r.warn("Sprawdz zgodnosc liczb w README.md", f"{speedup}, {fault_p99_ms}")

    print(f"\nPodsumowanie: PASS={r.passed}, WARN={r.warned}, FAIL={r.failed}")
    return 1 if r.failed > 0 else 0


if __name__ == "__main__":
    raise SystemExit(main())