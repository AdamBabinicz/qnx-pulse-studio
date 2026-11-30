#include "pulse_agent.h"
#include "pulse_stats.h"

#include <errno.h>
#include <pthread.h>
#include <sched.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/netmgr.h>
#include <sys/neutrino.h>
#include <sys/slog2.h>
#include <sys/syspage.h>
#include <time.h>
#include <unistd.h>

#define IPC_MSG_MAGIC          0x51504C53U
#define PULSE_CODE_PING        (_PULSE_CODE_MINAVAIL + 1)
#define PULSE_CODE_STOP        (_PULSE_CODE_MINAVAIL + 2)
#define PULSE_TS_SLOTS         16U

#define STRESS_THREADS         8
#define SCHED_PERIOD_NS        10000000LL /* 10 ms */
#define SCHED_DEADLINE_US      10000U     /* 10 ms lateness threshold */

typedef struct {
    uint32_t magic;
    uint32_t seq;
    uint64_t send_cycles;
} pulse_ipc_msg_t;

static pthread_mutex_t g_chan_lock  = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t  g_chan_cond  = PTHREAD_COND_INITIALIZER;
static int             g_ipc_chid   = -1;
static int             g_pulse_chid = -1;

static volatile uint64_t g_pulse_sent_cycles[PULSE_TS_SLOTS];
static pthread_mutex_t g_prio_lab_run_lock = PTHREAD_MUTEX_INITIALIZER;
static uint32_t        g_calibrated_25ms_iters = 0U;

static int64_t timespec_to_ns(const struct timespec *ts) {
    return (int64_t)ts->tv_sec * 1000000000LL + (int64_t)ts->tv_nsec;
}

static void timespec_add_ns(struct timespec *ts, int64_t add_ns) {
    int64_t nsec = (int64_t)ts->tv_nsec + add_ns;
    ts->tv_sec += (time_t)(nsec / 1000000000LL);
    nsec %= 1000000000LL;
    if (nsec < 0) {
        ts->tv_sec -= 1;
        nsec += 1000000000LL;
    }
    ts->tv_nsec = (long)nsec;
}

static uint32_t get_reset_seq(void) {
    pthread_mutex_lock(&g_pulse.lock);
    uint32_t seq = g_pulse.reset_seq;
    pthread_mutex_unlock(&g_pulse.lock);
    return seq;
}

static uint64_t get_cycles_per_sec(void) {
    uint64_t cps = SYSPAGE_ENTRY(qtime)->cycles_per_sec;
    return (cps == 0ULL) ? 1000000000ULL : cps;
}

static uint32_t calibrate_25ms_work_iters(uint64_t cps) {
    if (g_calibrated_25ms_iters != 0U) {
        return g_calibrated_25ms_iters;
    }

    const uint64_t target_cycles = (cps * 25ULL) / 1000ULL;
    const uint32_t step_iters = 200000U;
    uint32_t total_iters = 0U;
    volatile double acc = 1.0001;
    uint64_t t0 = ClockCycles();

    while (total_iters < 40000000U) {
        for (uint32_t i = 0U; i < step_iters; i++) {
            acc = acc * 1.0000013 + 0.0000007;
            if (acc > 10000.0) {
                acc = 1.0001;
            }
        }
        total_iters += step_iters;
        if ((ClockCycles() - t0) >= target_cycles) {
            break;
        }
    }
    (void)acc;

    if (total_iters < 400000U) {
        total_iters = 400000U;
    }
    g_calibrated_25ms_iters = total_iters;
    return total_iters;
}

