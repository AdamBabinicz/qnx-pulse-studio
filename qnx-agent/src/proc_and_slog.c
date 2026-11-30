#include "pulse_agent.h"

#include <ctype.h>
#include <devctl.h>
#include <dirent.h>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <sched.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/procfs.h>
#include <sys/slog2.h>
#include <sys/stat.h>
#include <sys/syspage.h>
#include <sys/utsname.h>
#include <time.h>
#include <unistd.h>

typedef struct {
    int32_t  pid;
    uint64_t cpu_ns;
    double   last_pct;
} proc_cpu_cache_t;

static slog2_buffer_t   g_slog_buf = NULL;
static pthread_mutex_t  g_cpu_cache_lock = PTHREAD_MUTEX_INITIALIZER;
static proc_cpu_cache_t g_cpu_cache[PULSE_MAX_PROCS];
static uint32_t         g_cpu_cache_count = 0U;
static uint64_t         g_cpu_cache_ts_ns = 0ULL;

static uint64_t monotonic_now_ns(void) {
    struct timespec ts;
    if (clock_gettime(CLOCK_MONOTONIC, &ts) == 0) {
        return (uint64_t)ts.tv_sec * 1000000000ULL + (uint64_t)ts.tv_nsec;
    }
    return 0ULL;
}

uint64_t pulse_now_ms(void) {
    struct timespec ts;
    if (clock_gettime(CLOCK_REALTIME, &ts) == 0) {
        return (uint64_t)ts.tv_sec * 1000ULL + (uint64_t)(ts.tv_nsec / 1000000L);
    }
    return 0;
}

uint64_t pulse_uptime_sec(void) {
    struct timespec ts;
    if (clock_gettime(CLOCK_MONOTONIC, &ts) == 0) {
        return (uint64_t)ts.tv_sec;
    }
    return 0;
}

int pulse_slog_init(void) {
    slog2_buffer_set_config_t cfg;
    memset(&cfg, 0, sizeof(cfg));

    cfg.num_buffers = 1;
    cfg.buffer_set_name = "qnx_pulse_agent";
    cfg.verbosity_level = SLOG2_INFO;
    cfg.max_retries = 3;
    cfg.buffer_config[0].buffer_name = "telemetry";
    cfg.buffer_config[0].num_pages = 2;

    if (slog2_register(&cfg, &g_slog_buf, 0) == -1) {
        fprintf(stderr, "Warning: slog2_register failed (%s)\n", strerror(errno));
        g_slog_buf = NULL;
        return -1;
    }

    pulse_log(SLOG2_INFO, "qnx-pulse-agent %s initialized slog2 buffer", PULSE_AGENT_VERSION);
    return 0;
}

void pulse_log(uint8_t severity, const char *fmt, ...) {
    char msg[PULSE_SLOG_MSG_LEN];
    va_list ap;

    va_start(ap, fmt);
    vsnprintf(msg, sizeof(msg), fmt, ap);
    va_end(ap);
    msg[sizeof(msg) - 1] = '\0';

    if (g_slog_buf != NULL) {
        slog2f(g_slog_buf, 0, severity, "%s", msg);
    }

    uint64_t now_ms = pulse_now_ms();

    pthread_mutex_lock(&g_pulse.lock);
    uint32_t count = g_pulse.telemetry.slog_count;
    if (count < PULSE_MAX_SLOGS) {
        g_pulse.telemetry.slogs[count].timestamp_ms = now_ms;
        g_pulse.telemetry.slogs[count].severity = severity;
        snprintf(g_pulse.telemetry.slogs[count].message,
                 PULSE_SLOG_MSG_LEN, "%s", msg);
        g_pulse.telemetry.slog_count = count + 1U;
    } else {
        memmove(&g_pulse.telemetry.slogs[0],
                &g_pulse.telemetry.slogs[1],
                (PULSE_MAX_SLOGS - 1U) * sizeof(pulse_slog_entry_t));
        g_pulse.telemetry.slogs[PULSE_MAX_SLOGS - 1U].timestamp_ms = now_ms;
        g_pulse.telemetry.slogs[PULSE_MAX_SLOGS - 1U].severity = severity;
        snprintf(g_pulse.telemetry.slogs[PULSE_MAX_SLOGS - 1U].message,
                 PULSE_SLOG_MSG_LEN, "%s", msg);
    }
    pthread_mutex_unlock(&g_pulse.lock);
}

