package main

import (
	"net/netip"
	"testing"
	"testing/synctest"
	"time"
)

func TestClientKey(t *testing.T) {
	for _, c := range []struct {
		remote    string
		forwarded []string
		want      string
	}{
		{"203.0.113.9:1", []string{"198.51.100.1"}, "203.0.113.9"},
		{"[::1]:1", []string{"198.51.100.1"}, "::/64"},
		{"127.0.0.1:1", []string{"198.51.100.1"}, "198.51.100.1"},
		{"[::ffff:127.0.0.1]:1", []string{"198.51.100.1"}, "198.51.100.1"},
		{"127.0.0.1:1", []string{"10.0.0.1, 198.51.100.1"}, "198.51.100.1"},
		{"127.0.0.1:1", []string{"10.0.0.1", "198.51.100.2"}, "198.51.100.2"},
		{"127.0.0.1:1", nil, "127.0.0.1"},
		{"127.0.0.1:1", []string{"not-an-address"}, ""},
		{"127.0.0.1:1", []string{"198.51.100.1, "}, ""},
		{"", []string{"198.51.100.1"}, ""},
	} {
		if got, ok := clientKey(c.remote, c.forwarded); got != c.want || ok != (c.want != "") {
			t.Errorf("%s %q: %q %t, want %q", c.remote, c.forwarded, got, ok, c.want)
		}
	}
}

func TestAddressKeyGroupsIPv6By64(t *testing.T) {
	key := func(address string) string { return addressKey(netip.MustParseAddr(address)) }
	want := key("2001:db8:1:2:3:4:5:6")
	for _, same := range []string{"2001:db8:1:2::9", "2001:DB8:1:2:ffff::1%eth0"} {
		if key(same) != want {
			t.Errorf("%s: %s, want %s", same, key(same), want)
		}
	}
	if key("2001:db8:1:3::1") == want {
		t.Error("another /64 has the same key")
	}
	if key("::ffff:192.0.2.7") != "192.0.2.7" {
		t.Error("an IPv4-mapped address")
	}
}

func TestBucket(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		b := newBucket(3, 1.0/1000)
		if !b.take() || !b.take() || !b.take() || b.take() {
			t.Error("it starts with three")
		}
		time.Sleep(time.Second)
		if !b.take() || b.take() {
			t.Error("one comes back each second")
		}
		debt := newBucket(100, 10.0/1000)
		if debt.spend(100) != 0 || debt.spend(50) != 5*time.Second {
			t.Error("spend says how long the debt lasts")
		}
		time.Sleep(5 * time.Second)
		if debt.spend(0) != 0 {
			t.Error("the debt is paid")
		}
	})
}

func TestIPLimiter(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		l := &ipLimiter{entries: map[string]*ipEntry{}, perMinute: 60, openMax: 1_000}
		for range 60 {
			if verdict := l.admit("a"); verdict != "" {
				t.Fatal(verdict)
			}
		}
		if l.admit("a") != "rate" || l.admit("b") != "" {
			t.Error("each key has its own 60 a minute")
		}
		time.Sleep(time.Second)
		if l.admit("a") != "" || l.admit("a") != "rate" {
			t.Error("one a second comes back")
		}
		l.openMax = 1
		if l.admit("b") != "open" {
			t.Error("open sockets are capped")
		}
		l.release("b")
		if l.admit("b") != "" {
			t.Error("a release frees a slot")
		}
		l.release("b")
		l.sweep()
		if l.size() != 2 {
			t.Error("b's bucket is not full yet")
		}
		time.Sleep(time.Minute)
		l.sweep()
		if l.size() != 1 {
			t.Error("only a, which still has sockets open, is kept")
		}
	})
}

func TestHostBudgetStartsOverEachUTCDay(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		b := &hostBudgets{entries: map[string]*budget{}, limit: 1_000}
		if b.add("h", 999) || b.over("h") {
			t.Error("under the limit")
		}
		if !b.add("h", 2) || !b.over("h") || b.add("h", 2) {
			t.Error("the crossing is said once")
		}
		time.Sleep(24 * time.Hour)
		if b.over("h") || b.add("h", 1_000) {
			t.Error("a new day starts at zero")
		}
		time.Sleep(24 * time.Hour)
		b.sweep()
		if len(b.entries) != 0 {
			t.Error("yesterday's count is forgotten")
		}
	})
}

func TestHeavyMeter(t *testing.T) {
	const windowMs, bits = 30 * 60_000, 50e6
	run := func(share float64) (heavy bool) {
		m := newHeavyMeter(windowMs, bits)
		for range 31 * 60 {
			time.Sleep(time.Second)
			heavy = m.add(int(bits / 8 * share))
		}
		return heavy
	}
	synctest.Test(t, func(t *testing.T) {
		if !run(1.1) {
			t.Error("above the rate for a window")
		}
		if run(0.95) {
			t.Error("under the rate")
		}
		m := newHeavyMeter(windowMs, bits)
		if m.add(1e12) {
			t.Error("a session younger than the window")
		}
		time.Sleep(31 * time.Minute)
		if m.add(1) {
			t.Error("a burst that slid out of the window")
		}
		time.Sleep(10 * 30 * time.Minute)
		if m.add(1) {
			t.Error("a long silence")
		}
	})
}
