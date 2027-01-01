package main

import (
	"math"
	"net/netip"
	"strings"
	"sync"
	"time"
)

type bucket struct {
	capacity, perMs, tokens float64
	last                    time.Time
}

func newBucket(capacity, perMs float64) *bucket {
	return &bucket{capacity: capacity, perMs: perMs, tokens: capacity, last: time.Now()}
}

func (b *bucket) refill() {
	now := time.Now()
	b.tokens = min(b.capacity, b.tokens+float64(now.Sub(b.last))/1e6*b.perMs)
	b.last = now
}

func (b *bucket) take() bool {
	b.refill()
	if b.tokens < 1 {
		return false
	}
	b.tokens--
	return true
}

func (b *bucket) spend(count float64) time.Duration {
	b.refill()
	b.tokens -= count
	if b.tokens >= 0 {
		return 0
	}
	return time.Duration(math.Ceil(-b.tokens/b.perMs)) * time.Millisecond
}

type ipEntry struct {
	bucket *bucket
	open   int
}

type ipLimiter struct {
	mu        sync.Mutex
	entries   map[string]*ipEntry
	perMinute float64
	openMax   int
}

func (l *ipLimiter) admit(key string) string {
	l.mu.Lock()
	defer l.mu.Unlock()
	entry := l.entries[key]
	if entry == nil {
		entry = &ipEntry{bucket: newBucket(l.perMinute, l.perMinute/60_000)}
		l.entries[key] = entry
	}
	if entry.open >= l.openMax {
		return "open"
	}
	if !entry.bucket.take() {
		return "rate"
	}
	entry.open++
	return ""
}

func (l *ipLimiter) release(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if entry := l.entries[key]; entry != nil && entry.open > 0 {
		entry.open--
	}
}

func (l *ipLimiter) sweep() {
	l.mu.Lock()
	defer l.mu.Unlock()
	for key, entry := range l.entries {
		if entry.bucket.refill(); entry.open == 0 && entry.bucket.tokens >= entry.bucket.capacity {
			delete(l.entries, key)
		}
	}
}

func (l *ipLimiter) size() int {
	l.mu.Lock()
	defer l.mu.Unlock()
	return len(l.entries)
}

func clientKey(remote string, forwarded []string) (string, bool) {
	peer, err := netip.ParseAddrPort(remote)
	if err != nil {
		return "", false
	}
	address := peer.Addr().Unmap()
	if address != netip.AddrFrom4([4]byte{127, 0, 0, 1}) || len(forwarded) == 0 {
		return addressKey(address), true
	}
	header := strings.Join(forwarded, ",")
	last, err := netip.ParseAddr(strings.TrimSpace(header[strings.LastIndexByte(header, ',')+1:]))
	if err != nil {
		return "", false
	}
	return addressKey(last), true
}

func addressKey(address netip.Addr) string {
	address = address.Unmap().WithZone("")
	if address.Is4() {
		return address.String()
	}
	prefix, _ := address.Prefix(64)
	return prefix.String()
}

type budget struct {
	day   int64
	bytes float64
}

type hostBudgets struct {
	mu      sync.Mutex
	limit   float64
	entries map[string]*budget
}

func utcDay() int64 { return time.Now().Unix() / 86_400 }

func (b *hostBudgets) add(hid string, bytes int) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	entry, day := b.entries[hid], utcDay()
	if entry == nil || entry.day != day {
		entry = &budget{day: day}
		b.entries[hid] = entry
	}
	before := entry.bytes
	entry.bytes += float64(bytes)
	return before <= b.limit && entry.bytes > b.limit
}

func (b *hostBudgets) over(hid string) bool {
	b.mu.Lock()
	defer b.mu.Unlock()
	entry := b.entries[hid]
	return entry != nil && entry.day == utcDay() && entry.bytes > b.limit
}

func (b *hostBudgets) sweep() {
	b.mu.Lock()
	defer b.mu.Unlock()
	for hid, entry := range b.entries {
		if entry.day != utcDay() {
			delete(b.entries, hid)
		}
	}
}

const heavySlots = 30

type heavyMeter struct {
	slots      [heavySlots]float64
	slot       int64
	sum, limit float64
	slotMs     float64
	started    time.Time
}

func newHeavyMeter(windowMs, bitsPerSecond float64) *heavyMeter {
	return &heavyMeter{slotMs: windowMs / heavySlots, limit: bitsPerSecond / 8 * windowMs / 1000, started: time.Now()}
}

func (m *heavyMeter) add(bytes int) bool {
	elapsed := float64(time.Since(m.started)) / 1e6
	slot := int64(elapsed / m.slotMs)
	for s := m.slot + 1; s <= min(slot, m.slot+heavySlots); s++ {
		m.sum -= m.slots[s%heavySlots]
		m.slots[s%heavySlots] = 0
	}
	m.slot = slot
	m.slots[slot%heavySlots] += float64(bytes)
	m.sum += float64(bytes)
	return elapsed >= m.slotMs*heavySlots && m.sum > m.limit
}
