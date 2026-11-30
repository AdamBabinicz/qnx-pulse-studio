#ifndef PULSE_STATS_H
#define PULSE_STATS_H

#include <stdbool.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/*
 * Logarithmic-sub-bucket histogram (no dynamic allocation, O(1) record):
 *   - Buckets [0 .. 15]   : 0.25 us linear steps covering [0.0, 4.0) us
 *   - Octaves [0 .. 25]   : 8 linear sub-buckets per power-of-two octave
 *                           covering [4.0 us, 2^28 us = 268.4 s)
 *   - Overflow bucket     : >= 2^28 us
 * Total: 16 + 26 * 8 + 1 = 225 buckets (~1.8 KB per histogram).
 */
#define PULSE_HIST_LINEAR_BUCKETS   16u
#define PULSE_HIST_OCTAVES          26u
#define PULSE_HIST_SUB_BUCKETS      8u
#define PULSE_HIST_TOTAL_BUCKETS    (PULSE_HIST_LINEAR_BUCKETS + (PULSE_HIST_OCTAVES * PULSE_HIST_SUB_BUCKETS) + 1u)

typedef struct {
    uint64_t count;
    double   sum_us;
    double   min_us;
    double   max_us;
    double   ewma_us;
    uint32_t ewma_initialized;
    uint64_t buckets[PULSE_HIST_TOTAL_BUCKETS];
} pulse_hist_t;

typedef struct {
    int64_t      period_ns;
    int64_t      threshold_ns;
    uint64_t     total_periods;
    uint64_t     deadline_misses;
    double       last_signed_us;
    double       min_signed_us;
    pulse_hist_t hist;
} pulse_sched_stats_t;

void     pulse_hist_init(pulse_hist_t *h);
void     pulse_hist_record(pulse_hist_t *h, double value_us);
double   pulse_hist_avg(const pulse_hist_t *h);
double   pulse_hist_percentile(const pulse_hist_t *h, double pct);
double   pulse_hist_bucket_upper_us(uint32_t idx);

void     pulse_sched_init(pulse_sched_stats_t *s, int64_t period_ns, int64_t threshold_ns);
int64_t  pulse_sched_record(pulse_sched_stats_t *s, int64_t expected_ns, int64_t actual_ns);
double   pulse_sched_miss_ratio(const pulse_sched_stats_t *s);

#ifdef __cplusplus
}
#endif

#endif /* PULSE_STATS_H */