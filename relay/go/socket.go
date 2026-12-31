package main

import (
	"errors"
	"io"
	"net"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"

	"github.com/gorilla/websocket"
)

type socket struct {
	r        *relay
	conn     *websocket.Conn
	route    string
	writeMu  sync.Mutex
	life     atomic.Uint64
	blocked  atomic.Bool
	closing  atomic.Bool
	sentCode atomic.Int32
	// sent is closed once the close frame is written, or can no longer be.
	sent chan struct{}

	timerMu sync.Mutex
	timer   *time.Timer
	gone    bool
}

func newSocket(r *relay, conn *websocket.Conn, route string) *socket {
	s := &socket{r: r, conn: conn, route: route, sent: make(chan struct{})}
	conn.SetReadLimit(int64(r.limits.MaxPayloadBytes))
	conn.SetPongHandler(func(string) error {
		s.mark()
		return nil
	})
	return s
}

func (s *socket) mark() { s.life.Add(1) }

func (s *socket) closeWith(code int, reason string) {
	if s.beginClose(code) {
		s.r.metrics.inc("relay_closes_total", closeLabel(code))
		go s.sendClose(code, reason)
	}
}

func (s *socket) beginClose(code int) bool {
	if !s.closing.CompareAndSwap(false, true) {
		return false
	}
	s.sentCode.Store(int32(code))
	return true
}

func (s *socket) sendClose(code int, reason string) {
	defer close(s.sent)
	grace := ms(s.r.limits.CloseGraceMs)
	time.AfterFunc(grace, func() { s.conn.Close() })
	s.conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(code, reason), time.Now().Add(grace))
}

func (s *socket) write(kind int, data []byte, timeout time.Duration) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	s.conn.SetWriteDeadline(time.Now().Add(timeout))
	return s.conn.WriteMessage(kind, data)
}

func (s *socket) sendText(text string) {
	if !s.closing.Load() {
		s.write(websocket.TextMessage, []byte(text), ms(s.r.limits.OpenDeadlineMs))
	}
}

func (s *socket) after(delay time.Duration, next func()) {
	s.timerMu.Lock()
	defer s.timerMu.Unlock()
	if !s.gone {
		s.timer = time.AfterFunc(delay, next)
	}
}

func (s *socket) startHeartbeat() { s.after(ms(s.r.limits.PingIntervalMs), s.ping) }

func (s *socket) stopHeartbeat() {
	s.timerMu.Lock()
	defer s.timerMu.Unlock()
	s.gone = true
	if s.timer != nil {
		s.timer.Stop()
	}
}

func (s *socket) ping() {
	timeout := ms(s.r.limits.PongTimeoutMs)
	seen, deadline := s.life.Load(), time.Now().Add(timeout)
	s.conn.WriteControl(websocket.PingMessage, nil, deadline)
	s.after(time.Until(deadline), func() {
		if s.life.Load() == seen && !s.blocked.Load() && !s.closing.Load() {
			s.r.metrics.inc("relay_pong_timeouts_total", "")
			s.conn.Close()
			return
		}
		s.after(ms(s.r.limits.PingIntervalMs)-timeout, s.ping)
	})
}

type message struct {
	binary bool
	data   []byte
	buffer *[]byte
	pool   *sync.Pool
}

func (m message) free() { m.pool.Put(m.buffer) }

func bufferPool(size int) *sync.Pool {
	return &sync.Pool{New: func() any { b := make([]byte, size); return &b }}
}

// read returns one whole message, or as much of a longer one as pool's buffers hold. An error means no more messages can
// come from this socket.
func (s *socket) read(pool *sync.Pool) (message, error) {
	kind, reader, err := s.conn.NextReader()
	if err != nil {
		return message{}, s.refused(err)
	}
	m := message{binary: kind == websocket.BinaryMessage, buffer: pool.Get().(*[]byte), pool: pool}
	n, err := io.ReadFull(reader, *m.buffer)
	cut := err == nil
	if cut {
		_, err = io.Copy(io.Discard, reader)
	}
	m.data = (*m.buffer)[:n]
	switch {
	case err != nil && err != io.EOF && err != io.ErrUnexpectedEOF:
	case !m.binary && !cut && !utf8.Valid(m.data):
		err = errInvalidText
	default:
		s.mark()
		return m, nil
	}
	m.free()
	return message{}, s.refused(err)
}

var errInvalidText = errors.New("text that is not UTF-8")

// refused answers what gorilla/websocket 1.5.3 leaves to its caller: text that is not UTF-8, and a frame length with
// the top bit set, which it reports as over the limit without a close frame.
func (s *socket) refused(err error) error {
	code := 0
	switch {
	case errors.Is(err, errInvalidText):
		code = websocket.CloseInvalidFramePayloadData
	case errors.Is(err, websocket.ErrReadLimit):
		code = websocket.CloseMessageTooBig
	}
	if code != 0 && s.beginClose(code) {
		s.sendClose(code, "")
	}
	return err
}

func (s *socket) readFirst() map[string]any {
	deadline := time.AfterFunc(ms(s.r.limits.AuthDeadlineMs), func() { s.closeWith(closeMalformed, "") })
	object, err := s.readControl()
	deadline.Stop()
	if err == nil && object == nil {
		s.closeWith(closeMalformed, "")
	}
	return object
}

// readControl returns the next message's JSON object, or nil for a message that is not one or is too long to be.
func (s *socket) readControl() (map[string]any, error) {
	m, err := s.read(s.r.controlBuffers)
	if err != nil {
		return nil, err
	}
	defer m.free()
	if m.binary || len(m.data) > s.r.limits.AuthMessageBytes {
		return nil, nil
	}
	return parseObject(m.data), nil
}

func (s *socket) discard() error {
	for {
		m, err := s.read(s.r.controlBuffers)
		if err != nil {
			return err
		}
		m.free()
	}
}

// finish lets the peer read a close frame before the connection goes: closing a TCP socket that still holds unread
// bytes sends a reset, which can discard what was written.
func (s *socket) finish() {
	defer s.conn.Close()
	if s.closing.Load() {
		<-s.sent
	}
	raw := s.conn.NetConn()
	if tcp, ok := raw.(*net.TCPConn); ok && tcp.CloseWrite() == nil {
		raw.SetReadDeadline(time.Now().Add(ms(s.r.limits.CloseGraceMs)))
		io.Copy(io.Discard, raw)
	}
}

func (s *socket) closeCode(err error) int {
	if code := s.sentCode.Load(); code != 0 {
		return int(code)
	}
	var closed *websocket.CloseError
	if errors.As(err, &closed) {
		return closed.Code
	}
	return websocket.CloseAbnormalClosure
}
