ARCH ?= x86_64

ifeq ($(ARCH),aarch64le)
	VARIANT = gcc_ntoaarch64le
else
	VARIANT = gcc_ntox86_64
endif

CC      = qcc
CFLAGS  = -V$(VARIANT) -Wall -Wextra -O2 -D_QNX_SOURCE
LDFLAGS = -lslog2 -lsocket

SRCS       = src/main.c src/ipc_bench.c src/proc_and_slog.c src/resmgr.c src/http_server.c src/pulse_stats.c
TARGET     = qnx-pulse-agent

CTL_SRCS   = src/qnxpulse_ctl.c
CTL_TARGET = qnxpulse-ctl

.PHONY: all clean aarch64

all: $(TARGET) $(CTL_TARGET)

$(TARGET): $(SRCS) src/pulse_agent.h src/pulse_devctl.h src/pulse_stats.h
	$(CC) $(CFLAGS) $(SRCS) -o $(TARGET) $(LDFLAGS)

$(CTL_TARGET): $(CTL_SRCS) src/pulse_devctl.h
	$(CC) $(CFLAGS) $(CTL_SRCS) -o $(CTL_TARGET)

aarch64:
	$(MAKE) ARCH=aarch64le

clean:
	rm -f $(TARGET) $(CTL_TARGET)