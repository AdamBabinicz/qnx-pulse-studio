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

static resmgr_connect_funcs_t g_connect_funcs;
static resmgr_io_funcs_t      g_io_funcs;
static iofunc_attr_t          g_attr;
static char                   g_read_buf[1024];
static size_t                 g_read_len = 0;

size_t pulse_format_dev_status(char *buf, size_t max_len) {
    if (buf == NULL || max_len == 0) {
        return 0;
    }

    pulse_telemetry_t snap;
    pthread_mutex_lock(&g_pulse.lock);
    snap = g_pulse.telemetry;
    pthread_mutex_unlock(&g_pulse.lock);

    int written = snprintf(
        buf, max_len,
        "QNX Pulse Studio Resource Manager (%s)\n"
        "Target: %s (%s) | Host: %s | Uptime: %llu s\n"
        "IPC MsgSend/Reply: samples=%llu avg=%.2f us min=%.2f us max=%.2f us p99=%.2f us\n"
        "Scheduler Jitter: SCHED_FIFO avg=%.2f us (max=%.2f us) | SCHED_OTHER avg=%.2f us (max=%.2f us)\n"
        "Memory: free=%llu KB / total=%llu KB | Procs=%u | Reads=%u\n"
        "Controls: stress=%s (%us left) | fault_injected=%s\n"
        "Write commands: echo stress > %s | echo \"fault on\" > %s | echo \"fault off\" > %s\n",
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
        snap.stress_active ? "ACTIVE" : "IDLE",
        snap.stress_remaining_sec,
        snap.fault_injected ? "ON" : "OFF",
        PULSE_DEV_PATH, PULSE_DEV_PATH, PULSE_DEV_PATH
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

static int pulse_io_read(resmgr_context_t *ctp, io_read_t *msg, RESMGR_OCB_T *raw_ocb) {
    iofunc_ocb_t *ocb = (iofunc_ocb_t *)raw_ocb;
    int status = iofunc_read_verify(ctp, msg, ocb, NULL);
    if (status != EOK) {
        return status;
    }

    if ((msg->i.xtype & _IO_XTYPE_MASK) != _IO_XTYPE_NONE) {
        return ENOSYS;
    }

    if (ocb->offset == 0) {
        pthread_mutex_lock(&g_pulse.lock);
        g_pulse.telemetry.resmgr_reads++;
        pthread_mutex_unlock(&g_pulse.lock);

        g_read_len = pulse_format_dev_status(g_read_buf, sizeof(g_read_buf));
    }

    if (ocb->offset < 0 || (size_t)ocb->offset >= g_read_len) {
        _IO_SET_READ_NBYTES(ctp, 0);
        return _RESMGR_NPARTS(0);
    }

    size_t nleft = g_read_len - (size_t)ocb->offset;
    size_t req_bytes = (size_t)_IO_READ_GET_NBYTES(msg);
    size_t nbytes = (req_bytes < nleft) ? req_bytes : nleft;

    if (nbytes > 0) {
        SETIOV(ctp->iov, g_read_buf + ocb->offset, nbytes);
        _IO_SET_READ_NBYTES(ctp, (int)nbytes);
        ocb->offset += (off_t)nbytes;
        return _RESMGR_NPARTS(1);
    }

    _IO_SET_READ_NBYTES(ctp, 0);
    return _RESMGR_NPARTS(0);
}

static int pulse_io_write(resmgr_context_t *ctp, io_write_t *msg, RESMGR_OCB_T *raw_ocb) {
    iofunc_ocb_t *ocb = (iofunc_ocb_t *)raw_ocb;
    int status = iofunc_write_verify(ctp, msg, ocb, NULL);
    if (status != EOK) {
        return status;
    }

    int xtype = msg->i.xtype & _IO_XTYPE_MASK;
    if (xtype != _IO_XTYPE_NONE) {
        return ENOSYS;
    }

    size_t nbytes = (size_t)_IO_WRITE_GET_NBYTES(msg);
    char cmd[128];
    size_t copy_len = (nbytes < sizeof(cmd) - 1U) ? nbytes : (sizeof(cmd) - 1U);

    if (copy_len > 0) {
        if (resmgr_msgread(ctp, cmd, copy_len, sizeof(msg->i)) == -1) {
            return errno;
        }
    }
    cmd[copy_len] = '\0';

    if (strstr(cmd, "stress") != NULL) {
        pulse_trigger_stress(10);
    } else if (strstr(cmd, "fault on") != NULL) {
        pulse_set_fault(true);
    } else if (strstr(cmd, "fault off") != NULL) {
        pulse_set_fault(false);
    } else if (copy_len > 0) {
        pulse_log(SLOG2_INFO, "Unknown command written to %s: %s", PULSE_DEV_PATH, cmd);
    }

    _IO_SET_WRITE_NBYTES(ctp, (int)nbytes);
    if (nbytes > 0) {
        ocb->attr->flags |= IOFUNC_ATTR_MTIME | IOFUNC_ATTR_CTIME;
        ocb->offset += (off_t)nbytes;
    }

    return EOK;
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
    resmgr_attr.nparts_max = 1;
    resmgr_attr.msg_max_size = 2048;

    iofunc_func_init(_RESMGR_CONNECT_NFUNCS, &g_connect_funcs,
                     _RESMGR_IO_NFUNCS, &g_io_funcs);
    g_io_funcs.read = pulse_io_read;
    g_io_funcs.write = pulse_io_write;

    iofunc_attr_init(&g_attr, S_IFNAM | 0666, 0, 0);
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

    pulse_log(SLOG2_INFO, "QNX Resource Manager attached at %s", PULSE_DEV_PATH);
    return 0;
}