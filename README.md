# QNX Pulse Studio

**Closed-Loop Real-Time Determinism Workbench, Host Telemetry Cockpit, AI/MCP Bridge & `.build` Auto-Migrator for QNX Neutrino RTOS 8.0**

Built for **QNX Global Hackathon 2026** (_Developer Tooling & Host Tools_ + _Best Use of QNX-specific Technologies_ + _Best Codelab / Tutorial_).

QNX Pulse Studio pairs a lightweight native C target agent (`qnx-pulse-agent`) and `devctl()` CLI (`qnxpulse-ctl`) running inside **QNX 8.0** with a **Next.js 16** host cockpit, a zero-dependency **CI SLA Gate CLI**, and a **Model Context Protocol (MCP)** stdio server. Developers—and AI coding assistants—can measure exact microkernel IPC latencies, trigger controlled contention & kernel Priority Inversion A/B labs, audit `/proc` CPU% per process, stream `slog2` events, export **Perfetto** timelines, auto-fix legacy QNX 7 `.build` scripts with **SARIF 2.1.0** reporting, and replay authentic QNX 8.0 trace captures completely offline.

---

## Why QNX 8.0?

1. **Preemptive Fixed-Priority Microkernel Determinism**: Demonstrates how `SCHED_FIFO` (prio 20) keeps `0 / 602` deadline misses even while unprivileged `SCHED_OTHER` (prio 9) starves (`354 / 602` misses, `3.54 s` stall) under `SCHED_RR` (prio 10) CPU contention.
2. **True Kernel Priority Inheritance (`PTHREAD_PRIO_INHERIT`)**: Runs a live 3-thread A/B kernel lab pinned to CPU 0 (`ThreadCtl(_NTO_TCTL_RUNMASK, 0x1)`), reducing High-priority blocking from **`150.46 ms` (`PRIO_NONE`)** down to **`9.51 ms` (`PRIO_INHERIT`)** — a measured **`15.81x` speedup**.
3. **Synchronous Message Passing & Asynchronous Pulses**: Measures `MsgSend`/`MsgReceive`/`MsgReply` (`20 us` P50) alongside native `MsgSendPulse`/`MsgReceivePulse` (`64 us` avg across 7,000+ pulses) using hardware `ClockCycles()`.
4. **Custom QNX Resource Manager (`/dev/qnxpulse`) + `qnxpulse-ctl`**: Reentrant per-open `pulse_dev_ocb_t` context supporting shell read/write (`cat /dev/qnxpulse`, `echo stress > /dev/qnxpulse`) and a native C client (`qnxpulse-ctl`) consuming structured binary `devctl()` ABI v1 (`qnx-agent/src/pulse_devctl.h`).
5. **Direct `/proc` & `slog2` Introspection**: Reads nanosecond `utime + stime` CPU accounting via `/proc/<pid>/as` (`DCMD_PROC_INFO`) normalized across active cores and mirrors `slog2_register()` diagnostics in real time.

---

## Architecture

```text
+-------------------------------------------------------------------------+
| Host Toolchain (Next.js 16 Cockpit · SLA Gate CLI · MCP AI Server)      |
|  - Live Cockpit (:3000) & Cloud Offline Replay (auto-selected on Vercel)|
|  - Exact IPC P50/P99/EWMA, Scheduler Misses, PI A/B Lab, /proc CPU%     |
|  - Perfetto Trace JSON (ui.perfetto.dev) + SARIF 2.1.0 .build Analyzer  |
|  - Zero-Dependency CLI (scripts/qnx-sla-gate.mjs) & MCP stdio Server    |
+------------------------------------+------------------------------------+
                                     | HTTP JSON (:8080) + optional X-Pulse-Token
                                     v
+-------------------------------------------------------------------------+
| QNX Neutrino RTOS 8.0 Target (QEMU x86_64 or Hardware Target)           |
|  qnx-pulse-agent + qnxpulse-ctl (C / qcc / 4-worker bounded HTTP pool)  |
|   |- Native IPC & Pulses : MsgSend/MsgReply + MsgSendPulse (ClockCycles)|
|   |- RT Scheduler Probe  : SCHED_FIFO (20) vs SCHED_OTHER (9) misses    |
|   |- Kernel PI Lab       : PTHREAD_PRIO_NONE vs INHERIT + RUNMASK CPU 0 |
|   |- Resource Manager    : /dev/qnxpulse (reentrant OCB + devctl ABI v1)|
|   |- /proc & slog2       : DCMD_PROC_INFO CPU% deltas & slog2f()        |
|   '- Hardening           : PULSE_API_TOKEN & PULSE_BIND_ADDR support    |
+-------------------------------------------------------------------------+
```

