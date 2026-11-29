#include "pulse_agent.h"

#include <arpa/inet.h>
#include <errno.h>
#include <netinet/in.h>
#include <sched.h>
#include <signal.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/slog2.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <unistd.h>

#define HTTP_JSON_CAP   32768
#define HTTP_REQ_CAP    4096

typedef struct {
    char  *buf;
    size_t cap;
    size_t len;
} str_builder_t;

static void sb_append(str_builder_t *sb, const char *fmt, ...) {
    if (sb->len >= sb->cap) {
        return;
    }
    va_list ap;
    va_start(ap, fmt);
    int n = vsnprintf(sb->buf + sb->len, sb->cap - sb->len, fmt, ap);
    va_end(ap);
    if (n > 0) {
        size_t avail = sb->cap - sb->len - 1U;
        sb->len += ((size_t)n < avail) ? (size_t)n : avail;
    }
}

static void json_escape(const char *src, char *dst, size_t dst_sz) {
    if (dst_sz == 0) {
        return;
    }
    size_t j = 0;
    for (size_t i = 0; src[i] != '\0' && j + 2 < dst_sz; i++) {
        unsigned char c = (unsigned char)src[i];
        if (c == '"' || c == '\\') {
            if (j + 3 >= dst_sz) break;
            dst[j++] = '\\';
            dst[j++] = (char)c;
        } else if (c == '\n') {
            if (j + 3 >= dst_sz) break;
            dst[j++] = '\\';
            dst[j++] = 'n';
        } else if (c == '\r') {
            if (j + 3 >= dst_sz) break;
            dst[j++] = '\\';
            dst[j++] = 'r';
        } else if (c == '\t') {
            if (j + 3 >= dst_sz) break;
            dst[j++] = '\\';
            dst[j++] = 't';
        } else if (c < 0x20U) {
            dst[j++] = ' ';
        } else {
            dst[j++] = (char)c;
        }
    }
    dst[j] = '\0';
}

static const char *policy_to_str(int32_t pol) {
    switch (pol) {
        case SCHED_FIFO:     return "FIFO";
        case SCHED_RR:       return "RR";
        case SCHED_OTHER:    return "OTHER";
#ifdef SCHED_SPORADIC
        case SCHED_SPORADIC: return "SPORADIC";
#endif
        default:             return "UNKNOWN";
    }
}

static int send_all(int fd, const char *data, size_t len) {
    size_t sent = 0;
    while (sent < len) {
        ssize_t n = send(fd, data + sent, len - sent, 0);
        if (n <= 0) {
            if (n < 0 && errno == EINTR) {
                continue;
            }
            return -1;
        }
        sent += (size_t)n;
    }
    return 0;
}

static void send_http_response(int client_fd, int status_code, const char *status_text,
                               const char *content_type, const char *body, size_t body_len) {
    char header[512];
    int hlen = snprintf(
        header, sizeof(header),
        "HTTP/1.1 %d %s\r\n"
        "Content-Type: %s\r\n"
        "Content-Length: %zu\r\n"
        "Access-Control-Allow-Origin: *\r\n"
        "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n"
        "Access-Control-Allow-Headers: Content-Type\r\n"
        "Cache-Control: no-store\r\n"
        "Connection: close\r\n\r\n",
        status_code, status_text, content_type, body_len
    );
    if (hlen > 0) {
        send_all(client_fd, header, (size_t)hlen);
        if (body != NULL && body_len > 0) {
            send_all(client_fd, body, body_len);
        }
    }
}

