# QNX Pulse Studio MCP Server

Zero-dependency [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server over `stdio` (`JSON-RPC 2.0`), enabling AI coding assistants to inspect live QNX 8.0 microkernel telemetry, run kernel labs, gate builds with deterministic SLAs, and auto-migrate legacy QNX 7 `.build` files.

## Exposed Tools

| Tool                         | Purpose                                                                                        | Live VM Needed?                   |
| :--------------------------- | :--------------------------------------------------------------------------------------------- | :-------------------------------- |
| `qnx_get_telemetry`          | Read IPC latencies (P50/P99/EWMA), Pulse latency, scheduler jitter/misses, `/proc` CPU%        | Optional (`sampleName` supported) |
| `qnx_evaluate_sla`           | Verify telemetry against hard RT SLA thresholds                                                | Optional (`sampleName` supported) |
| `qnx_copilot_diagnose`       | Correlate IPC stalls, E3 starvation, Priority Inheritance speedup, and CPU hotspots            | Optional (`sampleName` supported) |
| `qnx_trigger_stress`         | Run bounded `SCHED_RR` stress (`prio=9` contention or `prio=10` E3 starvation)                 | Yes                               |
| `qnx_toggle_fault`           | Inject or clear 15 ms IPC handler fault stall                                                  | Yes                               |
| `qnx_run_prio_inversion_lab` | Run `PTHREAD_PRIO_NONE` vs `PTHREAD_PRIO_INHERIT` A/B lab on CPU 0                             | Yes                               |
| `qnx_reset_stats`            | Reset IPC histogram and scheduler deadline miss counters                                       | Yes                               |
| `qnx_validate_and_fix_build` | Validate and auto-fix QNX `.build` files (`io-pkt` -> `io-sock`, `/system/xbin`, `perms=0777`) | No                                |

## Configuration

Optional environment variables:

- `QNX_PULSE_TARGET` - default `http://127.0.0.1:8080`
- `PULSE_API_TOKEN` - sent as `X-Pulse-Token` if the QNX target agent requires auth

### VS Code (`.vscode/mcp.json`)

```json
{
  "servers": {
    "qnx-pulse-studio": {
      "type": "stdio",
      "command": "node",
      "args": ["${workspaceFolder}/mcp/qnx-pulse-mcp.mjs"],
      "env": {
        "QNX_PULSE_TARGET": "http://127.0.0.1:8080"
      }
    }
  }
}
```

### Claude Code / Gemini CLI (`settings.json`)

```json
{
  "mcpServers": {
    "qnx-pulse-studio": {
      "command": "node",
      "args": ["/absolute/path/to/qnx-pulse-studio/mcp/qnx-pulse-mcp.mjs"],
      "env": {
        "QNX_PULSE_TARGET": "http://127.0.0.1:8080"
      }
    }
  }
}
```

## Quick Smoke Test (Offline Sample)

```powershell
@'
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}
{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"qnx_copilot_diagnose","arguments":{"sampleName":"stress"}}}
'@ | node mcp\qnx-pulse-mcp.mjs
```
