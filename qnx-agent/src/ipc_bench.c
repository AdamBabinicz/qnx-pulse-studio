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
#define STRESS_THREADS         8
#define SCHED_PERIOD_NS        10000000LL /* 10 ms */
#define SCHED_DEADLINE_US      10000U     /* 10 ms lateness threshold */

typedef struct {
    uint32_t magic;
    uint32_t seq;
    uint64_t send_cycles;
} pulse_ipc_msg_t;

static pthread_mutex_t g_chan_lock = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t  g_chan_cond = PTHREAD_COND_INITIALIZER;
static int             g_ipc_chid  = -1;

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
            /* Kernel pulse - ignore */
            continue;
        }

        msg_counter++;
        if ((msg_counter % 8ULL) == 0ULL) {
            pthread_mutex_lock(&g_pulse.lock);
            bool fault = g_pulse.fault_injected;
            pthread_mutex_unlock(&g_pulse.lock);
            if (fault) {
                /* Inject realistic 15 ms handler stall when fault mode is enabled */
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

static void *ipc_client_thread(void *arg) {
    (void)arg;

    pthread_mutex_lock(&g_chan_lock);
    while (g_ipc_chid == -1 && g_pulse.running) {
        pthread_cond_wait(&g_chan_cond, &g_chan_lock);
    }
    int chid = g_ipc_chid;
    pthread_mutex_unlock(&g_chan_lock);

    if (!g_pulse.running || chid == -1) {
        return NULL;
    }

    int coid = ConnectAttach(ND_LOCAL_NODE, 0, chid, _NTO_SIDE_CHANNEL, 0);
    if (coid == -1) {
        pulse_log(SLOG2_ERROR, "ConnectAttach failed: %s", strerror(errno));
        return NULL;
    }

    uint64_t cps = SYSPAGE_ENTRY(qtime)->cycles_per_sec;
    if (cps == 0) {
        cps = 1000000000ULL;
    }

    pthread_mutex_lock(&g_pulse.lock);
    g_pulse.telemetry.cycles_per_sec = cps;
    pthread_mutex_unlock(&g_pulse.lock);

    pulse_hist_t ipc_hist;
    pulse_hist_init(&ipc_hist);
    uint32_t seen_reset = get_reset_seq();
    uint32_t seq = 0;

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

        /* Reset timeline on large starvation/overrun gaps (> 2x period) to avoid catch-up spin */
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

    g_pulse.telemetry.resmgr_reads         = 0U;
    pthread_mutex_unlock(&g_pulse.lock);

    pulse_log(SLOG2_INFO, "Telemetry counters and histograms reset (seq=%u)", seq);
}

int pulse_ipc_start(void) {
    static const int rt_flag = 1;
    static const int norm_flag = 0;

    pthread_t srv_tid;
    pthread_t cli_tid;
    pthread_t rt_tid;
    pthread_t norm_tid;
    pthread_t stress_tid[STRESS_THREADS];

    if (pthread_create(&srv_tid, NULL, ipc_server_thread, NULL) != 0) return -1;
    pthread_detach(srv_tid);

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