package main

import (
	"crypto/ed25519"
	"errors"
	"net/netip"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"
)

type limits struct {
	AuthDeadlineMs, AdmitDeadlineMs, OpenDeadlineMs, PingIntervalMs, PongTimeoutMs, WedgeMs, ShutdownMs, CloseGraceMs     int
	AuthMessageBytes, MaxPayloadBytes, AdmissionMax, ControlBurst, IPNewPerMinute, IPOpenMax, HostSessionsMax, SocketsMax int
	ControlPerSecond, HeavyWindowMs, HeavyBitsPerSecond, ThrottleBitsPerSecond, HostBytesPerDay                           float64
}

func ms(n int) time.Duration { return time.Duration(n) * time.Millisecond }

var defaultLimits = limits{
	AuthDeadlineMs: 5_000, AdmitDeadlineMs: 5_000, OpenDeadlineMs: 10_000, PingIntervalMs: 20_000, PongTimeoutMs: 10_000,
	WedgeMs: 60_000, ShutdownMs: 5_000, CloseGraceMs: 2_000,
	AuthMessageBytes: 4 * 1024, MaxPayloadBytes: 70_000, AdmissionMax: 32, ControlBurst: 20, IPNewPerMinute: 60,
	IPOpenMax: 256, HostSessionsMax: 16, SocketsMax: 30_000,
	ControlPerSecond: 2, HeavyWindowMs: 30 * 60_000, HeavyBitsPerSecond: 50e6, ThrottleBitsPerSecond: 20e6, HostBytesPerDay: 50e9,
}

type config struct {
	node, host   string
	port         int
	tokenKeys    map[string]ed25519.PublicKey
	metricsToken string
	phoneOrigins map[string]bool
	limits       limits
}

var (
	nodeName = regexp.MustCompile("^relay[1-9][0-9]?$")
	hostname = regexp.MustCompile("^([a-z0-9-]+(\\.[a-z0-9-]+)*\\.?)$")
)

func exactHTTPSOrigin(value string) bool {
	u, err := url.Parse(value)
	if err != nil || u.Scheme != "https" || value != "https://"+u.Host || u.Port() == "443" {
		return false
	}
	if literal := u.Hostname(); strings.Contains(literal, ":") {
		address, err := netip.ParseAddr(literal)
		return err == nil && address.Zone() == "" && address.String() == literal
	}
	return hostname.MatchString(u.Hostname())
}

func loadConfig() (config, error) {
	c := config{node: os.Getenv("RELAY_NODE"), host: os.Getenv("RELAY_HOST"), port: 8080, phoneOrigins: map[string]bool{}, limits: defaultLimits}
	if !nodeName.MatchString(c.node) {
		return c, errors.New("RELAY_NODE must be relay1 … relay99")
	}
	if c.host == "" {
		c.host = "127.0.0.1"
	}
	if os.Getenv("RELAY_TOKEN_KEYS") == "" {
		return c, errors.New("RELAY_TOKEN_KEYS is required")
	}
	var err error
	if c.tokenKeys, err = parseTokenKeys(os.Getenv("RELAY_TOKEN_KEYS")); err != nil {
		return c, err
	}
	c.metricsToken = os.Getenv("RELAY_METRICS_TOKEN")
	if c.metricsToken != "" && len(c.metricsToken) < 32 {
		return c, errors.New("RELAY_METRICS_TOKEN must be at least 32 characters")
	}
	if text, set := os.LookupEnv("RELAY_PORT"); set {
		if c.port, err = strconv.Atoi(text); err != nil || c.port < 0 || c.port > 65_535 {
			return c, errors.New("RELAY_PORT must be a port number")
		}
	}
	for item := range strings.SplitSeq(os.Getenv("RELAY_PHONE_ORIGINS"), ",") {
		if item = strings.TrimSpace(item); item == "" {
			continue
		}
		if !exactHTTPSOrigin(item) || len(c.phoneOrigins) >= 8 {
			return c, errors.New("RELAY_PHONE_ORIGINS must list exact https:// origins, comma-separated, at most 8")
		}
		c.phoneOrigins[item] = true
	}
	return c, overrideLimits(&c.limits)
}
