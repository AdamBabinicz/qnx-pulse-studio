/*
 * qnxpulse_ctl.c - Native QNX 8.0 C CLI client for /dev/qnxpulse (devctl ABI v1)
 *
 * Usage:
 *   qnxpulse-ctl [--dev /dev/qnxpulse] [--json] --snapshot
 *   qnxpulse-ctl [--dev /dev/qnxpulse] [--json] --config
 *   qnxpulse-ctl [--dev /dev/qnxpulse] [--json] --stress <1..30>
 *   qnxpulse-ctl [--dev /dev/qnxpulse] [--json] --fault <on|off>
 *   qnxpulse-ctl [--dev /dev/qnxpulse] [--json] --reset
 */

#include "pulse_devctl.h"

#include <devctl.h>
#include <errno.h>
#include <fcntl.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#define DEFAULT_DEV_PATH "/dev/qnxpulse"

typedef enum {
    ACT_SNAPSHOT = 0,
    ACT_CONFIG,
    ACT_STRESS,
    ACT_FAULT,
    ACT_RESET
} ctl_action_t;

static void print_usage(const char *prog) {
    printf(
        "QNX Pulse Studio native devctl() CLI (ABI v%u)\n"
        "Usage: %s [options]\n\n"
        "Commands:\n"
        "  --snapshot            Query binary pulse_snapshot_t via DCMD_PULSE_GET_SNAPSHOT (default)\n"
        "  --config              Query agent limits via DCMD_PULSE_GET_CONFIG\n"
        "  --stress <sec>        Trigger SCHED_RR CPU stress (1..%u s) via DCMD_PULSE_SET_STRESS\n"
        "  --fault <on|off>      Toggle 15ms IPC stall fault via DCMD_PULSE_SET_FAULT\n"
        "  --reset               Reset /dev/qnxpulse read/devctl counters via DCMD_PULSE_RESET_COUNTERS\n\n"
        "Options:\n"
        "  --dev <path>          Device path (default: %s)\n"
        "  --json                Emit compact JSON output\n"
        "  -h, --help            Show this help message\n",
        (unsigned)PULSE_DEVCTL_ABI_VERSION,
        prog,
        (unsigned)PULSE_DEVCTL_MAX_STRESS_SEC,
        DEFAULT_DEV_PATH
    );
}

static void print_json_escaped(const char *s) {
    putchar('"');
    for (; *s != '\0'; s++) {
        unsigned char c = (unsigned char)*s;
        if (c == '"' || c == '\\') {
            putchar('\\');
            putchar((char)c);
        } else if (c == '\n') {
            fputs("\\n", stdout);
        } else if (c == '\r') {
            fputs("\\r", stdout);
        } else if (c == '\t') {
            fputs("\\t", stdout);
        } else if (c < 0x20U) {
            putchar(' ');
        } else {
            putchar((char)c);
        }
    }
    putchar('"');
}

static bool parse_u32_arg(const char *arg, uint32_t *out) {
    if (arg == NULL || arg[0] == '\0' || arg[0] == '-') {
        return false;
    }
    char *endp = NULL;
    errno = 0;
    unsigned long v = strtoul(arg, &endp, 10);
    if (errno != 0 || endp == arg || *endp != '\0' || v > 0xFFFFFFFFUL) {
        return false;
    }
    *out = (uint32_t)v;
    return true;
}

static int open_pulse_dev(const char *dev_path, int oflag) {
    int fd = open(dev_path, oflag);
    if (fd == -1) {
        fprintf(stderr, "qnxpulse-ctl: open(%s) failed: %s\n", dev_path, strerror(errno));
    }
    return fd;
}

