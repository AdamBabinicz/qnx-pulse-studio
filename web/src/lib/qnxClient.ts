import type {
  PrioInvApiResponse,
  QnxProxyPayload,
  QnxTelemetry,
} from "../types/qnx";

export const DEFAULT_TARGET_URL = "http://127.0.0.1:8080";
export const LAN_PRESET_URL = "http://192.168.1.50:8080";

export async function fetchQnxTelemetry(
  targetUrl: string,
): Promise<QnxProxyPayload> {
  const res = await fetch(
    `/api/qnx?target=${encodeURIComponent(targetUrl.trim() || DEFAULT_TARGET_URL)}`,
    { cache: "no-store" },
  );
  return (await res.json()) as QnxProxyPayload;
}

export async function sendQnxStress(
  targetUrl: string,
  sec = 10,
  prio = 9,
): Promise<boolean> {
  const res = await fetch("/api/qnx", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ target: targetUrl, action: "stress", sec, prio }),
  });
  return res.ok;
}

export async function sendQnxFault(
  targetUrl: string,
  enabled?: boolean,
): Promise<boolean> {
  const res = await fetch("/api/qnx", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ target: targetUrl, action: "fault", enabled }),
  });
  return res.ok;
}

export async function sendQnxReset(targetUrl: string): Promise<boolean> {
  const res = await fetch("/api/qnx", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ target: targetUrl, action: "reset" }),
  });
  return res.ok;
}

export async function runPrioInversionLab(
  targetUrl: string,
  inherit?: boolean,
): Promise<PrioInvApiResponse> {
  const body =
    typeof inherit === "boolean"
      ? { target: targetUrl, action: "prio-inv", mode: "single", inherit }
      : { target: targetUrl, action: "prio-inv", mode: "both" };
  const res = await fetch("/api/qnx", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return (await res.json()) as PrioInvApiResponse;
}

export function formatUptime(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  if (h > 0) {
    return `${h}h ${String(m).padStart(2, "0")}m ${String(s).padStart(2, "0")}s`;
  }
  return `${m}m ${String(s).padStart(2, "0")}s`;
}

export function formatUs(us: number): string {
  if (!Number.isFinite(us)) {
    return "—";
  }
  if (Math.abs(us) >= 1_000_000) {
    return `${(us / 1_000_000).toFixed(2)} s`;
  }
  if (Math.abs(us) >= 1_000) {
    return `${(us / 1_000).toFixed(2)} ms`;
  }
  return `${us.toFixed(1)} µs`;
}

export function formatKbToMb(kb: number): string {
  return `${(kb / 1024).toFixed(1)} MB`;
}

export function formatCyclesGhz(cps: number): string {
  if (!cps || cps <= 0) {
    return "—";
  }
  return `${(cps / 1_000_000_000).toFixed(2)} GHz`;
}

export function formatLogTime(timestampMs: number): string {
  if (!timestampMs) {
    return "--:--:--";
  }
  const d = new Date(timestampMs);
  return d.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function downloadTelemetryTrace(
  telemetry: QnxTelemetry,
  targetUrl: string,
): void {
  const envelope = {
    exportedAt: new Date().toISOString(),
    targetUrl,
    telemetry,
  };
  const blob = new Blob([JSON.stringify(envelope, null, 2)], {
    type: "application/json",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `qnx-pulse-trace-${Date.now()}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
