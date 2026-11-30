# Codelab: Building & Benchmarking a Closed-Loop QNX 8.0 Determinism Workbench

**Estimated time:** 25-35 minutes
**Target OS:** QNX Neutrino RTOS 8.0 (`x86_64`)
**Host OS:** Windows 11 with QNX SDP 8.0, QEMU, VS Code, and Node.js 20+ (or **Zero-VM Offline Replay** anywhere)

In this hands-on codelab, you will build, boot, instrument, and gate a complete **QNX 8.0** developer & AI-ready tooling stack:

1. Cross-compile a multi-module native C target agent (`qnx-pulse-agent`) and `devctl()` CLI (`qnxpulse-ctl`) with `qcc` (`0` warnings under `-Wall -Wextra -O2`).
2. Expose a reentrant **QNX Resource Manager** (`/dev/qnxpulse`) with shell R/W controls and a binary `devctl()` ABI v1 (`pulse_devctl.h`).
3. Measure exact IPC latency histograms (`P50`/`P99`/EWMA), asynchronous **QNX Pulses** (`MsgSendPulse`/`MsgReceivePulse`), `SCHED_FIFO` deadline misses, and **CPU%** per process (`DCMD_PROC_INFO`).
4. Run a live **Kernel Priority Inversion A/B Lab** (`PTHREAD_PRIO_NONE` vs `PTHREAD_PRIO_INHERIT` pinned to CPU 0) and prove **`~15x` blocking speedup**.
5. Close the **Measure -> Judge -> Fix** loop using the Next.js cockpit (**Pulse Copilot**, **Perfetto Trace JSON**, and **`.build` Auto-Fix Diff + SARIF 2.1.0**), the zero-dependency **SLA Gate CLI** (`scripts/qnx-sla-gate.mjs`), and the **MCP stdio server** (`mcp/qnx-pulse-mcp.mjs`).

> **Zero-VM Quick Option (No QNX SDP / QEMU Installed):** You can still complete Steps 6-8 using **Offline Trace Replay** inside the web cockpit (automatically active on cloud deployments like Vercel) and `node scripts/qnx-sla-gate.mjs --file samples/qnx8-baseline.json`, using authentic traces captured from QEMU QNX 8.0.

---

## Step 1: Verify Host Prerequisites (Windows 11)

Confirm the following tools on your Windows 11 host:

1. **QNX Software Development Platform 8.0** (default path: `%USERPROFILE%\qnx800\qnxsdp-env.bat`).
2. **QEMU** (`qemu-system-x86_64.exe` installed via Scoop or on `PATH`).
3. **Node.js 20+** and **npm**.
4. **Visual Studio Code** (recommended).

Verify Node.js and QEMU in PowerShell:

```powershell
node -v
npm -v
qemu-system-x86_64 --version
```

> **Windows PowerShell 5.1 Tip:** PowerShell 5.1 does not support `&&` (use `;`) and does not retain `.bat` environment variables. `scripts/build-qnx-agent.ps1` therefore runs `qnxsdp-env.bat`, `make`, and `mkqnximage` inside a single `cmd.exe` session.

---

## Step 2: Understand the Native QNX 8.0 Agent & CLI (`qnx-agent/`)

Inspect `qnx-agent/src/` to see how each QNX-specific subsystem works:

