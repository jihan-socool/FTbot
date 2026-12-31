package main

import (
	"encoding/json"
	"io"
	"math"
	"strings"
	"sync"
	"time"
)

// logger writes one JSON line per event. Each field is a count, a duration, a close code or hid8, so no address, token,
// admission value or payload byte has a field it could be written into.
type logger struct {
	mu   sync.Mutex
	out  io.Writer
	node string
}

type field struct {
	name  string
	value any
}

func (l *logger) write(event string, fields ...field) {
	var line strings.Builder
	line.WriteByte('{')
	for i, f := range append([]field{{"ts", time.Now().UTC().Format("2006-01-02T15:04:05.000Z")}, {"node", l.node}, {"ev", event}}, fields...) {
		if i > 0 {
			line.WriteByte(',')
		}
		name, _ := json.Marshal(f.name)
		value, _ := json.Marshal(f.value)
		line.Write(name)
		line.WriteByte(':')
		line.Write(value)
	}
	line.WriteString("}\n")
	l.mu.Lock()
	defer l.mu.Unlock()
	io.WriteString(l.out, line.String())
}

func secondsSince(started time.Time) int { return int(math.Round(time.Since(started).Seconds())) }

func (l *logger) started(port int) { l.write("start", field{"port", port}) }

func (l *logger) stopped() { l.write("stop") }

func (l *logger) draining(hosts, sessions int) {
	l.write("drain", field{"hosts", hosts}, field{"sessions", sessions})
}

func (l *logger) throttled(hid string) { l.write("throttle", field{"hid8", hid8(hid)}) }

func (l *logger) overBudget(hid string) { l.write("budget", field{"hid8", hid8(hid)}) }

func (l *logger) hostGone(hid string, since time.Time, code int) {
	l.write("host", field{"hid8", hid8(hid)}, field{"dur_s", secondsSince(since)}, field{"close", code})
}

func (l *logger) sessionEnded(s *session, code int) {
	l.write("session", field{"hid8", hid8(s.entry.hid)}, field{"dur_s", secondsSince(s.started)},
		field{"up", s.up.Load()}, field{"down", s.down.Load()}, field{"close", code})
}
