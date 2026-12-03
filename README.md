# QNX Pulse Studio — Active `/dev/qnxpulse` Kernel Agent, SLA Gate & MCP Workbench

**Closed-Loop Real-Time Determinism Workbench, Active `/dev/qnxpulse` Kernel Agent, AI/MCP Bridge & `.build` Auto-Migrator for QNX Neutrino RTOS 8.0**

Built for **QNX Global Hackathon 2026** (_Developer Tooling & Host Tools_ · _Best Use of QNX-specific Technologies_ · _Best Codelab / Tutorial_).

- **Live Zero-VM Cockpit (Vercel Offline Replay):** **[https://qnxpulse.vercel.app](https://qnxpulse.vercel.app)**
- **Demo Video (YouTube — Jury Walkthrough):** **[https://www.youtube.com/watch?v=VXCGtJHbqvw](https://www.youtube.com/watch?v=VXCGtJHbqvw)**
- **Official Devpost Submission:** **[devpost.com/software/qnx-pulse-studio-m49d2c](https://devpost.com/software/qnx-pulse-studio-m49d2c)**
- **Guided Step-by-Step Codelab:** **[CODELAB.md](./CODELAB.md)**
- **Agent-Readable Index:** **[llms.txt](./llms.txt)**

QNX Pulse Studio pairs a ~3,400-LOC native C11 target agent (`qnx-pulse-agent`) and `devctl()` CLI (`qnxpulse-ctl`) running directly inside **QNX Neutrino 8.0** with a **Next.js 16** host cockpit, a zero-dependency **CI SLA Gate CLI**, and a **9-tool Model Context Protocol (MCP)** stdio server. Unlike passive offline log parsers or read-only terminal wrappers, Pulse Studio **actively executes live microkernel experiments**, enforces deterministic `PASS/FAIL` SLA gates, exports **Perfetto** and **SARIF 2.1.0** artifacts, auto-fixes legacy QNX 7 `.build` files, and lets judges explore authentic QNX 8.0 kernel captures in the browser with zero local setup.

---

## Visual Showcase (Demo Video, QNX 8.0 QEMU, Cockpit, Perfetto & SARIF 2.1.0)

[![Watch the QNX Pulse Studio Jury Walkthrough on YouTube](https://i.ytimg.com/vi/VXCGtJHbqvw/maxresdefault.jpg)](https://www.youtube.com/watch?v=VXCGtJHbqvw)

_Click above to watch the full walkthrough on YouTube: **[youtube.com/watch?v=VXCGtJHbqvw](https://www.youtube.com/watch?v=VXCGtJHbqvw)**._

|                            Live QNX 8.0 Target (`/dev/qnxpulse` + `devctl()` ABI v1)                             |                                                     Next.js Cockpit (Offline Replay, E3, PI Lab `13.99x` & Copilot)                                                      |
| :--------------------------------------------------------------------------------------------------------------: | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------: |
| ![QNX 8.0 QEMU shell showing /dev/qnxpulse and qnxpulse-ctl --snapshot](./docs/screenshots/01-qemu-qnx8-cli.png) | ![QNX Pulse Studio cockpit showing Offline Replay, A/B compare, E3 starvation, Priority Inversion Lab 13.99x, and Copilot](./docs/screenshots/02-vercel-replay-tour.png) |

|                                            Perfetto Multi-Track Timeline (`ui.perfetto.dev`)                                             |                                     QNX 8.0 `.build` Auto-Fix Diff                                      |                                                   GitHub Code Scanning (`SARIF 2.1.0`)                                                   |
| :--------------------------------------------------------------------------------------------------------------------------------------: | :-----------------------------------------------------------------------------------------------------: | :--------------------------------------------------------------------------------------------------------------------------------------: |
| ![Perfetto multi-track timeline showing QNX IPC bursts, scheduler jitter, PI Lab and slog2](./docs/screenshots/04-perfetto-timeline.png) | ![QNX 8.0 .build Static Analyzer & Auto-Fix diff preview](./docs/screenshots/05-build-autofix-diff.png) | ![GitHub Security Code Scanning tab showing SARIF 2.1.0 findings from QNX Pulse Studio](./docs/screenshots/06-github-sarif-security.png) |

---

## Who Needs This & Real-World Impact

Real-time bugs rarely fail cleanly in unit tests—they surface under CPU contention in integration or field trials, where engineering teams waste weeks chasing non-deterministic stalls.

- **Automotive Software-Defined Vehicles (ISO 26262 / Adaptive AUTOSAR):** Run `qnx-sla-gate.mjs` and `.build` SARIF 2.1.0 checks in CI/CD before ECU integration to prove IPC tail latency (`P99`), `SCHED_FIFO` determinism, and zero priority-inversion regressions on every pull request.
- **Medical Devices (IEC 62304):** Produce repeatable, auditable evidence bundles (`JSON captures` + `Perfetto timelines` + `SARIF 2.1.0` reports) proving that life-critical control loops sustain **0 missed deadlines** under 100% background CPU load.
- **Robotics & Industrial Motion Control:** Isolate deterministic actuator loops (`SCHED_FIFO >= 20`, `ThreadCtl(_NTO_TCTL_RUNMASK)`) from telemetry, vision, or logging workers without guesswork.

### From Real-Time Failure to Verified Fix in 10 Minutes

1. **The Ticket:** A robotics/ADAS team reports sporadic frame drops and sluggish command response whenever background `slog2`/network logging spikes.
2. **Measure (Minutes 0–3):** Launching QNX Pulse Studio (`qnxpulse-ctl` / Web Cockpit) and triggering **E3 CPU Contention** + the **Kernel Priority Inversion Lab** reproduces the failure immediately: unprivileged `SCHED_OTHER (9)` suffers **`354 / 602` deadline misses (`3.54 s` stall)** while a cross-priority mutex blocks a high-priority thread for **`150.46 ms`**.
3. **Judge & Fix (Minutes 3–7):** The **Determinism SLA Gate** trips `FAIL`, and **Pulse Copilot** pinpoints the exact C fix (`pthread_mutexattr_setprotocol(&attr, PTHREAD_PRIO_INHERIT)` + `SCHED_FIFO >= 20`), while the **`.build` Auto-Fixer** upgrades legacy QNX 7 `io-pkt` / `777` hazards and exports **SARIF 2.1.0** to GitHub Code Scanning.
4. **Verify (Minutes 7–10):** Re-running the lab on QNX 8.0 proves **`9.51 ms`** blocking (**`15.81x` speedup**; `13.99x` in full E3 stress capture), **`0 / 602` `SCHED_FIFO` misses**, and **`SLA PASS (4/4)`**.

---

## Why QNX 8.0? (Microkernel vs. General-Purpose OS)

General-purpose operating systems struggle to guarantee sub-millisecond preemption boundaries and deterministic cross-priority mutex inheritance under heavy background contention. **QNX Neutrino RTOS 8.0** provides first-class microkernel primitives—and QNX Pulse Studio makes each one directly observable and testable:

1. **Preemptive Fixed-Priority Microkernel Determinism**: Demonstrates how `SCHED_FIFO` (prio 20) keeps `0 / 602` deadline misses even while unprivileged `SCHED_OTHER` (prio 9) starves (`354 / 602` misses, `3.54 s` stall) under `SCHED_RR` (prio 10) CPU contention.
2. **True Kernel Priority Inheritance (`PTHREAD_PRIO_INHERIT`)**: Runs a live 3-thread A/B kernel lab pinned to CPU 0 (`ThreadCtl(_NTO_TCTL_RUNMASK, 0x1)`), reducing High-priority blocking from **`150.46 ms` (`PRIO_NONE`)** down to **`9.51 ms` (`PRIO_INHERIT`)** — a measured **`15.81x` speedup**.
3. **Synchronous Message Passing & Asynchronous Pulses**: Measures `MsgSend`/`MsgReceive`/`MsgReply` (`20 us` P50) alongside native `MsgSendPulse`/`MsgReceivePulse` (`64.0 us` avg across 7,008 pulses) using hardware `ClockCycles()`.
4. **Custom QNX Resource Manager (`/dev/qnxpulse`) + `qnxpulse-ctl`**: Reentrant per-open `pulse_dev_ocb_t` context supporting shell read/write (`cat /dev/qnxpulse`, `echo stress > /dev/qnxpulse`) and a native C client (`qnxpulse-ctl`) consuming structured binary `devctl()` ABI v1 (`qnx-agent/src/pulse_devctl.h`).
5. **Direct `/proc` & `slog2` Introspection**: Reads nanosecond `utime + stime` CPU accounting via `/proc/<pid>/as` (`DCMD_PROC_INFO`) normalized across active cores and mirrors `slog2_register()` diagnostics in real time.

---

## Evidence Map for Hackathon Reviewers

Every QNX-specific capability claimed above is verifiable directly in source files:

| QNX 8.0 Technology                        | Repository File / Evidence                                        | Verification Proof                                                                           |
| :---------------------------------------- | :---------------------------------------------------------------- | :------------------------------------------------------------------------------------------- |
| **Resource Manager (`/dev/qnxpulse`)**    | `qnx-agent/src/resmgr.c`                                          | Reentrant `pulse_dev_ocb_t`, mutex-guarded snapshots, `io_read`, `io_devctl`                 |
| **Binary `devctl()` ABI v1 & Native CLI** | `qnx-agent/src/pulse_devctl.h`, `qnx-agent/src/qnxpulse_ctl.c`    | `288 B` `pulse_snapshot_t`, 5 `DCMD_PULSE_*` commands (`--snapshot`, `--stress`, `--json`)   |
| **IPC, Pulses, E3 Stress & PI Lab**       | `qnx-agent/src/ipc_bench.c`                                       | `MsgSend`/`MsgReply`, `MsgSendPulse`, `ClockCycles()`, `RUNMASK 0x1`, `PTHREAD_PRIO_INHERIT` |
| **Pure C11 Histogram & RT Lateness**      | `qnx-agent/src/pulse_stats.c`, `tests/c/test_pulse_stats.c`       | 225-bucket log histogram (P50/P99), EWMA (`0.2`), CI unit tests (`-Werror`)                  |
| **`/proc` Accounting & `slog2` Stream**   | `qnx-agent/src/proc_and_slog.c`                                   | `/proc/<pid>/as` + `DCMD_PROC_INFO` (`utime + stime`), `slog2f()` integration                |
| **QNX 8.0 Target Image (`mkqnximage`)**   | `qnx-vm/local/snippets/system_files.custom`, `qnx-agent/Makefile` | `qcc` cross-compile (`0` warnings) for `x86_64` & `aarch64le`, `procnto-smp-instr`           |
| **Authentic QNX 8.0 Captures**            | `samples/qnx8-*.json`, `docs/EVIDENCE.md`                         | Baseline, E3 Starvation + PI Lab, and 15 ms Fault Stall JSON captures                        |

---

## Architecture

```text
+-------------------------------------------------------------------------+
| Host Toolchain (Next.js 16 Cockpit · SLA Gate CLI · MCP AI Server)      |
|  - Live Cockpit (:3000) & Cloud Offline Replay (auto-selected on Vercel)|
|  - Exact IPC P50/P99/EWMA, Scheduler Misses, PI A/B Lab, /proc CPU%     |
|  - Perfetto Trace JSON (ui.perfetto.dev) + SARIF 2.1.0 .build Analyzer  |
|  - Zero-Dependency CLI (scripts/qnx-sla-gate.mjs) & 9-Tool MCP Server   |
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

- **Live Telemetry & Zero-VM Offline Replay**: Connects automatically to `http://127.0.0.1:8080` on `localhost`, while cloud/Vercel deployments auto-open in **Offline Replay** (`https://qnxpulse.vercel.app`) with an onboarding banner, a **4-step Incident Loop** (`Fault Stall -> E3 + PI Lab -> Verify SLA PASS -> .build Auto-Fix & SARIF`), custom JSON upload, and an interactive **A/B Diff Table**. Supports `?mode=live|replay&preset=baseline|stress|fault`.
- **Perfetto / Chrome Trace JSON Export (`ui.perfetto.dev`)**: Convert any live or replayed telemetry capture into multi-track Perfetto timelines (`MsgSend/MsgReply` bursts, `MsgSendPulse`, `SCHED_FIFO` vs `SCHED_OTHER` jitter/misses, Priority Inversion A/B bars, `/dev/qnxpulse` `devctl_calls`, and `slog2` markers) via UI or MCP (`qnx_export_perfetto`).
- **Exact Distribution & Determinism Metrics**: 225-bucket logarithmic histogram (`pulse_stats.c`) computing **P50**, **P99**, and **EWMA ($\alpha=0.2$)** without floating-point stalls in the hot path, paired with 10 ms periodic wakeup lateness & deadline miss counters.
- **Native QNX `devctl()` ABI v1 & `qnxpulse-ctl`**: Inspect binary snapshots (`288 B` `pulse_snapshot_t`), limits, stress/fault controls, and JSON output directly inside the QNX shell via `qnxpulse-ctl --snapshot`.
- **Priority Inversion Lab (`PTHREAD_PRIO_NONE` vs `INHERIT`)**: Interactive kernel experiment inside the dashboard (and via `POST /api/prio-inv` or MCP) proving mutex protocol protection on live QNX hardware/QEMU.
- **Closed-Loop SLA Gate & Evidence-Constrained Pulse Copilot**: Automated 4-check determinism gate (`PASS`/`FAIL`) paired with evidence-backed diagnostics (`E1-E3`, QNX API, C source path, patch snippet), live actions (`Clear Fault Now`, `Reset Baseline Stats`, `Re-run PI A/B Lab`), Offline Replay `Verify Fix -> SLA PASS`, and a **Native QNX 8.0 Proof Strip**.
- **`.build` Static Analyzer + QNX 8.0 Auto-Fixer + SARIF 2.1.0**: Detects legacy QNX 7 `io-pkt`/`devnp-*` networking, `/system/xbin` paths, `[perms=0777]` hazards, and missing `slogger2`/brace mismatches—fixes them in one click with a line-by-line **Diff Preview**, `.build` download, and spec-compliant **SARIF 2.1.0** report export for GitHub Code Scanning.
- **Bilingual (`EN | PL`) & Responsive UI**: 100% key parity enforced in tests, Light & Dark modes, zero inline styles (Tailwind CSS v4).

---

## AI-Ready by Design (`MCP` + `llms.txt` + `SARIF 2.1.0`)

QNX Pulse Studio treats AI coding assistants and CI pipelines as first-class operators alongside human engineers:

- **`llms.txt` in Repository Root:** Machine-readable architectural index and verified kernel benchmarks for AI agents and crawlers.
- **Zero-Dependency MCP Server (`mcp/qnx-pulse-mcp.mjs`, 9 Tools):** Unlike read-only bridges, AI assistants (VS Code Copilot, Claude Code, Gemini CLI) can inspect live telemetry, run deterministic SLA Gate checks, actively trigger CPU stress (`1..15`), export **Perfetto** traces (`qnx_export_perfetto`), and validate/auto-fix `.build` files into **SARIF 2.1.0**.
- **Deterministic CI Gate (`scripts/qnx-sla-gate.mjs`):** Exits `0` (PASS), `1` (SLA FAIL), or `2` (ERROR) for automated PR blocking.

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
│   ├── qnx-pulse-mcp.mjs           # Zero-dependency JSON-RPC 2.0 MCP stdio server (9 tools)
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
├── llms.txt                        # Machine-readable project summary for AI agents
├── LICENSE                         # MIT License
└── README.md
```

---

## Build & Run Instructions (3 Profiles)

**Target Platform & Toolchain:** QNX Software Development Platform (**QNX SDP 8.0**), `qcc` cross-compiler (`x86_64` or `aarch64le`), `mkqnximage`, QEMU `qemu-system-x86_64` (or physical hardware), and **Node.js 20+**.

### Profile 1: Zero-VM Instant Evaluation (60 Seconds, No QNX SDP Required)

Open **[https://qnxpulse.vercel.app](https://qnxpulse.vercel.app)** in your browser (or run locally in `web/`):

```powershell
cd web
npm install
npm run dev
```

Click **`Run Incident Loop (4 steps)`** in the Offline Replay banner to inspect real QNX 8.0 captures, or test the CLI SLA Gate offline:

```powershell
node scripts/qnx-sla-gate.mjs --file samples/qnx8-baseline.json
node scripts/qnx-sla-gate.mjs --file samples/qnx8-fault-stall.json
```

### Profile 2: Windows 11 Host + QNX 8.0 QEMU (`x86_64`)

1. **Cross-compile `qnx-pulse-agent` + `qnxpulse-ctl` and rebuild QNX 8.0 IFS image:**

```powershell
.\scripts\build-qnx-agent.ps1 -Clean -RebuildVm
```

Optional flags: `-Arch x86_64` (default) or `-Arch aarch64le`, `-SdpPath <path-to-qnxsdp-env.bat>`.

2. **Boot QNX 8.0 in QEMU (Terminal 1):**

```powershell
.\scripts\start-qnx-vm.ps1
```

Boots `qnx-vm\output\ifs.bin`, starts `qnx-pulse-agent`, embeds `qnxpulse-ctl`, and forwards HTTP `127.0.0.1:8080` and SSH `2222`. Inside the QNX shell run `qnxpulse-ctl --snapshot`.

3. **Launch Cockpit or Full Automated Showcase (Terminal 2):**

```powershell
.\scripts\demo.ps1
```

### Profile 3: Linux / macOS Host + QNX SDP 8.0 (`qcc` + Target Hardware / QEMU)

Source `qnxsdp-env.sh`, cross-compile with GNU Make (`ARCH=x86_64` or `ARCH=aarch64le`), deploy `qnx-pulse-agent` & `qnxpulse-ctl` to your target, and run the host cockpit/CLI against the target IP. Full instructions are in **[docs/PORTABILITY.md](./docs/PORTABILITY.md)**.

```bash
source ~/qnx800/qnxsdp-env.sh
make -C qnx-agent ARCH=aarch64le clean all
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

Full dataset, hardware counters, **QEMU TCG vs. bare-metal WCET methodology notes**, and Non-Commercial SDP caveats are documented in **[docs/EVIDENCE.md](./docs/EVIDENCE.md)**.

---

## Security & Configuration

- `PULSE_API_TOKEN`: Optional shared secret on the QNX target agent (`X-Pulse-Token` header) mirrored by `PULSE_API_TOKEN` in `web/` (`process.env`).
- `PULSE_BIND_ADDR`: Optional bind IP for the QNX HTTP server (defaults to `0.0.0.0` for QEMU port forwarding).
- `QNX_ALLOWED_TARGETS`: Optional comma-separated allowlist of remote hostnames/ports for the Next.js `/api/qnx` proxy (restricted by default to loopback and private RFC1918 LAN IPv4 addresses).

---

## Guided Tutorial & AI Integration

- **Step-by-step Codelab:** Follow **[CODELAB.md](./CODELAB.md)** for a complete beginner-friendly walkthrough from QNX SDP installation to closing the SLA loop.
- **MCP AI Assistant Setup:** See **[mcp/README.md](./mcp/README.md)** to connect VS Code Copilot, Claude Code, or Gemini CLI.

---

## License

Released under the **MIT License**. See [LICENSE](./LICENSE) for details.
