#!/usr/bin/env python3
"""Zero-dependency Python 3.12 SEO & repository hygiene audit for QNX Pulse Studio."""

from __future__ import annotations

import argparse
import json
import re
import struct
import sys
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from collections import Counter
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin

DEFAULT_LIVE_URL = "https://qnxpulse.vercel.app"
DEMO_VIDEO_ID = "VXCGtJHbqvw"
USER_AGENT = "Mozilla/5.0 (compatible; QNXPulseSeoAudit/1.0)"

STOPWORDS = {
    "the",
    "and",
    "for",
    "with",
    "from",
    "that",
    "this",
    "into",
    "over",
    "only",
    "your",
    "are",
    "was",
    "were",
    "not",
    "all",
    "can",
    "use",
    "via",
    "per",
    "has",
    "have",
    "will",
    "more",
    "when",
}


class AuditRunner:
    def __init__(self) -> None:
        self.passed = 0
        self.warned = 0
        self.failed = 0

    def ok(self, label: str, detail: str = "") -> None:
        self.passed += 1
        suffix = f" - {detail}" if detail else ""
        print(f"[PASS] {label}{suffix}")

    def warn(self, label: str, detail: str = "") -> None:
        self.warned += 1
        suffix = f" - {detail}" if detail else ""
        print(f"[WARN] {label}{suffix}")

    def fail(self, label: str, detail: str = "") -> None:
        self.failed += 1
        suffix = f" - {detail}" if detail else ""
        print(f"[FAIL] {label}{suffix}")


class SeoHtmlParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.in_title = False
        self.skip_depth = 0
        self.heading_tag: str | None = None
        self.heading_buf: list[str] = []
        self.title_parts: list[str] = []
        self.metas: list[dict[str, str]] = []
        self.links: list[dict[str, str]] = []
        self.headings: list[tuple[str, str]] = []
        self.visible_words: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        d = {k.lower(): (v or "") for k, v in attrs}
        if t in ("script", "style", "noscript"):
            self.skip_depth += 1
        elif t == "title":
            self.in_title = True
        elif t in ("h1", "h2", "h3"):
            self.heading_tag = t
            self.heading_buf = []
        elif t == "meta":
            self.metas.append(d)
        elif t == "link":
            self.links.append(d)

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in ("script", "style", "noscript") and self.skip_depth > 0:
            self.skip_depth -= 1
        elif t == "title":
            self.in_title = False
        elif t == self.heading_tag:
            text = " ".join("".join(self.heading_buf).split())
            if text:
                self.headings.append((t, text))
            self.heading_tag = None

    def handle_data(self, data: str) -> None:
        if self.skip_depth > 0:
            return
        if self.in_title:
            self.title_parts.append(data)
            return
        if self.heading_tag:
            self.heading_buf.append(data)
        words = re.findall(r"[a-z]{4,}", data.lower())
        self.visible_words.extend(w for w in words if w not in STOPWORDS)


def find_repo_root(start: Path) -> Path:
    for candidate in (start, start.parent):
        if (candidate / "web" / "src" / "app").is_dir():
            return candidate
    raise SystemExit("Nie znaleziono katalogu web/src/app. Uruchom skrypt z repozytorium lub web/.")


def collect_json_keys(obj: object, prefix: str = "") -> dict[str, object]:
    flat: dict[str, object] = {}
    if isinstance(obj, dict):
        for k, v in obj.items():
            key = f"{prefix}.{k}" if prefix else str(k)
            flat.update(collect_json_keys(v, key))
    else:
        flat[prefix] = obj
    return flat


def fetch_url(url: str, timeout: int = 15) -> tuple[int, dict[str, str], bytes]:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            headers = {k.lower(): v for k, v in resp.headers.items()}
            return resp.status, headers, resp.read()
    except urllib.error.HTTPError as err:
        headers = {k.lower(): v for k, v in err.headers.items()} if err.headers else {}
        return err.code, headers, err.read()


