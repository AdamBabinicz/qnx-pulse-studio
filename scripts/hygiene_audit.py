#!/usr/bin/env python3
"""Zero-dependency Python 3.12 repository hygiene, link, and secret audit for QNX Pulse Studio."""

from __future__ import annotations

import argparse
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path

SKIP_DIRS = {".git", "node_modules", ".next", "dist", "build", "__pycache__", ".venv"}
TEXT_EXTS = {
    ".c", ".h", ".ts", ".tsx", ".js", ".mjs", ".jsx", ".json", ".md",
    ".txt", ".yml", ".yaml", ".ps1", ".py", ".css", ".html", ".custom",
}

SECRET_PATTERNS = [
    ("GitHub classic token", re.compile(r"ghp_[A-Za-z0-9]{20,}")),
    ("GitHub fine-grained token", re.compile(r"github_pat_[A-Za-z0-9_]{20,}")),
    ("Google API key", re.compile(r"AIza[0-9A-Za-z_-]{30,}")),
    ("Private key block", re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----")),
]

PRIVATE_PATH_PATTERN = re.compile(r"(?:C:\\Users\\|/Users/)[^\s\"'`]+", re.I)

PUBLIC_URLS = [
    ("Vercel Live App", "https://qnxpulse.vercel.app"),
    ("YouTube Demo Video", "https://www.youtube.com/watch?v=VXCGtJHbqvw"),
    ("GitHub Repository", "https://github.com/AdamBabinicz/qnx-pulse-studio"),
]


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
        if (cand / ".gitignore").is_file() and (cand / "web").is_dir():
            return cand
    raise SystemExit("Nie znaleziono katalogu glownego repozytorium.")


def iter_repo_files(root: Path) -> list[Path]:
    out: list[Path] = []
    for path in sorted(root.rglob("*")):
        if any(part in SKIP_DIRS for part in path.parts):
            continue
        if path.is_file():
            out.append(path)
    return out


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")

    parser = argparse.ArgumentParser(description="Repo hygiene & link audit")
    parser.add_argument("--offline", action="store_true", help="Pomin sprawdzanie zewnetrznych URL")
    args = parser.parse_args()

    root = find_repo_root(Path.cwd())
    r = Runner()
    files = iter_repo_files(root)

    # 1. Markdown local links & screenshots
    print("\n=== [1/4] Walidacja lokalnych linkow i obrazkow w plikach Markdown ===")
    md_files = [p for p in files if p.suffix == ".md"]
    md_contents: dict[Path, str] = {}
    broken_links: list[str] = []
    checked_links = 0

    for md_path in md_files:
        text = md_path.read_text(encoding="utf-8", errors="replace")
        md_contents[md_path] = text
        clean_text = re.sub(r"```.*?```", "", text, flags=re.S)
        targets = re.findall(r'!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)', clean_text)
        targets += re.findall(r'<img[^>]+src=["\']([^"\']+)["\']', clean_text)

        for target in targets:
            if target.startswith(("http://", "https://", "mailto:", "#")):
                continue
            raw_rel = target.split("#", 1)[0].split("?", 1)[0]
            if not raw_rel:
                continue
            checked_links += 1
            resolved = (md_path.parent / raw_rel).resolve()
            if not resolved.exists():
                rel_md = md_path.relative_to(root).as_posix()
                broken_links.append(f"{rel_md} -> {target}")

    if not broken_links:
        r.ok("Lokalne linki i obrazy Markdown", f"{checked_links} linkow w {len(md_files)} plikach .md OK")
    else:
        r.fail("Zepsute lokalne linki w Markdown", "; ".join(broken_links))

    shots_dir = root / "docs" / "screenshots"
    if shots_dir.is_dir():
        all_md = "\n".join(md_contents.values())
        shots = sorted(p.name for p in shots_dir.iterdir() if p.is_file())
        unused = [name for name in shots if name not in all_md]
        if not unused:
            r.ok("Zrzuty ekranu docs/screenshots", f"wszystkie {len(shots)} zrzuty podlinkowane w dokumentacji")
        else:
            r.warn("Nieuzyte zrzuty w docs/screenshots", ", ".join(unused))

    # 2. Secret & private path scan
    print("\n=== [2/4] Skan sekretow i prywatnych sciezek lokalnych ===")
    secret_hits: list[str] = []
    private_path_hits: list[str] = []

    for f in files:
        if f.suffix not in TEXT_EXTS and f.name not in (".gitignore", ".gitattributes", "Makefile", "LICENSE"):
            continue
        if f.name in ("package-lock.json", "pnpm-lock.yaml"):
            continue
        rel = f.relative_to(root).as_posix()
        txt = f.read_text(encoding="utf-8", errors="replace")
        for label, pat in SECRET_PATTERNS:
            if pat.search(txt):
                secret_hits.append(f"{rel} ({label})")
        if PRIVATE_PATH_PATTERN.search(txt) and rel != "scripts/hygiene_audit.py":
            private_path_hits.append(rel)

    if not secret_hits:
        r.ok("Brak wykrytych tokenow/kluczy w plikach repozytorium")
    else:
        r.fail("Podejrzenie wycieku sekretu", ", ".join(secret_hits))

    if not private_path_hits:
        r.ok("Brak zaszytych sciezek C:\\Users\\... lub /Users/...")
    else:
        r.warn("Zaszyte sciezki uzytkownika w plikach", ", ".join(private_path_hits))

    # 3. .gitignore hygiene
    print("\n=== [3/4] Higiena .gitignore ===")
    gitignore = (root / ".gitignore").read_text(encoding="utf-8")
    web_gitignore = (root / "web" / ".gitignore").read_text(encoding="utf-8") if (root / "web" / ".gitignore").is_file() else ""
    combined_gi = gitignore + "\n" + web_gitignore
    for pattern in (".env", "node_modules", ".next"):
        if pattern in combined_gi:
            r.ok(f"Regula '{pattern}' w .gitignore")
        else:
            r.warn(f"Brak '{pattern}' w .gitignore")

    # 4. External public URLs
    print("\n=== [4/4] Dostepnosc kluczowych linkow publicznych ===")
    if args.offline:
        r.ok("Pominieto check sieciowy (--offline)")
    else:
        for label, url in PUBLIC_URLS:
            req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
            try:
                with urllib.request.urlopen(req, timeout=12) as resp:
                    if resp.status == 200:
                        r.ok(f"{label}", f"HTTP {resp.status} ({url})")
                    else:
                        r.warn(f"{label}", f"HTTP {resp.status} ({url})")
            except urllib.error.HTTPError as err:
                r.fail(f"{label}", f"HTTP {err.code} ({url})")
            except Exception as exc:  # noqa: BLE001
                r.fail(f"{label}", f"{exc} ({url})")

    print(f"\nPodsumowanie: PASS={r.passed}, WARN={r.warned}, FAIL={r.failed}")
    return 1 if r.failed > 0 else 0


if __name__ == "__main__":
    raise SystemExit(main())