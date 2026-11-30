param(
  [string]$TargetUrl = "http://127.0.0.1:8080",
  [string]$Token = $env:PULSE_API_TOKEN
)

$ErrorActionPreference = "Stop"
$base = $TargetUrl.TrimEnd("/")
$headers = @{}
if ($Token) {
  $headers["X-Pulse-Token"] = $Token
}

Write-Host "=== QNX Pulse Studio Demo Orchestrator ===" -ForegroundColor Cyan
Write-Host "Target: $base"

$online = $false
try {
  $probe = Invoke-RestMethod -Uri "$base/api/telemetry" -Headers $headers -TimeoutSec 2
  if ($probe.ipc) {
    $online = $true
  }
} catch {
  $online = $false
}

if (-not $online) {
  Write-Host "[INFO] Live QNX target not detected on $base. Running Offline Real-Capture Showcase..." -ForegroundColor Yellow

  Write-Host "`n--- 1. Baseline QNX 8.0 Trace (SLA Gate) ---" -ForegroundColor Green
  node scripts\qnx-sla-gate.mjs --file samples\qnx8-baseline.json

  Write-Host "`n--- 2. IPC 15ms Fault Stall Trace (SLA Gate) ---" -ForegroundColor Red
  node scripts\qnx-sla-gate.mjs --file samples\qnx8-fault-stall.json

  Write-Host "`n--- 3. MCP Copilot Diagnosis (E3 Starvation + PI Lab) ---" -ForegroundColor Cyan
  '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"qnx_copilot_diagnose","arguments":{"sampleName":"stress"}}}' | node mcp\qnx-pulse-mcp.mjs

  Write-Host "`n--- 4. MCP Perfetto Trace Export & SARIF 2.1.0 .build Auto-Fix ---" -ForegroundColor Cyan
  $mcpBatch = @(
    '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"qnx_export_perfetto","arguments":{"sampleName":"stress"}}}',
    '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"qnx_validate_and_fix_build","arguments":{"content":"[virtual=x86_64] .bootstrap = {\n  procnto-smp-instr\n}\n[+script] .script = {\n  io-pkt-v6-hc -d e1000\n}\n[perms=0777] bin/app=/system/xbin/app","autoFix":true,"format":"sarif"}}}'
  )
  $mcpOut = $mcpBatch | node mcp\qnx-pulse-mcp.mjs
  foreach ($line in $mcpOut) {
    if (-not $line) { continue }
    $resp = $line | ConvertFrom-Json
    $payload = $resp.result.content[0].text | ConvertFrom-Json
    if ($resp.id -eq 2) {
      Write-Host ("  [MCP Perfetto] displayTimeUnit={0} | traceEvents={1} (ui.perfetto.dev ready)" -f $payload.displayTimeUnit, $payload.traceEvents.Count) -ForegroundColor Green
    } elseif ($resp.id -eq 3) {
      Write-Host ("  [MCP SARIF 2.1.0] Before results={0} -> After Auto-Fix results={1} (schema={2})" -f $payload.before.runs[0].results.Count, $payload.after.runs[0].results.Count, $payload.after.version) -ForegroundColor Green
    }
  }
  exit 0
}

Write-Host "[OK] Connected to live QNX target: $($probe.os_version) ($($probe.arch)) on $($probe.hostname)" -ForegroundColor Green

Write-Host "`n--- Step 1: Reset Counters & Measure Clean Baseline (3s) ---" -ForegroundColor Cyan
Invoke-RestMethod -Method Post -Uri "$base/api/reset" -Headers $headers | Out-Null
Start-Sleep -Seconds 3
node scripts\qnx-sla-gate.mjs --target $base

Write-Host "`n--- Step 2: Native QNX Priority Inversion A/B Lab ---" -ForegroundColor Cyan
$pi = Invoke-RestMethod -Method Post -Uri "$base/api/prio-inv?mode=both" -Headers $headers
Write-Host ("PRIO_NONE: {0:N1} us | PRIO_INHERIT: {1:N1} us | Speedup: {2:N2}x" -f $pi.none_us, $pi.inherit_us, $pi.speedup) -ForegroundColor Green

Write-Host "`n--- Step 3: E3 Starvation Experiment (SCHED_RR prio=10 for 4s) ---" -ForegroundColor Cyan
Invoke-RestMethod -Method Post -Uri "$base/api/stress?sec=4&prio=10" -Headers $headers | Out-Null
Start-Sleep -Seconds 4.5
$afterStress = Invoke-RestMethod -Uri "$base/api/telemetry" -Headers $headers
Write-Host ("SCHED_FIFO (prio 20) misses: {0}/{1} | SCHED_OTHER (prio 9) misses: {2}/{3} (max {4:N1} us)" -f `
  $afterStress.scheduler.rt_deadline_misses, $afterStress.scheduler.rt_periods, `
  $afterStress.scheduler.norm_deadline_misses, $afterStress.scheduler.norm_periods, `
  $afterStress.scheduler.norm_jitter_max_us) -ForegroundColor Yellow

Write-Host "`n--- Step 4: Fault Injection & Automated SLA Failure Detection ---" -ForegroundColor Cyan
Invoke-RestMethod -Method Post -Uri "$base/api/fault?enabled=1" -Headers $headers | Out-Null
Start-Sleep -Seconds 2
node scripts\qnx-sla-gate.mjs --target $base

Write-Host "`n--- Step 5: Closed-Loop Recovery (Clear Fault & Reset) ---" -ForegroundColor Cyan
Invoke-RestMethod -Method Post -Uri "$base/api/fault?enabled=0" -Headers $headers | Out-Null
Invoke-RestMethod -Method Post -Uri "$base/api/reset" -Headers $headers | Out-Null
Start-Sleep -Seconds 2
node scripts\qnx-sla-gate.mjs --target $base
$finalTel = Invoke-RestMethod -Uri "$base/api/telemetry" -Headers $headers
Write-Host ("ResMgr /dev/qnxpulse: reads={0} devctl_calls={1}" -f $finalTel.resmgr_reads, $finalTel.devctl_calls) -ForegroundColor Cyan