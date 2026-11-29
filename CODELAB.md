# Codelab: Building & Running a Real-Time QNX 8.0 Telemetry Cockpit on Windows 11 + QEMU

**Estimated time:** 25–35 minutes
**Target OS:** QNX Neutrino RTOS 8.0 (`x86_64`)
**Host OS:** Windows 11 with QNX SDP 8.0, QEMU, VS Code, and Node.js 20+

In this hands-on codelab, you will build, boot, and instrument a complete **QNX 8.0** developer tooling stack from scratch:

1. Cross-compile a native C microkernel agent (`qnx-pulse-agent`) with `qcc` (`0` compiler warnings).
2. Expose live system telemetry and control commands through a custom **QNX Resource Manager** (`/dev/qnxpulse`).
3. Boot QNX 8.0 cleanly in **QEMU** on Windows 11 with IDE storage (`devb-eide`), `io-sock` networking (`vtnet0`), and built-in entropy (`virtio-rng-pci`).
4. Prove real-time preemption (`SCHED_FIFO` vs `SCHED_OTHER`) under CPU contention using cycle-accurate `ClockCycles()` measurements.
5. Connect a **Next.js 16** host cockpit to inspect `/proc` processes, stream `slog2` events, export JSON traces, and statically validate `.build` IFS files.

---

## Step 1: Verify Host Prerequisites (Windows 11)

Before starting, confirm that the following tools are installed on your Windows 11 host:

1. **QNX Software Development Platform 8.0** (default path used by our scripts: `C:\Users\legion\qnx800\qnxsdp-env.bat`).
2. **QEMU** (`qemu-system-x86_64.exe` installed via Scoop or available on `PATH`).
3. **Node.js 20+** and **npm**.
4. **Visual Studio Code** (recommended for editing C, PowerShell, and TypeScript files side-by-side).

Verify Node.js and QEMU in PowerShell:

```powershell
node -v
npm -v
qemu-system-x86_64 --version
```

> **Windows PowerShell 5.1 Tip:** Classic PowerShell 5.1 does not support `&&` command chaining (use `;`) and does not retain environment variables exported by `.bat` scripts like `qnxsdp-env.bat`. That is why `scripts/build-qnx-agent.ps1` executes `qnxsdp-env.bat`, `make`, and `mkqnximage` inside a single `cmd.exe` session.

---

## Step 2: Understand the Native QNX 8.0 Agent (`qnx-agent/`)

Open the `qnx-agent/` directory to review how each QNX-specific subsystem is implemented:

| File                  | QNX Subsystem & APIs                                                                                                                     | Purpose                                                                                                                                                                     |
| :-------------------- | :--------------------------------------------------------------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/pulse_agent.h`   | Shared state & `pthread_mutex_t`                                                                                                         | Defines telemetry structs, constants (`PULSE_HTTP_PORT 8080`, `PULSE_DEV_PATH "/dev/qnxpulse"`).                                                                            |
| `src/ipc_bench.c`     | `ChannelCreate()`, `ConnectAttach()`, `MsgSend()`, `MsgReceive()`, `MsgReply()`, `ClockCycles()`, `SYSPAGE_ENTRY(qtime)->cycles_per_sec` | Measures microkernel IPC round-trips and compares `10 ms` periodic wakeup jitter between `SCHED_FIFO` (prio `20`) and `SCHED_OTHER` (prio `9`) under `SCHED_RR` CPU stress. |
| `src/resmgr.c`        | `iofunc_attr_init()`, `resmgr_attach()`                                                                                                  | Creates `/dev/qnxpulse` so QNX shell users can read telemetry (`cat`) or trigger stress (`echo stress > /dev/qnxpulse`).                                                    |
| `src/proc_and_slog.c` | `/proc/<pid>/as` (`DCMD_PROC_INFO`), `slog2_register()`, `uname()`                                                                       | Collects active process priorities/policies, RAM stats, and mirrors `slog2` logs.                                                                                           |
| `src/http_server.c`   | POSIX sockets (`-lsocket`)                                                                                                               | Serves `/api/telemetry` and control endpoints on TCP port `8080`.                                                                                                           |
| `Makefile`            | `qcc -Vgcc_ntox86_64 -Wall -Wextra -O2 -D_QNX_SOURCE`                                                                                    | Builds the static-linked/target binary against `-lslog2 -lsocket`.                                                                                                          |

---

## Step 3: Cross-Compile the Agent & Rebuild the QNX 8.0 VM Image

From the repository root (`qnx-pulse-studio/`), run the PowerShell build script with `-Clean` and `-RebuildVm`:

```powershell
.\scripts\build-qnx-agent.ps1 -Clean -RebuildVm
```

What happens under the hood:

1. Sources `qnxsdp-env.bat` inside `cmd.exe`.
2. Runs `make clean` and `make ARCH=x86_64`, producing `qnx-agent\qnx-pulse-agent` (`~38 KB`) with **0 warnings**.
3. Runs `mkqnximage --build --noprompt` inside `qnx-vm/` to embed the updated `qnx-pulse-agent` binary into the bootable QNX 8.0 disk image (`qnx-vm\output\ifs.bin` and `qnx-vm\output\disk-qemu.vmdk`).

> **Custom SDP Path:** If QNX SDP 8.0 is installed elsewhere, pass `-SdpPath "D:\qnx800\qnxsdp-env.bat"`. For ARM64 targets, pass `-Arch aarch64le`.

---

## Step 4: Boot QNX 8.0 in QEMU on Windows 11 (Terminal 1)

Running QNX 8.0 x86_64 in QEMU on Windows 11 requires specific hardware emulation flags matching the generated IFS:

- `-kernel qnx-vm\output\ifs.bin` and `-cpu max`: Required to boot the non-UEFI QNX 8.0 IFS cleanly past the bootloader stage.
- `-drive file=qnx-vm\output\disk-qemu.vmdk,if=ide,id=drv0`: Matches `sbin/devb-eide` inside the QNX IFS (`ifs.build`).
- `-netdev user,id=net0,hostfwd=tcp::8080-:8080,hostfwd=tcp::2222-:22` + `-device virtio-net-pci,netdev=net0,mac=52:54:00:f8:7c:b6`: Matches QNX 8.0 `io-sock` (`vtnet0`) and forwards target HTTP (`8080`) and SSH (`2222`) to `127.0.0.1`.
- `-object rng-builtin,id=rng0 -device virtio-rng-pci,rng=rng0`: Replaces Linux `/dev/urandom` on Windows hosts.

Start the VM in **Terminal 1**:

```powershell
.\scripts\start-qnx-vm.ps1
```

Wait ~5–10 seconds until the serial console prints:

```text
Startup complete
```

Leave **Terminal 1** open—it is now your live QNX 8.0 serial shell.

---

## Step 5: Test the Native Resource Manager & REST API

### 5A. Test `/dev/qnxpulse` Inside QNX (Terminal 1)

Press `Enter` in the QEMU QNX console and run:

```sh
cat /dev/qnxpulse
```

You will see live telemetry directly from the QNX Resource Manager, and the `resmgr_reads` counter will increment. You can also trigger CPU contention straight from the QNX shell:

```sh
echo stress > /dev/qnxpulse
```

### 5B. Verify Host-Side Port Forwarding (New PowerShell Window)

Open a **second PowerShell terminal (Terminal 2)** and verify the QNX agent is reachable on `127.0.0.1:8080`:

```powershell
Invoke-RestMethod http://127.0.0.1:8080/api/telemetry | Select-Object agent_version, os_version, arch, uptime_sec, resmgr_reads
```

---

## Step 6: Launch the Next.js 16 Host Cockpit (Terminal 2)

In **Terminal 2**, install dependencies and start the Next.js cockpit:

```powershell
cd web
npm install
npm run dev
```

Open **`http://localhost:3000`** in your browser. Ensure the Target Endpoint is set to **QEMU Local** (`http://127.0.0.1:8080`). The top-right badge should turn green: **`Connected · ~20ms`**.

