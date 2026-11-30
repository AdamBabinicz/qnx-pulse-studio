#include "pulse_agent.h"

#include <arpa/inet.h>
#include <ctype.h>
#include <errno.h>
#include <netinet/in.h>
#include <pthread.h>
#include <sched.h>
#include <signal.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <sys/select.h>
#include <sys/slog2.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <unistd.h>

#define HTTP_JSON_CAP   32768
#define HTTP_REQ_CAP    4096
#define HTTP_WORKERS    4
#define HTTP_QUEUE_SZ   32

typedef struct {
    char  *buf;
    size_t cap;
    size_t len;
} str_builder_t;

typedef struct {
    int             fds[HTTP_QUEUE_SZ];
    size_t          head;
    size_t          tail;
    size_t          count;
    pthread_mutex_t lock;
    pthread_cond_t  not_empty;
} http_queue_t;

static http_queue_t    g_http_queue;
static pthread_mutex_t g_proc_refresh_lock = PTHREAD_MUTEX_INITIALIZER;
static const char     *g_api_token = NULL;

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
        "Access-Control-Allow-Headers: Content-Type, X-Pulse-Token\r\n"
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

static void refresh_proc_safe(void) {
    pthread_mutex_lock(&g_proc_refresh_lock);
    pulse_refresh_proc_info();
    pthread_mutex_unlock(&g_proc_refresh_lock);
}