static uint64_t read_total_ram_kb(void) {
    struct asinfo_entry *entries = SYSPAGE_ENTRY(asinfo);
    size_t count = SYSPAGE_ENTRY_SIZE(asinfo) / sizeof(struct asinfo_entry);
    char *strings = SYSPAGE_ENTRY(strings)->data;
    uint64_t total_bytes = 0;

    for (size_t i = 0; i < count; i++) {
        if (strcmp(strings + entries[i].name, "ram") == 0) {
            total_bytes += (entries[i].end - entries[i].start) + 1ULL;
        }
    }
    return total_bytes / 1024ULL;
}

static uint64_t read_free_ram_kb(void) {
    int fd = posix_typed_mem_open("/memory/ram/sysram", O_RDONLY, POSIX_TYPED_MEM_ALLOCATE);
    if (fd != -1) {
        struct posix_typed_mem_info info;
        if (posix_typed_mem_get_info(fd, &info) == 0) {
            close(fd);
            return (uint64_t)info.posix_tmi_length / 1024ULL;
        }
        close(fd);
    }

    struct stat st;
    if (stat("/proc", &st) == 0 && st.st_size > 0) {
        return (uint64_t)st.st_size / 1024ULL;
    }
    return 0;
}

static const proc_cpu_cache_t *find_cached_proc(int32_t pid) {
    for (uint32_t i = 0U; i < g_cpu_cache_count; i++) {
        if (g_cpu_cache[i].pid == pid) {
            return &g_cpu_cache[i];
        }
    }
    return NULL;
}

