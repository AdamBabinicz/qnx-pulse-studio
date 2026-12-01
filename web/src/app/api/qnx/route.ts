import { NextRequest, NextResponse } from "next/server";
import type { QnxProxyPayload, QnxTelemetry } from "@/types/qnx";

const DEFAULT_QNX_TARGET = "http://127.0.0.1:8080";

function getConfiguredAllowlist(): string[] {
  const raw = process.env.QNX_ALLOWED_TARGETS ?? "";
  return raw
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
}

function normalizeTargetUrl(raw: string | null | undefined): string | null {
  const candidate = (raw ?? "").trim() || DEFAULT_QNX_TARGET;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return null;
  }

  if (parsed.username || parsed.password) {
    return null;
  }

  let safeProtocol: "http:" | "https:" | null = null;
  if (parsed.protocol === "http:") {
    safeProtocol = "http:";
  } else if (parsed.protocol === "https:") {
    safeProtocol = "https:";
  }
  if (!safeProtocol) {
    return null;
  }

  let safePort = "";
  if (parsed.port !== "") {
    const portNum = Number(parsed.port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      return null;
    }
    safePort = `:${portNum}`;
  }

  const host = parsed.hostname.toLowerCase();
  let safeHost: string | null = null;

  if (host === "127.0.0.1") {
    safeHost = "127.0.0.1";
  } else if (host === "localhost") {
    safeHost = "localhost";
  } else if (host === "[::1]" || host === "::1") {
    safeHost = "[::1]";
  } else {
    const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
    if (ipv4) {
      const o1 = Number(ipv4[1]);
      const o2 = Number(ipv4[2]);
      const o3 = Number(ipv4[3]);
      const o4 = Number(ipv4[4]);
      const validOctets = [o1, o2, o3, o4].every((n) => n >= 0 && n <= 255);
      const isRfc1918 =
        o1 === 10 ||
        (o1 === 172 && o2 >= 16 && o2 <= 31) ||
        (o1 === 192 && o2 === 168);
      if (validOctets && isRfc1918) {
        safeHost = `${o1}.${o2}.${o3}.${o4}`;
      }
    }
  }

  if (!safeHost) {
    const allowlist = getConfiguredAllowlist();
    const hostWithPort = `${host}${safePort}`;
    const matched = allowlist.find(
      (entry) => entry === host || entry === hostWithPort,
    );
    if (matched) {
      return `${safeProtocol}//${matched}`;
    }
    return null;
  }

  return `${safeProtocol}//${safeHost}${safePort}`;
}

export async function GET(req: NextRequest) {
  const rawTarget = req.nextUrl.searchParams.get("target");
  const targetUrl = normalizeTargetUrl(rawTarget);

  if (!targetUrl) {
    const invalidPayload: QnxProxyPayload = {
      ok: false,
      targetUrl: rawTarget ?? "",
      fetchedAtMs: Date.now(),
      rttMs: 0,
      error:
        "Invalid or disallowed target URL. Use localhost, 127.0.0.1, or a private LAN IPv4 (http://host:port).",
    };
    return NextResponse.json(invalidPayload, { status: 400 });
  }

  const startedAt = Date.now();
  try {
    const res = await fetch(`${targetUrl}/api/telemetry`, {
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(1800),
    });

    const rttMs = Date.now() - startedAt;

    if (!res.ok) {
      const errPayload: QnxProxyPayload = {
        ok: false,
        targetUrl,
        fetchedAtMs: Date.now(),
        rttMs,
        error: `QNX agent returned HTTP ${res.status}`,
      };
      return NextResponse.json(errPayload);
    }

    const telemetry = (await res.json()) as QnxTelemetry;
    const payload: QnxProxyPayload = {
      ok: true,
      targetUrl,
      fetchedAtMs: Date.now(),
      rttMs,
      telemetry,
    };
    return NextResponse.json(payload);
  } catch (err) {
    const rttMs = Date.now() - startedAt;
    const message = err instanceof Error ? err.message : "Target unreachable";
    const offlinePayload: QnxProxyPayload = {
      ok: false,
      targetUrl,
      fetchedAtMs: Date.now(),
      rttMs,
      error: message,
    };
    return NextResponse.json(offlinePayload);
  }
}

interface ControlBody {
  target?: string;
  action?: "stress" | "fault" | "reset" | "prio-inv";
  sec?: number;
  prio?: number;
  enabled?: boolean;
  inherit?: boolean;
  mode?: "both" | "single";
}

export async function POST(req: NextRequest) {
  let body: ControlBody;
  try {
    body = (await req.json()) as ControlBody;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON body" },
      { status: 400 },
    );
  }

  const targetUrl = normalizeTargetUrl(body.target);
  if (!targetUrl) {
    return NextResponse.json(
      { ok: false, error: "Invalid or disallowed target URL" },
      { status: 400 },
    );
  }

  let upstreamPath = "/api/stress";
  if (body.action === "stress") {
    const sec = Math.max(1, Math.min(30, Math.round(Number(body.sec ?? 10))));
    const prio = Math.max(1, Math.min(15, Math.round(Number(body.prio ?? 9))));
    upstreamPath = `/api/stress?sec=${sec}&prio=${prio}`;
  } else if (body.action === "fault") {
    if (typeof body.enabled === "boolean") {
      upstreamPath = `/api/fault?enabled=${body.enabled ? "1" : "0"}`;
    } else {
      upstreamPath = "/api/fault";
    }
  } else if (body.action === "reset") {
    upstreamPath = "/api/reset";
  } else if (body.action === "prio-inv") {
    if (body.mode === "single" && typeof body.inherit === "boolean") {
      upstreamPath = `/api/prio-inv?inherit=${body.inherit ? "1" : "0"}`;
    } else {
      upstreamPath = "/api/prio-inv";
    }
  } else {
    return NextResponse.json(
      { ok: false, error: "Unsupported action" },
      { status: 400 },
    );
  }

  const headers: Record<string, string> = {};
  const token = process.env.QNX_API_TOKEN || process.env.PULSE_API_TOKEN;
  if (token) {
    headers["X-Pulse-Token"] = token;
  }

  try {
    const res = await fetch(`${targetUrl}${upstreamPath}`, {
      method: "POST",
      headers,
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(3000),
    });
    const data = (await res.json()) as Record<string, unknown>;
    return NextResponse.json(
      { ok: res.ok, ...data },
      { status: res.ok ? 200 : 502 },
    );
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Failed to reach QNX target";
    return NextResponse.json({ ok: false, error: message }, { status: 502 });
  }
}