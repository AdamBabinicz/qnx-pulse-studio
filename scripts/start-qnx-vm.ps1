[CmdletBinding()]
param(
    [int]$HttpPort = 8080,

    [int]$SshPort = 2222,

    [int]$CpuCount = 2,

    [string]$Ram = "1G",

    [ValidateSet("tcg", "whpx")]
    [string]$Accel = "tcg",

    [string]$QemuPath = ""
)

$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $PSScriptRoot
$OutputDir = Join-Path $RepoRoot "qnx-vm\output"
$IfsPath = Join-Path $OutputDir "ifs.bin"
$VmdkPath = Join-Path $OutputDir "disk-qemu.vmdk"
$RawDiskPath = Join-Path $OutputDir "disk-qemu"

function Resolve-QemuExecutable {
    param([string]$OverridePath)

    if (-not [string]::IsNullOrWhiteSpace($OverridePath)) {
        if (Test-Path -LiteralPath $OverridePath -PathType Leaf) {
            return (Resolve-Path -LiteralPath $OverridePath).Path
        }
        throw "Specified QEMU binary not found: $OverridePath"
    }

    $cmd = Get-Command "qemu-system-x86_64" -ErrorAction SilentlyContinue
    if ($cmd) {
        return $cmd.Source
    }

    $candidates = @(
        (Join-Path $env:USERPROFILE "scoop\shims\qemu-system-x86_64.exe"),
        "C:\Program Files\qemu\qemu-system-x86_64.exe"
    )

    foreach ($candidate in $candidates) {
        if (Test-Path -LiteralPath $candidate -PathType Leaf) {
            return (Resolve-Path -LiteralPath $candidate).Path
        }
    }

    throw "Could not find qemu-system-x86_64. Install QEMU (e.g. 'scoop install qemu') or pass -QemuPath."
}

if (-not (Test-Path -LiteralPath $IfsPath -PathType Leaf)) {
    throw "QNX kernel image not found at '$IfsPath'. Run '.\scripts\build-qnx-agent.ps1 -RebuildVm' first."
}

if (Test-Path -LiteralPath $VmdkPath -PathType Leaf) {
    $DriveArg = "file=$VmdkPath,if=ide,id=drv0"
}
elseif (Test-Path -LiteralPath $RawDiskPath -PathType Leaf) {
    $DriveArg = "file=$RawDiskPath,format=raw,if=ide,id=drv0"
}
else {
    throw "QNX disk image not found in '$OutputDir'. Run '.\scripts\build-qnx-agent.ps1 -RebuildVm' first."
}

$QemuExe = Resolve-QemuExecutable -OverridePath $QemuPath

$qemuArgs = @(
    "-smp", "$CpuCount",
    "-cpu", "max",
    "-m", "$Ram",
    "-accel", "$Accel",
    "-kernel", "$IfsPath",
    "-drive", "$DriveArg",
    "-netdev", "user,id=net0,hostfwd=tcp::$HttpPort-:8080,hostfwd=tcp::$SshPort-:22",
    "-device", "virtio-net-pci,netdev=net0,mac=52:54:00:f8:7c:b6",
    "-object", "rng-builtin,id=rng0",
    "-device", "virtio-rng-pci,rng=rng0",
    "-nographic",
    "-no-reboot"
)

Write-Host "[QNX VM] QEMU executable: $QemuExe" -ForegroundColor Cyan
Write-Host "[QNX VM] Kernel IFS:      $IfsPath" -ForegroundColor Cyan
Write-Host "[QNX VM] Telemetry HTTP:  http://127.0.0.1:$HttpPort/api/telemetry" -ForegroundColor Green
Write-Host "[QNX VM] SSH forward:     127.0.0.1:$SshPort -> guest:22" -ForegroundColor Green
Write-Host "[QNX VM] Tip: In VS Code terminal, click the Kill Terminal (trash) icon to stop QEMU." -ForegroundColor Yellow

if ($env:OS -eq "Windows_NT" -and $Accel -eq "tcg") {
    try {
        if (-not ("QnxPulseWinQos" -as [type])) {
            $qosTypeDef = '
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;

public static class QnxPulseWinQos {
    [StructLayout(LayoutKind.Sequential)]
    public struct PROCESS_POWER_THROTTLING_STATE {
        public uint Version;
        public uint ControlMask;
        public uint StateMask;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetProcessInformation(
        IntPtr hProcess,
        int ProcessInformationClass,
        ref PROCESS_POWER_THROTTLING_STATE ProcessInformation,
        int ProcessInformationSize
    );

    public static void ApplyToProcess(Process proc) {
        try {
            proc.PriorityClass = ProcessPriorityClass.High;
        } catch {}
        try {
            var state = new PROCESS_POWER_THROTTLING_STATE();
            state.Version = 1;
            state.ControlMask = 0x5;
            state.StateMask = 0x0;
            SetProcessInformation(proc.Handle, 4, ref state, Marshal.SizeOf(typeof(PROCESS_POWER_THROTTLING_STATE)));
        } catch {}
    }

    public static void ArmQemuWatcher(DateTime launchLocal) {
        Task.Run(() => {
            var seen = new HashSet<int>();
            for (int i = 0; i < 20; i++) {
                Thread.Sleep(350);
                try {
                    foreach (var proc in Process.GetProcessesByName("qemu-system-x86_64")) {
                        try {
                            if (seen.Contains(proc.Id)) continue;
                            if (proc.StartTime >= launchLocal.AddSeconds(-2)) {
                                ApplyToProcess(proc);
                                seen.Add(proc.Id);
                            }
                        } catch {} finally {
                            proc.Dispose();
                        }
                    }
                } catch {}
            }
        });
    }
}
'
            Add-Type -TypeDefinition $qosTypeDef
        }
        [QnxPulseWinQos]::ApplyToProcess([System.Diagnostics.Process]::GetCurrentProcess())
        [QnxPulseWinQos]::ArmQemuWatcher([DateTime]::Now)
        Write-Host "[QNX VM] Win11 EcoQoS/timer throttling disabled for QEMU (High priority, 1ms timer)." -ForegroundColor Green
    } catch {
        Write-Host "[QNX VM] Note: Could not arm Win11 QoS mitigation ($($_.Exception.Message))." -ForegroundColor Yellow
    }
}

& $QemuExe @qemuArgs