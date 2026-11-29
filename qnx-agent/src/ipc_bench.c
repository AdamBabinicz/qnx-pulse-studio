#include "pulse_agent.h"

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

#define IPC_MSG_MAGIC     0x51504C53U
#define IPC_WINDOW_SIZE   64
#define JITTER_WINDOW     16
#define STRESS_THREADS    8

typedef struct {
    uint32_t magic;
    uint32_t seq;
    uint64_t send_cycles;
} pulse_ipc_msg_t;

static pthread_mutex_t g_chan_lock = PTHREAD_MUTEX_INITIALIZER;
static pthread_cond_t  g_chan_cond = PTHREAD_COND_INITIALIZER;
static int             g_ipc_chid  = -1;

static int cmp_double(const void *a, const void *b) {
    double da = *(const double *)a;
    double db = *(const double *)b;
    if (da < db) return -1;
    if (da > db) return 1;
    return 0;
}

static int64_t timespec_diff_ns(const struct timespec *a, const struct timespec *b) {
    return ((int64_t)a->tv_sec - (int64_t)b->tv_sec) * 1000000000LL +
           ((int64_t)a->tv_nsec - (int64_t)b->tv_nsec);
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
        if (g_pulse.fault_injected && (msg_counter % 8ULL == 0ULL)) {
            /* Inject realistic 15 ms handler stall when fault mode is enabled */
            usleep(15000);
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

    double window[IPC_WINDOW_SIZE];
    uint32_t win_pos = 0;
    uint32_t win_fill = 0;
    uint32_t seq = 0;

    while (g_pulse.running) {
        double burst_sum = 0.0;
        const uint32_t burst_count = 16;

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
                window[win_pos] = us;
                win_pos = (win_pos + 1U) % IPC_WINDOW_SIZE;
                if (win_fill < IPC_WINDOW_SIZE) {
                    win_fill++;
                }
                burst_sum += us;
            }
        }

        if (win_fill > 0) {
            double sorted[IPC_WINDOW_SIZE];
            memcpy(sorted, window, win_fill * sizeof(double));
            qsort(sorted, win_fill, sizeof(double), cmp_double);

            double sum = 0.0;
            for (uint32_t i = 0; i < win_fill; i++) {
                sum += sorted[i];
            }

            uint32_t p99_idx = (uint32_t)(((uint64_t)(win_fill - 1U) * 99ULL) / 100ULL);
            double burst_avg = burst_sum / (double)burst_count;

            pthread_mutex_lock(&g_pulse.lock);
            g_pulse.telemetry.ipc_samples += burst_count;
            g_pulse.telemetry.ipc_latency_avg_us = sum / (double)win_fill;
            g_pulse.telemetry.ipc_latency_min_us = sorted[0];
            g_pulse.telemetry.ipc_latency_max_us = sorted[win_fill - 1U];
            g_pulse.telemetry.ipc_latency_p99_us = sorted[p99_idx];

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
        sp.sched_priority = 20;
        if (pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp) != 0) {
            pulse_log(SLOG2_WARNING, "SCHED_FIFO priority 20 unavailable (%s)", strerror(errno));
        } else {
            pulse_log(SLOG2_INFO, "RT jitter probe bound to SCHED_FIFO priority %d", sp.sched_priority);
        }
    } else {
        sp.sched_priority = 9;
        pthread_setschedparam(pthread_self(), SCHED_OTHER, &sp);
    }

    const int64_t period_ns = 10000000LL; /* 10 ms */
    struct timespec next_wake;
    clock_gettime(CLOCK_MONOTONIC, &next_wake);

    double samples[JITTER_WINDOW];
    uint32_t pos = 0;
    uint32_t fill = 0;

    while (g_pulse.running) {
        timespec_add_ns(&next_wake, period_ns);
        int rc = clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &next_wake, NULL);
        if (rc != 0) {
            clock_gettime(CLOCK_MONOTONIC, &next_wake);
            continue;
        }

        struct timespec actual;
        clock_gettime(CLOCK_MONOTONIC, &actual);

        int64_t diff_ns = timespec_diff_ns(&actual, &next_wake);
        if (diff_ns < 0) {
            diff_ns = -diff_ns;
        }
        double jitter_us = (double)diff_ns / 1000.0;

        samples[pos] = jitter_us;
        pos = (pos + 1U) % JITTER_WINDOW;
        if (fill < JITTER_WINDOW) {
            fill++;
        }

        if (fill > 0) {
            double sum = 0.0;
            double max_v = 0.0;
            for (uint32_t i = 0; i < fill; i++) {
                sum += samples[i];
                if (samples[i] > max_v) {
                    max_v = samples[i];
                }
            }

            pthread_mutex_lock(&g_pulse.lock);
            if (is_rt) {
                g_pulse.telemetry.rt_jitter_avg_us = sum / (double)fill;
                g_pulse.telemetry.rt_jitter_max_us = max_v;
            } else {
                g_pulse.telemetry.norm_jitter_avg_us = sum / (double)fill;
                g_pulse.telemetry.norm_jitter_max_us = max_v;
            }
            pthread_mutex_unlock(&g_pulse.lock);
        }
    }

    return NULL;
}

static void *stress_worker_thread(void *arg) {
    (void)arg;

    /* Same priority (9) as SCHED_OTHER probe: forces genuine QNX round-robin contention while keeping prio 10+ I/O & prio 20 RT unblocked */
    struct sched_param sp;
    memset(&sp, 0, sizeof(sp));
    sp.sched_priority = 9;
    pthread_setschedparam(pthread_self(), SCHED_RR, &sp);

    volatile double acc = 1.0001;
    while (g_pulse.running) {
        uint64_t now_s = pulse_uptime_sec();
        uint32_t end_s = g_pulse.stress_end_sec;

        if (end_s > 0 && now_s < (uint64_t)end_s) {
            for (uint32_t i = 0; i < 60000U; i++) {
                acc = acc * 1.0000013 + 0.0000007;
                if (acc > 10000.0) {
                    acc = 1.0001;
                }
            }
        } else {
            usleep(100000);
        }
    }

    (void)acc;
    return NULL;
}

void pulse_trigger_stress(uint32_t duration_sec) {
    if (duration_sec == 0) {
        duration_sec = 10;
    }
    if (duration_sec > 30) {
        duration_sec = 30;
    }

    uint64_t now_s = pulse_uptime_sec();
    g_pulse.stress_end_sec = (uint32_t)(now_s + duration_sec);

    pthread_mutex_lock(&g_pulse.lock);
    g_pulse.telemetry.stress_active = 1;
    g_pulse.telemetry.stress_remaining_sec = duration_sec;
    pthread_mutex_unlock(&g_pulse.lock);

    pulse_log(SLOG2_WARNING, "CPU stress load triggered for %u seconds", duration_sec);
}

void pulse_set_fault(bool enabled) {
    g_pulse.fault_injected = enabled;

    pthread_mutex_lock(&g_pulse.lock);
    g_pulse.telemetry.fault_injected = enabled ? 1U : 0U;
    pthread_mutex_unlock(&g_pulse.lock);

    if (enabled) {
        pulse_log(SLOG2_WARNING, "Fault injection ENABLED: simulated 15ms IPC stall active");
    } else {
        pulse_log(SLOG2_INFO, "Fault injection CLEARED: IPC handler nominal");
    }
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