static int cmd_snapshot(const char *dev_path, bool json_out) {
    int fd = open_pulse_dev(dev_path, O_RDONLY);
    if (fd == -1) {
        return 1;
    }

    pulse_snapshot_t snap;
    memset(&snap, 0, sizeof(snap));
    int rc = devctl(fd, DCMD_PULSE_GET_SNAPSHOT, &snap, sizeof(snap), NULL);
    close(fd);

    if (rc != EOK) {
        fprintf(stderr, "qnxpulse-ctl: DCMD_PULSE_GET_SNAPSHOT failed: %s\n", strerror(rc));
        return 1;
    }

    if (snap.abi_version != PULSE_DEVCTL_ABI_VERSION || snap.struct_size != (uint32_t)sizeof(snap)) {
        fprintf(stderr,
                "qnxpulse-ctl: ABI mismatch (agent v%u/%uB, client v%u/%zuB)\n",
                (unsigned)snap.abi_version, (unsigned)snap.struct_size,
                (unsigned)PULSE_DEVCTL_ABI_VERSION, sizeof(snap));
        return 2;
    }

    if (json_out) {
        printf("{");
        printf("\"abi_version\":%u,\"struct_size\":%u,",
               (unsigned)snap.abi_version, (unsigned)snap.struct_size);
        printf("\"agent_version\":");
        print_json_escaped(snap.agent_version);
        printf(",\"os_version\":");
        print_json_escaped(snap.os_version);
        printf(",\"arch\":");
        print_json_escaped(snap.arch);
        printf(",\"hostname\":");
        print_json_escaped(snap.hostname);
        printf(",\"uptime_sec\":%llu,\"cycles_per_sec\":%llu,",
               (unsigned long long)snap.uptime_sec,
               (unsigned long long)snap.cycles_per_sec);
        printf("\"ipc_samples\":%llu,\"ipc_avg_us\":%.3f,\"ipc_min_us\":%.3f,"
               "\"ipc_max_us\":%.3f,\"ipc_p99_us\":%.3f,",
               (unsigned long long)snap.ipc_samples,
               snap.ipc_latency_avg_us, snap.ipc_latency_min_us,
               snap.ipc_latency_max_us, snap.ipc_latency_p99_us);
        printf("\"rt_jitter_avg_us\":%.3f,\"rt_jitter_max_us\":%.3f,"
               "\"norm_jitter_avg_us\":%.3f,\"norm_jitter_max_us\":%.3f,",
               snap.rt_jitter_avg_us, snap.rt_jitter_max_us,
               snap.norm_jitter_avg_us, snap.norm_jitter_max_us);
        printf("\"resmgr_reads\":%u,\"devctl_calls\":%u,"
               "\"stress_active\":%s,\"stress_remaining_sec\":%u,"
               "\"fault_injected\":%s,\"proc_count\":%u,"
               "\"mem_free_kb\":%llu,\"mem_total_kb\":%llu}\n",
               (unsigned)snap.resmgr_reads, (unsigned)snap.devctl_calls,
               snap.stress_active ? "true" : "false",
               (unsigned)snap.stress_remaining_sec,
               snap.fault_injected ? "true" : "false",
               (unsigned)snap.proc_count,
               (unsigned long long)snap.mem_free_kb,
               (unsigned long long)snap.mem_total_kb);
        return 0;
    }

    printf("QNX Pulse Studio Snapshot (%s | devctl ABI v%u, %u bytes)\n",
           dev_path, (unsigned)snap.abi_version, (unsigned)snap.struct_size);
    printf("  Target:    %s (%s) | Host: %s | Agent: %s | Uptime: %llu s\n",
           snap.os_version, snap.arch, snap.hostname, snap.agent_version,
           (unsigned long long)snap.uptime_sec);
    printf("  IPC:       samples=%llu avg=%.2f us min=%.2f us max=%.2f us p99=%.2f us\n",
           (unsigned long long)snap.ipc_samples,
           snap.ipc_latency_avg_us, snap.ipc_latency_min_us,
           snap.ipc_latency_max_us, snap.ipc_latency_p99_us);
    printf("  Jitter:    SCHED_FIFO avg=%.2f us (max=%.2f us) | SCHED_OTHER avg=%.2f us (max=%.2f us)\n",
           snap.rt_jitter_avg_us, snap.rt_jitter_max_us,
           snap.norm_jitter_avg_us, snap.norm_jitter_max_us);
    printf("  Memory:    free=%llu KB / total=%llu KB | Procs=%u\n",
           (unsigned long long)snap.mem_free_kb,
           (unsigned long long)snap.mem_total_kb,
           (unsigned)snap.proc_count);
    printf("  ResMgr:    reads=%u devctl_calls=%u | stress=%s (%us) | fault=%s\n",
           (unsigned)snap.resmgr_reads, (unsigned)snap.devctl_calls,
           snap.stress_active ? "ACTIVE" : "IDLE",
           (unsigned)snap.stress_remaining_sec,
           snap.fault_injected ? "ON" : "OFF");
    return 0;
}

