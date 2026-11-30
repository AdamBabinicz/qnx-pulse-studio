#ifndef PULSE_AGENT_H
#define PULSE_AGENT_H

#include <pthread.h>
#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#define PULSE_AGENT_VERSION   "1.0.0"
#define PULSE_HTTP_PORT       8080
#define PULSE_DEV_PATH        "/dev/qnxpulse"
#define PULSE_MAX_PROCS       64
#define PULSE_PROC_NAME_LEN   48
#define PULSE_MAX_SLOGS       24
#define PULSE_SLOG_MSG_LEN    160
#define PULSE_IPC_HIST_SIZE   32

#define PULSE_RT_PRIO         20
#define PULSE_NORM_PRIO       9
#define PULSE_STRESS_PRIO_DEF 9
#define PULSE_STRESS_PRIO_MAX 15

typedef struct {
    int32_t  pid;
    int32_t  num_threads;
    int32_t  priority;
    int32_t  policy;
    double   cpu_pct;
    uint64_t cpu_time_ms;
    char     name[PULSE_PROC_NAME_LEN];
} pulse_proc_entry_t;

typedef struct {
    uint64_t timestamp_ms;
    uint8_t  severity;
    char     message[PULSE_SLOG_MSG_LEN];
} pulse_slog_entry_t;

typedef struct {
    uint64_t timestamp_ms;
    uint64_t uptime_sec;
    uint64_t cycles_per_sec;

    /* Native QNX MsgSend/MsgReceive/MsgReply latency (microseconds) */
    uint64_t ipc_samples;
    double   ipc_latency_avg_us;
    double   ipc_latency_min_us;
    double   ipc_latency_max_us;
    double   ipc_latency_p50_us;
    double   ipc_latency_p99_us;
    double   ipc_latency_ewma_us;
    double   ipc_history_us[PULSE_IPC_HIST_SIZE];
    uint32_t ipc_history_count;

    /* Native asynchronous QNX Pulses (MsgSendPulse -> MsgReceivePulse) */
    uint64_t pulse_samples;
    double   pulse_latency_avg_us;
    double   pulse_latency_p99_us;

    /* Real-time determinism: SCHED_FIFO vs SCHED_OTHER wakeup lateness (us) */
    double   rt_jitter_avg_us;
    double   rt_jitter_max_us;
    double   rt_last_signed_us;
    uint64_t rt_periods;
    uint64_t rt_deadline_misses;
    double   rt_miss_ratio;

    double   norm_jitter_avg_us;
    double   norm_jitter_max_us;
    double   norm_last_signed_us;
    uint64_t norm_periods;
    uint64_t norm_deadline_misses;
    double   norm_miss_ratio;
    uint32_t deadline_threshold_us;

    /* Priority Inversion Lab (PTHREAD_PRIO_NONE vs PTHREAD_PRIO_INHERIT) */
    uint32_t prio_inv_runs;
    uint32_t prio_inv_last_inherit;
    double   prio_inv_none_us;
    double   prio_inv_inherit_us;
    double   prio_inv_last_us;

    /* Resource Manager (/dev/qnxpulse) & system controls */
    uint32_t resmgr_reads;
    uint32_t devctl_calls;
    uint32_t stress_active;
    uint32_t stress_remaining_sec;
    uint32_t stress_priority;
    uint32_t fault_injected;

    /* /proc memory & process inspection */
    uint64_t mem_free_kb;
    uint64_t mem_total_kb;
    uint32_t proc_count;
    uint32_t proc_total;
    pulse_proc_entry_t procs[PULSE_MAX_PROCS];

    /* slog2 event mirror */
    uint32_t slog_count;
    pulse_slog_entry_t slogs[PULSE_MAX_SLOGS];

    /* Target metadata */
    char     os_version[32];
    char     arch[32];
    char     hostname[64];
} pulse_telemetry_t;

typedef struct {
    pthread_mutex_t   lock;
    volatile bool     running;
    volatile uint32_t stress_end_sec;
    volatile uint32_t stress_prio;
    volatile uint32_t reset_seq;
    volatile bool     fault_injected;
    uint64_t          start_time_ms;
    pulse_telemetry_t telemetry;
} pulse_state_t;

extern pulse_state_t g_pulse;

/* Shared time & logging utilities (proc_and_slog.c) */
uint64_t pulse_now_ms(void);
uint64_t pulse_uptime_sec(void);
int      pulse_slog_init(void);
void     pulse_log(uint8_t severity, const char *fmt, ...);
void     pulse_refresh_proc_info(void);

/* Native QNX IPC, Pulses, Scheduler & Priority Inversion benchmarks (ipc_bench.c) */
int      pulse_ipc_start(void);
void     pulse_trigger_stress(uint32_t duration_sec);
void     pulse_trigger_stress_ex(uint32_t duration_sec, uint32_t stress_prio);
void     pulse_set_fault(bool enabled);
void     pulse_reset_stats(void);
int      pulse_run_prio_inversion_lab(bool enable_inherit, double *out_blocked_us);

/* QNX Resource Manager /dev/qnxpulse (resmgr.c) */
int      pulse_resmgr_start(void);
size_t   pulse_format_dev_status(char *buf, size_t max_len);

/* HTTP/JSON telemetry & control server (http_server.c) */
int      pulse_http_run(uint16_t port);

#ifdef __cplusplus
}
#endif

#endif /* PULSE_AGENT_H */