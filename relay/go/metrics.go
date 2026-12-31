package main

import (
	"fmt"
	"io"
	"maps"
	"os"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
)

type family struct{ name, help, label string }

var counters = []family{
	{"relay_upgrades_total", "WebSocket upgrades accepted, by route", "route"},
	{"relay_refused_total", "Connections refused before or at the upgrade, by reason", "reason"},
	{"relay_closes_total", "Sockets the relay closed, by close code", "code"},
	{"relay_token_rejected_total", "Host tokens rejected, by reason", "reason"},
	{"relay_bytes_total", "Payload bytes forwarded, up = phone to host, down = host to phone", "dir"},
	{"relay_sessions_total", "Phone sessions spliced to a host", ""},
	{"relay_backpressure_pauses_total", "Times a source was paused because its destination was behind", ""},
	{"relay_throttled_sessions_total", "Sessions held to the heavy-session rate", ""},
	{"relay_host_budget_exceeded_total", "Hosts that used their daily byte budget", ""},
	{"relay_pong_timeouts_total", "Sockets cut for not answering a ping", ""},
}

var peaks = []family{
	{"hosts_connected", "Most hosts with a control socket at once on this node, by UTC day (today and the day before)", "day"},
	{"sessions_spliced", "Most phone sessions spliced at once on this node, by UTC day (today and the day before)", "day"},
	{"sockets_open", "Most WebSockets held at once on this node, by UTC day (today and the day before)", "day"},
}

const (
	lagTick       = 100 * time.Millisecond
	lagSamplesMax = 4_096
)

func closeLabel(code int) string { return strconv.Itoa(code) }

type gauge struct {
	name, help string
	value      float64
}

type metrics struct {
	mu       sync.Mutex
	counts   map[string]map[string]int64
	peaks    map[string]map[int64]int
	lag      []float64
	up, down atomic.Int64
	started  time.Time
}

func newMetrics() *metrics {
	return &metrics{counts: map[string]map[string]int64{}, peaks: map[string]map[int64]int{}, started: time.Now()}
}

func (m *metrics) sampleLag() {
	last := time.Now()
	for range time.Tick(lagTick) {
		now := time.Now()
		m.mu.Lock()
		if len(m.lag) < lagSamplesMax {
			m.lag = append(m.lag, max(0, (now.Sub(last)-lagTick).Seconds()))
		}
		m.mu.Unlock()
		last = now
	}
}

func (m *metrics) inc(name, label string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.setLocked(name, label, m.counts[name][label]+1)
}

func (m *metrics) setLocked(name, label string, value int64) {
	if m.counts[name] == nil {
		m.counts[name] = map[string]int64{}
	}
	m.counts[name][label] = value
}

func (m *metrics) peak(name string, value int) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.peakLocked(name, value)
}

func (m *metrics) peakLocked(name string, value int) {
	day := utcDay()
	if m.peaks[name] == nil {
		m.peaks[name] = map[int64]int{}
	}
	days := m.peaks[name]
	days[day] = max(days[day], value)
	maps.DeleteFunc(days, func(old int64, _ int) bool { return old < day-1 })
}

// residentBytes reads Linux's /proc; elsewhere the relay does not know its resident memory and says 0.
func residentBytes() float64 {
	statm, err := os.ReadFile("/proc/self/statm")
	if err != nil {
		return 0
	}
	fields := strings.Fields(string(statm))
	if len(fields) < 2 {
		return 0
	}
	pages, _ := strconv.ParseFloat(fields[1], 64)
	return pages * float64(os.Getpagesize())
}

func cpuSeconds() float64 {
	var usage syscall.Rusage
	if syscall.Getrusage(syscall.RUSAGE_SELF, &usage) != nil {
		return 0
	}
	return time.Duration(usage.Utime.Nano() + usage.Stime.Nano()).Seconds()
}

func (m *metrics) takeLagLocked() (p99, worst float64) {
	n := len(m.lag)
	if n == 0 {
		return 0, 0
	}
	slices.Sort(m.lag)
	p99, worst = m.lag[int(0.99*float64(n-1))], m.lag[n-1]
	m.lag = m.lag[:0]
	return p99, worst
}

func (m *metrics) render(w io.Writer, gauges []gauge) {
	m.mu.Lock()
	defer m.mu.Unlock()
	for name, bytes := range map[string]int64{"up": m.up.Load(), "down": m.down.Load()} {
		if bytes > 0 {
			m.setLocked("relay_bytes_total", name, bytes)
		}
	}
	for _, c := range counters {
		fmt.Fprintf(w, "# HELP %s %s\n# TYPE %s counter\n", c.name, c.help, c.name)
		if c.label == "" {
			fmt.Fprintf(w, "%s %d\n", c.name, m.counts[c.name][""])
			continue
		}
		for _, value := range slices.Sorted(maps.Keys(m.counts[c.name])) {
			fmt.Fprintf(w, "%s{%s=%q} %d\n", c.name, c.label, value, m.counts[c.name][value])
		}
	}
	for _, p := range peaks {
		held := 0
		for _, g := range gauges {
			if g.name == "relay_"+p.name {
				held = int(g.value)
			}
		}
		m.peakLocked(p.name, held)
		fmt.Fprintf(w, "# HELP relay_%s_peak %s\n# TYPE relay_%s_peak gauge\n", p.name, p.help, p.name)
		for _, day := range slices.Sorted(maps.Keys(m.peaks[p.name])) {
			date := time.Unix(day*86_400, 0).UTC().Format(time.DateOnly)
			fmt.Fprintf(w, "relay_%s_peak{day=%q} %d\n", p.name, date, m.peaks[p.name][day])
		}
	}
	p99, worst := m.takeLagLocked()
	var memory runtime.MemStats
	runtime.ReadMemStats(&memory)
	for _, g := range append(gauges,
		gauge{"relay_event_loop_lag_p99_seconds", "How late a 100 ms timer ran, p99 since the last scrape", p99},
		gauge{"relay_event_loop_lag_max_seconds", "How late a 100 ms timer ran, max since the last scrape", worst},
		gauge{"process_resident_memory_bytes", "Resident memory", residentBytes()},
		gauge{"process_heap_used_bytes", "Go heap in use", float64(memory.HeapAlloc)},
		gauge{"process_cpu_seconds_total", "User and system CPU time", cpuSeconds()},
		gauge{"process_start_time_seconds", "Start time, Unix seconds", float64(m.started.Unix())},
	) {
		kind := "gauge"
		if strings.HasSuffix(g.name, "_total") {
			kind = "counter"
		}
		fmt.Fprintf(w, "# HELP %s %s\n# TYPE %s %s\n%s %s\n", g.name, g.help, g.name, kind, g.name, strconv.FormatFloat(g.value, 'f', -1, 64))
	}
}
