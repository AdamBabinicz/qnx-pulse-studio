import type { CSSProperties } from "react";
import { ImageResponse } from "next/og";

export const alt =
  "QNX Pulse Studio — Active /dev/qnxpulse Kernel Agent, SLA Gate & MCP Workbench";
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = "image/png";

const styles: Record<string, CSSProperties> = {
  root: {
    display: "flex",
    flexDirection: "column",
    justifyContent: "space-between",
    width: "100%",
    height: "100%",
    padding: "52px 64px",
    background:
      "linear-gradient(135deg, #020617 0%, #0f172a 55%, #082f49 100%)",
    color: "#f8fafc",
    fontFamily: "sans-serif",
  },
  topRow: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    width: "100%",
  },
  brandGroup: {
    display: "flex",
    alignItems: "center",
    gap: "16px",
  },
  logoBadge: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: "50px",
    height: "50px",
    borderRadius: "12px",
    backgroundColor: "#06b6d4",
    color: "#020617",
    fontSize: "22px",
    fontWeight: 800,
  },
  brandText: {
    display: "flex",
    flexDirection: "column",
    gap: "2px",
  },
  brandTitle: {
    display: "flex",
    fontSize: "25px",
    fontWeight: 700,
    color: "#f8fafc",
  },
  brandSub: {
    display: "flex",
    fontSize: "14px",
    fontWeight: 600,
    letterSpacing: "0.08em",
    color: "#38bdf8",
  },
  statusPill: {
    display: "flex",
    alignItems: "center",
    padding: "10px 18px",
    borderRadius: "9999px",
    border: "1px solid rgba(56, 189, 248, 0.35)",
    backgroundColor: "rgba(15, 23, 42, 0.85)",
    color: "#7dd3fc",
    fontSize: "15px",
    fontWeight: 600,
  },
  hero: {
    display: "flex",
    flexDirection: "column",
    gap: "16px",
  },
  headline: {
    display: "flex",
    fontSize: "48px",
    fontWeight: 800,
    lineHeight: 1.14,
    letterSpacing: "-0.02em",
    color: "#ffffff",
  },
  subtitle: {
    display: "flex",
    fontSize: "21px",
    lineHeight: 1.42,
    color: "#cbd5e1",
  },
  metricsRow: {
    display: "flex",
    gap: "18px",
    width: "100%",
  },
  metricCard: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    gap: "6px",
    padding: "18px 20px",
    borderRadius: "14px",
    border: "1px solid rgba(148, 163, 184, 0.25)",
    backgroundColor: "rgba(15, 23, 42, 0.8)",
  },
  metricValueCyan: {
    display: "flex",
    fontSize: "26px",
    fontWeight: 800,
    color: "#22d3ee",
  },
  metricValueEmerald: {
    display: "flex",
    fontSize: "26px",
    fontWeight: 800,
    color: "#34d399",
  },
  metricValueAmber: {
    display: "flex",
    fontSize: "26px",
    fontWeight: 800,
    color: "#fbbf24",
  },
  metricLabel: {
    display: "flex",
    fontSize: "14px",
    color: "#94a3b8",
  },
  footer: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    width: "100%",
    paddingTop: "18px",
    borderTop: "1px solid rgba(148, 163, 184, 0.22)",
    fontSize: "16px",
    color: "#94a3b8",
  },
};

export default function Image() {
  return new ImageResponse(
    <div style={styles.root}>
      <div style={styles.topRow}>
        <div style={styles.brandGroup}>
          <div style={styles.logoBadge}>Q8</div>
          <div style={styles.brandText}>
            <div style={styles.brandTitle}>QNX Pulse Studio</div>
            <div style={styles.brandSub}>QNX NEUTRINO 8.0 · /dev/qnxpulse</div>
          </div>
        </div>
        <div style={styles.statusPill}>
          devctl ABI v1 · ClockCycles · Zero-VM Replay
        </div>
      </div>

      <div style={styles.hero}>
        <div style={styles.headline}>
          Active /dev/qnxpulse Kernel Agent, SLA Gate &amp; MCP Workbench
        </div>
        <div style={styles.subtitle}>
          Closed-loop QNX 8.0 microkernel determinism workbench with Perfetto
          timelines, SARIF 2.1.0 buildfile gates, and browser Offline Replay.
        </div>
      </div>

      <div style={styles.metricsRow}>
        <div style={styles.metricCard}>
          <div style={styles.metricValueCyan}>15.81x</div>
          <div style={styles.metricLabel}>Priority Inversion Lab</div>
        </div>
        <div style={styles.metricCard}>
          <div style={styles.metricValueEmerald}>0/602 vs 354/602</div>
          <div style={styles.metricLabel}>E3 Starvation Proof</div>
        </div>
        <div style={styles.metricCard}>
          <div style={styles.metricValueAmber}>9-Tool MCP</div>
          <div style={styles.metricLabel}>Stdio AI Agent Bridge</div>
        </div>
        <div style={styles.metricCard}>
          <div style={styles.metricValueCyan}>SARIF 2.1.0</div>
          <div style={styles.metricLabel}>CI &amp; Buildfile Gate</div>
        </div>
      </div>

      <div style={styles.footer}>
        <div>https://qnxpulse.vercel.app</div>
        <div>Adam Babinicz · Open-Source QNX 8.0 Cockpit</div>
      </div>
    </div>,
    {
      ...size,
    },
  );
}