static void build_telemetry_json(str_builder_t *sb) {
    pulse_refresh_proc_info();

    pulse_telemetry_t snap;
    pthread_mutex_lock(&g_pulse.lock);
    snap = g_pulse.telemetry;
    pthread_mutex_unlock(&g_pulse.lock);

    char os_esc[96], arch_esc[96], host_esc[160];
    json_escape(snap.os_version, os_esc, sizeof(os_esc));
    json_escape(snap.arch, arch_esc, sizeof(arch_esc));
    json_escape(snap.hostname, host_esc, sizeof(host_esc));

    sb_append(sb,
        "{"
        "\"agent_version\":\"%s\","
        "\"dev_path\":\"%s\","
        "\"os_version\":\"%s\","
        "\"arch\":\"%s\","
        "\"hostname\":\"%s\","
        "\"timestamp_ms\":%llu,"
        "\"uptime_sec\":%llu,"
        "\"cycles_per_sec\":%llu,"
        "\"ipc\":{"
            "\"samples\":%llu,"
            "\"avg_us\":%.3f,"
            "\"min_us\":%.3f,"
            "\"max_us\":%.3f,"
            "\"p99_us\":%.3f,"
            "\"history_us\":[",
        PULSE_AGENT_VERSION,
        PULSE_DEV_PATH,
        os_esc, arch_esc, host_esc,
        (unsigned long long)snap.timestamp_ms,
        (unsigned long long)snap.uptime_sec,
        (unsigned long long)snap.cycles_per_sec,
        (unsigned long long)snap.ipc_samples,
        snap.ipc_latency_avg_us,
        snap.ipc_latency_min_us,
        snap.ipc_latency_max_us,
        snap.ipc_latency_p99_us
    );

    for (uint32_t i = 0; i < snap.ipc_history_count && i < PULSE_IPC_HIST_SIZE; i++) {
        sb_append(sb, "%s%.3f", (i > 0) ? "," : "", snap.ipc_history_us[i]);
    }

    sb_append(sb,
        "]},"
        "\"scheduler\":{"
            "\"rt_policy\":\"SCHED_FIFO\","
            "\"rt_priority\":20,"
            "\"rt_jitter_avg_us\":%.3f,"
            "\"rt_jitter_max_us\":%.3f,"
            "\"norm_policy\":\"SCHED_OTHER\","
            "\"norm_priority\":9,"
            "\"norm_jitter_avg_us\":%.3f,"
            "\"norm_jitter_max_us\":%.3f"
        "},"
        "\"resmgr_reads\":%u,"
        "\"stress_active\":%s,"
        "\"stress_remaining_sec\":%u,"
        "\"fault_injected\":%s,"
        "\"memory\":{"
            "\"free_kb\":%llu,"
            "\"total_kb\":%llu"
        "},"
        "\"procs\":[",
        snap.rt_jitter_avg_us,
        snap.rt_jitter_max_us,
        snap.norm_jitter_avg_us,
        snap.norm_jitter_max_us,
        snap.resmgr_reads,
        snap.stress_active ? "true" : "false",
        snap.stress_remaining_sec,
        snap.fault_injected ? "true" : "false",
        (unsigned long long)snap.mem_free_kb,
        (unsigned long long)snap.mem_total_kb
    );

    for (uint32_t i = 0; i < snap.proc_count && i < PULSE_MAX_PROCS; i++) {
        char name_esc[128];
        json_escape(snap.procs[i].name, name_esc, sizeof(name_esc));
        sb_append(sb,
            "%s{\"pid\":%d,\"name\":\"%s\",\"threads\":%d,\"priority\":%d,\"policy\":\"%s\"}",
            (i > 0) ? "," : "",
            snap.procs[i].pid,
            name_esc,
            snap.procs[i].num_threads,
            snap.procs[i].priority,
            policy_to_str(snap.procs[i].policy)
        );
    }

    sb_append(sb, "],\"slogs\":[");

    for (uint32_t i = 0; i < snap.slog_count && i < PULSE_MAX_SLOGS; i++) {
        char msg_esc[384];
        json_escape(snap.slogs[i].message, msg_esc, sizeof(msg_esc));
        sb_append(sb,
            "%s{\"timestamp_ms\":%llu,\"severity\":%u,\"message\":\"%s\"}",
            (i > 0) ? "," : "",
            (unsigned long long)snap.slogs[i].timestamp_ms,
            (unsigned)snap.slogs[i].severity,
            msg_esc
        );
    }

    sb_append(sb, "]}");
}

