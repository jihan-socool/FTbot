//go:build relaytest

package main

import (
	"encoding/json"
	"os"
)

func overrideLimits(l *limits) error {
	if text := os.Getenv("RELAY_TEST_LIMITS"); text != "" {
		return json.Unmarshal([]byte(text), l)
	}
	return nil
}