static int cmd_config(const char *dev_path, bool json_out) {
    int fd = open_pulse_dev(dev_path, O_RDONLY);
    if (fd == -1) {
        return 1;
    }

    pulse_config_t cfg;
    memset(&cfg, 0, sizeof(cfg));
    int rc = devctl(fd, DCMD_PULSE_GET_CONFIG, &cfg, sizeof(cfg), NULL);
    close(fd);

    if (rc != EOK) {
        fprintf(stderr, "qnxpulse-ctl: DCMD_PULSE_GET_CONFIG failed: %s\n", strerror(rc));
        return 1;
    }

    if (json_out) {
        printf("{\"abi_version\":%u,\"struct_size\":%u,\"max_stress_sec\":%u,"
               "\"max_procs\":%u,\"status_max_bytes\":%u,\"reply_max_bytes\":%u,"
               "\"agent_version\":",
               (unsigned)cfg.abi_version, (unsigned)cfg.struct_size,
               (unsigned)cfg.max_stress_sec, (unsigned)cfg.max_procs,
               (unsigned)cfg.status_max_bytes, (unsigned)cfg.reply_max_bytes);
        print_json_escaped(cfg.agent_version);
        printf(",\"dev_path\":");
        print_json_escaped(cfg.dev_path);
        printf("}\n");
        return 0;
    }

    printf("QNX Pulse Studio Config (%s | ABI v%u, %u bytes)\n",
           cfg.dev_path, (unsigned)cfg.abi_version, (unsigned)cfg.struct_size);
    printf("  Agent:     %s\n", cfg.agent_version);
    printf("  Limits:    max_stress=%u s | max_procs=%u | status_buf=%u B | reply_buf=%u B\n",
           (unsigned)cfg.max_stress_sec, (unsigned)cfg.max_procs,
           (unsigned)cfg.status_max_bytes, (unsigned)cfg.reply_max_bytes);
    return 0;
}

static int cmd_set_stress(const char *dev_path, uint32_t seconds, bool json_out) {
    int fd = open_pulse_dev(dev_path, O_RDWR);
    if (fd == -1) {
        return 1;
    }

    pulse_control_t ctl;
    memset(&ctl, 0, sizeof(ctl));
    ctl.value = seconds;

    int rc = devctl(fd, DCMD_PULSE_SET_STRESS, &ctl, sizeof(ctl), NULL);
    close(fd);

    if (rc != EOK) {
        fprintf(stderr, "qnxpulse-ctl: DCMD_PULSE_SET_STRESS failed: %s\n", strerror(rc));
        return 1;
    }

    if (json_out) {
        printf("{\"ok\":true,\"command\":\"stress\",\"applied_sec\":%u,"
               "\"status\":%u,\"deadline_uptime_sec\":%llu}\n",
               (unsigned)ctl.value, (unsigned)ctl.status,
               (unsigned long long)ctl.deadline_uptime_sec);
    } else {
        printf("Stress triggered via devctl(%s): duration=%u s (deadline uptime=%llu s)\n",
               dev_path, (unsigned)ctl.value,
               (unsigned long long)ctl.deadline_uptime_sec);
    }
    return 0;
}

