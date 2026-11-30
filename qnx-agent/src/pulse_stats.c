#include "pulse_stats.h"

#include <string.h>

#define PULSE_HIST_MAX_TRACKED_US 268435456.0 /* 2^28 us = 4.0 * 2^26 */
#define PULSE_HIST_EWMA_ALPHA     0.2

static uint32_t pulse_hist_bucket_index(double value_us) {
    if (!(value_us >= 0.0)) {
        value_us = 0.0;
    }

    if (value_us < 4.0) {
        uint32_t idx = (uint32_t)(value_us * 4.0);
        if (idx >= PULSE_HIST_LINEAR_BUCKETS) {
            idx = PULSE_HIST_LINEAR_BUCKETS - 1u;
        }
        return idx;
    }

    if (value_us >= PULSE_HIST_MAX_TRACKED_US) {
        return PULSE_HIST_TOTAL_BUCKETS - 1u;
    }

    double low = 4.0;
    uint32_t oct = 0u;
    while ((oct + 1u) < PULSE_HIST_OCTAVES && value_us >= (low * 2.0)) {
        low *= 2.0;
        oct++;
    }

    double step = low / (double)PULSE_HIST_SUB_BUCKETS;
    uint32_t sub = (uint32_t)((value_us - low) / step);
    if (sub >= PULSE_HIST_SUB_BUCKETS) {
        sub = PULSE_HIST_SUB_BUCKETS - 1u;
    }

    return PULSE_HIST_LINEAR_BUCKETS + (oct * PULSE_HIST_SUB_BUCKETS) + sub;
}

double pulse_hist_bucket_upper_us(uint32_t idx) {
    if (idx < PULSE_HIST_LINEAR_BUCKETS) {
        return ((double)(idx + 1u)) * 0.25;
    }
    if (idx >= (PULSE_HIST_TOTAL_BUCKETS - 1u)) {
        return PULSE_HIST_MAX_TRACKED_US;
    }

    uint32_t rel = idx - PULSE_HIST_LINEAR_BUCKETS;
    uint32_t oct = rel / PULSE_HIST_SUB_BUCKETS;
    uint32_t sub = rel % PULSE_HIST_SUB_BUCKETS;
    double low = (double)(4ULL << oct);
    double step = low / (double)PULSE_HIST_SUB_BUCKETS;
    return low + ((double)(sub + 1u) * step);
}

void pulse_hist_init(pulse_hist_t *h) {
    if (h == NULL) {
        return;
    }
    memset(h, 0, sizeof(*h));
}

void pulse_hist_record(pulse_hist_t *h, double value_us) {
    if (h == NULL) {
        return;
    }
    if (!(value_us >= 0.0)) {
        value_us = 0.0;
    }

    uint32_t idx = pulse_hist_bucket_index(value_us);
    h->buckets[idx]++;

    if (h->count == 0ULL) {
        h->min_us = value_us;
        h->max_us = value_us;
    } else {
        if (value_us < h->min_us) {
            h->min_us = value_us;
        }
        if (value_us > h->max_us) {
            h->max_us = value_us;
        }
    }

    h->count++;
    h->sum_us += value_us;

    if (h->ewma_initialized == 0u) {
        h->ewma_us = value_us;
        h->ewma_initialized = 1u;
    } else {
        h->ewma_us = (PULSE_HIST_EWMA_ALPHA * value_us) +
                     ((1.0 - PULSE_HIST_EWMA_ALPHA) * h->ewma_us);
    }
}

double pulse_hist_avg(const pulse_hist_t *h) {
    if (h == NULL || h->count == 0ULL) {
        return 0.0;
    }
    return h->sum_us / (double)h->count;
}

double pulse_hist_percentile(const pulse_hist_t *h, double pct) {
    if (h == NULL || h->count == 0ULL) {
        return 0.0;
    }
    if (pct <= 0.0) {
        return h->min_us;
    }
    if (pct >= 100.0) {
        return h->max_us;
    }

    double rank_f = (pct / 100.0) * (double)h->count;
    uint64_t target = (uint64_t)rank_f;
    if (rank_f > (double)target) {
        target++;
    }
    if (target < 1ULL) {
        target = 1ULL;
    }
    if (target > h->count) {
        target = h->count;
    }

    uint64_t cum = 0ULL;
    for (uint32_t i = 0u; i < PULSE_HIST_TOTAL_BUCKETS; i++) {
        cum += h->buckets[i];
        if (cum >= target) {
            if (i == (PULSE_HIST_TOTAL_BUCKETS - 1u)) {
                return h->max_us;
            }
            double upper = pulse_hist_bucket_upper_us(i);
            if (upper > h->max_us) {
                upper = h->max_us;
            }
            if (upper < h->min_us) {
                upper = h->min_us;
            }
            return upper;
        }
    }

    return h->max_us;
}

void pulse_sched_init(pulse_sched_stats_t *s, int64_t period_ns, int64_t threshold_ns) {
    if (s == NULL) {
        return;
    }
    memset(s, 0, sizeof(*s));
    s->period_ns = (period_ns > 0LL) ? period_ns : 10000000LL;
    s->threshold_ns = (threshold_ns > 0LL) ? threshold_ns : s->period_ns;
    pulse_hist_init(&s->hist);
}

int64_t pulse_sched_record(pulse_sched_stats_t *s, int64_t expected_ns, int64_t actual_ns) {
    if (s == NULL) {
        return expected_ns;
    }

    int64_t lateness_ns = actual_ns - expected_ns;
    double signed_us = (double)lateness_ns / 1000.0;

    if (s->total_periods == 0ULL || signed_us < s->min_signed_us) {
        s->min_signed_us = signed_us;
    }
    s->last_signed_us = signed_us;

    double overrun_us = (lateness_ns > 0LL) ? signed_us : 0.0;

    if (lateness_ns > (2LL * s->period_ns)) {
        uint64_t skipped = (uint64_t)(lateness_ns / s->period_ns);
        uint64_t delta_periods = skipped + 1ULL;
        s->total_periods += delta_periods;
        if (lateness_ns > s->threshold_ns) {
            s->deadline_misses += delta_periods;
        } else {
            s->deadline_misses += skipped;
        }
        pulse_hist_record(&s->hist, overrun_us);
        return expected_ns + ((int64_t)delta_periods * s->period_ns);
    }

    s->total_periods += 1ULL;
    if (lateness_ns > s->threshold_ns) {
        s->deadline_misses += 1ULL;
    }
    pulse_hist_record(&s->hist, overrun_us);
    return expected_ns + s->period_ns;
}

double pulse_sched_miss_ratio(const pulse_sched_stats_t *s) {
    if (s == NULL || s->total_periods == 0ULL) {
        return 0.0;
    }
    return (double)s->deadline_misses / (double)s->total_periods;
}