---

## Key Features

- **Live Telemetry & Zero-VM Offline Replay**: Connects automatically to `http://127.0.0.1:8080` on `localhost`, while cloud/Vercel deployments auto-open in **Offline Replay** (bundling real QNX 8.0 captures in `samples/`, plus `?mode=live|replay&preset=baseline|stress|fault`) with custom JSON upload and an interactive **A/B Diff Table**.
- **Perfetto / Chrome Trace JSON Export (`ui.perfetto.dev`)**: Convert any live or replayed telemetry capture into multi-track Perfetto timelines (`MsgSend/MsgReply` bursts, `MsgSendPulse`, `SCHED_FIFO` vs `SCHED_OTHER` jitter/misses, Priority Inversion A/B bars, `/dev/qnxpulse` `devctl_calls`, and `slog2` markers) via UI or MCP (`qnx_export_perfetto`).
- **Exact Distribution & Determinism Metrics**: 225-bucket logarithmic histogram (`pulse_stats.c`) computing lock-free-compatible **P50**, **P99**, and **EWMA ($\alpha=0.2$)** without floating-point stalls in the hot path, paired with 10 ms periodic wakeup lateness & deadline miss counters.
- **Native QNX `devctl()` ABI v1 & `qnxpulse-ctl`**: Inspect binary snapshots (`288 B` `pulse_snapshot_t`), limits, stress/fault controls, and JSON output directly inside the QNX shell via `qnxpulse-ctl --snapshot`.
- **Priority Inversion Lab (`PTHREAD_PRIO_NONE` vs `INHERIT`)**: Interactive kernel experiment inside the dashboard (and via `POST /api/prio-inv` or MCP) proving mutex protocol protection on live QNX hardware/QEMU.
- **Closed-Loop SLA Gate & Pulse Copilot**: Automated 4-check determinism gate (`PASS`/`FAIL`) paired with actionable diagnostics (`Clear Fault Now`, `Reset Baseline Stats`, `Re-run PI A/B Lab`).
- **`.build` Static Analyzer + QNX 8.0 Auto-Fixer + SARIF 2.1.0**: Detects legacy QNX 7 `io-pkt`/`devnp-*` networking, `/system/xbin` paths, `[perms=0777]` hazards, and missing `slogger2`/brace mismatches—fixes them in one click with a line-by-line **Diff Preview**, `.build` download, and spec-compliant **SARIF 2.1.0** report export.
- **Zero-Dependency CI Gate & MCP Server**: Run `node scripts/qnx-sla-gate.mjs` in CI pipelines (exit `0` on PASS, `1` on FAIL) or connect VS Code / Claude Code / Gemini CLI via `mcp/qnx-pulse-mcp.mjs`.
- **Bilingual (`EN | PL`) & Responsive UI**: 100% key parity enforced in tests, Light & Dark modes, zero inline styles (Tailwind CSS v4).

---

## Repository Structure