| File               | QNX APIs & Constructs                                                                                               | Purpose                                                                                                                                                    |
| :----------------- | :------------------------------------------------------------------------------------------------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pulse_agent.h`    | `pthread_mutex_t`, shared telemetry contract                                                                        | Shared limits (`PULSE_HTTP_PORT 8080`, `PULSE_MAX_PROCS 64`) and synchronized reset/fault state.                                                           |
| `pulse_stats.c/.h` | 225-bucket log histogram + EWMA ($\alpha=0.2$)                                                                      | Lock-free-friendly O(1) percentile (`P50`, `P99`) estimation and 10 ms period deadline miss tracker.                                                       |
| `pulse_devctl.h`   | `_DCMD_MISC` `devctl()` ABI v1                                                                                      | Structured C ABI structs (`pulse_snapshot_t`, `pulse_agent_config_t`) for `/dev/qnxpulse` client tools.                                                    |
| `qnxpulse_ctl.c`   | `open("/dev/qnxpulse")`, `devctl(DCMD_PULSE_*)`                                                                     | Native QNX 8.0 CLI (`qnxpulse-ctl`) querying binary kernel snapshots (`288 B`), config limits, and stress/fault/reset actions.                             |
| `ipc_bench.c`      | `ChannelCreate`, `MsgSend`, `MsgSendPulse`, `ThreadCtl(_NTO_TCTL_RUNMASK)`, `PTHREAD_PRIO_INHERIT`, `ClockCycles()` | Benchmarks synchronous IPC, async QNX Pulses, `SCHED_FIFO (20)` vs `SCHED_OTHER (9)` jitter/misses, and runs the 3-thread Priority Inversion Lab on CPU 0. |
| `resmgr.c`         | `resmgr_attach`, per-open `pulse_dev_ocb_t`, `iofunc_devctl_default`                                                | Reentrant `/dev/qnxpulse` supporting concurrent `cat`, `echo stress`, and binary `devctl()` queries (tracking `resmgr_reads` and `devctl_calls`).          |
| `proc_and_slog.c`  | `/proc/<pid>/as` (`DCMD_PROC_INFO`), `_syspage_ptr->num_cpu`, `slog2_register`                                      | Computes per-process `CPU %` from `utime + stime` nanosecond deltas and mirrors `slog2f()` events.                                                         |
| `http_server.c`    | Bounded 4-worker POSIX socket pool (`-lsocket`)                                                                     | Serves `/api/telemetry`, `/api/stress`, `/api/fault`, `/api/prio-inv`, and `/api/reset` with optional `PULSE_API_TOKEN`.                                   |

---

## Step 3: Cross-Compile the Agent, `qnxpulse-ctl` & Rebuild the QNX 8.0 VM Image

From the repository root (`qnx-pulse-studio/`):

```powershell
.\scripts\build-qnx-agent.ps1 -Clean -RebuildVm
```

This sources `qnxsdp-env.bat`, compiles `qnx-agent/qnx-pulse-agent` (`~57 KB`) and `qnx-agent/qnxpulse-ctl` (**0 warnings** under `-Wall -Wextra`), and rebuilds `qnx-vm/output/ifs.bin` + `disk-qemu.vmdk`.

> **Custom SDP or ARM64 Target:** Pass `-SdpPath "D:\qnx800\qnxsdp-env.bat"` or `-Arch aarch64le`.

---

## Step 4: Boot QNX 8.0 in QEMU (Terminal 1)

Launch QEMU with QNX 8.0 (`-kernel ifs.bin`, `-cpu max`, `devb-eide` disk, `virtio-net-pci` for `io-sock`, and `virtio-rng-pci`):

```powershell
.\scripts\start-qnx-vm.ps1
```

Wait ~5-10 seconds until the serial console prints `Startup complete`. Leave **Terminal 1** open as your interactive QNX shell.

---

## Step 5: Test `/dev/qnxpulse`, `qnxpulse-ctl`, and HTTP Telemetry

### 5A. Test inside the QNX Shell (Terminal 1)

Press `Enter` in QEMU and query the Resource Manager via both standard POSIX text I/O and the native binary `devctl()` CLI:

```sh
cat /dev/qnxpulse
qnxpulse-ctl --snapshot
qnxpulse-ctl --config --json
pidin times | head -n 12
```

Notice `resmgr_reads` and `devctl_calls` increment on each call, and `pidin times` matches the nanosecond CPU times reported by `proc_and_slog.c`. You can also trigger load directly from QNX via shell write or `devctl()`:

```sh
echo stress > /dev/qnxpulse
# or via binary devctl ABI v1:
qnxpulse-ctl --stress 3
```

### 5B. Verify Host Port Forwarding (Terminal 2)

Open a second PowerShell window (**Terminal 2**) and query the forwarded target port:

```powershell
Invoke-RestMethod http://127.0.0.1:8080/api/telemetry | Select-Object agent_version, os_version, arch, uptime_sec, resmgr_reads, devctl_calls
```

---

## Step 6: Launch the Host Cockpit (Terminal 2)

```powershell
cd web
npm install
npm run dev
```

Open **`http://localhost:3000`**. Verify the top status shows **`Connected`** and the **Determinism SLA Gate** pill reads **`SLA PASS`**.

> **Boot Warmup Tip:** During OS boot under Windows QEMU TCG (`-Accel tcg`), host 15.6 ms timer ticks can cause 1-2 initial wakeup spikes. Click **Reset Target Counters** once the VM is idle to establish a clean baseline (`0` RT misses).

---

## Step 7: Run the Five Guided Experiments

### Experiment A: E3 Starvation vs Deterministic RT (`SCHED_FIFO 20` vs `SCHED_OTHER 9`)

1. Click **Reset Target Counters** to start from `0` misses.
2. In **Target Stress & Kernel Labs**, select **`Prio 10 (Starvation E3)`** and click **Run 10s CPU Stress**.
3. Wait ~5-8 seconds and watch **Real-Time Scheduler Determinism**:
   - **`SCHED_FIFO` (Priority 20)** stays at **`0` deadline misses** (`~2-7 ms` max jitter).
   - **`SCHED_OTHER` (Priority 9)** suffers hundreds of misses (`350+`) and stalls up to **`3.5+ seconds`** because the `SCHED_RR prio 10` worker sits cleanly above priority 9 and below priority 20.

