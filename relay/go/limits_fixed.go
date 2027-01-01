//go:build !relaytest

package main

func overrideLimits(*limits) error { return nil }