static void *ipc_server_thread(void *arg) {
    (void)arg;
    int chid = ChannelCreate(0);
    if (chid == -1) {
        pulse_log(SLOG2_ERROR, "ChannelCreate failed: %s", strerror(errno));
        return NULL;
    }

    pthread_mutex_lock(&g_chan_lock);
    g_ipc_chid = chid;
    pthread_cond_broadcast(&g_chan_cond);
    pthread_mutex_unlock(&g_chan_lock);

    pulse_log(SLOG2_INFO, "QNX IPC channel created (chid=%d)", chid);

    uint64_t msg_counter = 0;
    while (g_pulse.running) {
        pulse_ipc_msg_t req;
        int rcvid = MsgReceive(chid, &req, sizeof(req), NULL);
        if (rcvid == -1) {
            if (errno == EINTR) {
                continue;
            }
            usleep(10000);
            continue;
        }
        if (rcvid == 0) {
            continue;
        }

        msg_counter++;
        if ((msg_counter % 8ULL) == 0ULL) {
            pthread_mutex_lock(&g_pulse.lock);
            bool fault = g_pulse.fault_injected;
            pthread_mutex_unlock(&g_pulse.lock);
            if (fault) {
                usleep(15000);
            }
        }

        pulse_ipc_msg_t rep = req;
        rep.magic = IPC_MSG_MAGIC;
        MsgReply(rcvid, EOK, &rep, sizeof(rep));
    }

    ChannelDestroy(chid);
    return NULL;
}

static void *pulse_server_thread(void *arg) {
    (void)arg;
    struct sched_param sp;
    memset(&sp, 0, sizeof(sp));
    sp.sched_priority = PULSE_RT_PRIO + 1;
    pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp);

    int chid = ChannelCreate(0);
    if (chid == -1) {
        pulse_log(SLOG2_ERROR, "Pulse ChannelCreate failed: %s", strerror(errno));
        return NULL;
    }

    pthread_mutex_lock(&g_chan_lock);
    g_pulse_chid = chid;
    pthread_cond_broadcast(&g_chan_cond);
    pthread_mutex_unlock(&g_chan_lock);

    uint64_t cps = get_cycles_per_sec();
    pulse_hist_t pulse_hist;
    pulse_hist_init(&pulse_hist);
    uint32_t seen_reset = get_reset_seq();

    while (g_pulse.running) {
        struct _pulse p;
        int rc = MsgReceivePulse(chid, &p, sizeof(p), NULL);
        if (rc == -1) {
            if (errno == EINTR) {
                continue;
            }
            usleep(10000);
            continue;
        }

        if (p.code == PULSE_CODE_STOP) {
            break;
        }
        if (p.code != PULSE_CODE_PING) {
            continue;
        }

        uint64_t t1 = ClockCycles();
        uint32_t cur_reset = get_reset_seq();
        if (cur_reset != seen_reset) {
            pulse_hist_init(&pulse_hist);
            seen_reset = cur_reset;
        }

        uint32_t slot = ((uint32_t)p.value.sival_int) % PULSE_TS_SLOTS;
        uint64_t t0 = g_pulse_sent_cycles[slot];
        if (t0 > 0ULL && t1 >= t0) {
            double us = ((double)(t1 - t0) * 1000000.0) / (double)cps;
            pulse_hist_record(&pulse_hist, us);

            double avg_us = pulse_hist_avg(&pulse_hist);
            double p99_us = pulse_hist_percentile(&pulse_hist, 99.0);

            pthread_mutex_lock(&g_pulse.lock);
            g_pulse.telemetry.pulse_samples        = pulse_hist.count;
            g_pulse.telemetry.pulse_latency_avg_us = avg_us;
            g_pulse.telemetry.pulse_latency_p99_us = p99_us;
            pthread_mutex_unlock(&g_pulse.lock);
        }
    }

    ChannelDestroy(chid);
    return NULL;
}

