/*
 * resmgr.c - /dev/qnxpulse resource manager for QNX Neutrino 8.0
 *
 * Implements:
 *   1. Per-open OCB (iofunc_ocb_calloc/free) for thread-safe, reentrant reads
 *      and heap-backed devctl() reply buffers (no stack dangling pointers).
 *   2. Binary devctl() ABI v1 (see pulse_devctl.h).
 *   3. Backward-compatible shell interface:
 *      cat /dev/qnxpulse
 *      echo stress > /dev/qnxpulse | echo "stress 5" > /dev/qnxpulse
 *      echo "fault on" > /dev/qnxpulse | echo "fault off" > /dev/qnxpulse
 *      echo reset > /dev/qnxpulse
 */

typedef struct pulse_ocb_s pulse_dev_ocb_t;
#define IOFUNC_OCB_T pulse_dev_ocb_t
#define RESMGR_OCB_T pulse_dev_ocb_t

#include "pulse_agent.h"

#include <errno.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/dispatch.h>
#include <sys/iofunc.h>
#include <sys/resmgr.h>
#include <sys/slog2.h>
#include <unistd.h>

#include "pulse_devctl.h"

typedef union {
    pulse_snapshot_t snap;
    pulse_config_t   cfg;
    pulse_control_t  ctl;
} pulse_devctl_reply_buf_t;

struct pulse_ocb_s {
    iofunc_ocb_t             hdr;        /* MUST stay the first member */
    char                     status[PULSE_DEVCTL_STATUS_MAX];
    size_t                   status_len;
    uint32_t                 reads;
    pulse_devctl_reply_buf_t reply_buf;  /* Per-client devctl reply buffer */
};

static resmgr_connect_funcs_t g_connect_funcs;
static iofunc_funcs_t         g_fs_funcs;
static resmgr_io_funcs_t      g_io_funcs;
static iofunc_attr_t          g_attr;
static iofunc_mount_t         g_mount;
static uint32_t               g_devctl_calls = 0;

size_t pulse_format_dev_status(char *buf, size_t max_len) {
    if (buf == NULL || max_len == 0) {
        return 0;
    }

    pulse_telemetry_t snap;
    uint32_t devctl_calls = 0;
    pthread_mutex_lock(&g_pulse.lock);
    snap = g_pulse.telemetry;
    devctl_calls = g_devctl_calls;
    pthread_mutex_unlock(&g_pulse.lock);

    int written = snprintf(
        buf, max_len,
        "QNX Pulse Studio Resource Manager (%s)\n"
        "Target: %s (%s) | Host: %s | Uptime: %llu s\n"
        "IPC MsgSend/Reply: samples=%llu avg=%.2f us min=%.2f us max=%.2f us p99=%.2f us\n"
        "Scheduler Jitter: SCHED_FIFO avg=%.2f us (max=%.2f us) | SCHED_OTHER avg=%.2f us (max=%.2f us)\n"
        "Memory: free=%llu KB / total=%llu KB | Procs=%u | Reads=%u | devctl=%u (abi v%u)\n"
        "Controls: stress=%s (%us left) | fault_injected=%s\n"
        "Commands: devctl(DCMD_PULSE_*) | write \"stress\" / \"stress <n>\" / \"fault on\" / \"fault off\" / \"reset\"\n",
        PULSE_DEV_PATH,
        snap.os_version[0] ? snap.os_version : "QNX 8.0",
        snap.arch[0] ? snap.arch : "x86_64",
        snap.hostname[0] ? snap.hostname : "qnx-target",
        (unsigned long long)snap.uptime_sec,
        (unsigned long long)snap.ipc_samples,
        snap.ipc_latency_avg_us,
        snap.ipc_latency_min_us,
        snap.ipc_latency_max_us,
        snap.ipc_latency_p99_us,
        snap.rt_jitter_avg_us,
        snap.rt_jitter_max_us,
        snap.norm_jitter_avg_us,
        snap.norm_jitter_max_us,
        (unsigned long long)snap.mem_free_kb,
        (unsigned long long)snap.mem_total_kb,
        snap.proc_count,
        snap.resmgr_reads,
        devctl_calls,
        (unsigned)PULSE_DEVCTL_ABI_VERSION,
        snap.stress_active ? "ACTIVE" : "IDLE",
        snap.stress_remaining_sec,
        snap.fault_injected ? "ON" : "OFF"
    );

    if (written < 0) {
        buf[0] = '\0';
        return 0;
    }
    if ((size_t)written >= max_len) {
        return max_len - 1U;
    }
    return (size_t)written;
}