static void handle_client(int client_fd, char *json_buf) {
    struct timeval tv;
    tv.tv_sec = 2;
    tv.tv_usec = 0;
    setsockopt(client_fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));

    char req[HTTP_REQ_CAP];
    ssize_t n = recv(client_fd, req, sizeof(req) - 1U, 0);
    if (n <= 0) {
        return;
    }
    req[n] = '\0';

    char method[16] = {0};
    char path[256] = {0};
    if (sscanf(req, "%15s %255s", method, path) != 2) {
        const char *bad = "{\"error\":\"bad_request\"}";
        send_http_response(client_fd, 400, "Bad Request", "application/json", bad, strlen(bad));
        return;
    }

    if (strcmp(method, "OPTIONS") == 0) {
        send_http_response(client_fd, 204, "No Content", "text/plain", "", 0);
        return;
    }

    char *query = strchr(path, '?');
    if (query != NULL) {
        *query++ = '\0';
    }

    const char *body_ptr = strstr(req, "\r\n\r\n");
    if (body_ptr != NULL) {
        body_ptr += 4;
    } else {
        body_ptr = "";
    }

    if (strcmp(method, "GET") == 0 && strcmp(path, "/api/health") == 0) {
        pulse_refresh_proc_info();
        pthread_mutex_lock(&g_pulse.lock);
        char os_esc[96], arch_esc[96], host_esc[160];
        json_escape(g_pulse.telemetry.os_version, os_esc, sizeof(os_esc));
        json_escape(g_pulse.telemetry.arch, arch_esc, sizeof(arch_esc));
        json_escape(g_pulse.telemetry.hostname, host_esc, sizeof(host_esc));
        uint64_t up = g_pulse.telemetry.uptime_sec;
        pthread_mutex_unlock(&g_pulse.lock);

        int len = snprintf(
            json_buf, HTTP_JSON_CAP,
            "{\"status\":\"ok\",\"agent\":\"qnx-pulse-agent\",\"version\":\"%s\","
            "\"os\":\"%s\",\"arch\":\"%s\",\"hostname\":\"%s\","
            "\"dev_path\":\"%s\",\"uptime_sec\":%llu}",
            PULSE_AGENT_VERSION, os_esc, arch_esc, host_esc,
            PULSE_DEV_PATH, (unsigned long long)up
        );
        send_http_response(client_fd, 200, "OK", "application/json", json_buf, (size_t)len);
        return;
    }

    if (strcmp(method, "GET") == 0 && strcmp(path, "/api/telemetry") == 0) {
        str_builder_t sb = { .buf = json_buf, .cap = HTTP_JSON_CAP, .len = 0 };
        build_telemetry_json(&sb);
        send_http_response(client_fd, 200, "OK", "application/json", sb.buf, sb.len);
        return;
    }

    if (strcmp(method, "POST") == 0 && strcmp(path, "/api/stress") == 0) {
        uint32_t sec = 10;
        if (query != NULL) {
            const char *p = strstr(query, "sec=");
            if (p != NULL) {
                int v = atoi(p + 4);
                if (v > 0) sec = (uint32_t)v;
            }
        }
        pulse_trigger_stress(sec);
        int len = snprintf(
            json_buf, HTTP_JSON_CAP,
            "{\"ok\":true,\"stress_active\":true,\"duration_sec\":%u}",
            (sec > 30U) ? 30U : sec
        );
        send_http_response(client_fd, 200, "OK", "application/json", json_buf, (size_t)len);
        return;
    }

    if (strcmp(method, "POST") == 0 && strcmp(path, "/api/fault") == 0) {
        bool target_state = !g_pulse.fault_injected;
        if (query != NULL) {
            if (strstr(query, "enabled=1") != NULL || strstr(query, "enabled=true") != NULL) {
                target_state = true;
            } else if (strstr(query, "enabled=0") != NULL || strstr(query, "enabled=false") != NULL) {
                target_state = false;
            }
        } else if (strstr(body_ptr, "true") != NULL) {
            target_state = true;
        } else if (strstr(body_ptr, "false") != NULL) {
            target_state = false;
        }

        pulse_set_fault(target_state);
        int len = snprintf(
            json_buf, HTTP_JSON_CAP,
            "{\"ok\":true,\"fault_injected\":%s}",
            target_state ? "true" : "false"
        );
        send_http_response(client_fd, 200, "OK", "application/json", json_buf, (size_t)len);
        return;
    }

    if (strcmp(method, "GET") == 0 && (strcmp(path, "/") == 0 || strcmp(path, "/dev") == 0)) {
        size_t slen = pulse_format_dev_status(json_buf, HTTP_JSON_CAP);
        send_http_response(client_fd, 200, "OK", "text/plain; charset=utf-8", json_buf, slen);
        return;
    }

    const char *not_found = "{\"error\":\"not_found\"}";
    send_http_response(client_fd, 404, "Not Found", "application/json", not_found, strlen(not_found));
}

int pulse_http_run(uint16_t port) {
    signal(SIGPIPE, SIG_IGN);

    char *json_buf = (char *)malloc(HTTP_JSON_CAP);
    if (json_buf == NULL) {
        pulse_log(SLOG2_ERROR, "Failed to allocate HTTP JSON buffer");
        return -1;
    }

    int srv_fd = socket(AF_INET, SOCK_STREAM, 0);
    if (srv_fd == -1) {
        pulse_log(SLOG2_ERROR, "socket() failed: %s", strerror(errno));
        free(json_buf);
        return -1;
    }

    int opt = 1;
    setsockopt(srv_fd, SOL_SOCKET, SO_REUSEADDR, &opt, sizeof(opt));

    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_addr.s_addr = htonl(INADDR_ANY);
    addr.sin_port = htons(port);

    if (bind(srv_fd, (struct sockaddr *)&addr, sizeof(addr)) == -1) {
        pulse_log(SLOG2_ERROR, "bind(:%u) failed: %s", (unsigned)port, strerror(errno));
        close(srv_fd);
        free(json_buf);
        return -1;
    }

    if (listen(srv_fd, 16) == -1) {
        pulse_log(SLOG2_ERROR, "listen(:%u) failed: %s", (unsigned)port, strerror(errno));
        close(srv_fd);
        free(json_buf);
        return -1;
    }

    pulse_log(SLOG2_INFO, "HTTP telemetry server listening on 0.0.0.0:%u", (unsigned)port);
    printf("[qnx-pulse-agent] HTTP API ready on port %u | Resource Manager at %s\n",
           (unsigned)port, PULSE_DEV_PATH);
    fflush(stdout);

    while (g_pulse.running) {
        struct sockaddr_in cli_addr;
        socklen_t cli_len = sizeof(cli_addr);
        int cli_fd = accept(srv_fd, (struct sockaddr *)&cli_addr, &cli_len);
        if (cli_fd == -1) {
            if (errno == EINTR) {
                continue;
            }
            usleep(50000);
            continue;
        }
        handle_client(cli_fd, json_buf);
        close(cli_fd);
    }

    close(srv_fd);
    free(json_buf);
    return 0;
}