static void *ipc_client_thread(void *arg) {
    (void)arg;

    pthread_mutex_lock(&g_chan_lock);
    while ((g_ipc_chid == -1 || g_pulse_chid == -1) && g_pulse.running) {
        pthread_cond_wait(&g_chan_cond, &g_chan_lock);
    }
    int chid = g_ipc_chid;
    int pch  = g_pulse_chid;
    pthread_mutex_unlock(&g_chan_lock);

    if (!g_pulse.running || chid == -1) {
        return NULL;
    }

    int coid = ConnectAttach(ND_LOCAL_NODE, 0, chid, _NTO_SIDE_CHANNEL, 0);
    if (coid == -1) {
        pulse_log(SLOG2_ERROR, "ConnectAttach failed: %s", strerror(errno));
        return NULL;
    }

    int pulse_coid = (pch != -1) ? ConnectAttach(ND_LOCAL_NODE, 0, pch, _NTO_SIDE_CHANNEL, 0) : -1;

    uint64_t cps = get_cycles_per_sec();
    pthread_mutex_lock(&g_pulse.lock);
    g_pulse.telemetry.cycles_per_sec = cps;
    pthread_mutex_unlock(&g_pulse.lock);

    pulse_hist_t ipc_hist;
    pulse_hist_init(&ipc_hist);
    uint32_t seen_reset = get_reset_seq();

    uint32_t seq = 0;
    uint32_t pulse_seq = 0;
    while (g_pulse.running) {
        uint32_t cur_reset = get_reset_seq();
        if (cur_reset != seen_reset) {
            pulse_hist_init(&ipc_hist);
            seen_reset = cur_reset;
        }

        double burst_sum = 0.0;
        uint32_t burst_ok = 0;
        const uint32_t burst_count = 16U;

        for (uint32_t i = 0; i < burst_count && g_pulse.running; i++) {
            pulse_ipc_msg_t req;
            pulse_ipc_msg_t rep;
            req.magic = IPC_MSG_MAGIC;
            req.seq = ++seq;
            req.send_cycles = ClockCycles();

            uint64_t t0 = ClockCycles();
            int rc = MsgSend(coid, &req, sizeof(req), &rep, sizeof(rep));
            uint64_t t1 = ClockCycles();

            if (rc == 0 && t1 >= t0) {
                double us = ((double)(t1 - t0) * 1000000.0) / (double)cps;
                pulse_hist_record(&ipc_hist, us);
                burst_sum += us;
                burst_ok++;
            }
        }

        if (pulse_coid != -1 && g_pulse.running) {
            for (uint32_t i = 0; i < 4U && g_pulse.running; i++) {
                uint32_t slot = (pulse_seq++) % PULSE_TS_SLOTS;
                g_pulse_sent_cycles[slot] = ClockCycles();
                MsgSendPulse(pulse_coid, PULSE_RT_PRIO + 1, PULSE_CODE_PING, (long)slot);
                usleep(1000);
            }
        }

        if (burst_ok > 0U && ipc_hist.count > 0ULL) {
            double burst_avg = burst_sum / (double)burst_ok;
            double avg_us    = pulse_hist_avg(&ipc_hist);
            double p50_us    = pulse_hist_percentile(&ipc_hist, 50.0);
            double p99_us    = pulse_hist_percentile(&ipc_hist, 99.0);

            pthread_mutex_lock(&g_pulse.lock);
            g_pulse.telemetry.ipc_samples         = ipc_hist.count;
            g_pulse.telemetry.ipc_latency_avg_us  = avg_us;
            g_pulse.telemetry.ipc_latency_min_us  = ipc_hist.min_us;
            g_pulse.telemetry.ipc_latency_max_us  = ipc_hist.max_us;
            g_pulse.telemetry.ipc_latency_p50_us  = p50_us;
            g_pulse.telemetry.ipc_latency_p99_us  = p99_us;
            g_pulse.telemetry.ipc_latency_ewma_us = ipc_hist.ewma_us;

            if (g_pulse.telemetry.ipc_history_count < PULSE_IPC_HIST_SIZE) {
                g_pulse.telemetry.ipc_history_us[g_pulse.telemetry.ipc_history_count++] = burst_avg;
            } else {
                memmove(&g_pulse.telemetry.ipc_history_us[0],
                        &g_pulse.telemetry.ipc_history_us[1],
                        (PULSE_IPC_HIST_SIZE - 1U) * sizeof(double));
                g_pulse.telemetry.ipc_history_us[PULSE_IPC_HIST_SIZE - 1U] = burst_avg;
            }
            pthread_mutex_unlock(&g_pulse.lock);
        }

        usleep(250000);
    }

    if (pulse_coid != -1) {
        MsgSendPulse(pulse_coid, PULSE_RT_PRIO + 1, PULSE_CODE_STOP, 0L);
        ConnectDetach(pulse_coid);
    }
    ConnectDetach(coid);
    return NULL;
}

