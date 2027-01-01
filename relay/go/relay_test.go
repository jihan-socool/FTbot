package main

import (
	"crypto/sha256"
	"strings"
	"testing"
	"testing/synctest"
	"time"
)

func TestAdmission(t *testing.T) {
	r := newRelay(config{limits: defaultLimits})
	hash := func(text string) admHash { return sha256.Sum256([]byte(text)) }
	entry := &hostEntry{hid: "h", admission: []admHash{hash("other"), hash("phone")}, sessions: map[string]*session{}}
	if r.admittedLocked(entry, hash("phone")) {
		t.Error("a host with no control socket admits nobody")
	}
	entry.control = &socket{}
	if !r.admittedLocked(entry, hash("phone")) || r.admittedLocked(entry, hash("stranger")) || r.admittedLocked(nil, hash("phone")) {
		t.Error("only a phone in the set of a connected host")
	}
	entry.admission = nil
	if r.admittedLocked(entry, hash("phone")) || r.admittedLocked(entry, admHash{}) {
		t.Error("an empty slot matches nothing")
	}
}

func TestANewControlSocketNeverCostsAnAdmittedSession(t *testing.T) {
	r := newRelay(config{limits: defaultLimits})
	phone := sha256.Sum256([]byte("phone"))
	old, _ := r.takeControl("h", &socket{})
	old.sessions["s"] = &session{adm: phone}
	for range 20_000 {
		leaving := old.control
		start, revoked := make(chan struct{}), make(chan int)
		go func() {
			<-start
			revoked <- len(r.replaceAdmission(old, leaving, []admHash{phone}))
		}()
		close(start)
		r.takeControl("h", &socket{})
		if n := <-revoked; n != 0 {
			t.Fatal("the old socket's set was enforced against the new socket's empty one")
		}
	}
}

func TestReplacingTheSetRevokesOnlyWhatItDropped(t *testing.T) {
	r := newRelay(config{limits: defaultLimits})
	kept, dropped := sha256.Sum256([]byte("kept")), sha256.Sum256([]byte("dropped"))
	control := &socket{}
	entry, _ := r.takeControl("h", control)
	entry.sessions["kept"], entry.sessions["dropped"] = &session{adm: kept}, &session{adm: dropped}
	if revoked := r.replaceAdmission(entry, control, []admHash{kept}); len(revoked) != 1 || revoked[0].adm != dropped {
		t.Fatalf("%d revoked", len(revoked))
	}
	if revoked := r.replaceAdmission(entry, &socket{}, nil); len(revoked) != 0 || len(entry.admission) != 1 {
		t.Fatal("a socket that is no longer the host's changed its set")
	}
}

func TestAHostIsForgottenWithItsLastSocket(t *testing.T) {
	r := newRelay(config{limits: defaultLimits})
	control := &socket{}
	entry := &hostEntry{hid: "h", control: control, sessions: map[string]*session{"s": {}}}
	r.hosts["h"], r.connected = entry, 1
	r.dropControl(entry, &socket{})
	if r.connected != 1 || r.hosts["h"] != entry {
		t.Fatal("a replaced control socket takes nothing with it")
	}
	r.dropControl(entry, control)
	if r.connected != 0 || r.hosts["h"] != entry {
		t.Fatal("a host with a session is kept")
	}
	delete(entry.sessions, "s")
	r.releaseLocked(entry)
	if len(r.hosts) != 0 {
		t.Fatal("a host with nothing left is kept")
	}
}