static pulse_dev_ocb_t *pulse_ocb_calloc(resmgr_context_t *ctp, IOFUNC_ATTR_T *attr) {
    (void)ctp;

    pulse_dev_ocb_t *ocb = (pulse_dev_ocb_t *)calloc(1, sizeof(*ocb));
    if (ocb == NULL) {
        return NULL;
    }
    ocb->hdr.attr = attr;
    ocb->status_len = 0;
    ocb->reads = 0;
    return ocb;
}

static void pulse_ocb_free(pulse_dev_ocb_t *ocb) {
    free(ocb);
}

static int pulse_io_read(resmgr_context_t *ctp, io_read_t *msg, RESMGR_OCB_T *ocb) {
    int status = iofunc_read_verify(ctp, msg, (iofunc_ocb_t *)ocb, NULL);
    if (status != EOK) {
        return status;
    }

    if ((msg->i.xtype & _IO_XTYPE_MASK) != _IO_XTYPE_NONE) {
        return ENOSYS;
    }

    if (ocb->hdr.offset == 0) {
        pthread_mutex_lock(&g_pulse.lock);
        g_pulse.telemetry.resmgr_reads++;
        pthread_mutex_unlock(&g_pulse.lock);

        ocb->reads++;
        ocb->status_len = pulse_format_dev_status(ocb->status, sizeof(ocb->status));
    }

    off_t offset = ocb->hdr.offset;
    if (offset < 0 || (size_t)offset >= ocb->status_len) {
        _IO_SET_READ_NBYTES(ctp, 0);
        return _RESMGR_NPARTS(0);
    }

    size_t nleft = ocb->status_len - (size_t)offset;
    size_t req_bytes = (size_t)_IO_READ_GET_NBYTES(msg);
    size_t nbytes = (req_bytes < nleft) ? req_bytes : nleft;

    if (nbytes == 0) {
        _IO_SET_READ_NBYTES(ctp, 0);
        return _RESMGR_NPARTS(0);
    }

    SETIOV(ctp->iov, ocb->status + offset, nbytes);
    _IO_SET_READ_NBYTES(ctp, (int)nbytes);
    ocb->hdr.offset += (off_t)nbytes;
    return _RESMGR_NPARTS(1);
}

static int pulse_io_write(resmgr_context_t *ctp, io_write_t *msg, RESMGR_OCB_T *ocb) {
    int status = iofunc_write_verify(ctp, msg, (iofunc_ocb_t *)ocb, NULL);
    if (status != EOK) {
        return status;
    }

    if ((msg->i.xtype & _IO_XTYPE_MASK) != _IO_XTYPE_NONE) {
        return ENOSYS;
    }

    size_t nbytes = (size_t)_IO_WRITE_GET_NBYTES(msg);
    char cmd[128];
    size_t copy_len = (nbytes < (sizeof(cmd) - 1U)) ? nbytes : (sizeof(cmd) - 1U);

    if (copy_len > 0) {
        if (resmgr_msgread(ctp, cmd, copy_len, sizeof(msg->i)) == -1) {
            return errno;
        }
    }
    cmd[copy_len] = '\0';

    while (copy_len > 0 && (cmd[copy_len - 1U] == '\n' || cmd[copy_len - 1U] == '\r')) {
        cmd[--copy_len] = '\0';
    }

    if (strcmp(cmd, "stress") == 0) {
        pulse_trigger_stress(10);
    } else if (strncmp(cmd, "stress ", 7) == 0) {
        unsigned seconds = 10;
        if (sscanf(cmd + 7, "%u", &seconds) != 1 || seconds == 0U) {
            seconds = 10;
        }
        pulse_trigger_stress((uint32_t)seconds);
    } else if (strcmp(cmd, "fault on") == 0) {
        pulse_set_fault(true);
    } else if (strcmp(cmd, "fault off") == 0) {
        pulse_set_fault(false);
    } else if (strcmp(cmd, "reset") == 0) {
        pthread_mutex_lock(&g_pulse.lock);
        g_pulse.telemetry.resmgr_reads = 0;
        g_devctl_calls = 0;
        pthread_mutex_unlock(&g_pulse.lock);
        pulse_log(SLOG2_INFO, "Counters reset via write(%s)", PULSE_DEV_PATH);
    } else if (copy_len > 0) {
        pulse_log(SLOG2_INFO, "Unknown command written to %s: %s", PULSE_DEV_PATH, cmd);
    }

    _IO_SET_WRITE_NBYTES(ctp, (int)nbytes);
    if (nbytes > 0) {
        ocb->hdr.attr->flags |= IOFUNC_ATTR_MTIME | IOFUNC_ATTR_CTIME;
    }

    return EOK;
}

