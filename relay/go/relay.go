package main

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/json"
	"fmt"
	"maps"
	"net"
	"net/http"
	"os"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/gorilla/websocket"
)

type relay struct {
	config
	log         *logger
	metrics     *metrics
	ips         *ipLimiter
	budgets     *hostBudgets
	connections atomic.Int64
	// Each holds one byte over its limit. A socket that has not proved who it is, or only ever sends JSON, gets the small
	// ones, so many slow senders cannot each hold a whole payload's worth.
	payloadBuffers, controlBuffers *sync.Pool

	mu        sync.Mutex
	draining  bool
	hosts     map[string]*hostEntry
	sockets   map[*socket]struct{}
	connected int
	spliced   int
}

// connectionHeadroom is how many connections past the socket cap are taken, so a refusal can still carry a close code.
const connectionHeadroom = 1_024

const (
	restartingText = `{"t":"restarting","reconnectInMs":0,"tryForMs":15000}`
	restartRetry   = `{"retryInMs":1000}`
	fullRetry      = `{"retryInMs":5000}`
	readyText      = `{"t":"ready"}`
)

func newRelay(c config) *relay {
	return &relay{
		config: c, log: &logger{out: os.Stdout, node: c.node}, metrics: newMetrics(),
		ips:            &ipLimiter{entries: map[string]*ipEntry{}, perMinute: float64(c.limits.IPNewPerMinute), openMax: c.limits.IPOpenMax},
		budgets:        &hostBudgets{entries: map[string]*budget{}, limit: c.limits.HostBytesPerDay},
		payloadBuffers: bufferPool(c.limits.MaxPayloadBytes + 1), controlBuffers: bufferPool(c.limits.AuthMessageBytes + 1),
		hosts: map[string]*hostEntry{}, sockets: map[*socket]struct{}{},
	}
}

func (r *relay) releaseLocked(entry *hostEntry) {
	if entry.control == nil && len(entry.sessions) == 0 && r.hosts[entry.hid] == entry {
		delete(r.hosts, entry.hid)
	}
}

func (r *relay) admittedLocked(entry *hostEntry, adm admHash) bool {
	var set []admHash
	if entry != nil && entry.control != nil {
		set = entry.admission
	}
	found := 0
	for i := range r.limits.AdmissionMax {
		candidate, real := admHash{}, 0
		if i < len(set) {
			candidate, real = set[i], 1
		}
		found |= subtle.ConstantTimeCompare(candidate[:], adm[:]) & real
	}
	return found == 1
}

func (r *relay) overBudget(entry *hostEntry) {
	r.metrics.inc("relay_host_budget_exceeded_total", "")
	r.log.overBudget(entry.hid)
	for _, s := range r.sessionsOf(entry) {
		s.end(closeLimited, "")
	}
}

func (r *relay) sessionsOf(entry *hostEntry) []*session {
	r.mu.Lock()
	defer r.mu.Unlock()
	return slices.Collect(maps.Values(entry.sessions))
}

func (r *relay) checkToken(token any, expectHid string) (claims, bool) {
	c, failure := verifyToken(token, r.tokenKeys, float64(time.Now().UnixMilli())/1000, expectHid)
	if failure != "" {
		r.metrics.inc("relay_token_rejected_total", failure)
	}
	return c, failure == ""
}

func (r *relay) takeControl(hid string, s *socket) (entry *hostEntry, previous *socket) {
	r.mu.Lock()
	defer r.mu.Unlock()
	entry = r.hosts[hid]
	if entry == nil {
		entry = &hostEntry{hid: hid, sessions: map[string]*session{}}
		r.hosts[hid] = entry
	}
	previous = entry.control
	entry.control, entry.admission = s, nil
	if previous == nil {
		r.connected++
		r.metrics.peak("hosts_connected", r.connected)
	}
	return entry, previous
}

