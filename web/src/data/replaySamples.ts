import baselineJson from "./samples/qnx8-baseline.json";
import faultJson from "./samples/qnx8-fault-stall.json";
import stressJson from "./samples/qnx8-stress-starvation.json";
import type { QnxTelemetry, TelemetrySampleEnvelope } from "../types/qnx";

export interface BuiltinReplayPreset {
  id: "baseline" | "stress" | "fault";
  envelope: TelemetrySampleEnvelope;
}

export const BUILTIN_REPLAY_PRESETS: BuiltinReplayPreset[] = [
  {
    id: "baseline",
    envelope: {
      id: "baseline",
      exportedAt: baselineJson.exportedAt,
      targetUrl: baselineJson.targetUrl,
      telemetry: baselineJson.telemetry as unknown as QnxTelemetry,
    },
  },
  {
    id: "stress",
    envelope: {
      id: "stress",
      exportedAt: stressJson.exportedAt,
      targetUrl: stressJson.targetUrl,
      telemetry: stressJson.telemetry as unknown as QnxTelemetry,
    },
  },
  {
    id: "fault",
    envelope: {
      id: "fault",
      exportedAt: faultJson.exportedAt,
      targetUrl: faultJson.targetUrl,
      telemetry: faultJson.telemetry as unknown as QnxTelemetry,
    },
  },
];

export function parseUploadedTraceJson(
  rawText: string,
  fileName?: string,
): TelemetrySampleEnvelope | null {
  try {
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    const telemetryCandidate =
      parsed && typeof parsed === "object" && "telemetry" in parsed
        ? (parsed.telemetry as Record<string, unknown>)
        : parsed;

    if (
      !telemetryCandidate ||
      typeof telemetryCandidate !== "object" ||
      !("ipc" in telemetryCandidate) ||
      !("scheduler" in telemetryCandidate) ||
      !Array.isArray(telemetryCandidate.procs)
    ) {
      return null;
    }

    return {
      id: `upload-${Date.now()}`,
      label: fileName || "Uploaded Trace",
      exportedAt:
        typeof parsed.exportedAt === "string"
          ? parsed.exportedAt
          : new Date().toISOString(),
      targetUrl:
        typeof parsed.targetUrl === "string"
          ? parsed.targetUrl
          : "offline-file",
      telemetry: telemetryCandidate as unknown as QnxTelemetry,
    };
  } catch {
    return null;
  }
}