```text
qnx-pulse-studio/
├── qnx-agent/
│   ├── Makefile                    # qcc cross-compilation build (x86_64 / aarch64le)
│   └── src/
│       ├── pulse_agent.h           # Telemetry structs & synchronization contracts
│       ├── pulse_devctl.h          # Binary devctl ABI v1 for /dev/qnxpulse
│       ├── qnxpulse_ctl.c          # Native QNX 8.0 devctl() CLI client (qnxpulse-ctl)
│       ├── pulse_stats.c/.h        # 225-bucket log histogram, EWMA & lateness stats
│       ├── main.c                  # Agent bootstrap & lifecycle
│       ├── ipc_bench.c             # IPC MsgSend, native Pulses, Sched probe & PI Lab
│       ├── resmgr.c                # Reentrant /dev/qnxpulse Resource Manager
│       ├── proc_and_slog.c         # DCMD_PROC_INFO CPU% & slog2 integration
│       └── http_server.c           # Bounded 4-worker HTTP server (:8080) + auth
├── qnx-vm/                         # mkqnximage VM configuration for QNX 8.0 QEMU
├── samples/                        # Authentic QNX 8.0 JSON captures (Baseline, E3, Fault)
├── scripts/
│   ├── build-qnx-agent.ps1         # Cross-compile agent + CLI & rebuild QNX 8.0 VM image
│   ├── start-qnx-vm.ps1            # Windows 11 QEMU launcher (kernel + IDE + vtnet0)
│   ├── qnx-sla-gate.mjs            # Zero-dependency RT SLA Gate CLI (live or --file)
│   └── demo.ps1                    # Automated Windows 11 end-to-end showcase script
├── mcp/
│   ├── qnx-pulse-mcp.mjs           # Zero-dependency JSON-RPC 2.0 MCP stdio server
│   └── README.md                   # VS Code, Claude Code & Gemini CLI setup guide
├── tests/c/
│   └── test_pulse_stats.c          # C unit tests for histogram, EWMA & lateness
├── docs/
│   ├── EVIDENCE.md                 # Reproducible QEMU QNX 8.0 benchmark report
│   └── PORTABILITY.md              # Cross-host path & architecture portability notes
├── web/                            # Next.js 16 Host Cockpit (Vercel Root Dir = web)
│   ├── src/
│   │   ├── app/                    # Pages & /api/qnx proxy (supports X-Pulse-Token)
│   │   ├── components/             # Dashboard, Replay A/B Compare, SLA, Copilot, Diff
│   │   ├── data/                   # Bundled authentic QNX 8.0 traces for Replay
│   │   ├── i18n/                   # en.json & pl.json (100% key parity verified)
│   │   └── lib/                    # SLA evaluator, Perfetto/SARIF export, Auto-Fix
│   └── tests/studio.test.mjs       # 14 automated host tests
├── .github/workflows/ci.yml        # C unit tests + SLA/MCP checks + Next.js checks
├── CODELAB.md                      # Step-by-step Windows 11 + QNX 8.0 + QEMU tutorial
├── LICENSE                         # MIT License
└── README.md
```

---

## Prerequisites (Windows 11 Host)

- **QNX Software Development Platform (SDP) 8.0** (e.g., `%USERPROFILE%\qnx800\qnxsdp-env.bat`)
- **QEMU** (`qemu-system-x86_64` on `PATH` or installed via Scoop)
- **Node.js 20+** and **npm**

---

## Quick Start (Windows 11 + QEMU)

### 1. Build the Native QNX 8.0 Agent, `qnxpulse-ctl` & VM Image

```powershell
.\scripts\build-qnx-agent.ps1 -Clean -RebuildVm
```

Optional flags: `-Arch x86_64` (default) or `-Arch aarch64le`, `-SdpPath <path-to-qnxsdp-env.bat>`.

### 2. Boot QNX 8.0 in QEMU (Terminal 1)

```powershell
.\scripts\start-qnx-vm.ps1
```

Boots `qnx-vm\output\ifs.bin`, starts `qnx-pulse-agent`, embeds `qnxpulse-ctl`, and forwards port `8080` (`http://127.0.0.1:8080`) and SSH `2222`. Inside the QNX shell you can run `qnxpulse-ctl --snapshot`.

