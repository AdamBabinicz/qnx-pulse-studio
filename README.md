# QNX Pulse Studio

**Host Telemetry Cockpit, Real-Time Determinism Workbench & `.build` Static Validator for QNX Neutrino RTOS 8.0**

Built for **QNX Global Hackathon 2026** (_Developer Tooling & Host Tools_ + _Best Use of QNX-specific Technologies_ + _Best Codelab / Tutorial_).

QNX Pulse Studio pairs a lightweight native C target agent (`qnx-pulse-agent`) running inside **QNX 8.0** with a modern **Next.js 16** host cockpit. Developers can observe live microkernel IPC round-trip latency, prove real-time scheduler determinism (`SCHED_FIFO` vs `SCHED_OTHER`) under CPU contention, interact with a custom QNX Resource Manager (`/dev/qnxpulse`), inspect live `/proc` process priorities, stream native `slog2` logs, and statically audit QNX `.build` IFS files.

---

## Architecture

```text
+-------------------------------------------------------------------+
| Windows 11 Host (Next.js 16 Cockpit - http://localhost:3000)      |
|  - Live Telemetry Dashboard (IPC, Jitter, RAM, ResMgr, slog2)     |
|  - Process Inspector & .build Static Validator                    |
|  - Server Proxy (/api/qnx -> target HTTP endpoint)                |
+---------------------------------+---------------------------------+
                                  | HTTP JSON (port 8080 forwarded)
                                  v
+-------------------------------------------------------------------+
| QNX Neutrino RTOS 8.0 Target (QEMU x86_64 or Hardware Target)     |
|  qnx-pulse-agent (C / qcc / -lslog2 -lsocket)                     |
|   |- Native IPC Bench   : ChannelCreate / MsgSend / MsgReceive    |
|   |- Hardware Timing    : ClockCycles() & SYSPAGE cycles_per_sec  |
|   |- RT Determinism     : SCHED_FIFO (prio 20) vs SCHED_OTHER (9) |
|   |- Resource Manager   : /dev/qnxpulse (read / write control)    |
|   |- System Inspection  : /proc/<pid>/as (DCMD_PROC_INFO)         |
|   '- Native Logging     : slog2_register ("qnx_pulse_agent")      |
+-------------------------------------------------------------------+
```

---

## QNX-Specific Technologies Used

1. **Native QNX Message Passing (`ipc_bench.c`)**:
   - Benchmarks synchronous kernel-mediated IPC round-trips using `ChannelCreate()`, `ConnectAttach()`, `MsgSend()`, `MsgReceive()`, and `MsgReply()`.
   - Measures cycle-accurate latency with `ClockCycles()` normalized against `SYSPAGE_ENTRY(qtime)->cycles_per_sec`.
2. **Real-Time Scheduler Determinism (`ipc_bench.c`)**:
   - Compares periodic `10 ms` wakeup overshoot between a high-priority real-time probe (`SCHED_FIFO`, priority `20`) and a non-RT probe (`SCHED_OTHER`, priority `9`) under controlled multi-threaded CPU contention (`SCHED_RR` stress workers at priority `9`).
3. **Custom QNX Resource Manager (`resmgr.c`)**:
   - Attaches `/dev/qnxpulse` using `iofunc_attr_init()` and `resmgr_attach()`.
   - Exposes live telemetry reads (`cat /dev/qnxpulse`) and target control writes (`echo stress > /dev/qnxpulse`) directly from the QNX shell.
4. **Live `/proc` & System Introspection (`proc_and_slog.c`)**:
   - Queries active processes, thread counts, scheduling policies (`FIFO` / `RR`), and priorities via `/proc/<pid>/as` (`DCMD_PROC_INFO`), alongside target RAM, `uname()`, and uptime.
5. **Native `slog2` Event Streaming (`proc_and_slog.c`)**:
   - Registers the `qnx_pulse_agent` buffer via `slog2_register()` and mirrors structured runtime events (startup, stress triggers, IPC faults) to the host cockpit.

---

## Key Features

- **Live Telemetry Cockpit**: Real-time KPIs, `ClockCycles()` IPC latency history chart (Min, Avg, P99, Max), scheduler determinism comparison bars, target metadata, and `slog2` event stream.
- **Interactive Stress & Fault Injection**: Trigger a 10-second CPU contention storm or inject synthetic IPC stalls directly from the UI (or via `/dev/qnxpulse`) and export complete JSON telemetry traces.
- **Live Process Inspector**: Inspect running QNX 8.0 processes (`procnto`, `slogger2`, `devb-eide`, `io-sock`, `sshd`, `qnx-pulse-agent`, etc.) with live thread counts, policies, and priorities.
- **`.build` Static Validator**: Built-in analyzer for QNX IFS `.build` scripts that flags legacy QNX 7 patterns (`io-pkt`, deprecated drivers), security gaps, and missing QNX 8.0 best practices (`io-sock`, `slogger2`, proper startup flags).
- **Bilingual & Responsive UI**: Instant `EN | PL` language toggle, Light/Dark theme support, and responsive mobile/desktop layout with zero inline styles (Tailwind CSS v4).