static void *jitter_bench_thread(void *arg) {
    bool is_rt = (*(const int *)arg) != 0;

    struct sched_param sp;
    memset(&sp, 0, sizeof(sp));
    if (is_rt) {
        sp.sched_priority = PULSE_RT_PRIO;
        if (pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp) != 0) {
            pulse_log(SLOG2_WARNING, "SCHED_FIFO priority %d unavailable (%s)",
                      sp.sched_priority, strerror(errno));
        } else {
            pulse_log(SLOG2_INFO, "RT jitter probe bound to SCHED_FIFO priority %d",
                      sp.sched_priority);
        }
    } else {
        sp.sched_priority = PULSE_NORM_PRIO;
        pthread_setschedparam(pthread_self(), SCHED_OTHER, &sp);
    }

    const int64_t period_ns    = SCHED_PERIOD_NS;
    const int64_t threshold_ns = (int64_t)SCHED_DEADLINE_US * 1000LL;
    pulse_sched_stats_t sched_stats;
    pulse_sched_init(&sched_stats, period_ns, threshold_ns);
    uint32_t seen_reset = get_reset_seq();

    struct timespec next_wake;
    clock_gettime(CLOCK_MONOTONIC, &next_wake);

    while (g_pulse.running) {
        uint32_t cur_reset = get_reset_seq();
        if (cur_reset != seen_reset) {
            pulse_sched_init(&sched_stats, period_ns, threshold_ns);
            seen_reset = cur_reset;
            clock_gettime(CLOCK_MONOTONIC, &next_wake);
        }

        timespec_add_ns(&next_wake, period_ns);
        int rc = clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &next_wake, NULL);
        if (rc != 0) {
            clock_gettime(CLOCK_MONOTONIC, &next_wake);
            continue;
        }

        struct timespec actual;
        clock_gettime(CLOCK_MONOTONIC, &actual);

        int64_t expected_ns = timespec_to_ns(&next_wake);
        int64_t actual_ns   = timespec_to_ns(&actual);
        (void)pulse_sched_record(&sched_stats, expected_ns, actual_ns);

        if ((actual_ns - expected_ns) > (2LL * period_ns)) {
            next_wake = actual;
        }

        double avg_us     = pulse_hist_avg(&sched_stats.hist);
        double max_us     = sched_stats.hist.max_us;
        double miss_ratio = pulse_sched_miss_ratio(&sched_stats);

        pthread_mutex_lock(&g_pulse.lock);
        if (is_rt) {
            g_pulse.telemetry.rt_jitter_avg_us   = avg_us;
            g_pulse.telemetry.rt_jitter_max_us   = max_us;
            g_pulse.telemetry.rt_last_signed_us  = sched_stats.last_signed_us;
            g_pulse.telemetry.rt_periods         = sched_stats.total_periods;
            g_pulse.telemetry.rt_deadline_misses = sched_stats.deadline_misses;
            g_pulse.telemetry.rt_miss_ratio      = miss_ratio;
        } else {
            g_pulse.telemetry.norm_jitter_avg_us   = avg_us;
            g_pulse.telemetry.norm_jitter_max_us   = max_us;
            g_pulse.telemetry.norm_last_signed_us  = sched_stats.last_signed_us;
            g_pulse.telemetry.norm_periods         = sched_stats.total_periods;
            g_pulse.telemetry.norm_deadline_misses = sched_stats.deadline_misses;
            g_pulse.telemetry.norm_miss_ratio      = miss_ratio;
        }
        pthread_mutex_unlock(&g_pulse.lock);
    }

    return NULL;
}