def audit_local(repo_root: Path, runner: AuditRunner) -> None:
    print("\n=== [LOCAL] Audyt repozytorium i SEO w kodzie ===")
    app_dir = repo_root / "web" / "src" / "app"

    required_files = [
        "layout.tsx",
        "opengraph-image.tsx",
        "robots.ts",
        "sitemap.ts",
        "icon.png",
        "favicon.ico",
    ]
    for name in required_files:
        path = app_dir / name
        if path.is_file() and path.stat().st_size > 0:
            runner.ok(f"Plik Next.js SEO/ikon: web/src/app/{name}", f"{path.stat().st_size} B")
        else:
            runner.fail(f"Brak lub pusty plik: web/src/app/{name}")

    stray_sitemap = app_dir / "sitemap.xml"
    if stray_sitemap.exists():
        runner.fail("Wykryto bledny plik web/src/app/sitemap.xml (powinien nazywac sie sitemap.ts)")
    else:
        runner.ok("Brak konfliktowego web/src/app/sitemap.xml")

    layout_src = (app_dir / "layout.tsx").read_text(encoding="utf-8")
    m_title = re.search(r'const\s+SITE_TITLE\s*=\s*"([^"]+)"', layout_src)
    m_desc = re.search(r'const\s+SITE_DESCRIPTION\s*=\s*"([^"]+)"', layout_src)

    if m_title:
        title = m_title.group(1)
        if 30 <= len(title) <= 60:
            runner.ok("SITE_TITLE dlugosc", f"{len(title)} znakow: {title!r}")
        else:
            runner.warn("SITE_TITLE poza zakresem 30-60 znakow", f"{len(title)} znakow")
    else:
        runner.fail("Nie udalo sie odczytac SITE_TITLE z layout.tsx")

    if m_desc:
        desc = m_desc.group(1)
        if 120 <= len(desc) <= 160:
            runner.ok("SITE_DESCRIPTION dlugosc", f"{len(desc)} znakow")
        else:
            runner.warn("SITE_DESCRIPTION poza zakresem 120-160 znakow", f"{len(desc)} znakow")
    else:
        runner.fail("Nie udalo sie odczytac SITE_DESCRIPTION z layout.tsx")

    en_path = repo_root / "web" / "src" / "i18n" / "en.json"
    pl_path = repo_root / "web" / "src" / "i18n" / "pl.json"
    en_flat = collect_json_keys(json.loads(en_path.read_text(encoding="utf-8")))
    pl_flat = collect_json_keys(json.loads(pl_path.read_text(encoding="utf-8")))
    missing_in_pl = sorted(set(en_flat) - set(pl_flat))
    missing_in_en = sorted(set(pl_flat) - set(en_flat))
    if not missing_in_pl and not missing_in_en:
        runner.ok("Parytet i18n en.json <-> pl.json", f"{len(en_flat)} kluczy (100%)")
    else:
        runner.fail(
            "Rozjazd kluczy i18n",
            f"brak w pl: {missing_in_pl[:5]}, brak w en: {missing_in_en[:5]}",
        )

    empty_en = [k for k, v in en_flat.items() if isinstance(v, str) and not v.strip()]
    empty_pl = [k for k, v in pl_flat.items() if isinstance(v, str) and not v.strip()]
    if not empty_en and not empty_pl:
        runner.ok("Brak pustych tlumaczen w en.json i pl.json")
    else:
        runner.fail("Puste wartosci w slownikach i18n", f"en={empty_en}, pl={empty_pl}")

    src_root = repo_root / "web" / "src"
    inline_hits: list[str] = []
    locale_risks: list[str] = []
    locale_pattern = re.compile(r"\.toLocale(?:Time|Date)?String\(\s*(?:\[\s*\])?\s*\)")

    for file_path in sorted(src_root.rglob("*")):
        if not file_path.is_file() or file_path.suffix not in (".ts", ".tsx", ".js", ".jsx"):
            continue
        rel = file_path.relative_to(repo_root).as_posix()
        content = file_path.read_text(encoding="utf-8")
        if "style={{" in content:
            inline_hits.append(rel)
        for line_no, line in enumerate(content.splitlines(), start=1):
            if locale_pattern.search(line):
                locale_risks.append(f"{rel}:{line_no}")

    if not inline_hits:
        runner.ok("Brak zakazanych stylow inline style={{ w web/src")
    else:
        runner.fail("Wykryto style={{ w plikach", ", ".join(inline_hits))

    if not locale_risks:
        runner.ok("Brak niezdeterministycznego .toLocale*String() bez locale w web/src")
    else:
        runner.warn(
            "Potencjalne ryzyko React Hydration #418 (.toLocale*String bez stalego locale)",
            ", ".join(locale_risks),
        )

    doc_files = ["README.md", "llms.txt", "CODELAB.md", "web/README.md", "docs/EVIDENCE.md"]
    missing_video = []
    for doc_rel in doc_files:
        doc_path = repo_root / doc_rel
        if not doc_path.is_file() or DEMO_VIDEO_ID not in doc_path.read_text(encoding="utf-8"):
            missing_video.append(doc_rel)
    if not missing_video:
        runner.ok("Link do filmu demo YouTube obecny w dokumentacji", f"{len(doc_files)}/5 plikow")
    else:
        runner.warn("Brak linku do filmu demo w plikach", ", ".join(missing_video))


