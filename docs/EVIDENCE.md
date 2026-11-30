# QNX 8.0 Experimental Evidence & Benchmark Report

All telemetry below was captured directly from `qnx-pulse-agent` running natively inside **QNX SDP 8.0.0 (`x86_64`, `procnto-smp-instr`)** under QEMU (2 vCPUs), with hardware timestamping via `ClockCycles()` and `CLOCK_MONOTONIC`.

Reproducible JSON snapshots are stored in [`samples/`](../samples/) and bundled inside [`web/src/data/samples/`](../web/src/data/samples/) for **Offline Trace Replay**.

---

## 1. Baseline Real-Time Envelope (`samples/qnx8-baseline.json`)

Measured cleanly after post-boot counter reset (`POST /api/reset`):

| Metric                                           | Value              | Status vs Default SLA |
| :----------------------------------------------- | :----------------- | :-------------------- |
| **IPC `MsgSend`/`MsgReply` P50**                 | `20.0 us`          | Nominal               |
| **IPC `MsgSend`/`MsgReply` Avg**                 | `27.5 us`          | Nominal               |
| **IPC `MsgSend`/`MsgReply` EWMA ($\alpha=0.2$)** | `19.8 us`          | PASS (`<= 250 us`)    |
| **IPC `MsgSend`/`MsgReply` P99**                 | `120.0 us`         | PASS (`<= 500 us`)    |
| **SCHED_FIFO (prio 20) Deadline Misses**         | `0 / 302` (`0.0%`) | PASS (`<= 1%`)        |
| **SCHED_OTHER (prio 9) Deadline Misses**         | `0 / 301` (`0.0%`) | Nominal               |
| **SCHED_OTHER Max Wakeup Jitter**                | `2.72 ms`          | Nominal               |

CLI verification:

```powershell
node scripts/qnx-sla-gate.mjs --file samples/qnx8-baseline.json
# [QNX SLA GATE] PASS (4/4) -> exit code 0
```

---

## 2. Experiment E3: Priority Starvation vs Deterministic Protection (`samples/qnx8-stress-starvation.json`)

Contention triggered with `POST /api/stress?sec=4&prio=10` (a CPU-bound `SCHED_RR` worker running at priority 10, right between `SCHED_OTHER` probe at priority 9 and `SCHED_FIFO` probe at priority 20):

| Metric                                   | Run 1 (Live Verify)       | Trace (`qnx8-stress-starvation.json`) |
| :--------------------------------------- | :------------------------ | :------------------------------------ |
| **SCHED_FIFO (Prio 20) Deadline Misses** | **`0 / 602` (`0.0%`)**    | **`0 / 827` (`0.0%`)**                |
| **SCHED_FIFO Max Jitter**                | `2.84 ms`                 | `7.37 ms`                             |
| **SCHED_OTHER (Prio 9) Deadline Misses** | **`354 / 602` (`58.8%`)** | **`359 / 826` (`43.5%`)**             |
| **SCHED_OTHER Max Starvation Stall**     | **`3.54 s`**              | **`3.59 s`** (`3,588,867 us`)         |

**Takeaway:** QNX fixed-priority preemptive scheduling isolates time-critical priority-20 control loops with zero deadline misses even while unprivileged threads at priority 9 starve for 3.5+ seconds.

---

## 3. Native Kernel Priority Inversion A/B Lab

Executed on a single pinned core (`ThreadCtl(_NTO_TCTL_RUNMASK, 0x1)`) with `PTHREAD_EXPLICIT_SCHED`:

- **Low thread (`prio 10`)** acquires mutex and executes calibrated ~25 ms CPU work.
- **High thread (`prio 22`)** wakes after 2 ms and blocks on the same mutex.
- **Medium thread (`prio 15`)** wakes after 4 ms and performs ~125 ms CPU work (preempting `Low` unless priority inheritance is active).

| Mode                                   | Run 1 (Live QEMU) | Trace (`qnx8-stress-starvation.json`) |
| :------------------------------------- | :---------------- | :------------------------------------ |
| **`PTHREAD_PRIO_NONE` (Default)**      | `150.46 ms`       | `151.26 ms`                           |
| **`PTHREAD_PRIO_INHERIT` (Protected)** | `9.51 ms`         | `10.81 ms`                            |
| **Measured Speedup**                   | **`15.81x`**      | **`13.99x`**                          |

---

## 4. Native Asynchronous QNX Pulses (`MsgSendPulse` / `MsgReceivePulse`)

Measured continuously inside `pulse_server_thread` (priority 21) receiving hardware-timestamped `_PULSE_CODE_MINAVAIL` pulses:

- **Samples:** `7,008`
- **Average Latency:** `64.0 us`
- **P99 Latency:** `176.0 us`

---

## 5. Fault Injection & Closed-Loop SLA Detection (`samples/qnx8-fault-stall.json`)

Enabling simulated handler blocking (`POST /api/fault?enabled=1`):

- **IPC P50 Median:** `26.0 us` (fast path untouched)
- **IPC P99 Tail:** spiked to **`17.75 ms`** (`17,746.9 us`)
- **IPC EWMA:** spiked to **`3.95 ms`** (`3,948.1 us`)
- **`qnx-sla-gate.mjs` result:** automatically fails with exit code `1` (`2/4` passed).
- **Pulse Copilot / MCP:** automatically emits `ipcStall` with one-click remediation (`Clear Fault Now` / `qnx_toggle_fault`).

---

## 6. Per-Process `/proc` CPU% Accounting (`DCMD_PROC_INFO`)

`proc_and_slog.c` computes per-process CPU utilization from nanosecond `utime + stime` deltas normalized across `_syspage_ptr->num_cpu` (2 vCPUs) and verified against QNX `pidin times`:

- `procnto-smp-instr` (`pid 1`): ~`92.5%` (expected — QNX `procnto` aggregates kernel idle thread execution across vCPUs)
- `qnx-pulse-agent`: ~`5.2%` (`4,857 ms` cumulative under benchmark load)
- `io-sock`: ~`1.0%` (`1,501 ms` cumulative)

---

## 7. Known Target & Non-Commercial SDP Limitations

1. **No Adaptive Partitioning Scheduler (APS):** QNX 8.0 Non-Commercial SDP does not ship `<sys/sched_aps.h>` or `aps` runtime binaries; therefore CPU partitioning uses native POSIX priority bands (`SCHED_FIFO`, `SCHED_RR`, `SCHED_OTHER`), `_NTO_TCTL_RUNMASK`, and `PTHREAD_PRIO_INHERIT` rather than APS partition windows.
2. **QEMU TCG Host Tick Jitter on Windows:** Under software emulation (`-Accel tcg`), Windows host 15.6 ms timer ticks during OS boot can introduce initial wakeup jitter spikes. Run `POST /api/reset` after boot settles (or enable `-Accel whpx` when Hyper-V is available) for clean steady-state baselines.