---

## Step 7: Run the Live Experiments

Walk through each experiment in the cockpit to observe QNX 8.0 kernel behavior in real time:

### Experiment A: Real-Time Scheduler Determinism (`SCHED_FIFO` vs `SCHED_OTHER`)

1. Look at the **Real-Time Scheduler Determinism** card while idle—both probes run near the QEMU TCG timer baseline (`~7–8 ms`).
2. Click **Run 10s CPU Stress** in the bottom-left panel.
3. Watch the live bars over the next 3–8 seconds:
   - **`SCHED_FIFO` (Priority 20)** stays deterministic (~`1–8 ms` average wakeup overshoot).
   - **`SCHED_OTHER` (Priority 9)** spikes to **`1,300,000–1,800,000+ µs` (`1.3–1.8 seconds`)** as it contends with the 8 `SCHED_RR` stress threads.
   - **Native IPC Latency** remains low and responsive (`~17–45 µs`), proving that high-priority QNX threads are insulated from best-effort CPU load.

### Experiment B: IPC Stall Fault Injection & `slog2` Mirroring

1. Click **Inject IPC Fault**.
2. Observe the red spike in **QNX Microkernel IPC Round-Trip History**, elevated `P99` latency, and the corresponding `WARN` entry mirrored from the `qnx_pulse_agent` `slog2` buffer.
3. Click **Export Trace JSON** to save a timestamped snapshot of IPC samples, scheduler metrics, processes, and `slog2` logs.

### Experiment C: Live `/proc` Process Inspector & `.build` Validator

1. Switch to the **Process Inspector** tab to view live processes read via `/proc/<pid>/as` (`procnto`, `slogger2`, `devb-eide`, `io-sock`, `sshd`, `qnx-pulse-agent`) along with thread counts and scheduling policies (`FIFO` / `RR`).
2. Switch to the **`.build` Validator** tab and test both a legacy QNX 7 buildfile (flags `io-pkt` and unsafe patterns) and a clean QNX 8.0 buildfile (`io-sock`, `slogger2`).

---

## Step 8: Run Automated Host Verification Tests

To verify code quality, internationalization parity (`EN` and `PL`), and production build readiness inside `web/`:

```powershell
node --test tests\studio.test.mjs
npm run lint
npm run build
```

---

## Troubleshooting (Windows 11 + QEMU)

- **`Could not set up host forwarding rule 'tcp::2222-:22'` or `disk-qemu.vmdk` file lock when rebuilding:**
  A previous QEMU instance is still running in the background. Stop it cleanly before rebuilding or restarting:
  ```powershell
  Stop-Process -Name qemu-system-x86_64 -Force -ErrorAction SilentlyContinue
  ```
- **QEMU hangs at `QNX v1.2d Boot Loader: .`:**
  Ensure you launch via `.\scripts\start-qnx-vm.ps1` (which passes `-kernel qnx-vm\output\ifs.bin` and `-cpu max`) rather than booting the raw `.vmdk` alone.
- **Cockpit shows Disconnected:**
  Confirm QNX reached `Startup complete` in Terminal 1 and `http://127.0.0.1:8080/api/telemetry` responds in PowerShell.

---

## Next Steps

Try extending `qnx-agent/src/resmgr.c` to add a custom `devctl()` handler (`_DCMD_MISC`) or point the cockpit's **Hardware IP** button at a physical QNX 8.0 board (such as a Raspberry Pi 4 running `aarch64le`).
