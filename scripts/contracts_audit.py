#!/usr/bin/env python3
"""Zero-dependency Python 3.12 cross-layer contract audit: C agent <-> MCP <-> Next.js."""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path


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
        if (cand / "qnx-agent").is_dir() and (cand / "mcp").is_dir() and (cand / "web").is_dir():
            return cand
    raise SystemExit("Nie znaleziono katalogow qnx-agent/, mcp/ i web/. Uruchom z repozytorium.")


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")

    root = find_repo_root(Path.cwd())
    r = Runner()

    # 1. C devctl ABI v1
    print("\n=== [1/4] C devctl ABI v1 (pulse_devctl.h <-> resmgr.c <-> qnxpulse_ctl.c) ===")
    devctl_h = (root / "qnx-agent" / "src" / "pulse_devctl.h").read_text(encoding="utf-8")
    resmgr_c = (root / "qnx-agent" / "src" / "resmgr.c").read_text(encoding="utf-8")
    ctl_c = (root / "qnx-agent" / "src" / "qnxpulse_ctl.c").read_text(encoding="utf-8")

    dcmds = sorted(set(re.findall(r"DCMD_PULSE_[A-Z0-9_]+", devctl_h)))
    if len(dcmds) == 5:
        r.ok("Liczba komend devctl w pulse_devctl.h", ", ".join(dcmds))
    else:
        r.warn("Nieoczekiwana liczba komend devctl", f"{len(dcmds)}: {dcmds}")

    for cmd in dcmds:
        in_srv = cmd in resmgr_c
        in_cli = cmd in ctl_c
        if in_srv and in_cli:
            r.ok(f"ABI {cmd}", "resmgr.c + qnxpulse_ctl.c")
        else:
            r.fail(f"Brak obslugi {cmd}", f"resmgr.c={in_srv}, qnxpulse_ctl.c={in_cli}")

    # 2. HTTP endpoints & auth token sync
    print("\n=== [2/4] Endpointy HTTP i X-Pulse-Token (C <-> Next.js <-> MCP <-> CLI) ===")
    http_c = (root / "qnx-agent" / "src" / "http_server.c").read_text(encoding="utf-8")
    route_ts = (root / "web" / "src" / "app" / "api" / "qnx" / "route.ts").read_text(encoding="utf-8")
    mcp_js = (root / "mcp" / "qnx-pulse-mcp.mjs").read_text(encoding="utf-8")
    sla_js = (root / "scripts" / "qnx-sla-gate.mjs").read_text(encoding="utf-8")

    c_routes = set(re.findall(r"/api/[a-z0-9_-]+", http_c))
    mcp_routes = set(re.findall(r"/api/[a-z0-9_-]+", mcp_js))
    web_routes = set(re.findall(r"/api/[a-z0-9_-]+", route_ts))

    missing_in_c = sorted((mcp_routes | web_routes) - c_routes)
    if not missing_in_c:
        r.ok(
            "Wszystkie endpointy MCP i Next.js istnieja w C http_server.c",
            ", ".join(sorted(mcp_routes | web_routes)),
        )
    else:
        r.fail("Endpointy wywolywane przez MCP/Web bez obslugi w http_server.c", ", ".join(missing_in_c))

    if "/api/health" in c_routes:
        r.ok("Endpoint /api/health obecny w http_server.c")
    else:
        r.warn("Brak /api/health w http_server.c")

    for name, src in [
        ("http_server.c", http_c),
        ("route.ts", route_ts),
        ("qnx-pulse-mcp.mjs", mcp_js),
        ("qnx-sla-gate.mjs", sla_js),
    ]:
        if "X-Pulse-Token" in src and "PULSE_API_TOKEN" in src:
            r.ok(f"Naglowek autoryzacji X-Pulse-Token w {name}")
        else:
            r.fail(f"Brak X-Pulse-Token lub PULSE_API_TOKEN w {name}")

    # 3. 9-Tool MCP parity
    print("\n=== [3/4] Inwentarz 9 narzedzi MCP (kod <-> switch <-> mcp/README.md) ===")
    m_tools = re.search(r"const\s+TOOLS\s*=\s*\[(.*?)\n\];", mcp_js, re.S)
    tools = re.findall(r'name:\s*["\']([a-z0-9_]+)["\']', m_tools.group(1)) if m_tools else []
    if len(tools) == 9 and len(set(tools)) == 9:
        r.ok("Liczba narzedzi MCP w TOOLS", f"9/9 unikalnych ({', '.join(tools)})")
    else:
        r.fail("Nieoczekiwana liczba narzedzi MCP", f"{len(tools)}: {tools}")

    mcp_readme = (root / "mcp" / "README.md").read_text(encoding="utf-8")
    for tool in tools:
        has_case = bool(re.search(rf'case\s+["\']{re.escape(tool)}["\']\s*:', mcp_js))
        in_doc = tool in mcp_readme
        if has_case and in_doc:
            r.ok(f"MCP tool {tool}", "case w kodzie + opis w mcp/README.md")
        else:
            r.fail(f"Niespojnosc MCP tool {tool}", f"case={has_case}, mcp/README.md={in_doc}")

    # 4. 11 .build rules sync
    print("\n=== [4/4] Synchronizacja 11 regul .build (Web <-> MCP <-> i18n) ===")
    validator_ts = (root / "web" / "src" / "lib" / "buildValidator.ts").read_text(encoding="utf-8")
    en_json = json.loads((root / "web" / "src" / "i18n" / "en.json").read_text(encoding="utf-8"))
    pl_json = json.loads((root / "web" / "src" / "i18n" / "pl.json").read_text(encoding="utf-8"))

    web_rules = sorted(set(re.findall(r"QNX8?_[A-Z0-9_]+", validator_ts)))
    mcp_rules = sorted(set(re.findall(r"QNX8?_[A-Z0-9_]+", mcp_js)) - {"QNX_PULSE_TARGET"})
    en_rules = sorted(en_json.get("rules", {}).keys())
    pl_rules = sorted(pl_json.get("rules", {}).keys())

    if len(web_rules) == 11 and web_rules == mcp_rules == en_rules == pl_rules:
        r.ok("11 regul .build zsynchronizowane w 4 miejscach", ", ".join(web_rules))
    else:
        r.fail(
            "Rozjazd regul .build",
            f"web={len(web_rules)}, mcp={len(mcp_rules)}, en={len(en_rules)}, pl={len(pl_rules)}",
        )

    print(f"\nPodsumowanie: PASS={r.passed}, WARN={r.warned}, FAIL={r.failed}")
    return 1 if r.failed > 0 else 0


if __name__ == "__main__":
    raise SystemExit(main())