### Experiment B: Native Kernel Priority Inversion A/B Lab

1. Click **Run PI A/B Lab (~200ms)**.
2. Inspect the **Priority Inversion Lab (QNX Kernel)** card:
   - **`PTHREAD_PRIO_NONE` (OFF):** High (`prio 22`) waits `~150 ms` while Medium (`prio 15`) preempts Low (`prio 10`) on CPU 0.
   - **`PTHREAD_PRIO_INHERIT` (ON):** QNX temporarily boosts Low to priority `22`, completing in **`~9.5-11 ms`** — a measured **`~14x-16x` speedup**.

### Experiment C: Fault Injection, Automated SLA Failure & Pulse Copilot Remediation

1. Click **Inject IPC Fault** (or press `Fault`).
2. Observe **IPC Latency** P99 spike to **`~17.7 ms`** (`EWMA ~3.9 ms`) while median P50 remains `~26 us`.
3. Look at the **Determinism SLA Gate** turn **`SLA FAIL`**, and test the same check from CLI:
   ```powershell
   node scripts\qnx-sla-gate.mjs --target http://127.0.0.1:8080
   # Exits with code 1 (FAIL)
   ```
4. In **Pulse Copilot Diagnostics**, click **Clear Fault Now** to close the _Measure -> Judge -> Fix_ loop and restore **`SLA PASS`**.

### Experiment D: Process CPU% Inspector, Perfetto Export & Offline A/B Comparison

1. Switch to **Process Inspector** and sort by **`CPU %`** or **`CPU Time`**. Note that `pid 1 (procnto)` includes kernel idle thread time across active vCPUs.
2. Click **Export Perfetto Trace** in **Target Stress & Kernel Labs** and load the `.perfetto.json` file into **`https://ui.perfetto.dev`** to inspect multi-track IPC bursts, scheduler jitter, PI Lab A/B durations, `/dev/qnxpulse` counters, and `slog2` annotations.
3. Switch the top-bar toggle to **Offline Replay**, select any of the 3 authentic QNX 8.0 captures (`Baseline Nominal`, `E3 Starvation + PI Lab`, `IPC 15ms Fault Stall`), or upload your own exported JSON trace to inspect deterministic deltas (`B - A`).

### Experiment E: `.build` Static Auto-Fix, SARIF 2.1.0 & AI Assistant MCP Bridge

1. Open **`.build` Validator**, click **Load Legacy / Broken** (contains QNX 7 `io-pkt`, `devnp-e1000.so`, `/system/xbin`, `[perms=0777]`, and missing `slogger2`).
2. Click **Auto-Fix for QNX 8.0** and toggle **Preview Diff** to inspect every migration line-by-line as the score upgrades to **`100 / 100` (`valid: true`)**, or click **Export SARIF 2.1.0** for CI/IDE integration.
3. Optionally connect VS Code Copilot / Claude Code / Gemini CLI to `mcp/qnx-pulse-mcp.mjs` (see [`mcp/README.md`](./mcp/README.md)) and ask your AI assistant to run `qnx_copilot_diagnose`, `qnx_export_perfetto`, or `qnx_run_prio_inversion_lab`.

---

## Step 8: Run Automated Host, C & Tooling Checks

Run the full verification suite:

```powershell
# 1. Web unit tests (14 tests), ESLint, TypeScript & Next.js production build
Push-Location web; npm test; npm run lint; npx tsc --noEmit; npm run build; Pop-Location

# 2. Offline SLA Gate CLI verification (PASS=0, FAIL=1)
node scripts\qnx-sla-gate.mjs --file samples\qnx8-baseline.json
node scripts\qnx-sla-gate.mjs --file samples\qnx8-fault-stall.json

# 3. Full one-command Windows demo script
.\scripts\demo.ps1
```

---

## Troubleshooting & Environment Notes

- **Port forwarding error (`tcp::2222-:22`) or locked `disk-qemu.vmdk`:**
  Terminate stale QEMU instances before rebuilding:
  ```powershell
  Stop-Process -Name qemu-system-x86_64 -Force -ErrorAction SilentlyContinue
  ```
- **Why is Adaptive Partitioning (APS) not used?**
  QNX 8.0 Non-Commercial SDP omits `<sys/sched_aps.h>` and `aps` binaries. Instead, this workbench uses core QNX POSIX capabilities present in every SDP (`SCHED_FIFO`/`SCHED_RR`/`SCHED_OTHER`, `PTHREAD_PRIO_INHERIT`, `MsgSendPulse`, and `_NTO_TCTL_RUNMASK`).
- **Offline Evaluation:** Anyone without QEMU can explore the exact traces captured during this codelab via **Offline Replay** or `samples/*.json` (see [`docs/EVIDENCE.md`](./docs/EVIDENCE.md)).