typedef struct {
    pthread_mutex_t mtx;
    pthread_mutex_t coord_lock;
    pthread_cond_t  coord_cond;
    volatile int    l_has_lock;
    volatile int    h_done;
    uint64_t        cps;
    uint32_t        work_iters;
    double          blocked_us;
} prio_inv_ctx_t;

static void pin_to_cpu0(void) {
    (void)ThreadCtl(_NTO_TCTL_RUNMASK, (void *)(uintptr_t)0x1U);
}

static void *prio_inv_low_thread(void *arg) {
    prio_inv_ctx_t *ctx = (prio_inv_ctx_t *)arg;
    pin_to_cpu0();

    pthread_mutex_lock(&ctx->mtx);
    pthread_mutex_lock(&ctx->coord_lock);
    ctx->l_has_lock = 1;
    pthread_cond_broadcast(&ctx->coord_cond);
    pthread_mutex_unlock(&ctx->coord_lock);

    volatile double acc = 1.0001;
    for (uint32_t i = 0U; i < ctx->work_iters; i++) {
        acc = acc * 1.0000013 + 0.0000007;
        if (acc > 10000.0) {
            acc = 1.0001;
        }
    }
    (void)acc;

    pthread_mutex_unlock(&ctx->mtx);
    return NULL;
}

static void *prio_inv_high_thread(void *arg) {
    prio_inv_ctx_t *ctx = (prio_inv_ctx_t *)arg;
    pin_to_cpu0();

    pthread_mutex_lock(&ctx->coord_lock);
    while (ctx->l_has_lock == 0) {
        pthread_cond_wait(&ctx->coord_cond, &ctx->coord_lock);
    }
    pthread_mutex_unlock(&ctx->coord_lock);

    usleep(3000);

    uint64_t t0 = ClockCycles();
    pthread_mutex_lock(&ctx->mtx);
    uint64_t t1 = ClockCycles();

    ctx->blocked_us = (t1 >= t0) ? (((double)(t1 - t0) * 1000000.0) / (double)ctx->cps) : 0.0;
    ctx->h_done = 1;
    pthread_mutex_unlock(&ctx->mtx);
    return NULL;
}

static void *prio_inv_med_thread(void *arg) {
    prio_inv_ctx_t *ctx = (prio_inv_ctx_t *)arg;
    pin_to_cpu0();

    pthread_mutex_lock(&ctx->coord_lock);
    while (ctx->l_has_lock == 0) {
        pthread_cond_wait(&ctx->coord_cond, &ctx->coord_lock);
    }
    pthread_mutex_unlock(&ctx->coord_lock);

    usleep(7000);

    uint64_t limit_cycles = (ctx->cps * 140ULL) / 1000ULL;
    uint64_t start = ClockCycles();
    volatile double acc = 1.0001;
    while (ctx->h_done == 0 && (ClockCycles() - start) < limit_cycles) {
        for (uint32_t i = 0U; i < 10000U; i++) {
            acc = acc * 1.0000013 + 0.0000007;
            if (acc > 10000.0) {
                acc = 1.0001;
            }
        }
    }
    (void)acc;
    return NULL;
}

static int create_fifo_thread(pthread_t *tid, int prio, void *(*fn)(void *), void *arg) {
    pthread_attr_t attr;
    pthread_attr_init(&attr);
    pthread_attr_setinheritsched(&attr, PTHREAD_EXPLICIT_SCHED);
    pthread_attr_setschedpolicy(&attr, SCHED_FIFO);

    struct sched_param sp;
    memset(&sp, 0, sizeof(sp));
    sp.sched_priority = prio;
    pthread_attr_setschedparam(&attr, &sp);

    int rc = pthread_create(tid, &attr, fn, arg);
    pthread_attr_destroy(&attr);
    if (rc != 0) {
        rc = pthread_create(tid, NULL, fn, arg);
    }
    return rc;
}