---

## Repository Structure

```text
qnx-pulse-studio/
├── qnx-agent/                  # Native C target agent for QNX 8.0
│   ├── Makefile                # qcc cross-compilation build (x86_64 / aarch64le)
│   └── src/
│       ├── pulse_agent.h       # Shared telemetry structs & constants
│       ├── main.c              # Agent bootstrap & lifecycle
│       ├── ipc_bench.c         # MsgSend/ClockCycles IPC & SCHED_FIFO jitter probe
│       ├── resmgr.c            # /dev/qnxpulse QNX Resource Manager
│       ├── proc_and_slog.c     # /proc DCMD_PROC_INFO & slog2 integration
│       └── http_server.c       # Target HTTP telemetry & control server (:8080)
├── qnx-vm/                     # mkqnximage VM configuration for QNX 8.0 QEMU
├── scripts/
│   ├── build-qnx-agent.ps1     # Windows PowerShell build & VM image rebuild script
│   └── start-qnx-vm.ps1        # Windows 11 QEMU launcher (kernel + IDE + vtnet0)
├── web/                        # Next.js 16 Host Cockpit
│   ├── src/
│   │   ├── app/                # Pages & /api/qnx target proxy route
│   │   ├── components/         # TopBar, Telemetry views, Process Inspector, Validator
│   │   ├── i18n/               # en.json & pl.json translation dictionaries
│   │   └── lib/                # Buildfile analyzer & target helpers
│   └── tests/studio.test.mjs   # Automated UI, validator & i18n parity tests
├── CODELAB.md                  # Step-by-step Windows 11 + QNX 8.0 + QEMU tutorial
├── LICENSE                     # MIT License
└── README.md
```

---

## Prerequisites (Windows 11 Host)

- **QNX Software Development Platform (SDP) 8.0** (e.g., `C:\Users\legion\qnx800\qnxsdp-env.bat`)
- **QEMU** (`qemu-system-x86_64` on `PATH` or installed via Scoop)
- **Node.js 20+** and **npm**

---

## Quick Start (Windows 11 + QEMU)

### 1. Build the Native QNX 8.0 Agent & VM Image

From the repository root in PowerShell:

```powershell
.\scripts\build-qnx-agent.ps1 -Clean -RebuildVm
```

Optional flags:

- `-Arch x86_64` (default) or `-Arch aarch64le`
- `-SdpPath <path-to-qnxsdp-env.bat>` if QNX SDP 8.0 is installed in a custom directory

### 2. Boot QNX 8.0 in QEMU (Terminal 1)

```powershell
.\scripts\start-qnx-vm.ps1
```

This launches QEMU with QNX 8.0 (`-kernel qnx-vm\output\ifs.bin`, `-cpu max`, IDE storage `devb-eide`, `virtio-net-pci` for `io-sock` `vtnet0`, and `rng-builtin`), automatically starting `qnx-pulse-agent` and forwarding target port `8080` to `http://127.0.0.1:8080` (and SSH `2222`).

### 3. Start the Host Cockpit (Terminal 2)

```powershell
cd web
npm install
npm run dev
```

Open **`http://localhost:3000`**, keep the target set to **QEMU Local** (`http://127.0.0.1:8080`), and verify the green **Connected** status badge.

---

## Verification & Observed Determinism Results

### Automated Host Checks

```powershell
cd web
node --test tests\studio.test.mjs
npm run lint
npm run build
```

### Live Target Determinism Benchmark (QNX 8.0 in QEMU TCG, Windows 11)

Measured via `/api/telemetry` during a 10-second CPU contention run (`8` `SCHED_RR` stress threads at priority `9`):

| Metric                                           | Idle Target                 | Under 10s CPU Stress            |
| :----------------------------------------------- | :-------------------------- | :------------------------------ |
| **Native `MsgSend`/`MsgReply` Avg Latency**      | ~17–45 µs (`ClockCycles()`) | ~17–27 µs (unimpacted)          |
| **`SCHED_FIFO` (Priority 20) Avg Wakeup Jitter** | ~6.7–7.5 ms (TCG host tick) | **~1.1–8.3 ms** (deterministic) |
| **`SCHED_OTHER` (Priority 9) Avg Wakeup Jitter** | ~7.4–8.1 ms                 | **~1,333–1,820 ms (1.3–1.8 s)** |

Even under heavy CPU saturation on a software-emulated TCG VM, QNX `SCHED_FIFO` priority `20` consistently preempts lower-priority workloads and maintains **>1,000x lower wakeup jitter** than `SCHED_OTHER`.

---

## Guided Tutorial

Want to build and run the entire stack from scratch? Follow **[CODELAB.md](./CODELAB.md)** for a step-by-step walkthrough covering QNX SDP 8.0 cross-compilation, Resource Manager testing (`/dev/qnxpulse`), QEMU networking on Windows 11, and connecting the Next.js telemetry cockpit.

---

## License

Released under the **MIT License**. See [LICENSE](./LICENSE) for details.
