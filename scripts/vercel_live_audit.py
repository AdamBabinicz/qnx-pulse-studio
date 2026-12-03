#!/usr/bin/env python3
"""Zero-dependency Python 3.12 live production audit for QNX Pulse Studio on Vercel."""

from __future__ import annotations

import argparse
import gzip
import json
import sys
import urllib.error
import urllib.request
from html.parser import HTMLParser
from urllib.parse import urljoin

DEFAULT_URL = "https://qnxpulse.vercel.app"
USER_AGENT = "Mozilla/5.0 (compatible; QNXPulseLiveAudit/1.0)"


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


class LiveDomParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.html_lang = ""
        self.scripts: list[str] = []
        self.styles: list[str] = []
        self.imgs: list[dict[str, str]] = []
        self.headings: list[tuple[int, str]] = []
        self.jsonld: list[str] = []
        self._in_h: int | None = None
        self._in_jsonld = False
        self._buf: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        d = {k.lower(): (v or "") for k, v in attrs}
        if t == "html":
            self.html_lang = d.get("lang", "")
        elif t == "script":
            if d.get("type", "").lower() == "application/ld+json":
                self._in_jsonld = True
                self._buf = []
            elif d.get("src"):
                self.scripts.append(d["src"])
        elif t == "link" and "stylesheet" in d.get("rel", "").lower() and d.get("href"):
            self.styles.append(d["href"])
        elif t == "img":
            self.imgs.append(d)
        elif t in ("h1", "h2", "h3", "h4", "h5", "h6"):
            self._in_h = int(t[1])
            self._buf = []

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t == "script" and self._in_jsonld:
            self.jsonld.append("".join(self._buf).strip())
            self._in_jsonld = False
        elif t in ("h1", "h2", "h3", "h4", "h5", "h6") and self._in_h == int(t[1]):
            text = " ".join("".join(self._buf).split())
            if text:
                self.headings.append((self._in_h, text))
            self._in_h = None

    def handle_data(self, data: str) -> None:
        if self._in_jsonld or self._in_h:
            self._buf.append(data)