int pulse_run_prio_inversion_lab(bool enable_inherit, double *out_blocked_us) {
    pthread_mutex_lock(&g_prio_lab_run_lock);

    uint64_t cps = get_cycles_per_sec();
    uint32_t work_iters = calibrate_25ms_work_iters(cps);

    prio_inv_ctx_t ctx;
    memset(&ctx, 0, sizeof(ctx));
    ctx.cps = cps;
    ctx.work_iters = work_iters;
    pthread_mutex_init(&ctx.coord_lock, NULL);
    pthread_cond_init(&ctx.coord_cond, NULL);

    pthread_mutexattr_t mattr;
    pthread_mutexattr_init(&mattr);
    pthread_mutexattr_setprotocol(&mattr, enable_inherit ? PTHREAD_PRIO_INHERIT : PTHREAD_PRIO_NONE);
    if (pthread_mutex_init(&ctx.mtx, &mattr) != 0) {
        pthread_mutexattr_destroy(&mattr);
        pthread_cond_destroy(&ctx.coord_cond);
        pthread_mutex_destroy(&ctx.coord_lock);
        pthread_mutex_unlock(&g_prio_lab_run_lock);
        return -1;
    }
    pthread_mutexattr_destroy(&mattr);

    pthread_t tid_l, tid_h, tid_m;
    int rc_l = create_fifo_thread(&tid_l, 10, prio_inv_low_thread, &ctx);
    int rc_h = create_fifo_thread(&tid_h, 22, prio_inv_high_thread, &ctx);
    int rc_m = create_fifo_thread(&tid_m, 15, prio_inv_med_thread, &ctx);

    if (rc_l != 0 || rc_h != 0 || rc_m != 0) {
        ctx.h_done = 1;
        pthread_mutex_lock(&ctx.coord_lock);
        ctx.l_has_lock = 1;
        pthread_cond_broadcast(&ctx.coord_cond);
        pthread_mutex_unlock(&ctx.coord_lock);
        if (rc_l == 0) pthread_join(tid_l, NULL);
        if (rc_h == 0) pthread_join(tid_h, NULL);
        if (rc_m == 0) pthread_join(tid_m, NULL);
        pthread_mutex_destroy(&ctx.mtx);
        pthread_cond_destroy(&ctx.coord_cond);
        pthread_mutex_destroy(&ctx.coord_lock);
        pthread_mutex_unlock(&g_prio_lab_run_lock);
        return -1;
    }

    pthread_join(tid_h, NULL);
    pthread_join(tid_l, NULL);
    pthread_join(tid_m, NULL);

    double measured_us = ctx.blocked_us;

    pthread_mutex_destroy(&ctx.mtx);
    pthread_cond_destroy(&ctx.coord_cond);
    pthread_mutex_destroy(&ctx.coord_lock);

    pthread_mutex_lock(&g_pulse.lock);
    g_pulse.telemetry.prio_inv_runs++;
    g_pulse.telemetry.prio_inv_last_inherit = enable_inherit ? 1U : 0U;
    g_pulse.telemetry.prio_inv_last_us = measured_us;
    if (enable_inherit) {
        g_pulse.telemetry.prio_inv_inherit_us = measured_us;
    } else {
        g_pulse.telemetry.prio_inv_none_us = measured_us;
    }
    pthread_mutex_unlock(&g_pulse.lock);

    if (out_blocked_us != NULL) {
        *out_blocked_us = measured_us;
    }

    pulse_log(SLOG2_INFO,
              "Priority Inversion Lab (PTHREAD_PRIO_INHERIT=%s): H(22) blocked %.2f ms",
              enable_inherit ? "ON" : "OFF", measured_us / 1000.0);

    pthread_mutex_unlock(&g_prio_lab_run_lock);
    return 0;
}

