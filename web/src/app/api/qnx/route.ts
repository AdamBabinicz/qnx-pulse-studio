import { NextRequest, NextResponse } from "next/server";
import type { QnxProxyPayload, QnxTelemetry } from "@/types/qnx";

const DEFAULT_QNX_TARGET = "http://127.0.0.1:8080";

function normalizeTargetUrl(raw: string | null | undefined): string | null {
  const candidate = (raw ?? "").trim() || DEFAULT_QNX_TARGET;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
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
      error: "Invalid target URL. Use http://host:port",
    };
    return NextResponse.json(invalidPayload, { status: 400 });
  }

  const startedAt = Date.now();
  try {
    const res = await fetch(`${targetUrl}/api/telemetry`, {
      cache: "no-store",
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
  action?: "stress" | "fault";
  sec?: number;
  enabled?: boolean;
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
      { ok: false, error: "Invalid target URL" },
      { status: 400 },
    );
  }

  if (body.action !== "stress" && body.action !== "fault") {
    return NextResponse.json(
      { ok: false, error: "Unsupported action" },
      { status: 400 },
    );
  }

  let upstreamPath = "/api/stress";
  if (body.action === "stress") {
    const sec = Math.max(1, Math.min(30, Math.round(Number(body.sec ?? 10))));
    upstreamPath = `/api/stress?sec=${sec}`;
  } else if (typeof body.enabled === "boolean") {
    upstreamPath = `/api/fault?enabled=${body.enabled ? "1" : "0"}`;
  } else {
    upstreamPath = "/api/fault";
  }

  try {
    const res = await fetch(`${targetUrl}${upstreamPath}`, {
      method: "POST",
      cache: "no-store",
      signal: AbortSignal.timeout(2000),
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
