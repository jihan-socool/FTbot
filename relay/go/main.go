package main

import (
	"context"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"
)

const usage = "usage: ftbot-relay [healthcheck]"

func main() {
	switch {
	case len(os.Args) == 1:
		exitOn(serve())
	case len(os.Args) == 2 && os.Args[1] == "healthcheck":
		exitOn(healthcheck())
	default:
		fmt.Fprintln(os.Stderr, usage)
		os.Exit(2)
	}
}

func exitOn(err error) {
	if err != nil {
		fmt.Fprintf(os.Stderr, "relay: %v\n", err)
		os.Exit(1)
	}
}

// healthcheck asks the relay that runs with the same RELAY_HOST and RELAY_PORT, for an image with no shell or curl.
func healthcheck() error {
	c, err := loadConfig()
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://"+c.address()+"/healthz", nil)
	if err != nil {
		return err
	}
	answer, err := http.DefaultClient.Do(req)
	if err != nil {
		return err
	}
	defer answer.Body.Close()
	if answer.StatusCode != http.StatusOK {
		return fmt.Errorf("healthz answered %d", answer.StatusCode)
	}
	return nil
}

func (c config) address() string { return net.JoinHostPort(c.host, strconv.Itoa(c.port)) }

func serve() error {
	c, err := loadConfig()
	if err != nil {
		return err
	}
	listener, err := net.Listen("tcp", c.address())
	if err != nil {
		return err
	}
	r := newRelay(c)
	server := &http.Server{
		Handler:           r,
		ConnState:         r.limitConnections,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       10 * time.Second,
		WriteTimeout:      10 * time.Second,
		IdleTimeout:       5 * time.Second,
		MaxHeaderBytes:    16 * 1024,
		// net/http names client addresses in its own errors.
		ErrorLog: log.New(io.Discard, "", 0),
	}
	stopped := make(chan os.Signal, 1)
	signal.Notify(stopped, syscall.SIGTERM, syscall.SIGINT)
	failed := make(chan error, 1)
	go func() { failed <- server.Serve(listener) }()
	go r.sweep()
	go r.metrics.sampleLag()
	r.log.started(listener.Addr().(*net.TCPAddr).Port)

	select {
	case err := <-failed:
		return err
	case <-stopped:
	}
	listener.Close()
	r.drain(ms(c.limits.ShutdownMs - 1_000))
	r.log.stopped()
	return nil
}

func (r *relay) sweep() {
	for range time.Tick(time.Minute) {
		r.ips.sweep()
		r.budgets.sweep()
	}
}