static void apply_worker_prio(uint32_t *current_prio, uint32_t target_prio) {
    if (target_prio < 1U) {
        target_prio = PULSE_STRESS_PRIO_DEF;
    }
    if (target_prio > PULSE_STRESS_PRIO_MAX) {
        target_prio = PULSE_STRESS_PRIO_MAX;
    }
    if (*current_prio != target_prio) {
        struct sched_param sp;
        memset(&sp, 0, sizeof(sp));
        sp.sched_priority = (int)target_prio;
        if (pthread_setschedparam(pthread_self(), SCHED_RR, &sp) == 0) {
            *current_prio = target_prio;
        }
    }
}

static void *stress_worker_thread(void *arg) {
    (void)arg;
    uint32_t current_prio = 0;
    apply_worker_prio(&current_prio, PULSE_STRESS_PRIO_DEF);

    volatile double acc = 1.0001;
    while (g_pulse.running) {
        uint64_t now_s = pulse_uptime_sec();
        pthread_mutex_lock(&g_pulse.lock);
        uint32_t end_s = g_pulse.stress_end_sec;
        uint32_t target_prio = g_pulse.stress_prio;
        pthread_mutex_unlock(&g_pulse.lock);

        if (end_s > 0U && now_s < (uint64_t)end_s) {
            apply_worker_prio(&current_prio, target_prio);
            for (uint32_t i = 0; i < 60000U; i++) {
                acc = acc * 1.0000013 + 0.0000007;
                if (acc > 10000.0) {
                    acc = 1.0001;
                }
            }
        } else {
            apply_worker_prio(&current_prio, PULSE_STRESS_PRIO_DEF);
            usleep(100000);
        }
    }
    (void)acc;
    return NULL;
}

void pulse_trigger_stress_ex(uint32_t duration_sec, uint32_t stress_prio) {
    if (duration_sec == 0U) {
        duration_sec = 10U;
    }
    if (duration_sec > 30U) {
        duration_sec = 30U;
    }
    if (stress_prio < 1U) {
        stress_prio = PULSE_STRESS_PRIO_DEF;
    }
    if (stress_prio > PULSE_STRESS_PRIO_MAX) {
        stress_prio = PULSE_STRESS_PRIO_MAX;
    }

    uint64_t now_s = pulse_uptime_sec();
    pthread_mutex_lock(&g_pulse.lock);
    g_pulse.stress_prio = stress_prio;
    g_pulse.stress_end_sec = (uint32_t)(now_s + duration_sec);
    g_pulse.telemetry.stress_active        = 1U;
    g_pulse.telemetry.stress_remaining_sec = duration_sec;
    g_pulse.telemetry.stress_priority      = stress_prio;
    pthread_mutex_unlock(&g_pulse.lock);

    pulse_log(SLOG2_WARNING,
              "CPU stress load triggered for %u seconds at SCHED_RR priority %u",
              duration_sec, stress_prio);
}

void pulse_trigger_stress(uint32_t duration_sec) {
    pulse_trigger_stress_ex(duration_sec, PULSE_STRESS_PRIO_DEF);
}

void pulse_set_fault(bool enabled) {
    pthread_mutex_lock(&g_pulse.lock);
    g_pulse.fault_injected = enabled;
    g_pulse.telemetry.fault_injected = enabled ? 1U : 0U;
    pthread_mutex_unlock(&g_pulse.lock);

    if (enabled) {
        pulse_log(SLOG2_WARNING, "Fault injection ENABLED: simulated 15ms IPC stall active");
    } else {
        pulse_log(SLOG2_INFO, "Fault injection CLEARED: IPC handler nominal");
    }
}