def audit_live(base_url: str, runner: AuditRunner) -> None:
    base = base_url.rstrip("/")
    print(f"\n=== [LIVE] Audyt SEO pod {base} ===")

    try:
        status, _, raw_html = fetch_url(base)
    except Exception as exc:  # noqa: BLE001
        runner.fail(f"Polaczenie z {base}", str(exc))
        return

    if status == 200:
        runner.ok(f"Strona glowna HTTP {status}", f"{len(raw_html)} B")
    else:
        runner.fail(f"Strona glowna zwrocila HTTP {status}")
        return

    html = raw_html.decode("utf-8", errors="replace")
    parser = SeoHtmlParser()
    parser.feed(html)

    title = " ".join("".join(parser.title_parts).split())
    if 30 <= len(title) <= 60:
        runner.ok("<title>", f"{len(title)} znakow: {title!r}")
    elif title:
        runner.warn("<title> poza zakresem 30-60 znakow", f"{len(title)} znakow")
    else:
        runner.fail("Brak tagu <title>")

    meta_by_name = {
        m["name"].lower(): m.get("content", "")
        for m in parser.metas
        if m.get("name")
    }
    meta_by_prop = {
        m["property"].lower(): m.get("content", "")
        for m in parser.metas
        if m.get("property")
    }

    desc = meta_by_name.get("description", "")
    if 120 <= len(desc) <= 160:
        runner.ok('<meta name="description">', f"{len(desc)} znakow")
    elif desc:
        runner.warn('<meta name="description"> poza zakresem 120-160', f"{len(desc)} znakow")
    else:
        runner.fail('Brak <meta name="description">')

    og_required = ["og:title", "og:description", "og:image", "og:url", "og:type", "og:site_name"]
    og_missing = [tag for tag in og_required if not meta_by_prop.get(tag)]
    if not og_missing:
        runner.ok("Open Graph tags", "6/6 obecne")
    else:
        runner.fail("Brakujace tagi Open Graph", ", ".join(og_missing))

    tw_required = ["twitter:card", "twitter:title", "twitter:description", "twitter:image"]
    tw_missing = [tag for tag in tw_required if not meta_by_name.get(tag)]
    if not tw_missing:
        runner.ok("Twitter Card tags", "4/4 obecne")
    else:
        runner.warn("Brakujace tagi Twitter Card", ", ".join(tw_missing))

    og_image_url = meta_by_prop.get("og:image", "")
    if og_image_url:
        full_og_img = urljoin(base + "/", og_image_url)
        img_status, img_headers, img_bytes = fetch_url(full_og_img)
        ctype = img_headers.get("content-type", "")
        if img_status == 200 and ctype.startswith("image/") and img_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
            w, h = struct.unpack(">II", img_bytes[16:24])
            runner.ok("og:image PNG", f"HTTP {img_status}, {w}x{h} px, {len(img_bytes)} B")
        elif img_status == 200 and ctype.startswith("image/"):
            runner.ok("og:image", f"HTTP {img_status}, {ctype}, {len(img_bytes)} B")
        else:
            runner.fail("og:image niedostepny lub bledny", f"HTTP {img_status}, {ctype}")

    icons = [l for l in parser.links if "icon" in l.get("rel", "").lower()]
    if icons:
        for link in icons:
            href = link.get("href", "")
            if not href:
                continue
            i_status, i_hdr, i_bytes = fetch_url(urljoin(base + "/", href))
            if i_status == 200 and len(i_bytes) > 0:
                runner.ok(f"Ikona {href.split('?')[0]}", f"HTTP {i_status}, {i_hdr.get('content-type', '')}, {len(i_bytes)} B")
            else:
                runner.fail(f"Ikona {href}", f"HTTP {i_status}")
    else:
        runner.warn('Brak <link rel="icon"> w HTML')

    r_status, _, r_bytes = fetch_url(f"{base}/robots.txt")
    r_text = r_bytes.decode("utf-8", errors="replace")
    if r_status == 200 and "sitemap:" in r_text.lower():
        runner.ok("/robots.txt", f"HTTP {r_status}, wskazuje Sitemap")
    else:
        runner.fail("/robots.txt", f"HTTP {r_status} lub brak dyrektywy Sitemap")

    s_status, _, s_bytes = fetch_url(f"{base}/sitemap.xml")
    if s_status == 200:
        try:
            root = ET.fromstring(s_bytes)
            locs = [el.text for el in root.iter() if el.tag.endswith("loc") and el.text]
            if locs:
                runner.ok("/sitemap.xml", f"HTTP {s_status}, poprawne XML ({len(locs)} URL: {locs[0]})")
            else:
                runner.fail("/sitemap.xml", "brak tagow <loc>")
        except ET.ParseError as exc:
            runner.fail("/sitemap.xml niepoprawny XML", str(exc))
    else:
        runner.fail("/sitemap.xml", f"HTTP {s_status}")

    title_words = set(re.findall(r"[a-z]{4,}", title.lower()))
    desc_words = set(re.findall(r"[a-z]{4,}", desc.lower()))
    head_words = set(re.findall(r"[a-z]{4,}", " ".join(h for _, h in parser.headings).lower()))

    top_keywords = Counter(parser.visible_words).most_common(6)
    shared = [
        f"{word}({count})"
        for word, count in top_keywords
        if word in title_words and word in desc_words and word in head_words
    ]
    if shared:
        runner.ok("Keywords Usage Test (Title + Description + Headings)", ", ".join(shared))
    else:
        top_str = ", ".join(f"{w}({c})" for w, c in top_keywords)
        runner.fail("Keywords Usage Test: brak wspolnego top slowa kluczowego we wszystkich 3 miejscach", top_str)


def main() -> int:
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")

    parser = argparse.ArgumentParser(description="SEO & Repo Audit for QNX Pulse Studio")
    parser.add_argument("--url", default=DEFAULT_LIVE_URL, help="Adres URL strony do audytu live")
    parser.add_argument("--local-only", action="store_true", help="Pomin zapytania sieciowe i sprawdz tylko repozytorium")
    args = parser.parse_args()

    repo_root = find_repo_root(Path.cwd())
    runner = AuditRunner()

    audit_local(repo_root, runner)
    if not args.local_only:
        audit_live(args.url, runner)

    print(f"\nPodsumowanie: PASS={runner.passed}, WARN={runner.warned}, FAIL={runner.failed}")
    return 1 if runner.failed > 0 else 0


if __name__ == "__main__":
    raise SystemExit(main())