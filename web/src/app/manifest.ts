import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "QNX Pulse Studio",
    short_name: "QNX Pulse",
    description:
      "QNX 8.0 SLA workbench (/dev/qnxpulse, ClockCycles): 15.81x Priority Inversion Lab, 0/602 vs 354/602 stress misses, Perfetto, SARIF 2.1.0 & 9-tool MCP.",
    start_url: "/",
    display: "standalone",
    background_color: "#020617",
    theme_color: "#06b6d4",
    icons: [
      {
        src: "/icon-192.png",
        sizes: "192x192",
        type: "image/png",
      },
      {
        src: "/icon-512.png",
        sizes: "512x512",
        type: "image/png",
      },
    ],
  };
}
