# Host Portability Guide (Windows, Linux, macOS)

QNX Pulse Studio is developed and verified on Windows 11 + PowerShell 5.1, and uses relative build paths (`../qnx-agent/qnx-pulse-agent` in `qnx-vm/local/snippets/system_files.custom`) plus normalized line endings (`.gitattributes`: `LF` for QNX/C/Next.js files, `CRLF` for `.ps1`/`.bat`/`.cmd`) so judges and contributors can build on **Windows**, **Linux**, or **macOS**.

---

## 1. Windows 11 (PowerShell 5.1)

Set `QNX_SDP_ROOT` / `QNX_BASE` or pass `-SdpPath` if QNX SDP 8.0 is installed outside `%USERPROFILE%\qnx800` or `C:\qnx800`:

```powershell
.\scripts\build-qnx-agent.ps1 -Clean -RebuildVm
# Or with custom SDP location:
.\scripts\build-qnx-agent.ps1 -Clean -RebuildVm -SdpPath "D:\qnx800\qnxsdp-env.bat"
```

Boot the target VM (Terminal 1):

```powershell
.\scripts\start-qnx-vm.ps1
```

Start the host cockpit (Terminal 2):

```powershell
cd web
npm install
npm run dev
```

---

## 2. Linux & macOS (Bash / Zsh)

1. Source your QNX SDP 8.0 environment:

```bash
source ~/qnx800/qnxsdp-env.sh
```

2. Cross-compile `qnx-pulse-agent` (`x86_64` or `aarch64le`) and rebuild the QEMU image:

```bash
cd qnx-agent
make clean && make ARCH=x86_64
cd ../qnx-vm
mkqnximage --build --noprompt
cd ..
```

3. Boot QNX 8.0 in QEMU (equivalent to `scripts/start-qnx-vm.ps1`):

```bash
qemu-system-x86_64 \
  -smp 2 -cpu max -m 1G -accel tcg \
  -kernel qnx-vm/output/ifs.bin \
  -drive file=qnx-vm/output/disk-qemu.vmdk,if=ide,id=drv0 \
  -netdev user,id=net0,hostfwd=tcp::8080-:8080,hostfwd=tcp::2222-:22 \
  -device virtio-net-pci,netdev=net0,mac=52:54:00:f8:7c:b6 \
  -object rng-builtin,id=rng0 -device virtio-rng-pci,rng=rng0 \
  -nographic -no-reboot
```

> **Acceleration note:** On Linux with KVM enabled, replace `-accel tcg` with `-accel kvm` for near-native speed. On Apple Silicon Macs, `x86_64` boots cleanly under `-accel tcg`; for ARM64 hardware (e.g., Raspberry Pi 4/5), build with `make ARCH=aarch64le` and point the cockpit **Hardware IP** field to `http://<board-ip>:8080`.

4. Start the Next.js host cockpit (`Node.js 20+`):

```bash
cd web && npm install && npm run dev
```

---

## 3. Target Hardware Independence

The host cockpit (`web/`) communicates strictly over HTTP via `/api/qnx?target=<url>`. You can switch between **QEMU Local** (`http://127.0.0.1:8080`) and any physical QNX 8.0 target on your LAN without recompiling the frontend.