static int pulse_devctl_reply(resmgr_context_t *ctp, io_devctl_t *msg,
                              void *ocb_payload, size_t len) {
    if ((sizeof(msg->o) + len) > (size_t)PULSE_DEVCTL_REPLY_MAX) {
        return ENOMEM;
    }

    memset(&msg->o, 0, sizeof(msg->o));
    msg->o.nbytes = (int32_t)len;

    SETIOV(ctp->iov, &msg->o, sizeof(msg->o));
    SETIOV(ctp->iov + 1, ocb_payload, len);
    return _RESMGR_NPARTS(2);
}

static void pulse_build_snapshot(pulse_snapshot_t *out) {
    pulse_telemetry_t snap;
    uint32_t devctl_calls = 0;

    pthread_mutex_lock(&g_pulse.lock);
    snap = g_pulse.telemetry;
    devctl_calls = g_devctl_calls;
    pthread_mutex_unlock(&g_pulse.lock);

    memset(out, 0, sizeof(*out));
    out->abi_version = PULSE_DEVCTL_ABI_VERSION;
    out->struct_size = (uint32_t)sizeof(*out);

    out->timestamp_ms = snap.timestamp_ms;
    out->uptime_sec = snap.uptime_sec;
    out->cycles_per_sec = snap.cycles_per_sec;

    out->ipc_samples = snap.ipc_samples;
    out->ipc_latency_avg_us = snap.ipc_latency_avg_us;
    out->ipc_latency_min_us = snap.ipc_latency_min_us;
    out->ipc_latency_max_us = snap.ipc_latency_max_us;
    out->ipc_latency_p99_us = snap.ipc_latency_p99_us;

    out->rt_jitter_avg_us = snap.rt_jitter_avg_us;
    out->rt_jitter_max_us = snap.rt_jitter_max_us;
    out->norm_jitter_avg_us = snap.norm_jitter_avg_us;
    out->norm_jitter_max_us = snap.norm_jitter_max_us;

    out->resmgr_reads = snap.resmgr_reads;
    out->devctl_calls = devctl_calls;
    out->stress_active = snap.stress_active;
    out->stress_remaining_sec = snap.stress_remaining_sec;
    out->fault_injected = snap.fault_injected;
    out->proc_count = snap.proc_count;

    out->mem_free_kb = snap.mem_free_kb;
    out->mem_total_kb = snap.mem_total_kb;

    snprintf(out->os_version, sizeof(out->os_version), "%.31s", snap.os_version);
    snprintf(out->arch, sizeof(out->arch), "%.31s", snap.arch);
    snprintf(out->hostname, sizeof(out->hostname), "%.63s", snap.hostname);
    snprintf(out->agent_version, sizeof(out->agent_version), "%.15s", PULSE_AGENT_VERSION);
}

