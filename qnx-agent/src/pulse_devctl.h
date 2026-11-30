#ifndef PULSE_DEVCTL_H
#define PULSE_DEVCTL_H

/*
 * pulse_devctl.h - binary devctl() ABI for /dev/qnxpulse
 *
 * Single source of truth shared by:
 *   - the target Resource Manager  (qnx-agent/src/resmgr.c)
 *   - any QNX-side client          (CLI tools, test harnesses, shell utilities)
 */

#include <devctl.h>     /* __DIOF(), __DIOT(), __DIOTF(), __DION() */
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define PULSE_DEVCTL_CLASS            'Q'
#define PULSE_DEVCTL_ABI_VERSION      1u
#define PULSE_DEVCTL_MAX_STRESS_SEC   30u
#define PULSE_DEVCTL_STATUS_MAX       1024u
#define PULSE_DEVCTL_REPLY_MAX        2048u

/*
 * QNX <devctl.h> dcmd bit layout:
 *   bits  0..7   cmd
 *   bits  8..15  class
 *   bits 16..29  sizeof(data)   (14 bits -> max 16383 bytes)
 *   bits 30..31  direction (_POSIX_DEVDIR_FROM / _POSIX_DEVDIR_TO)
 */
#define PULSE_DEVCTL_SIZE_MASK        0x3FFFu
#define PULSE_DEVCTL_MAX_PAYLOAD      16383u

#define PULSE_DEVCTL_SIZE(dcmd) \
    ((size_t)(((uint32_t)(dcmd) >> 16) & PULSE_DEVCTL_SIZE_MASK))

/* ------------------------------------------------------------------------ */
/* DCMD_PULSE_GET_SNAPSHOT                                                  */
/* ------------------------------------------------------------------------ */

typedef struct {
    uint32_t abi_version;          /* PULSE_DEVCTL_ABI_VERSION of the agent  */
    uint32_t struct_size;          /* sizeof(pulse_snapshot_t) as built      */

    uint64_t timestamp_ms;
    uint64_t uptime_sec;
    uint64_t cycles_per_sec;       /* SYSPAGE_ENTRY(qtime)->cycles_per_sec   */

    /* Native MsgSend/MsgReply round trip, microseconds */
    uint64_t ipc_samples;
    double   ipc_latency_avg_us;
    double   ipc_latency_min_us;
    double   ipc_latency_max_us;
    double   ipc_latency_p99_us;

    /* 10 ms periodic wakeup deviation, microseconds */
    double   rt_jitter_avg_us;
    double   rt_jitter_max_us;
    double   norm_jitter_avg_us;
    double   norm_jitter_max_us;

    /* Controls / counters (6 x uint32_t = 24B, naturally 8-byte aligned) */
    uint32_t resmgr_reads;         /* read() calls on the device             */
    uint32_t devctl_calls;         /* devctl() calls handled by the device   */
    uint32_t stress_active;
    uint32_t stress_remaining_sec;
    uint32_t fault_injected;
    uint32_t proc_count;

    /* System memory */
    uint64_t mem_free_kb;
    uint64_t mem_total_kb;

    /* Target metadata (NUL-terminated) */
    char     os_version[32];
    char     arch[32];
    char     hostname[64];
    char     agent_version[16];
} pulse_snapshot_t;

/* ------------------------------------------------------------------------ */
/* DCMD_PULSE_SET_STRESS / DCMD_PULSE_SET_FAULT (__DIOTF)                   */
/* ------------------------------------------------------------------------ */

typedef struct {
    uint32_t value;                /* in : seconds (stress) / 0|1 (fault)
                                      out: value actually applied           */
    uint32_t status;               /* out: 0 = applied, otherwise an errno   */
    uint64_t deadline_uptime_sec;  /* out: 0 for fault, end of stress window */
} pulse_control_t;

/* ------------------------------------------------------------------------ */
/* DCMD_PULSE_GET_CONFIG                                                    */
/* ------------------------------------------------------------------------ */

typedef struct {
    uint32_t abi_version;
    uint32_t struct_size;
    uint32_t max_stress_sec;
    uint32_t max_procs;
    uint32_t status_max_bytes;
    uint32_t reply_max_bytes;
    char     agent_version[16];
    char     dev_path[32];
} pulse_config_t;

/* ------------------------------------------------------------------------ */
/* Command codes                                                            */
/* ------------------------------------------------------------------------ */

#define DCMD_PULSE_GET_SNAPSHOT   __DIOF (PULSE_DEVCTL_CLASS, 1, pulse_snapshot_t)
#define DCMD_PULSE_SET_STRESS     __DIOTF(PULSE_DEVCTL_CLASS, 2, pulse_control_t)
#define DCMD_PULSE_SET_FAULT      __DIOTF(PULSE_DEVCTL_CLASS, 3, pulse_control_t)
#define DCMD_PULSE_GET_CONFIG     __DIOF (PULSE_DEVCTL_CLASS, 4, pulse_config_t)
#define DCMD_PULSE_RESET_COUNTERS __DION (PULSE_DEVCTL_CLASS, 5)

/* Compile-time guard: payload must fit in the 14-bit dcmd size field */
typedef char pulse_devctl_size_fits_snapshot[(sizeof(pulse_snapshot_t) <= PULSE_DEVCTL_MAX_PAYLOAD) ? 1 : -1];
typedef char pulse_devctl_size_fits_config  [(sizeof(pulse_config_t)   <= PULSE_DEVCTL_MAX_PAYLOAD) ? 1 : -1];
typedef char pulse_devctl_size_fits_control [(sizeof(pulse_control_t)  <= PULSE_DEVCTL_MAX_PAYLOAD) ? 1 : -1];

#ifdef __cplusplus
}
#endif

#endif /* PULSE_DEVCTL_H */