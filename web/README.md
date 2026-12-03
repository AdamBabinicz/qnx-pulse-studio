# QNX Pulse Studio — Next.js 16 Host Cockpit (`web/`)

Browser-based real-time observability cockpit, **Offline Trace Replay**, **A/B Trace Comparison**, **Evidence-Constrained Pulse Copilot**, **Perfetto JSON Exporter**, and **QNX 8.0 `.build` Static Analyzer + Auto-Fixer (`SARIF 2.1.0`)** for **QNX Neutrino RTOS 8.0**.

- **Live Zero-VM Cockpit (Vercel Offline Replay):** **[https://qnxpulse.vercel.app](https://qnxpulse.vercel.app)**
- **Demo Video (YouTube — Jury Walkthrough):** **[https://www.youtube.com/watch?v=VXCGtJHbqvw](https://www.youtube.com/watch?v=VXCGtJHbqvw)**
- **Official Devpost Submission:** **[devpost.com/software/qnx-pulse-studio-m49d2c](https://devpost.com/software/qnx-pulse-studio-m49d2c)**
- **Main Repository & Architecture:** **[../README.md](../README.md)**
- **Step-by-Step Codelab:** **[../CODELAB.md](../CODELAB.md)**

## Getting Started

Run the development server from `web/`:

```bash
npm install
npm run dev
```

Open **[http://localhost:3000](http://localhost:3000)** in your browser:

- **Localhost (`localhost` / `127.0.0.1`):** Automatically polls a live QNX 8.0 target agent at `http://127.0.0.1:8080` via the `/api/qnx` proxy (`?mode=replay` forces Offline Replay).
- **Cloud / Vercel (`https://qnxpulse.vercel.app`):** Automatically starts in **Zero-VM Offline Replay** with authentic QNX 8.0 captures (`Baseline`, `E3 Starvation + PI Lab`, `IPC 15ms Fault Stall`), a 4-step **Incident Loop**, and custom JSON upload.

## Verification & Production Build

```bash
npm test
npm run lint
npx tsc --noEmit
npm run build
```

- `npm test` executes `tests/studio.test.mjs` (14 automated host tests, including 100% `en.json` / `pl.json` i18n key parity).

## Environment & Deployment (`Vercel Root Directory = web`)

Optional server-side environment variables used by `src/app/api/qnx/route.ts`:

- `PULSE_API_TOKEN` — Optional shared secret sent as `X-Pulse-Token` when proxying requests to a protected `qnx-pulse-agent` target.
- `QNX_ALLOWED_TARGETS` — Optional comma-separated allowlist of remote hostnames/ports for `/api/qnx` (defaults to loopback and private RFC1918 LAN IPv4 addresses).