def fetch(url: str, accept_gzip: bool = True, timeout: int = 15) -> tuple[int, dict[str, str], bytes]:
    headers = {"User-Agent": USER_AGENT}
    if accept_gzip:
        headers["Accept-Encoding"] = "gzip"
    req = urllib.request.Request(url, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            hdrs = {k.lower(): v for k, v in resp.headers.items()}
            body = resp.read()
            if hdrs.get("content-encoding", "").lower() == "gzip":
                body = gzip.decompress(body)
            return resp.status, hdrs, body
    except urllib.error.HTTPError as err:
        hdrs = {k.lower(): v for k, v in err.headers.items()} if err.headers else {}
        return err.code, hdrs, err.read()


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")

    parser_cli = argparse.ArgumentParser(description="Live Vercel asset, security header & a11y audit")
    parser_cli.add_argument("--url", default=DEFAULT_URL, help="Adres docelowy (domyslnie produkcja Vercel)")
    args = parser_cli.parse_args()

    base = args.url.rstrip("/")
    r = Runner()

    print(f"\n=== [1/4] Dokument HTML i naglowki HTTP ({base}) ===")
    status, hdrs, html_bytes = fetch(base)
    if status != 200:
        r.fail("Strona glowna", f"HTTP {status}")
        return 1
    r.ok("HTML glowny", f"HTTP {status}, {len(html_bytes) / 1024:.1f} KB (rozpakowany)")

    if hdrs.get("content-encoding") in ("gzip", "br"):
        r.ok("Kompresja HTTP", hdrs["content-encoding"])
    else:
        r.warn("Brak kompresji gzip/br dla odpowiedzi HTML")

    if hdrs.get("strict-transport-security"):
        r.ok("HSTS (Strict-Transport-Security)", hdrs["strict-transport-security"])
    elif base.startswith("https://"):
        r.warn("Brak naglowka Strict-Transport-Security")

    for sec_hdr in ("x-content-type-options", "referrer-policy"):
        val = hdrs.get(sec_hdr)
        if val:
            r.ok(f"Naglowek {sec_hdr}", val)
        else:
            r.warn(f"Brak opcjonalnego naglowka {sec_hdr} (mozna dodac w next.config.ts)")

    dom = LiveDomParser()
    dom.feed(html_bytes.decode("utf-8", errors="replace"))

    print("\n=== [2/4] Zasoby JS i CSS ladowane przez strone ===")
    total_asset_bytes = 0
    bad_assets: list[str] = []
    non_immutable: list[str] = []

    for rel_url in dom.styles + dom.scripts:
        full_url = urljoin(base + "/", rel_url)
        a_status, a_hdrs, a_bytes = fetch(full_url, accept_gzip=True)
        total_asset_bytes += len(a_bytes)
        if a_status != 200:
            bad_assets.append(f"{rel_url} (HTTP {a_status})")
        elif "/_next/static/" in rel_url and "immutable" not in a_hdrs.get("cache-control", ""):
            non_immutable.append(rel_url)

    if not bad_assets:
        r.ok(
            "Wszystkie arkusze CSS i skrypty JS",
            f"{len(dom.styles)} CSS + {len(dom.scripts)} JS = HTTP 200 (lacznie {total_asset_bytes / 1024:.1f} KB)",
        )
    else:
        r.fail("Bledne zasoby JS/CSS", ", ".join(bad_assets))

    if not non_immutable:
        r.ok("Cache-Control dla paczek _next/static", "wszystkie immutable")
    else:
        r.warn("Zasoby _next/static bez immutable", ", ".join(non_immutable))

    print("\n=== [3/4] Semantyka HTML, naglowki h1-h6 i obrazy ===")
    if dom.html_lang:
        r.ok("Atrybut <html lang>", dom.html_lang)
    else:
        r.fail("Brak atrybutu lang w tagu <html>")

    h1_count = sum(1 for lvl, _ in dom.headings if lvl == 1)
    if h1_count == 1:
        r.ok("Dokladnie jeden <h1> na stronie", dom.headings[0][1])
    else:
        r.fail("Nieprawidlowa liczba <h1>", f"znaleziono {h1_count}")

    skipped_jumps: list[str] = []
    prev_lvl = 0
    for lvl, txt in dom.headings:
        if prev_lvl > 0 and lvl > prev_lvl + 1:
            skipped_jumps.append(f"h{prev_lvl} -> h{lvl} ({txt})")
        prev_lvl = lvl

    if not skipped_jumps:
        r.ok("Hierarchia naglowkow h1 -> h2 -> h3", f"{len(dom.headings)} naglowkow bez przeskokow")
    else:
        r.fail("Przeskoki poziomow naglowkow", "; ".join(skipped_jumps))

    imgs_no_alt = [img.get("src", "<inline>") for img in dom.imgs if not img.get("alt") and img.get("aria-hidden") != "true"]
    if not imgs_no_alt:
        r.ok("Atrybuty alt na elementach <img>", f"sprawdzono {len(dom.imgs)} obrazow")
    else:
        r.fail("Obrazy <img> bez alt", ", ".join(imgs_no_alt))

    print("\n=== [4/4] Dane strukturalne Schema.org (JSON-LD) ===")
    if dom.jsonld:
        valid_types: list[str] = []
        for idx, raw_ld in enumerate(dom.jsonld, start=1):
            try:
                parsed = json.loads(raw_ld)
                valid_types.append(str(parsed.get("@type", f"block#{idx}")))
            except json.JSONDecodeError as exc:
                r.fail(f"Niepoprawny JSON-LD #{idx}", str(exc))
        if valid_types:
            r.ok("Schema.org JSON-LD obecne i poprawne", ", ".join(valid_types))
    else:
        r.warn("Brak <script type=\"application/ld+json\"> (mozna dodac SoftwareApplication w layout.tsx)")

    print(f"\nPodsumowanie: PASS={r.passed}, WARN={r.warned}, FAIL={r.failed}")
    return 1 if r.failed > 0 else 0


if __name__ == "__main__":
    raise SystemExit(main())