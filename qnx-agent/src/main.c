#include "pulse_agent.h"

#include <errno.h>
#include <pthread.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/slog2.h>
#include <unistd.h>

pulse_state_t g_pulse;

static void handle_signal(int sig) {
    (void)sig;
    g_pulse.running = false;
}

static void install_signal_handlers(void) {
    struct sigaction sa;
    memset(&sa, 0, sizeof(sa));
    sa.sa_handler = handle_signal;
    sigemptyset(&sa.sa_mask);
    sa.sa_flags = 0;

    sigaction(SIGINT, &sa, NULL);
    sigaction(SIGTERM, &sa, NULL);
    signal(SIGPIPE, SIG_IGN);
}

int main(int argc, char **argv) {
    uint16_t port = PULSE_HTTP_PORT;

    for (int i = 1; i < argc; i++) {
        if ((strcmp(argv[i], "-p") == 0 || strcmp(argv[i], "--port") == 0) && (i + 1) < argc) {
            int p = atoi(argv[++i]);
            if (p > 0 && p <= 65535) {
                port = (uint16_t)p;
            }
        }
    }

    memset(&g_pulse, 0, sizeof(g_pulse));
    if (pthread_mutex_init(&g_pulse.lock, NULL) != 0) {
        fprintf(stderr, "Failed to initialize mutex\n");
        return EXIT_FAILURE;
    }

    g_pulse.running = true;
    g_pulse.start_time_ms = pulse_now_ms();
    g_pulse.stress_prio = PULSE_STRESS_PRIO_DEF;
    g_pulse.telemetry.stress_priority = PULSE_STRESS_PRIO_DEF;
    g_pulse.telemetry.deadline_threshold_us = 10000U;

    install_signal_handlers();

    pulse_slog_init();
    pulse_refresh_proc_info();

    if (pulse_ipc_start() != 0) {
        pulse_log(SLOG2_ERROR, "Failed to start QNX IPC benchmark threads");
        return EXIT_FAILURE;
    }

    if (pulse_resmgr_start() != 0) {
        pulse_log(SLOG2_WARNING, "Resource manager %s failed to attach (continuing HTTP only)", PULSE_DEV_PATH);
    }

    int rc = pulse_http_run(port);

    pulse_log(SLOG2_INFO, "qnx-pulse-agent shutting down cleanly");
    pthread_mutex_destroy(&g_pulse.lock);

    return (rc == 0) ? EXIT_SUCCESS : EXIT_FAILURE;
}