### 3. Start the Host Cockpit (Terminal 2)

```powershell
cd web
npm install
npm run dev
```

Open **`http://localhost:3000`** for live monitoring, or switch to **Offline Replay** in the top bar (no QEMU required) to inspect real captured QNX 8.0 traces and export Perfetto/SARIF artifacts.

### 4. Run the Automated End-to-End Demo or SLA Gate CLI

```powershell
.\scripts\demo.ps1
# or gate a CI build against target / offline trace:
node scripts\qnx-sla-gate.mjs --file samples\qnx8-baseline.json
```

---

## Verification & Observed Determinism Results

All checks run automatically in [`.github/workflows/ci.yml`](./.github/workflows/ci.yml):

- **C Unit Tests:** `gcc -std=gnu11 -Wall -Wextra -Werror tests/c/test_pulse_stats.c qnx-agent/src/pulse_stats.c -lm`
- **Web Tests & Build:** `npm test` (14 tests), `npm run lint`, `npx tsc --noEmit`, `npm run build`
- **SLA CLI & MCP Smoke Tests:** Baseline trace passes (`exit 0`), Fault trace fails (`exit 1`), MCP stdio tools respond cleanly (Copilot, Perfetto, SARIF 2.1.0).

### Measured Highlights on Live QNX 8.0 (QEMU `x86_64`)

| Benchmark                                             | Measured QNX 8.0 Result                                                                             | Reference                              |
| :---------------------------------------------------- | :-------------------------------------------------------------------------------------------------- | :------------------------------------- |
| **Baseline `MsgSend`/`MsgReply` Latency**             | **P50 `20 us`**, **P99 `120 us`**, **EWMA `19.8 us`**                                               | `samples/qnx8-baseline.json`           |
| **Native `MsgSendPulse` / `MsgReceivePulse`**         | **Avg `64.0 us`**, **P99 `176 us`** (7,008 samples)                                                 | [docs/EVIDENCE.md](./docs/EVIDENCE.md) |
| **E3 Starvation (`SCHED_RR` prio 10, 4s)**            | **`SCHED_FIFO` (20): `0 / 602` misses** vs **`SCHED_OTHER` (9): `354 / 602` misses (`3.54 s` max)** | [docs/EVIDENCE.md](./docs/EVIDENCE.md) |
| **Priority Inversion Lab (`PRIO_NONE` -> `INHERIT`)** | **`150.46 ms` -> `9.51 ms` (`15.81x` speedup)**                                                     | [docs/EVIDENCE.md](./docs/EVIDENCE.md) |
| **IPC Fault Stall Detection (`POST /api/fault`)**     | P99 spikes to **`17.75 ms`**, CLI SLA Gate returns `exit 1`                                         | `samples/qnx8-fault-stall.json`        |

Full dataset, hardware counters, and Non-Commercial SDP caveats are documented in **[docs/EVIDENCE.md](./docs/EVIDENCE.md)**.

---

## Security & Configuration

- `PULSE_API_TOKEN`: Optional shared secret on the QNX target agent (`X-Pulse-Token` header) mirrored by `PULSE_API_TOKEN` in `web/` (`process.env`).
- `PULSE_BIND_ADDR`: Optional bind IP for the QNX HTTP server (defaults to `0.0.0.0` for QEMU port forwarding).

---

## Guided Tutorial & AI Integration

- **Step-by-step Codelab:** Follow **[CODELAB.md](./CODELAB.md)** for a complete beginner-friendly walkthrough from QNX SDP installation to closing the SLA loop.
- **MCP AI Assistant Setup:** See **[mcp/README.md](./mcp/README.md)** to connect VS Code Copilot, Claude Code, or Gemini CLI.

---

## License

Released under the **MIT License**. See [LICENSE](./LICENSE) for details.
