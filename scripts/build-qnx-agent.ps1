[CmdletBinding()]
param(
    [ValidateSet("x86_64", "aarch64le")]
    [string]$Arch = "x86_64",
    [switch]$Clean,
    [switch]$RebuildVm,
    [string]$SdpPath = ""
)

$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $PSScriptRoot
$AgentDir = Join-Path $RepoRoot "qnx-agent"
$VmDir = Join-Path $RepoRoot "qnx-vm"
$BinaryPath = Join-Path $AgentDir "qnx-pulse-agent"

function Resolve-QnxEnvBat {
    param([string]$OverridePath)

    $candidates = @()
    if (-not [string]::IsNullOrWhiteSpace($OverridePath)) {
        $candidates += $OverridePath
        $candidates += (Join-Path $OverridePath "qnxsdp-env.bat")
    }
    if (-not [string]::IsNullOrWhiteSpace($env:QNX_SDP_ROOT)) {
        $candidates += $env:QNX_SDP_ROOT
        $candidates += (Join-Path $env:QNX_SDP_ROOT "qnxsdp-env.bat")
    }
    if (-not [string]::IsNullOrWhiteSpace($env:QNX_BASE)) {
        $candidates += (Join-Path $env:QNX_BASE "qnxsdp-env.bat")
    }
    $candidates += @(
        (Join-Path $env:USERPROFILE "qnx800\qnxsdp-env.bat"),
        "C:\qnx800\qnxsdp-env.bat"
    )

    foreach ($candidate in $candidates) {
        if (-not [string]::IsNullOrWhiteSpace($candidate) -and (Test-Path -LiteralPath $candidate -PathType Leaf)) {
            return (Resolve-Path -LiteralPath $candidate).Path
        }
    }

    throw "Could not find qnxsdp-env.bat. Pass -SdpPath <path-to-qnx800> or set QNX_SDP_ROOT / QNX_BASE."
}

function Invoke-InQnxCmd {
    param(
        [string]$EnvBat,
        [string]$WorkingDir,
        [string]$CommandLine
    )

    $tempBat = Join-Path $env:TEMP ("qnx-pulse-cmd-" + [Guid]::NewGuid().ToString("N") + ".cmd")
    try {
        $batLines = @(
            "@echo off",
            "call `"$EnvBat`" >nul",
            "if errorlevel 1 exit /b %errorlevel%",
            "cd /d `"$WorkingDir`"",
            "if errorlevel 1 exit /b %errorlevel%",
            $CommandLine,
            "exit /b %errorlevel%"
        )
        Set-Content -LiteralPath $tempBat -Value $batLines -Encoding Ascii
        & cmd.exe /c "`"$tempBat`""
        if ($LASTEXITCODE -ne 0) {
            throw "Command failed with exit code $LASTEXITCODE`: $CommandLine"
        }
    }
    finally {
        if (Test-Path -LiteralPath $tempBat) {
            Remove-Item -LiteralPath $tempBat -Force -ErrorAction SilentlyContinue
        }
    }
}

$EnvBat = Resolve-QnxEnvBat -OverridePath $SdpPath
Write-Host "[QNX Build] Using SDP environment: $EnvBat" -ForegroundColor Cyan
Write-Host "[QNX Build] Target architecture: $Arch" -ForegroundColor Cyan

if (-not (Test-Path -LiteralPath $AgentDir -PathType Container)) {
    throw "Missing qnx-agent directory at: $AgentDir"
}

if ($Clean) {
    Write-Host "[QNX Build] Cleaning previous build artifacts..." -ForegroundColor Yellow
    Invoke-InQnxCmd -EnvBat $EnvBat -WorkingDir $AgentDir -CommandLine "make clean"
}

Write-Host "[QNX Build] Compiling qnx-pulse-agent via qcc..." -ForegroundColor Cyan
Invoke-InQnxCmd -EnvBat $EnvBat -WorkingDir $AgentDir -CommandLine "make ARCH=$Arch"

if (-not (Test-Path -LiteralPath $BinaryPath -PathType Leaf)) {
    throw "Expected compiled binary was not created: $BinaryPath"
}

$BinaryInfo = Get-Item -LiteralPath $BinaryPath
Write-Host "[QNX Build] Built $($BinaryInfo.FullName) ($($BinaryInfo.Length) bytes)" -ForegroundColor Green

if ($RebuildVm) {
    if ($Arch -ne "x86_64") {
        throw "-RebuildVm currently targets the x86_64 QEMU image in qnx-vm/. Build with -Arch x86_64."
    }
    if (-not (Test-Path -LiteralPath $VmDir -PathType Container)) {
        throw "Missing qnx-vm directory at: $VmDir"
    }

    Write-Host "[QNX VM] Rebuilding QNX 8.0 QEMU image via mkqnximage --build --noprompt..." -ForegroundColor Cyan
    Invoke-InQnxCmd -EnvBat $EnvBat -WorkingDir $VmDir -CommandLine "mkqnximage --build --noprompt"
    Write-Host "[QNX VM] Image rebuild completed." -ForegroundColor Green
}