static void build_telemetry_json(str_builder_t *sb) {
    refresh_proc_safe();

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
            "\"p50_us\":%.3f,"
            "\"p99_us\":%.3f,"
            "\"ewma_us\":%.3f,"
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
        snap.ipc_latency_p50_us,
        snap.ipc_latency_p99_us,
        snap.ipc_latency_ewma_us
    );

    for (uint32_t i = 0; i < snap.ipc_history_count && i < PULSE_IPC_HIST_SIZE; i++) {
        sb_append(sb, "%s%.3f", (i > 0) ? "," : "", snap.ipc_history_us[i]);
    }

    sb_append(sb,
        "]},"
        "\"pulse\":{"
            "\"samples\":%llu,"
            "\"avg_us\":%.3f,"
            "\"p99_us\":%.3f"
        "},"
        "\"scheduler\":{"
            "\"rt_policy\":\"SCHED_FIFO\","
            "\"rt_priority\":%d,"
            "\"rt_jitter_avg_us\":%.3f,"
            "\"rt_jitter_max_us\":%.3f,"
            "\"rt_last_signed_us\":%.3f,"
            "\"rt_periods\":%llu,"
            "\"rt_deadline_misses\":%llu,"
            "\"rt_miss_ratio\":%.6f,"
            "\"norm_policy\":\"SCHED_OTHER\","
            "\"norm_priority\":%d,"
            "\"norm_jitter_avg_us\":%.3f,"
            "\"norm_jitter_max_us\":%.3f,"
            "\"norm_last_signed_us\":%.3f,"
            "\"norm_periods\":%llu,"
            "\"norm_deadline_misses\":%llu,"
            "\"norm_miss_ratio\":%.6f,"
            "\"deadline_threshold_us\":%u"
        "},"
        "\"prio_inversion\":{"
            "\"runs\":%u,"
            "\"last_inherit\":%s,"
            "\"none_us\":%.3f,"
            "\"inherit_us\":%.3f,"
            "\"last_us\":%.3f"
        "},"
        "\"resmgr_reads\":%u,"
        "\"devctl_calls\":%u,"
        "\"stress_active\":%s,"
        "\"stress_remaining_sec\":%u,"
        "\"stress_priority\":%u,"
        "\"fault_injected\":%s,"
        "\"memory\":{"
            "\"free_kb\":%llu,"
            "\"total_kb\":%llu"
        "},"
        "\"proc_total\":%u,"
        "\"procs\":[",
        (unsigned long long)snap.pulse_samples,
        snap.pulse_latency_avg_us,
        snap.pulse_latency_p99_us,
        (int)PULSE_RT_PRIO,
        snap.rt_jitter_avg_us,
        snap.rt_jitter_max_us,
        snap.rt_last_signed_us,
        (unsigned long long)snap.rt_periods,
        (unsigned long long)snap.rt_deadline_misses,
        snap.rt_miss_ratio,
        (int)PULSE_NORM_PRIO,
        snap.norm_jitter_avg_us,
        snap.norm_jitter_max_us,
        snap.norm_last_signed_us,
        (unsigned long long)snap.norm_periods,
        (unsigned long long)snap.norm_deadline_misses,
        snap.norm_miss_ratio,
        (unsigned)snap.deadline_threshold_us,
        (unsigned)snap.prio_inv_runs,
        snap.prio_inv_last_inherit ? "true" : "false",
        snap.prio_inv_none_us,
        snap.prio_inv_inherit_us,
        snap.prio_inv_last_us,
        (unsigned)snap.resmgr_reads,
        (unsigned)snap.devctl_calls,
        snap.stress_active ? "true" : "false",
        (unsigned)snap.stress_remaining_sec,
        (unsigned)snap.stress_priority,
        snap.fault_injected ? "true" : "false",
        (unsigned long long)snap.mem_free_kb,
        (unsigned long long)snap.mem_total_kb,
        (unsigned)snap.proc_total
    );

    for (uint32_t i = 0; i < snap.proc_count && i < PULSE_MAX_PROCS; i++) {
        char name_esc[128];
        json_escape(snap.procs[i].name, name_esc, sizeof(name_esc));
        sb_append(sb,
            "%s{\"pid\":%d,\"name\":\"%s\",\"threads\":%d,\"priority\":%d,"
            "\"policy\":\"%s\",\"cpu_pct\":%.2f,\"cpu_ms\":%llu}",
            (i > 0) ? "," : "",
            snap.procs[i].pid,
            name_esc,
            snap.procs[i].num_threads,
            snap.procs[i].priority,
            policy_to_str(snap.procs[i].policy),
            snap.procs[i].cpu_pct,
            (unsigned long long)snap.procs[i].cpu_time_ms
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

static const char *find_header_value(const char *headers, size_t headers_len, const char *name,
                                     char *out_buf, size_t out_sz) {
    size_t name_len = strlen(name);
    const char *cur = headers;
    const char *end = headers + headers_len;

    while (cur < end) {
        const char *nl = (const char *)memchr(cur, '\n', (size_t)(end - cur));
        size_t line_len = nl ? (size_t)(nl - cur) : (size_t)(end - cur);
        if (line_len > 0 && cur[line_len - 1U] == '\r') {
            line_len--;
        }
        if (line_len > name_len + 1U &&
            strncasecmp(cur, name, name_len) == 0 &&
            cur[name_len] == ':') {
            const char *val = cur + name_len + 1U;
            const char *line_end = cur + line_len;
            while (val < line_end && (*val == ' ' || *val == '\t')) {
                val++;
            }
            size_t vlen = (size_t)(line_end - val);
            if (vlen >= out_sz) {
                vlen = out_sz - 1U;
            }
            memcpy(out_buf, val, vlen);
            out_buf[vlen] = '\0';
            return out_buf;
        }
        if (!nl) {
            break;
        }
        cur = nl + 1;
    }
    return NULL;
}

static int parse_content_length(const char *headers, size_t headers_len, size_t *out_len) {
    char val[32];
    if (find_header_value(headers, headers_len, "Content-Length", val, sizeof(val)) == NULL) {
        *out_len = 0;
        return 0;
    }
    if (val[0] == '\0' || !isdigit((unsigned char)val[0])) {
        return -1;
    }
    char *endptr = NULL;
    unsigned long parsed = strtoul(val, &endptr, 10);
    if (endptr == val || (*endptr != '\0' && !isspace((unsigned char)*endptr))) {
        return -1;
    }
    *out_len = (size_t)parsed;
    return 0;
}

static int read_http_request(int client_fd, char *req, size_t cap, size_t *out_header_len) {
    size_t total = 0;
    const char *hdr_end = NULL;
    size_t sep_len = 4;

    while (total + 1U < cap) {
        ssize_t n = recv(client_fd, req + total, cap - 1U - total, 0);
        if (n < 0) {
            if (errno == EINTR) {
                continue;
            }
            return -1;
        }
        if (n == 0) {
            break;
        }
        total += (size_t)n;
        req[total] = '\0';

        hdr_end = strstr(req, "\r\n\r\n");
        if (hdr_end != NULL) {
            sep_len = 4;
            break;
        }
        hdr_end = strstr(req, "\n\n");
        if (hdr_end != NULL) {
            sep_len = 2;
            break;
        }
    }

    if (hdr_end == NULL) {
        return (total + 1U >= cap) ? -431 : -400;
    }

    size_t header_len = (size_t)(hdr_end - req) + sep_len;
    size_t content_len = 0;
    if (parse_content_length(req, header_len, &content_len) != 0) {
        return -400;
    }
    if (header_len + content_len >= cap) {
        return -413;
    }

    while (total < header_len + content_len) {
        ssize_t n = recv(client_fd, req + total, (header_len + content_len) - total, 0);
        if (n < 0) {
            if (errno == EINTR) {
                continue;
            }
            return -408;
        }
        if (n == 0) {
            return -400;
        }
        total += (size_t)n;
    }

    req[total] = '\0';
    *out_header_len = header_len;
    return 0;
}

static bool extract_uint_query(const char *query, const char *key, uint32_t *out) {
    if (query == NULL || key == NULL) {
        return false;
    }
    size_t key_len = strlen(key);
    const char *cur = query;
    while (*cur != '\0') {
        if (strncmp(cur, key, key_len) == 0 && cur[key_len] == '=') {
            const char *val = cur + key_len + 1U;
            if (isdigit((unsigned char)*val)) {
                char *endp = NULL;
                unsigned long v = strtoul(val, &endp, 10);
                if (endp != val && v <= 0xFFFFFFFFUL) {
                    *out = (uint32_t)v;
                    return true;
                }
            }
        }
        const char *amp = strchr(cur, '&');
        if (amp == NULL) {
            break;
        }
        cur = amp + 1;
    }
    return false;
}

static bool extract_uint_json(const char *body, const char *key, uint32_t *out) {
    if (body == NULL || key == NULL || body[0] == '\0') {
        return false;
    }
    char pattern[48];
    snprintf(pattern, sizeof(pattern), "\"%s\"", key);
    const char *p = strstr(body, pattern);
    if (p == NULL) {
        return false;
    }
    p += strlen(pattern);
    while (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n') {
        p++;
    }
    if (*p != ':') {
        return false;
    }
    p++;
    while (*p == ' ' || *p == '\t' || *p == '\r' || *p == '\n') {
        p++;
    }
    if (!isdigit((unsigned char)*p)) {
        return false;
    }
    char *endp = NULL;
    unsigned long v = strtoul(p, &endp, 10);
    if (endp != p && v <= 0xFFFFFFFFUL) {
        *out = (uint32_t)v;
        return true;
    }
    return false;
}

static bool is_authorized_mutation(const char *headers, size_t headers_len, const char *query) {
    if (g_api_token == NULL || g_api_token[0] == '\0') {
        return true;
    }
    char hdr_tok[128];
    if (find_header_value(headers, headers_len, "X-Pulse-Token", hdr_tok, sizeof(hdr_tok)) != NULL) {
        if (strcmp(hdr_tok, g_api_token) == 0) {
            return true;
        }
    }
    if (query != NULL) {
        const char *qtok = strstr(query, "token=");
        if (qtok != NULL) {
            qtok += 6;
            const char *amp = strchr(qtok, '&');
            size_t qlen = amp ? (size_t)(amp - qtok) : strlen(qtok);
            size_t tlen = strlen(g_api_token);
            if (qlen == tlen && strncmp(qtok, g_api_token, tlen) == 0) {
                return true;
            }
        }
    }
    return false;
}

static void handle_client(int client_fd, char *json_buf) {
    struct timeval tv;
    tv.tv_sec = 2;
    tv.tv_usec = 0;
    setsockopt(client_fd, SOL_SOCKET, SO_RCVTIMEO, &tv, sizeof(tv));
    setsockopt(client_fd, SOL_SOCKET, SO_SNDTIMEO, &tv, sizeof(tv));

    char req[HTTP_REQ_CAP];
    size_t header_len = 0;
    int rrc = read_http_request(client_fd, req, sizeof(req), &header_len);
    if (rrc < 0) {
        if (rrc == -413) {
            const char *msg = "{\"error\":\"payload_too_large\"}";
            send_http_response(client_fd, 413, "Payload Too Large", "application/json", msg, strlen(msg));
        } else if (rrc == -408) {
            const char *msg = "{\"error\":\"request_timeout\"}";
            send_http_response(client_fd, 408, "Request Timeout", "application/json", msg, strlen(msg));
        } else if (rrc != -1) {
            const char *msg = "{\"error\":\"bad_request\"}";
            send_http_response(client_fd, 400, "Bad Request", "application/json", msg, strlen(msg));
        }
        return;
    }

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
    const char *body_ptr = req + header_len;

    if (strcmp(method, "GET") == 0 && strcmp(path, "/api/health") == 0) {
        refresh_proc_safe();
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
            "\"dev_path\":\"%s\",\"uptime_sec\":%llu,\"auth_required\":%s}",
            PULSE_AGENT_VERSION, os_esc, arch_esc, host_esc,
            PULSE_DEV_PATH, (unsigned long long)up,
            (g_api_token != NULL && g_api_token[0] != '\0') ? "true" : "false"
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
        if (!is_authorized_mutation(req, header_len, query)) {
            const char *unauth = "{\"error\":\"unauthorized\"}";
            send_http_response(client_fd, 401, "Unauthorized", "application/json", unauth, strlen(unauth));
            return;
        }

        uint32_t sec = 10U;
        uint32_t prio = PULSE_STRESS_PRIO_DEF;
        (void)extract_uint_json(body_ptr, "duration", &sec);
        (void)extract_uint_json(body_ptr, "sec", &sec);
        (void)extract_uint_json(body_ptr, "priority", &prio);
        (void)extract_uint_json(body_ptr, "prio", &prio);
        (void)extract_uint_query(query, "sec", &sec);
        (void)extract_uint_query(query, "prio", &prio);

        pulse_trigger_stress_ex(sec, prio);

        pthread_mutex_lock(&g_pulse.lock);
        uint32_t applied_sec  = g_pulse.telemetry.stress_remaining_sec;
        uint32_t applied_prio = g_pulse.telemetry.stress_priority;
        pthread_mutex_unlock(&g_pulse.lock);

        int len = snprintf(
            json_buf, HTTP_JSON_CAP,
            "{\"ok\":true,\"stress_active\":true,\"duration_sec\":%u,\"stress_priority\":%u}",
            (unsigned)applied_sec, (unsigned)applied_prio
        );
        send_http_response(client_fd, 200, "OK", "application/json", json_buf, (size_t)len);
        return;
    }

    if (strcmp(method, "POST") == 0 && strcmp(path, "/api/fault") == 0) {
        if (!is_authorized_mutation(req, header_len, query)) {
            const char *unauth = "{\"error\":\"unauthorized\"}";
            send_http_response(client_fd, 401, "Unauthorized", "application/json", unauth, strlen(unauth));
            return;
        }

        pthread_mutex_lock(&g_pulse.lock);
        bool target_state = !g_pulse.fault_injected;
        pthread_mutex_unlock(&g_pulse.lock);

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

    if (strcmp(method, "POST") == 0 && strcmp(path, "/api/prio-inv") == 0) {
        if (!is_authorized_mutation(req, header_len, query)) {
            const char *unauth = "{\"error\":\"unauthorized\"}";
            send_http_response(client_fd, 401, "Unauthorized", "application/json", unauth, strlen(unauth));
            return;
        }

        bool single_mode = false;
        bool inherit_val = true;
        if (query != NULL) {
            if (strstr(query, "inherit=1") != NULL || strstr(query, "inherit=true") != NULL) {
                single_mode = true;
                inherit_val = true;
            } else if (strstr(query, "inherit=0") != NULL || strstr(query, "inherit=false") != NULL) {
                single_mode = true;
                inherit_val = false;
            }
        } else if (body_ptr[0] != '\0') {
            if (strstr(body_ptr, "\"inherit\":true") != NULL || strstr(body_ptr, "\"inherit\": true") != NULL) {
                single_mode = true;
                inherit_val = true;
            } else if (strstr(body_ptr, "\"inherit\":false") != NULL || strstr(body_ptr, "\"inherit\": false") != NULL) {
                single_mode = true;
                inherit_val = false;
            }
        }

        if (single_mode) {
            double blocked_us = 0.0;
            if (pulse_run_prio_inversion_lab(inherit_val, &blocked_us) != 0) {
                const char *err = "{\"error\":\"prio_inversion_lab_failed\"}";
                send_http_response(client_fd, 500, "Internal Server Error", "application/json", err, strlen(err));
                return;
            }
            int len = snprintf(
                json_buf, HTTP_JSON_CAP,
                "{\"ok\":true,\"mode\":\"single\",\"inherit\":%s,\"blocked_us\":%.3f}",
                inherit_val ? "true" : "false", blocked_us
            );
            send_http_response(client_fd, 200, "OK", "application/json", json_buf, (size_t)len);
            return;
        }

        double none_us = 0.0;
        double inherit_us = 0.0;
        if (pulse_run_prio_inversion_lab(false, &none_us) != 0) {
            const char *err = "{\"error\":\"prio_inversion_lab_failed\"}";
            send_http_response(client_fd, 500, "Internal Server Error", "application/json", err, strlen(err));
            return;
        }
        usleep(20000);
        if (pulse_run_prio_inversion_lab(true, &inherit_us) != 0) {
            const char *err = "{\"error\":\"prio_inversion_lab_failed\"}";
            send_http_response(client_fd, 500, "Internal Server Error", "application/json", err, strlen(err));
            return;
        }
        double speedup = (inherit_us > 1.0) ? (none_us / inherit_us) : 1.0;
        int len = snprintf(
            json_buf, HTTP_JSON_CAP,
            "{\"ok\":true,\"mode\":\"both\",\"none_us\":%.3f,\"inherit_us\":%.3f,\"speedup\":%.2f}",
            none_us, inherit_us, speedup
        );
        send_http_response(client_fd, 200, "OK", "application/json", json_buf, (size_t)len);
        return;
    }

    if (strcmp(method, "POST") == 0 && strcmp(path, "/api/reset") == 0) {
        if (!is_authorized_mutation(req, header_len, query)) {
            const char *unauth = "{\"error\":\"unauthorized\"}";
            send_http_response(client_fd, 401, "Unauthorized", "application/json", unauth, strlen(unauth));
            return;
        }

        pulse_reset_stats();
        pthread_mutex_lock(&g_pulse.lock);
        uint32_t seq = g_pulse.reset_seq;
        pthread_mutex_unlock(&g_pulse.lock);

        int len = snprintf(
            json_buf, HTTP_JSON_CAP,
            "{\"ok\":true,\"reset_seq\":%u}",
            (unsigned)seq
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

static void *http_worker_thread(void *arg) {
    (void)arg;
    char *json_buf = (char *)malloc(HTTP_JSON_CAP);
    if (json_buf == NULL) {
        pulse_log(SLOG2_ERROR, "HTTP worker failed to allocate JSON buffer");
        return NULL;
    }

    while (1) {
        pthread_mutex_lock(&g_http_queue.lock);
        while (g_http_queue.count == 0 && g_pulse.running) {
            pthread_cond_wait(&g_http_queue.not_empty, &g_http_queue.lock);
        }
        if (g_http_queue.count == 0 && !g_pulse.running) {
            pthread_mutex_unlock(&g_http_queue.lock);
            break;
        }
        int client_fd = g_http_queue.fds[g_http_queue.head];
        g_http_queue.head = (g_http_queue.head + 1U) % HTTP_QUEUE_SZ;
        g_http_queue.count--;
        pthread_mutex_unlock(&g_http_queue.lock);

        handle_client(client_fd, json_buf);
        close(client_fd);
    }

    free(json_buf);
    return NULL;
}

int pulse_http_run(uint16_t port) {
    signal(SIGPIPE, SIG_IGN);
    g_api_token = getenv("PULSE_API_TOKEN");
    const char *bind_env = getenv("PULSE_BIND_ADDR");

    memset(&g_http_queue, 0, sizeof(g_http_queue));
    pthread_mutex_init(&g_http_queue.lock, NULL);
    pthread_cond_init(&g_http_queue.not_empty, NULL);

    int srv_fd = socket(AF_INET, SOCK_STREAM, 0);
    if (srv_fd == -1) {
        pulse_log(SLOG2_ERROR, "socket() failed: %s", strerror(errno));
        return -1;
    }

    int opt = 1;
    setsockopt(srv_fd, SOL_SOCKET, SO_REUSEADDR, &opt, sizeof(opt));

    struct sockaddr_in addr;
    memset(&addr, 0, sizeof(addr));
    addr.sin_family = AF_INET;
    addr.sin_port = htons(port);

    if (bind_env != NULL && bind_env[0] != '\0') {
        if (inet_pton(AF_INET, bind_env, &addr.sin_addr) != 1) {
            pulse_log(SLOG2_WARNING, "Invalid PULSE_BIND_ADDR '%s', falling back to 0.0.0.0", bind_env);
            addr.sin_addr.s_addr = htonl(INADDR_ANY);
        }
    } else {
        addr.sin_addr.s_addr = htonl(INADDR_ANY);
    }

    if (bind(srv_fd, (struct sockaddr *)&addr, sizeof(addr)) == -1) {
        pulse_log(SLOG2_ERROR, "bind(:%u) failed: %s", (unsigned)port, strerror(errno));
        close(srv_fd);
        return -1;
    }

    if (listen(srv_fd, 32) == -1) {
        pulse_log(SLOG2_ERROR, "listen(:%u) failed: %s", (unsigned)port, strerror(errno));
        close(srv_fd);
        return -1;
    }

    pthread_t workers[HTTP_WORKERS];
    int started = 0;
    for (int i = 0; i < HTTP_WORKERS; i++) {
        if (pthread_create(&workers[started], NULL, http_worker_thread, NULL) == 0) {
            started++;
        }
    }
    if (started == 0) {
        pulse_log(SLOG2_ERROR, "Failed to spawn HTTP worker threads");
        close(srv_fd);
        return -1;
    }

    char bind_str[INET_ADDRSTRLEN] = "0.0.0.0";
    inet_ntop(AF_INET, &addr.sin_addr, bind_str, sizeof(bind_str));
    pulse_log(SLOG2_INFO, "HTTP telemetry server listening on %s:%u (%d workers)",
              bind_str, (unsigned)port, started);
    printf("[qnx-pulse-agent] HTTP API ready on %s:%u (%d workers) | Resource Manager at %s\n",
           bind_str, (unsigned)port, started, PULSE_DEV_PATH);
    fflush(stdout);

    while (g_pulse.running) {
        fd_set rfds;
        FD_ZERO(&rfds);
        FD_SET(srv_fd, &rfds);
        struct timeval sel_tv;
        sel_tv.tv_sec = 0;
        sel_tv.tv_usec = 500000;

        int sret = select(srv_fd + 1, &rfds, NULL, NULL, &sel_tv);
        if (sret <= 0) {
            continue;
        }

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

        pthread_mutex_lock(&g_http_queue.lock);
        if (g_http_queue.count < HTTP_QUEUE_SZ) {
            g_http_queue.fds[g_http_queue.tail] = cli_fd;
            g_http_queue.tail = (g_http_queue.tail + 1U) % HTTP_QUEUE_SZ;
            g_http_queue.count++;
            pthread_cond_signal(&g_http_queue.not_empty);
            pthread_mutex_unlock(&g_http_queue.lock);
        } else {
            pthread_mutex_unlock(&g_http_queue.lock);
            const char *busy = "{\"error\":\"server_busy\"}";
            send_http_response(cli_fd, 503, "Service Unavailable", "application/json", busy, strlen(busy));
            close(cli_fd);
        }
    }

    pthread_mutex_lock(&g_http_queue.lock);
    pthread_cond_broadcast(&g_http_queue.not_empty);
    pthread_mutex_unlock(&g_http_queue.lock);

    for (int i = 0; i < started; i++) {
        pthread_join(workers[i], NULL);
    }

    close(srv_fd);
    pthread_cond_destroy(&g_http_queue.not_empty);
    pthread_mutex_destroy(&g_http_queue.lock);
    return 0;
}