// replaceAdmission makes set the one `s` admits and returns the sessions it no longer holds. Both happen under one lock:
// a newer control socket starts with an empty set, which must never be what the old one's sessions are checked against.
func (r *relay) replaceAdmission(entry *hostEntry, s *socket, set []admHash) (revoked []*session) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if entry.control != s {
		return nil
	}
	entry.admission = set
	for _, x := range entry.sessions {
		if !r.admittedLocked(entry, x.adm) {
			revoked = append(revoked, x)
		}
	}
	return revoked
}

func (r *relay) dropControl(entry *hostEntry, s *socket) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if entry.control == s {
		entry.control, entry.admission = nil, nil
		r.connected--
	}
	r.releaseLocked(entry)
}

func (r *relay) serveControl(s *socket) {
	first := s.readFirst()
	if first == nil {
		return
	}
	token, isText := first["token"].(string)
	if !isV1(first, "auth") || !isText {
		s.closeWith(closeMalformed, "")
		return
	}
	verified, ok := r.checkToken(token, "")
	if !ok {
		s.closeWith(closeTokenInvalid, "")
		return
	}

	entry, previous := r.takeControl(verified.hid, s)
	if previous != nil {
		previous.closeWith(closeReplaced, "")
	}

	since := time.Now()
	hello, _ := json.Marshal(struct {
		T           string `json:"t"`
		V           int    `json:"v"`
		Node        string `json:"node"`
		SessionsMax int    `json:"sessionsMax"`
	}{"hello", 1, r.node, r.limits.HostSessionsMax})
	untilExpiry := func(exp float64) time.Duration {
		return max(0, time.Until(time.UnixMilli(int64(exp*1000))))
	}
	expiry := time.AfterFunc(untilExpiry(verified.exp), func() { s.closeWith(closeTokenInvalid, "") })
	defer expiry.Stop()
	admitDeadline := time.AfterFunc(ms(r.limits.AdmitDeadlineMs), func() { s.closeWith(closeMalformed, "") })
	defer admitDeadline.Stop()
	rate := newBucket(float64(r.limits.ControlBurst), r.limits.ControlPerSecond/1000)
	s.startHeartbeat()
	s.sendText(string(hello))

	for {
		next, err := s.readControl()
		if err != nil {
			r.dropControl(entry, s)
			r.log.hostGone(entry.hid, since, s.closeCode(err))
			return
		}
		if s.closing.Load() {
			continue
		}
		if !rate.take() {
			s.closeWith(closeLimited, "")
			continue
		}
		if next["t"] == "auth" {
			refresh, isText := next["token"].(string)
			if !isV1(next, "auth") || !isText {
				s.closeWith(closeMalformed, "")
				continue
			}
			renewed, ok := r.checkToken(refresh, entry.hid)
			if !ok {
				s.closeWith(closeTokenInvalid, "")
				continue
			}
			expiry.Reset(untilExpiry(renewed.exp))
			s.sendText(string(hello))
			continue
		}
		set, ok := parseAdmit(next, r.limits.AdmissionMax)
		if !ok {
			s.closeWith(closeMalformed, "")
			continue
		}
		admitDeadline.Stop()
		for _, revoked := range r.replaceAdmission(entry, s, set) {
			revoked.end(closeNotFound, "")
		}
	}
}

func (r *relay) serveData(s *socket) {
	first := s.readFirst()
	if first == nil {
		return
	}
	token, isText := first["token"].(string)
	_, sidOK := decodeB64u(first["sid"], 16, 4096)
	if !isV1(first, "data") || !isText || !sidOK {
		s.closeWith(closeMalformed, "")
		return
	}
	verified, ok := r.checkToken(token, "")
	if !ok {
		s.closeWith(closeTokenInvalid, "")
		return
	}
	r.mu.Lock()
	var waiting *session
	if entry := r.hosts[verified.hid]; entry != nil {
		waiting = entry.sessions[first["sid"].(string)]
	}
	if waiting == nil || waiting.state != pending {
		r.mu.Unlock()
		s.closeWith(closeNotFound, "")
		return
	}
	waiting.spliceLocked(s)
	r.mu.Unlock()
	waiting.phone.startHeartbeat()
	s.startHeartbeat()
	waiting.phone.sendText(readyText)
	waiting.pump(s, false)
}