static void pulse_build_config(pulse_config_t *out) {
    memset(out, 0, sizeof(*out));
    out->abi_version = PULSE_DEVCTL_ABI_VERSION;
    out->struct_size = (uint32_t)sizeof(*out);
    out->max_stress_sec = PULSE_DEVCTL_MAX_STRESS_SEC;
    out->max_procs = PULSE_MAX_PROCS;
    out->status_max_bytes = PULSE_DEVCTL_STATUS_MAX;
    out->reply_max_bytes = PULSE_DEVCTL_REPLY_MAX;

    snprintf(out->agent_version, sizeof(out->agent_version), "%.15s", PULSE_AGENT_VERSION);
    snprintf(out->dev_path, sizeof(out->dev_path), "%.31s", PULSE_DEV_PATH);
}

static int pulse_io_devctl(resmgr_context_t *ctp, io_devctl_t *msg, RESMGR_OCB_T *ocb) {
    int status = iofunc_devctl_default(ctp, msg, (iofunc_ocb_t *)ocb);
    if (status != _RESMGR_DEFAULT) {
        return status;
    }

    const size_t client_size = PULSE_DEVCTL_SIZE(msg->i.dcmd);

    switch (msg->i.dcmd) {
    case DCMD_PULSE_GET_SNAPSHOT:
        if (client_size < sizeof(pulse_snapshot_t)) {
            return EINVAL;
        }
        pthread_mutex_lock(&g_pulse.lock);
        g_devctl_calls++;
        pthread_mutex_unlock(&g_pulse.lock);

        pulse_build_snapshot(&ocb->reply_buf.snap);
        return pulse_devctl_reply(ctp, msg, &ocb->reply_buf.snap, sizeof(ocb->reply_buf.snap));

    case DCMD_PULSE_GET_CONFIG:
        if (client_size < sizeof(pulse_config_t)) {
            return EINVAL;
        }
        pthread_mutex_lock(&g_pulse.lock);
        g_devctl_calls++;
        pthread_mutex_unlock(&g_pulse.lock);

        pulse_build_config(&ocb->reply_buf.cfg);
        return pulse_devctl_reply(ctp, msg, &ocb->reply_buf.cfg, sizeof(ocb->reply_buf.cfg));

    case DCMD_PULSE_SET_STRESS: {
        if (msg->i.nbytes < (int32_t)sizeof(pulse_control_t) ||
            client_size < sizeof(pulse_control_t)) {
            return EINVAL;
        }
        pthread_mutex_lock(&g_pulse.lock);
        g_devctl_calls++;
        pthread_mutex_unlock(&g_pulse.lock);

        pulse_control_t *ctl = &ocb->reply_buf.ctl;
        memcpy(ctl, _DEVCTL_DATA(msg->i), sizeof(*ctl));

        uint32_t seconds = ctl->value;
        if (seconds == 0U) {
            seconds = 10U;
        }
        if (seconds > PULSE_DEVCTL_MAX_STRESS_SEC) {
            seconds = PULSE_DEVCTL_MAX_STRESS_SEC;
        }

        pulse_trigger_stress(seconds);

        ctl->value = seconds;
        ctl->status = 0U;
        ctl->deadline_uptime_sec = pulse_uptime_sec() + (uint64_t)seconds;
        return pulse_devctl_reply(ctp, msg, ctl, sizeof(*ctl));
    }

    case DCMD_PULSE_SET_FAULT: {
        if (msg->i.nbytes < (int32_t)sizeof(pulse_control_t) ||
            client_size < sizeof(pulse_control_t)) {
            return EINVAL;
        }
        pthread_mutex_lock(&g_pulse.lock);
        g_devctl_calls++;
        pthread_mutex_unlock(&g_pulse.lock);

        pulse_control_t *ctl = &ocb->reply_buf.ctl;
        memcpy(ctl, _DEVCTL_DATA(msg->i), sizeof(*ctl));

        pulse_set_fault(ctl->value != 0U);

        ctl->value = (ctl->value != 0U) ? 1U : 0U;
        ctl->status = 0U;
        ctl->deadline_uptime_sec = 0ULL;
        return pulse_devctl_reply(ctp, msg, ctl, sizeof(*ctl));
    }

    case DCMD_PULSE_RESET_COUNTERS:
        pthread_mutex_lock(&g_pulse.lock);
        g_pulse.telemetry.resmgr_reads = 0;
        g_devctl_calls = 0;
        pthread_mutex_unlock(&g_pulse.lock);

        pulse_log(SLOG2_INFO, "Counters reset via devctl(%s)", PULSE_DEV_PATH);
        memset(&msg->o, 0, sizeof(msg->o));
        return _RESMGR_PTR(ctp, &msg->o, sizeof(msg->o));

    default:
        return ENOSYS;
    }
}