void pulse_reset_stats(void) {
    pthread_mutex_lock(&g_pulse.lock);
    uint32_t seq = ++g_pulse.reset_seq;

    g_pulse.telemetry.ipc_samples         = 0ULL;
    g_pulse.telemetry.ipc_latency_avg_us  = 0.0;
    g_pulse.telemetry.ipc_latency_min_us  = 0.0;
    g_pulse.telemetry.ipc_latency_max_us  = 0.0;
    g_pulse.telemetry.ipc_latency_p50_us  = 0.0;
    g_pulse.telemetry.ipc_latency_p99_us  = 0.0;
    g_pulse.telemetry.ipc_latency_ewma_us = 0.0;
    g_pulse.telemetry.ipc_history_count   = 0U;
    memset(g_pulse.telemetry.ipc_history_us, 0, sizeof(g_pulse.telemetry.ipc_history_us));

    g_pulse.telemetry.pulse_samples        = 0ULL;
    g_pulse.telemetry.pulse_latency_avg_us = 0.0;
    g_pulse.telemetry.pulse_latency_p99_us = 0.0;

    g_pulse.telemetry.rt_jitter_avg_us     = 0.0;
    g_pulse.telemetry.rt_jitter_max_us     = 0.0;
    g_pulse.telemetry.rt_last_signed_us    = 0.0;
    g_pulse.telemetry.rt_periods           = 0ULL;
    g_pulse.telemetry.rt_deadline_misses   = 0ULL;
    g_pulse.telemetry.rt_miss_ratio        = 0.0;

    g_pulse.telemetry.norm_jitter_avg_us   = 0.0;
    g_pulse.telemetry.norm_jitter_max_us   = 0.0;
    g_pulse.telemetry.norm_last_signed_us  = 0.0;
    g_pulse.telemetry.norm_periods         = 0ULL;
    g_pulse.telemetry.norm_deadline_misses = 0ULL;
    g_pulse.telemetry.norm_miss_ratio      = 0.0;

    g_pulse.telemetry.prio_inv_runs        = 0U;
    g_pulse.telemetry.prio_inv_last_inherit = 0U;
    g_pulse.telemetry.prio_inv_none_us     = 0.0;
    g_pulse.telemetry.prio_inv_inherit_us  = 0.0;
    g_pulse.telemetry.prio_inv_last_us     = 0.0;

    g_pulse.telemetry.resmgr_reads         = 0U;
    g_pulse.telemetry.devctl_calls         = 0U;
    pthread_mutex_unlock(&g_pulse.lock);

    pulse_log(SLOG2_INFO, "Telemetry counters and histograms reset (seq=%u)", seq);
}

int pulse_ipc_start(void) {
    static const int rt_flag = 1;
    static const int norm_flag = 0;

    (void)calibrate_25ms_work_iters(get_cycles_per_sec());

    pthread_t srv_tid;
    pthread_t psrv_tid;
    pthread_t cli_tid;
    pthread_t rt_tid;
    pthread_t norm_tid;
    pthread_t stress_tid[STRESS_THREADS];

    if (pthread_create(&srv_tid, NULL, ipc_server_thread, NULL) != 0) return -1;
    pthread_detach(srv_tid);

    if (pthread_create(&psrv_tid, NULL, pulse_server_thread, NULL) != 0) return -1;
    pthread_detach(psrv_tid);

    if (pthread_create(&cli_tid, NULL, ipc_client_thread, NULL) != 0) return -1;
    pthread_detach(cli_tid);

    if (pthread_create(&rt_tid, NULL, jitter_bench_thread, (void *)&rt_flag) != 0) return -1;
    pthread_detach(rt_tid);

    if (pthread_create(&norm_tid, NULL, jitter_bench_thread, (void *)&norm_flag) != 0) return -1;
    pthread_detach(norm_tid);

    for (int i = 0; i < STRESS_THREADS; i++) {
        if (pthread_create(&stress_tid[i], NULL, stress_worker_thread, (void *)(intptr_t)i) == 0) {
            pthread_detach(stress_tid[i]);
        }
    }
    return 0;
}