func (r *relay) servePhone(s *socket) {
	first := s.readFirst()
	if first == nil {
		return
	}
	_, hidOK := decodeB64u(first["hid"], 16, 4096)
	adm, admOK := decodeB64u(first["adm"], 32, 4096)
	if !isV1(first, "phone") || !hidOK || !admOK {
		s.closeWith(closeMalformed, "")
		return
	}
	hid, hash := first["hid"].(string), admHash(sha256.Sum256(adm))
	over := r.budgets.over(hid)
	r.mu.Lock()
	entry := r.hosts[hid]
	if !r.admittedLocked(entry, hash) {
		r.mu.Unlock()
		s.closeWith(closeNotFound, "")
		return
	}
	if len(entry.sessions) >= r.limits.HostSessionsMax || over {
		r.mu.Unlock()
		s.closeWith(closeLimited, "")
		return
	}
	waiting, control := newSession(r, entry, hash, s), entry.control
	r.mu.Unlock()
	control.sendText(fmt.Sprintf(`{"t":"open","sid":%q}`, waiting.sid))
	waiting.pump(s, true)
}

var upgrader = websocket.Upgrader{
	Subprotocols: []string{subprotocol},
	CheckOrigin:  func(*http.Request) bool { return true },
}

func (r *relay) route(path string) (string, func(*socket)) {
	switch path {
	case "/v1/host":
		return "host", r.serveControl
	case "/v1/host/data":
		return "data", r.serveData
	case "/v1/phone":
		return "phone", r.servePhone
	}
	return "", nil
}

func (r *relay) ServeHTTP(w http.ResponseWriter, req *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if !websocket.IsWebSocketUpgrade(req) {
		r.serveHTTPOnly(w, req)
		return
	}
	refuse := func(status int, reason string) {
		r.metrics.inc("relay_refused_total", reason)
		w.Header().Set("Connection", "close")
		w.WriteHeader(status)
	}
	name, serve := r.route(req.RequestURI)
	if serve == nil {
		refuse(http.StatusNotFound, "path")
		return
	}
	if origins, sent := req.Header["Origin"]; sent && !(name == "phone" && len(origins) == 1 && r.phoneOrigins[origins[0]]) {
		refuse(http.StatusForbidden, "origin")
		return
	}
	if !slices.Contains(websocket.Subprotocols(req), subprotocol) {
		refuse(http.StatusBadRequest, "subprotocol")
		return
	}
	key, ok := clientKey(req.RemoteAddr, req.Header.Values("X-Forwarded-For"))
	if !ok {
		refuse(http.StatusBadRequest, "forwarded_for")
		return
	}
	conn, err := upgrader.Upgrade(w, req, nil)
	if err != nil {
		return
	}
	// On its own goroutine, so net/http can free the request while the socket lives.
	go r.serveSocket(newSocket(r, conn, name), key, serve)
}

func (r *relay) admitSocket(s *socket, key string) (reason string, code int, text string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.draining {
		return "draining", closeUnavailable, restartRetry
	}
	if len(r.sockets) >= r.limits.SocketsMax {
		return "full", closeUnavailable, fullRetry
	}
	if verdict := r.ips.admit(key); verdict != "" {
		return "ip_" + verdict, closeLimited, ""
	}
	r.sockets[s] = struct{}{}
	r.metrics.peak("sockets_open", len(r.sockets))
	return "", 0, ""
}

func (r *relay) forgetSocket(s *socket, key string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	delete(r.sockets, s)
	r.ips.release(key)
}

func (r *relay) serveSocket(s *socket, key string, serve func(*socket)) {
	r.connections.Add(1)
	defer r.connections.Add(-1)
	if reason, code, text := r.admitSocket(s, key); reason != "" {
		r.metrics.inc("relay_refused_total", reason)
		s.closeWith(code, text)
		s.discard()
		s.finish()
		return
	}
	defer r.forgetSocket(s, key)
	r.metrics.inc("relay_upgrades_total", s.route)
	serve(s)
	s.discard()
	s.stopHeartbeat()
	s.finish()
}