void pulse_refresh_proc_info(void) {
    pulse_proc_entry_t tmp_procs[PULSE_MAX_PROCS];
    uint64_t           tmp_cpu_ns[PULSE_MAX_PROCS];
    uint32_t proc_count = 0;
    uint32_t proc_total = 0;

    DIR *dir = opendir("/proc");
    if (dir != NULL) {
        struct dirent *de;
        while ((de = readdir(dir)) != NULL) {
            if (!isdigit((unsigned char)de->d_name[0])) {
                continue;
            }

            pid_t pid = (pid_t)atoi(de->d_name);
            if (pid <= 0) {
                continue;
            }

            char as_path[64];
            snprintf(as_path, sizeof(as_path), "/proc/%d/as", (int)pid);
            int fd = open(as_path, O_RDONLY);
            if (fd == -1) {
                continue;
            }

            procfs_info info;
            memset(&info, 0, sizeof(info));
            if (devctl(fd, DCMD_PROC_INFO, &info, sizeof(info), NULL) == EOK) {
                proc_total++;
                if (proc_count < PULSE_MAX_PROCS) {
                    pulse_proc_entry_t *entry = &tmp_procs[proc_count];
                    memset(entry, 0, sizeof(*entry));
                    entry->pid = (int32_t)info.pid;
                    entry->num_threads = (int32_t)info.num_threads;
                    entry->priority = (int32_t)info.priority;

                    int pol = sched_getscheduler(pid);
                    entry->policy = (pol >= 0) ? pol : 0;

                    uint64_t cpu_ns = (uint64_t)info.utime + (uint64_t)info.stime;
                    tmp_cpu_ns[proc_count] = cpu_ns;
                    entry->cpu_time_ms = cpu_ns / 1000000ULL;

                    if (pid == 1) {
                        snprintf(entry->name, PULSE_PROC_NAME_LEN, "procnto");
                    } else {
                        struct {
                            procfs_debuginfo dbg;
                            char buf[PATH_MAX];
                        } name_buf;
                        memset(&name_buf, 0, sizeof(name_buf));
                        if (devctl(fd, DCMD_PROC_MAPDEBUG_BASE, &name_buf, sizeof(name_buf), NULL) == EOK &&
                            name_buf.dbg.path[0] != '\0') {
                            const char *base = strrchr(name_buf.dbg.path, '/');
                            snprintf(entry->name, PULSE_PROC_NAME_LEN, "%s",
                                     base != NULL ? base + 1 : name_buf.dbg.path);
                        } else {
                            snprintf(entry->name, PULSE_PROC_NAME_LEN, "pid-%d", (int)pid);
                        }
                    }
                    proc_count++;
                }
            }

            close(fd);
        }
        closedir(dir);
    }

    uint64_t mono_ns = monotonic_now_ns();
    uint16_t ncpu = _syspage_ptr->num_cpu;
    if (ncpu == 0U) {
        ncpu = 1U;
    }

    pthread_mutex_lock(&g_cpu_cache_lock);
    uint64_t dt_ns = (g_cpu_cache_ts_ns > 0ULL && mono_ns > g_cpu_cache_ts_ns)
                         ? (mono_ns - g_cpu_cache_ts_ns)
                         : 0ULL;
    bool refresh_window = (g_cpu_cache_ts_ns == 0ULL || dt_ns >= 100000000ULL);

    for (uint32_t i = 0U; i < proc_count; i++) {
        const proc_cpu_cache_t *prev = find_cached_proc(tmp_procs[i].pid);
        if (prev != NULL) {
            if (refresh_window && dt_ns > 0ULL && tmp_cpu_ns[i] >= prev->cpu_ns) {
                double pct = ((double)(tmp_cpu_ns[i] - prev->cpu_ns) * 100.0) /
                             ((double)dt_ns * (double)ncpu);
                if (pct < 0.0) pct = 0.0;
                if (pct > 100.0) pct = 100.0;
                tmp_procs[i].cpu_pct = pct;
            } else {
                tmp_procs[i].cpu_pct = prev->last_pct;
            }
        } else {
            tmp_procs[i].cpu_pct = 0.0;
        }
    }

    if (refresh_window) {
        g_cpu_cache_count = proc_count;
        for (uint32_t i = 0U; i < proc_count; i++) {
            g_cpu_cache[i].pid = tmp_procs[i].pid;
            g_cpu_cache[i].cpu_ns = tmp_cpu_ns[i];
            g_cpu_cache[i].last_pct = tmp_procs[i].cpu_pct;
        }
        g_cpu_cache_ts_ns = mono_ns;
    }
    pthread_mutex_unlock(&g_cpu_cache_lock);

    uint64_t total_kb = read_total_ram_kb();
    uint64_t free_kb = read_free_ram_kb();
    uint64_t now_ms = pulse_now_ms();
    uint64_t now_s = pulse_uptime_sec();

    struct utsname uts;
    bool have_uts = (uname(&uts) == 0);

    pthread_mutex_lock(&g_pulse.lock);
    g_pulse.telemetry.timestamp_ms = now_ms;
    if (now_ms >= g_pulse.start_time_ms) {
        g_pulse.telemetry.uptime_sec = (now_ms - g_pulse.start_time_ms) / 1000ULL;
    } else {
        g_pulse.telemetry.uptime_sec = now_s;
    }

    uint32_t end_s = g_pulse.stress_end_sec;
    if (end_s > 0 && now_s < (uint64_t)end_s) {
        g_pulse.telemetry.stress_active = 1U;
        g_pulse.telemetry.stress_remaining_sec = (uint32_t)((uint64_t)end_s - now_s);
        g_pulse.telemetry.stress_priority = g_pulse.stress_prio;
    } else {
        g_pulse.telemetry.stress_active = 0U;
        g_pulse.telemetry.stress_remaining_sec = 0U;
        g_pulse.stress_prio = PULSE_STRESS_PRIO_DEF;
        g_pulse.telemetry.stress_priority = PULSE_STRESS_PRIO_DEF;
    }
    g_pulse.telemetry.fault_injected = g_pulse.fault_injected ? 1U : 0U;

    g_pulse.telemetry.mem_total_kb = total_kb;
    g_pulse.telemetry.mem_free_kb = free_kb;
    g_pulse.telemetry.proc_count = proc_count;
    g_pulse.telemetry.proc_total = proc_total;
    if (proc_count > 0) {
        memcpy(g_pulse.telemetry.procs, tmp_procs, proc_count * sizeof(pulse_proc_entry_t));
    }

    if (have_uts && g_pulse.telemetry.os_version[0] == '\0') {
        snprintf(g_pulse.telemetry.os_version, sizeof(g_pulse.telemetry.os_version),
                 "%.15s %.15s", uts.sysname, uts.release);
        snprintf(g_pulse.telemetry.arch, sizeof(g_pulse.telemetry.arch),
                 "%.31s", uts.machine);
        snprintf(g_pulse.telemetry.hostname, sizeof(g_pulse.telemetry.hostname),
                 "%.63s", uts.nodename);
    }
    pthread_mutex_unlock(&g_pulse.lock);
}