static int cmd_set_fault(const char *dev_path, bool enable, bool json_out) {
    int fd = open_pulse_dev(dev_path, O_RDWR);
    if (fd == -1) {
        return 1;
    }

    pulse_control_t ctl;
    memset(&ctl, 0, sizeof(ctl));
    ctl.value = enable ? 1U : 0U;

    int rc = devctl(fd, DCMD_PULSE_SET_FAULT, &ctl, sizeof(ctl), NULL);
    close(fd);

    if (rc != EOK) {
        fprintf(stderr, "qnxpulse-ctl: DCMD_PULSE_SET_FAULT failed: %s\n", strerror(rc));
        return 1;
    }

    if (json_out) {
        printf("{\"ok\":true,\"command\":\"fault\",\"fault_injected\":%s,\"status\":%u}\n",
               (ctl.value != 0U) ? "true" : "false", (unsigned)ctl.status);
    } else {
        printf("Fault injection %s via devctl(%s)\n",
               (ctl.value != 0U) ? "ENABLED" : "DISABLED", dev_path);
    }
    return 0;
}

static int cmd_reset(const char *dev_path, bool json_out) {
    int fd = open_pulse_dev(dev_path, O_RDWR);
    if (fd == -1) {
        return 1;
    }

    int rc = devctl(fd, DCMD_PULSE_RESET_COUNTERS, NULL, 0, NULL);
    close(fd);

    if (rc != EOK) {
        fprintf(stderr, "qnxpulse-ctl: DCMD_PULSE_RESET_COUNTERS failed: %s\n", strerror(rc));
        return 1;
    }

    if (json_out) {
        printf("{\"ok\":true,\"command\":\"reset\"}\n");
    } else {
        printf("Resource manager counters reset via devctl(%s)\n", dev_path);
    }
    return 0;
}

int main(int argc, char **argv) {
    const char *dev_path = DEFAULT_DEV_PATH;
    bool json_out = false;
    ctl_action_t action = ACT_SNAPSHOT;
    uint32_t stress_sec = 10U;
    bool fault_enable = false;

    for (int i = 1; i < argc; i++) {
        if (strcmp(argv[i], "-h") == 0 || strcmp(argv[i], "--help") == 0) {
            print_usage(argv[0]);
            return 0;
        } else if (strcmp(argv[i], "--json") == 0) {
            json_out = true;
        } else if (strcmp(argv[i], "--snapshot") == 0) {
            action = ACT_SNAPSHOT;
        } else if (strcmp(argv[i], "--config") == 0) {
            action = ACT_CONFIG;
        } else if (strcmp(argv[i], "--reset") == 0) {
            action = ACT_RESET;
        } else if (strcmp(argv[i], "--dev") == 0) {
            if (i + 1 >= argc) {
                fprintf(stderr, "Missing value for --dev\n");
                return 2;
            }
            dev_path = argv[++i];
        } else if (strcmp(argv[i], "--stress") == 0) {
            if (i + 1 >= argc || !parse_u32_arg(argv[i + 1], &stress_sec)) {
                fprintf(stderr, "Invalid or missing seconds for --stress\n");
                return 2;
            }
            i++;
            action = ACT_STRESS;
        } else if (strcmp(argv[i], "--fault") == 0) {
            if (i + 1 >= argc) {
                fprintf(stderr, "Missing value for --fault (expected on|off)\n");
                return 2;
            }
            const char *val = argv[++i];
            if (strcmp(val, "on") == 0 || strcmp(val, "1") == 0 || strcmp(val, "true") == 0) {
                fault_enable = true;
            } else if (strcmp(val, "off") == 0 || strcmp(val, "0") == 0 || strcmp(val, "false") == 0) {
                fault_enable = false;
            } else {
                fprintf(stderr, "Invalid --fault value '%s' (expected on|off)\n", val);
                return 2;
            }
            action = ACT_FAULT;
        } else {
            fprintf(stderr, "Unknown option: %s\n", argv[i]);
            print_usage(argv[0]);
            return 2;
        }
    }

    switch (action) {
    case ACT_SNAPSHOT:
        return cmd_snapshot(dev_path, json_out);
    case ACT_CONFIG:
        return cmd_config(dev_path, json_out);
    case ACT_STRESS:
        return cmd_set_stress(dev_path, stress_sec, json_out);
    case ACT_FAULT:
        return cmd_set_fault(dev_path, fault_enable, json_out);
    case ACT_RESET:
        return cmd_reset(dev_path, json_out);
    default:
        return 2;
    }
}