// limitConnections counts what net/http holds; a hijacked connection is counted by serveSocket from then on.
func (r *relay) limitConnections(conn net.Conn, state http.ConnState) {
	switch state {
	case http.StateNew:
		if r.connections.Add(1) > int64(r.limits.SocketsMax+connectionHeadroom) {
			conn.Close()
		}
	case http.StateHijacked, http.StateClosed:
		r.connections.Add(-1)
	}
}

func (r *relay) isDraining() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.draining
}

func (r *relay) serveHTTPOnly(w http.ResponseWriter, req *http.Request) {
	switch {
	case req.Method == http.MethodGet && req.RequestURI == "/healthz":
		w.Header().Set("Content-Type", "application/json")
		draining := r.isDraining()
		if draining {
			w.WriteHeader(http.StatusServiceUnavailable)
		}
		fmt.Fprintf(w, `{"ok":%t,"node":%q}`, !draining, r.node)
	case req.Method == http.MethodGet && req.RequestURI == "/metrics" && r.metricsToken != "":
		presented, isBearer := strings.CutPrefix(req.Header.Get("Authorization"), "Bearer ")
		a, b := sha256.Sum256([]byte(presented)), sha256.Sum256([]byte(r.metricsToken))
		if !isBearer || subtle.ConstantTimeCompare(a[:], b[:]) != 1 {
			w.Header().Set("Www-Authenticate", "Bearer")
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		w.Header().Set("Content-Type", "text/plain; version=0.0.4")
		r.metrics.render(w, r.gauges())
	default:
		w.WriteHeader(http.StatusNotFound)
	}
}

func (r *relay) gauges() []gauge {
	r.mu.Lock()
	defer r.mu.Unlock()
	waiting := 0
	for _, entry := range r.hosts {
		for _, s := range entry.sessions {
			if s.state == pending {
				waiting++
			}
		}
	}
	draining := 0.0
	if r.draining {
		draining = 1
	}
	return []gauge{
		{"relay_hosts_connected", "Hosts with a control socket on this node", float64(r.connected)},
		{"relay_sessions_pending", "Phones waiting for their host's data socket", float64(waiting)},
		{"relay_sessions_spliced", "Phone sessions spliced to a host", float64(r.spliced)},
		{"relay_sockets_open", "WebSockets held, every route", float64(len(r.sockets))},
		{"relay_sockets_max", "WebSockets this node holds before answering 4503", float64(r.limits.SocketsMax)},
		{"relay_ip_entries", "Client keys with limiter state", float64(r.ips.size())},
		{"relay_draining", "1 while the node is shutting down", draining},
	}
}

func (r *relay) startDraining() (sessions []*session, controls, others []*socket) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.draining = true
	isControl := map[*socket]bool{}
	for _, entry := range r.hosts {
		for _, s := range entry.sessions {
			sessions = append(sessions, s)
		}
		if entry.control != nil {
			controls = append(controls, entry.control)
			isControl[entry.control] = true
		}
	}
	for s := range r.sockets {
		if !isControl[s] {
			others = append(others, s)
		}
	}
	return sessions, controls, others
}

// drain tells hosts the node is restarting, closes phones with 4503, and returns once every socket is gone or `within`
// has passed.
func (r *relay) drain(within time.Duration) {
	sessions, controls, others := r.startDraining()
	r.log.draining(len(controls), len(sessions))
	for _, s := range sessions {
		s.end(closeUnavailable, restartRetry)
	}
	for _, s := range controls {
		go func() {
			s.sendText(restartingText)
			s.closeWith(websocket.CloseGoingAway, "")
		}()
	}
	for _, s := range others {
		s.closeWith(closeUnavailable, restartRetry)
	}
	for deadline := time.Now().Add(within); time.Now().Before(deadline) && r.openSockets() > 0; {
		time.Sleep(20 * time.Millisecond)
	}
}

func (r *relay) openSockets() int {
	r.mu.Lock()
	defer r.mu.Unlock()
	return len(r.sockets)
}
