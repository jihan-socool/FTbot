package main

import (
	"crypto/rand"
	"encoding/base64"
	"errors"
	"net"
	"sync"
	"sync/atomic"
	"time"

	"github.com/gorilla/websocket"
)

const stallAfter = 50 * time.Millisecond

type sessionState int

const (
	pending sessionState = iota
	spliced
	ended
)

type hostEntry struct {
	hid       string
	control   *socket
	admission []admHash
	sessions  map[string]*session
}

type session struct {
	r         *relay
	entry     *hostEntry
	sid       string
	adm       admHash
	phone     *socket
	data      *socket
	state     sessionState
	done      chan struct{}
	started   time.Time
	openTimer *time.Timer
	up, down  atomic.Int64
	paceMu    sync.Mutex
	meter     *heavyMeter
	throttle  *bucket
}

func newSession(r *relay, entry *hostEntry, adm admHash, phone *socket) *session {
	var raw [16]byte
	rand.Read(raw[:])
	s := &session{r: r, entry: entry, adm: adm, phone: phone, sid: base64.RawURLEncoding.EncodeToString(raw[:]), done: make(chan struct{}), started: time.Now()}
	entry.sessions[s.sid] = s
	s.openTimer = time.AfterFunc(ms(r.limits.OpenDeadlineMs), func() { s.end(closeNoDataSocket, "") })
	return s
}

func (s *session) spliceLocked(data *socket) {
	s.state = spliced
	s.data = data
	s.openTimer.Stop()
	s.meter = newHeavyMeter(s.r.limits.HeavyWindowMs, s.r.limits.HeavyBitsPerSecond)
	s.r.spliced++
	s.r.metrics.inc("relay_sessions_total", "")
	s.r.metrics.peak("sessions_spliced", s.r.spliced)
}

func (s *session) finish(code int) (data *socket, finished bool) {
	if data, finished = s.leave(); finished {
		s.r.log.sessionEnded(s, code)
	}
	return data, finished
}

func (s *session) leave() (data *socket, left bool) {
	s.r.mu.Lock()
	defer s.r.mu.Unlock()
	if s.state == ended {
		return nil, false
	}
	if s.state == spliced {
		s.r.spliced--
	}
	s.state = ended
	s.openTimer.Stop()
	close(s.done)
	delete(s.entry.sessions, s.sid)
	s.r.releaseLocked(s.entry)
	return s.data, true
}

func (s *session) end(code int, reason string) {
	data, finished := s.finish(code)
	if !finished {
		return
	}
	s.phone.closeWith(code, reason)
	if data != nil {
		data.closeWith(code, reason)
	}
}

func (s *session) closed(from *socket, code int) {
	data, finished := s.finish(code)
	if !finished {
		return
	}
	other := s.phone
	if from == s.phone {
		other = data
	}
	if other == nil {
		return
	}
	if !passThrough(code) {
		code = 1001
	}
	other.closeWith(code, "")
}

type direction struct {
	s        *session
	src, dst *socket
	up       bool
	stall    *time.Timer
}

// pump forwards src's messages until either end goes. It reads the next message only after the last one is written, so
// a destination that falls behind stops the source through TCP and the relay holds at most one message each way.
func (s *session) pump(src *socket, up bool) {
	d := direction{s: s, src: src, up: up}
	d.stall = time.AfterFunc(time.Hour, func() { s.r.metrics.inc("relay_backpressure_pauses_total", "") })
	d.stall.Stop()
	for {
		m, err := src.read(s.r.payloadBuffers)
		if err != nil {
			s.closed(src, src.closeCode(err))
			return
		}
		if d.dst == nil {
			d.dst = s.peer(up)
		}
		if d.dst == nil || !m.binary {
			m.free()
			s.end(closeMalformed, "")
			return
		}
		forwarded := d.forward(m.data)
		m.free()
		if !forwarded {
			s.closed(src, src.closeCode(src.discard()))
			return
		}
	}
}

func (s *session) peer(up bool) *socket {
	s.r.mu.Lock()
	defer s.r.mu.Unlock()
	if s.state != spliced {
		return nil
	}
	if up {
		return s.data
	}
	return s.phone
}

func (d *direction) forward(data []byte) bool {
	s, r := d.s, d.s.r
	if d.up {
		s.up.Add(int64(len(data)))
		r.metrics.up.Add(int64(len(data)))
	} else {
		s.down.Add(int64(len(data)))
		r.metrics.down.Add(int64(len(data)))
	}
	d.src.blocked.Store(true)
	defer d.src.blocked.Store(false)
	d.stall.Reset(stallAfter)
	err := d.dst.write(websocket.BinaryMessage, data, ms(r.limits.WedgeMs))
	d.stall.Stop()
	if err != nil {
		if timeout := net.Error(nil); errors.As(err, &timeout) && timeout.Timeout() {
			s.end(closeLimited, "")
		}
		return false
	}
	d.dst.mark()
	d.src.mark()
	if r.budgets.add(s.entry.hid, len(data)) {
		r.overBudget(s.entry)
		return false
	}
	if wait := s.pace(len(data)); wait > 0 {
		timer := time.NewTimer(wait)
		defer timer.Stop()
		select {
		case <-timer.C:
		case <-s.done:
			return false
		}
	}
	return true
}

func (s *session) pace(bytes int) time.Duration {
	s.paceMu.Lock()
	defer s.paceMu.Unlock()
	if s.throttle == nil {
		if !s.meter.add(bytes) {
			return 0
		}
		perMs := s.r.limits.ThrottleBitsPerSecond / 8 / 1000
		s.throttle = newBucket(max(float64(s.r.limits.MaxPayloadBytes), perMs*100), perMs)
		s.r.metrics.inc("relay_throttled_sessions_total", "")
		s.r.log.throttled(s.entry.hid)
	}
	return s.throttle.spend(float64(bytes))
}
