// Package tailnet embeds a userspace Tailscale node in the Android app.
//
// It runs tsnet (gVisor netstack, no root, no VpnService) and exposes a local
// SOCKS5 listener. The Flutter/Kotlin side points a line at
// socks5://127.0.0.1:<port> instead of teaching the whole device to use the
// tailnet. Login is interactive by default: the app shows LoginURL() and the
// user approves the node in a browser; an auth key remains an advanced option.
package tailnet

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"tailscale.com/paths"
	"tailscale.com/tsnet"
)

// Node is one embedded tailnet instance. Start it, poll Status, Close it.
type Node struct {
	srv      *tsnet.Server
	listener net.Listener
	cancel   context.CancelFunc

	mu       sync.Mutex
	state    string
	loginURL string
	ip       string
	lastErr  string
	closed   bool
}

// Start brings up tsnet and the local SOCKS5 listener.
//
// dir is the private state directory (tailscaled.state, node key); it must be
// app-private storage and must survive restarts so the node keeps its identity.
// hostname is the name shown in the tailnet admin console. authKey may be empty
// for interactive login; when set, the node joins without a browser round trip.
//
// Start returns immediately; Up/registration continues in the background and is
// reported through Status. ProxyAddr is valid as soon as Start returns.
func Start(dir, hostname, authKey string) (*Node, error) {
	if strings.TrimSpace(dir) == "" {
		return nil, errors.New("tailnet: state directory is required")
	}
	if strings.TrimSpace(hostname) == "" {
		hostname = "dsh-android"
	}
	if err := preparePaths(dir); err != nil {
		return nil, err
	}
	ctx, cancel := context.WithCancel(context.Background())
	n := &Node{state: "starting", cancel: cancel}
	srv := &tsnet.Server{
		Dir:      dir,
		Hostname: hostname,
		AuthKey:  strings.TrimSpace(authKey),
		UserLogf: n.logf,
	}
	n.srv = srv

	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		cancel()
		return nil, fmt.Errorf("tailnet: local proxy: %w", err)
	}
	n.listener = listener
	go serveSOCKS(listener, srv)

	go n.up(ctx)
	return n, nil
}

func (n *Node) up(ctx context.Context) {
	status, err := n.srv.Up(ctx)
	if err != nil {
		n.mu.Lock()
		defer n.mu.Unlock()
		if n.closed || ctx.Err() != nil {
			return
		}
		n.state = "error"
		n.lastErr = err.Error()
		return
	}
	ip := ""
	if len(status.TailscaleIPs) > 0 {
		ip = status.TailscaleIPs[0].String()
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.closed {
		return
	}
	n.state = "running"
	n.ip = ip
	n.lastErr = ""
}

// preparePaths gives tailscale writable directories before it looks for them.
//
// Android apps inherit no TMPDIR, HOME is unset, and the process cwd is "/".
// logpolicy.LogsDir then falls through UserCacheDir, the cwd check, and
// MkdirTemp (which tries "/tmp") and panics with "no safe place found to store
// log state", aborting the whole app. Point every path at the private dir.
func preparePaths(dir string) error {
	for _, sub := range []string{"logs", "tmp", ".cache"} {
		if err := os.MkdirAll(filepath.Join(dir, sub), 0o700); err != nil {
			return fmt.Errorf("tailnet: prepare %s: %w", sub, err)
		}
	}
	_ = os.Setenv("TS_LOGS_DIR", filepath.Join(dir, "logs"))
	_ = os.Setenv("TMPDIR", filepath.Join(dir, "tmp"))
	_ = os.Setenv("HOME", dir)
	// tailscale's shared per-app directory for socket/state fallbacks.
	paths.AppSharedDir.Store(dir)
	return nil
}

// authURL matches the URL tailscaled prints while it waits for approval.
var authURL = regexp.MustCompile(`https://login\.tailscale\.com/[A-Za-z0-9/_-]+`)

func (n *Node) logf(format string, args ...any) {
	line := fmt.Sprintf(format, args...)
	if url := authURL.FindString(line); url != "" {
		n.mu.Lock()
		if n.loginURL != url {
			n.loginURL = url
			if n.state == "starting" {
				n.state = "login"
			}
		}
		n.mu.Unlock()
	}
}

// ProxyAddr is the local SOCKS5 address, e.g. 127.0.0.1:41234.
func (n *Node) ProxyAddr() string {
	if n.listener == nil {
		return ""
	}
	return n.listener.Addr().String()
}

// LoginURL is the interactive approval URL, empty once the node is running or
// when an auth key was supplied.
func (n *Node) LoginURL() string {
	n.mu.Lock()
	defer n.mu.Unlock()
	return n.loginURL
}

// StatusJSON reports state, loginUrl, ip, hostname, proxy and the last error.
func (n *Node) StatusJSON() string {
	n.mu.Lock()
	defer n.mu.Unlock()
	hostname := ""
	if n.srv != nil {
		hostname = n.srv.Hostname
	}
	payload := map[string]string{
		"state":    n.state,
		"loginUrl": n.loginURL,
		"ip":       n.ip,
		"hostname": hostname,
		"proxy":    n.ProxyAddr(),
		"error":    n.lastErr,
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return `{"state":"error","error":"status encode failed"}`
	}
	return string(raw)
}

// Close shuts down the node and the listener. Safe to call more than once.
func (n *Node) Close() {
	n.mu.Lock()
	if n.closed {
		n.mu.Unlock()
		return
	}
	n.closed = true
	n.state = "closed"
	n.mu.Unlock()

	if n.cancel != nil {
		n.cancel()
	}
	if n.listener != nil {
		_ = n.listener.Close()
	}
	if n.srv != nil {
		done := make(chan struct{})
		go func() {
			_ = n.srv.Close()
			close(done)
		}()
		select {
		case <-done:
		case <-time.After(3 * time.Second):
		}
	}
}