func TestPhoneOrigins(t *testing.T) {
	t.Setenv("RELAY_NODE", "relay1")
	t.Setenv("RELAY_TOKEN_KEYS", `{"k1":"`+strings.Repeat("A", 43)+`"}`)
	load := func(value string) (map[string]bool, error) {
		t.Setenv("RELAY_PHONE_ORIGINS", value)
		c, err := loadConfig()
		return c.phoneOrigins, err
	}
	for value, want := range map[string]int{
		"": 0, " ": 0,
		" https://app.example.com , https://web.example.org:8443,":         2,
		"https://[::1]:8443,https://[fd00::a:1],https://192.168.1.20:8443": 3,
		"https://app.example.com.":                                         1,
		strings.Repeat("https://a.example.com,", 8):                        1,
	} {
		if origins, err := load(value); err != nil || len(origins) != want {
			t.Errorf("%q: %v %v", value, origins, err)
		}
	}
	for _, bad := range []string{
		"http://app.example.com", "https://app.example.com/", "https://app.example.com/pair", "https://app.example.com?x=1",
		"https://app.example.com#x", "https://user@app.example.com", "https://App.example.com", "https://app.example.com:443",
		"https://*.example.com", "https://*", "https://[0:0::1]", "https://[::1]:443", "app.example.com", "null",
		"https://app.example.com,ftp://files.example.com",
	} {
		if _, err := load(bad); err == nil || !strings.HasPrefix(err.Error(), "RELAY_PHONE_ORIGINS") || strings.Contains(err.Error(), bad) {
			t.Errorf("%q: %v", bad, err)
		}
	}
	nine := make([]string, 9)
	for i := range nine {
		nine[i] = "https://app" + string(rune('0'+i)) + ".example.com"
	}
	if _, err := load(strings.Join(nine, ",")); err == nil {
		t.Error("nine origins")
	}
	if origins, err := load(strings.Join(nine[:8], ",")); err != nil || len(origins) != 8 {
		t.Error("eight origins")
	}
}

func TestSettingsThatStopTheRelay(t *testing.T) {
	good := map[string]string{"RELAY_NODE": "relay1", "RELAY_TOKEN_KEYS": `{"k1":"` + strings.Repeat("A", 43) + `"}`}
	for name, bad := range map[string]string{"RELAY_NODE": "relay0", "RELAY_TOKEN_KEYS": "", "RELAY_METRICS_TOKEN": "short-secret", "RELAY_PORT": "65536"} {
		t.Run(name, func(t *testing.T) {
			for key, value := range good {
				t.Setenv(key, value)
			}
			t.Setenv(name, bad)
			if _, err := loadConfig(); err == nil || !strings.Contains(err.Error(), name) || (bad != "" && strings.Contains(err.Error(), bad)) {
				t.Fatalf("%v", err)
			}
		})
	}
}

func TestDailyPeaks(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		m := newMetrics()
		render := func(gauges ...gauge) string {
			var text strings.Builder
			m.render(&text, gauges)
			return text.String()
		}
		has := func(text, line string) {
			t.Helper()
			if !strings.Contains(text, line+"\n") {
				t.Errorf("no %s", line)
			}
		}
		today := func() string { return time.Now().UTC().Format(time.DateOnly) }
		first := today()
		m.peak("hosts_connected", 7)
		m.peak("hosts_connected", 5)
		has(render(), `relay_hosts_connected_peak{day="`+first+`"} 7`)
		has(render(), `relay_sessions_spliced_peak{day="`+first+`"} 0`)
		time.Sleep(24 * time.Hour)
		second := today()
		text := render(gauge{"relay_hosts_connected", "h", 4})
		has(text, `relay_hosts_connected_peak{day="`+first+`"} 7`)
		has(text, `relay_hosts_connected_peak{day="`+second+`"} 4`)
		time.Sleep(3 * 24 * time.Hour)
		if text := render(); strings.Contains(text, second) {
			t.Error("a day before yesterday is still there")
		}
	})
}

func TestCounters(t *testing.T) {
	m := newMetrics()
	m.inc("relay_closes_total", "4404")
	m.inc("relay_closes_total", "4404")
	m.up.Add(1_000)
	var text strings.Builder
	m.render(&text, nil)
	for _, line := range []string{`relay_closes_total{code="4404"} 2`, `relay_bytes_total{dir="up"} 1000`, "relay_sessions_total 0", "# TYPE relay_closes_total counter"} {
		if !strings.Contains(text.String(), line+"\n") {
			t.Errorf("no %s", line)
		}
	}
}