static void *resmgr_loop_thread(void *arg) {
    dispatch_context_t *ctp = (dispatch_context_t *)arg;
    while (g_pulse.running) {
        dispatch_context_t *next = dispatch_block(ctp);
        if (next == NULL) {
            if (errno == EINTR) {
                continue;
            }
            pulse_log(SLOG2_ERROR, "resmgr dispatch_block failed: %s", strerror(errno));
            break;
        }
        ctp = next;
        dispatch_handler(ctp);
    }
    return NULL;
}

int pulse_resmgr_start(void) {
    dispatch_t *dpp = dispatch_create();
    if (dpp == NULL) {
        pulse_log(SLOG2_ERROR, "dispatch_create failed: %s", strerror(errno));
        return -1;
    }

    resmgr_attr_t resmgr_attr;
    memset(&resmgr_attr, 0, sizeof(resmgr_attr));
    resmgr_attr.nparts_max = 2;
    resmgr_attr.msg_max_size = PULSE_DEVCTL_REPLY_MAX;

    iofunc_func_init(_RESMGR_CONNECT_NFUNCS, &g_connect_funcs,
                     _RESMGR_IO_NFUNCS, &g_io_funcs);
    g_io_funcs.read = pulse_io_read;
    g_io_funcs.write = pulse_io_write;
    g_io_funcs.devctl = pulse_io_devctl;

    memset(&g_fs_funcs, 0, sizeof(g_fs_funcs));
    g_fs_funcs.nfuncs = _IOFUNC_NFUNCS;
    g_fs_funcs.ocb_calloc = pulse_ocb_calloc;
    g_fs_funcs.ocb_free = pulse_ocb_free;

    memset(&g_mount, 0, sizeof(g_mount));
    g_mount.blocksize = 512;
    g_mount.funcs = &g_fs_funcs;

    iofunc_attr_init(&g_attr, S_IFNAM | 0666, 0, 0);
    g_attr.mount = &g_mount;
    g_attr.nbytes = 0;

    int id = resmgr_attach(dpp, &resmgr_attr, PULSE_DEV_PATH, _FTYPE_ANY, 0,
                           &g_connect_funcs, &g_io_funcs, &g_attr);
    if (id == -1) {
        pulse_log(SLOG2_ERROR, "resmgr_attach(%s) failed: %s", PULSE_DEV_PATH, strerror(errno));
        dispatch_destroy(dpp);
        return -1;
    }

    dispatch_context_t *ctp = dispatch_context_alloc(dpp);
    if (ctp == NULL) {
        pulse_log(SLOG2_ERROR, "dispatch_context_alloc failed");
        dispatch_destroy(dpp);
        return -1;
    }

    pthread_t tid;
    if (pthread_create(&tid, NULL, resmgr_loop_thread, ctp) != 0) {
        pulse_log(SLOG2_ERROR, "Failed to spawn resmgr thread: %s", strerror(errno));
        return -1;
    }
    pthread_detach(tid);

    pulse_log(SLOG2_INFO,
              "QNX Resource Manager attached at %s (OCB + devctl ABI v%u, %zuB snapshot)",
              PULSE_DEV_PATH, (unsigned)PULSE_DEVCTL_ABI_VERSION,
              sizeof(pulse_snapshot_t));
    return 0;
}