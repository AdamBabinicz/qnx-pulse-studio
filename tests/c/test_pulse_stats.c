#include "pulse_stats.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>

static int g_tests_run = 0;

#define TEST_FAIL(msg, ...) do {                                           \
    fprintf(stderr, "FAIL [%s:%d]: " msg "\n", __FILE__, __LINE__,         \
            ##__VA_ARGS__);                                                \
    return 1;                                                              \
} while (0)

#define ASSERT_TRUE(cond) do {                                             \
    if (!(cond)) {                                                         \
        TEST_FAIL("condition failed: %s", #cond);                          \
    }                                                                      \
} while (0)

#define ASSERT_EQ_U64(expected, actual) do {                               \
    uint64_t _e = (uint64_t)(expected);                                    \
    uint64_t _a = (uint64_t)(actual);                                      \
    if (_e != _a) {                                                        \
        TEST_FAIL("expected %llu, got %llu",                               \
                  (unsigned long long)_e, (unsigned long long)_a);         \
    }                                                                      \
} while (0)

#define ASSERT_EQ_I64(expected, actual) do {                               \
    int64_t _e = (int64_t)(expected);                                      \
    int64_t _a = (int64_t)(actual);                                        \
    if (_e != _a) {                                                        \
        TEST_FAIL("expected %lld, got %lld",                               \
                  (long long)_e, (long long)_a);                           \
    }                                                                      \
} while (0)

#define ASSERT_NEAR(expected, actual, tol) do {                            \
    double _e = (double)(expected);                                        \
    double _a = (double)(actual);                                          \
    double _t = (double)(tol);                                             \
    if (fabs(_e - _a) > _t) {                                              \
        TEST_FAIL("expected %.6f +/- %.6f, got %.6f", _e, _t, _a);          \
    }                                                                      \
} while (0)

static int test_empty_and_null_guards(void) {
    pulse_hist_t h;
    pulse_hist_init(&h);

    ASSERT_EQ_U64(0ULL, h.count);
    ASSERT_NEAR(0.0, pulse_hist_avg(&h), 1e-9);
    ASSERT_NEAR(0.0, pulse_hist_percentile(&h, 50.0), 1e-9);
    ASSERT_NEAR(0.0, pulse_hist_percentile(&h, 99.0), 1e-9);

    /* NULL pointer safety */
    pulse_hist_init(NULL);
    pulse_hist_record(NULL, 10.0);
    ASSERT_NEAR(0.0, pulse_hist_avg(NULL), 1e-9);
    ASSERT_NEAR(0.0, pulse_hist_percentile(NULL, 99.0), 1e-9);

    pulse_sched_init(NULL, 10000000LL, 10000000LL);
    ASSERT_EQ_I64(42LL, pulse_sched_record(NULL, 42LL, 100LL));
    ASSERT_NEAR(0.0, pulse_sched_miss_ratio(NULL), 1e-9);

    return 0;
}

static int test_single_negative_and_nan(void) {
    pulse_hist_t h;
    pulse_hist_init(&h);

    pulse_hist_record(&h, 12.5);
    ASSERT_EQ_U64(1ULL, h.count);
    ASSERT_NEAR(12.5, h.min_us, 1e-9);
    ASSERT_NEAR(12.5, h.max_us, 1e-9);
    ASSERT_NEAR(12.5, pulse_hist_avg(&h), 1e-9);
    ASSERT_NEAR(12.5, h.ewma_us, 1e-9);
    ASSERT_TRUE(pulse_hist_percentile(&h, 0.0) <= 12.5 + 1e-9);
    ASSERT_TRUE(pulse_hist_percentile(&h, 99.0) <= 12.5 + 1e-9);
    ASSERT_NEAR(12.5, pulse_hist_percentile(&h, 100.0), 1e-9);

    pulse_hist_t neg;
    pulse_hist_init(&neg);
    pulse_hist_record(&neg, -7.25);
    volatile double zero = 0.0;
    double nan_val = zero / zero;
    pulse_hist_record(&neg, nan_val);

    ASSERT_EQ_U64(2ULL, neg.count);
    ASSERT_NEAR(0.0, neg.min_us, 1e-9);
    ASSERT_NEAR(0.0, neg.max_us, 1e-9);
    ASSERT_NEAR(0.0, pulse_hist_avg(&neg), 1e-9);

    return 0;
}

static int test_quantiles_and_overflow(void) {
    pulse_hist_t h;
    pulse_hist_init(&h);

    /* 99 fast samples at 1.5 us (linear bucket [1.5, 1.75)) + 1 outlier at 1000 us */
    for (int i = 0; i < 99; i++) {
        pulse_hist_record(&h, 1.5);
    }
    pulse_hist_record(&h, 1000.0);

    ASSERT_EQ_U64(100ULL, h.count);
    ASSERT_NEAR(1.5, h.min_us, 1e-9);
    ASSERT_NEAR(1000.0, h.max_us, 1e-9);
    ASSERT_NEAR((99.0 * 1.5 + 1000.0) / 100.0, pulse_hist_avg(&h), 1e-6);

    double p50 = pulse_hist_percentile(&h, 50.0);
    double p99 = pulse_hist_percentile(&h, 99.0);
    double p999 = pulse_hist_percentile(&h, 99.9);
    ASSERT_TRUE(p50 >= 1.5 && p50 <= 1.75);
    ASSERT_TRUE(p99 >= 1.5 && p99 <= 1.75);
    ASSERT_TRUE(p999 >= 960.0 && p999 <= 1000.0);

    /* Uniform range 1..100 us */
    pulse_hist_t uni;
    pulse_hist_init(&uni);
    for (int i = 1; i <= 100; i++) {
        pulse_hist_record(&uni, (double)i);
    }
    ASSERT_NEAR(50.5, pulse_hist_avg(&uni), 1e-6);
    double up50 = pulse_hist_percentile(&uni, 50.0);
    double up99 = pulse_hist_percentile(&uni, 99.0);
    ASSERT_TRUE(up50 >= 49.0 && up50 <= 56.0);
    ASSERT_TRUE(up99 >= 96.0 && up99 <= 100.0);

    /* Overflow bucket (> 2^28 us) */
    pulse_hist_t ov;
    pulse_hist_init(&ov);
    pulse_hist_record(&ov, 300000000.0);
    ASSERT_NEAR(300000000.0, pulse_hist_percentile(&ov, 99.0), 1e-6);

    return 0;
}

static int test_ewma_smoothing(void) {
    pulse_hist_t h;
    pulse_hist_init(&h);

    pulse_hist_record(&h, 10.0);
    ASSERT_NEAR(10.0, h.ewma_us, 1e-9);

    pulse_hist_record(&h, 20.0); /* 0.2*20 + 0.8*10 = 12.0 */
    ASSERT_NEAR(12.0, h.ewma_us, 1e-9);

    pulse_hist_record(&h, 22.0); /* 0.2*22 + 0.8*12 = 14.0 */
    ASSERT_NEAR(14.0, h.ewma_us, 1e-9);

    return 0;
}

static int test_sched_signed_lateness_and_misses(void) {
    pulse_sched_stats_t s;
    const int64_t period = 10000000LL;    /* 10 ms */
    const int64_t thresh = 10000000LL;    /* 10 ms */
    pulse_sched_init(&s, period, thresh);

    /* 1. Early wakeup (-50 us): signed lateness preserved, overrun clamped to 0 */
    int64_t exp = 100000000LL;
    exp = pulse_sched_record(&s, exp, exp - 50000LL);
    ASSERT_EQ_I64(110000000LL, exp);
    ASSERT_NEAR(-50.0, s.last_signed_us, 1e-9);
    ASSERT_NEAR(-50.0, s.min_signed_us, 1e-9);
    ASSERT_NEAR(0.0, s.hist.max_us, 1e-9);
    ASSERT_EQ_U64(1ULL, s.total_periods);
    ASSERT_EQ_U64(0ULL, s.deadline_misses);

    /* 2. Slight overrun (+2.5 ms < 10 ms threshold): not a deadline miss */
    exp = pulse_sched_record(&s, exp, exp + 2500000LL);
    ASSERT_EQ_I64(120000000LL, exp);
    ASSERT_NEAR(2500.0, s.last_signed_us, 1e-9);
    ASSERT_NEAR(2500.0, s.hist.max_us, 1e-9);
    ASSERT_EQ_U64(2ULL, s.total_periods);
    ASSERT_EQ_U64(0ULL, s.deadline_misses);

    /* 3. Deadline miss (+12 ms > 10 ms threshold, <= 2*period) */
    exp = pulse_sched_record(&s, exp, exp + 12000000LL);
    ASSERT_EQ_I64(130000000LL, exp);
    ASSERT_EQ_U64(3ULL, s.total_periods);
    ASSERT_EQ_U64(1ULL, s.deadline_misses);
    ASSERT_NEAR(1.0 / 3.0, pulse_sched_miss_ratio(&s), 1e-9);

    return 0;
}

static int test_sched_gap_reset_gt_2x_period(void) {
    pulse_sched_stats_t s;
    const int64_t period = 10000000LL;    /* 10 ms */
    const int64_t thresh = 10000000LL;    /* 10 ms */
    pulse_sched_init(&s, period, thresh);

    /* Gap = 35 ms (> 2 * 10 ms): skipped = 3, delta_periods = 4, all 4 missed */
    int64_t next = pulse_sched_record(&s, 100000000LL, 135000000LL);
    ASSERT_EQ_I64(140000000LL, next);
    ASSERT_EQ_U64(4ULL, s.total_periods);
    ASSERT_EQ_U64(4ULL, s.deadline_misses);
    ASSERT_NEAR(1.0, pulse_sched_miss_ratio(&s), 1e-9);

    /* Gap = 25 ms (> 2 * 10 ms) with relaxed threshold 50 ms: 2 skipped, current OK */
    pulse_sched_stats_t relaxed;
    pulse_sched_init(&relaxed, period, 50000000LL);
    next = pulse_sched_record(&relaxed, 100000000LL, 125000000LL);
    ASSERT_EQ_I64(130000000LL, next);
    ASSERT_EQ_U64(3ULL, relaxed.total_periods);
    ASSERT_EQ_U64(2ULL, relaxed.deadline_misses);
    ASSERT_NEAR(2.0 / 3.0, pulse_sched_miss_ratio(&relaxed), 1e-9);

    return 0;
}

typedef int (*test_fn_t)(void);

static int run_test(const char *name, test_fn_t fn) {
    g_tests_run++;
    int rc = fn();
    if (rc == 0) {
        printf("PASS: %s\n", name);
    }
    return rc;
}

int main(void) {
    int failures = 0;

    failures += run_test("empty_and_null_guards", test_empty_and_null_guards);
    failures += run_test("single_negative_and_nan", test_single_negative_and_nan);
    failures += run_test("quantiles_and_overflow", test_quantiles_and_overflow);
    failures += run_test("ewma_smoothing", test_ewma_smoothing);
    failures += run_test("sched_signed_lateness_and_misses", test_sched_signed_lateness_and_misses);
    failures += run_test("sched_gap_reset_gt_2x_period", test_sched_gap_reset_gt_2x_period);

    printf("Summary: %d/%d tests passed\n", g_tests_run - failures, g_tests_run);
    return (failures == 0) ? EXIT_SUCCESS : EXIT_FAILURE;
}