// Command dsh-gateway is the host-side network layer for the DSH mobile app.
//
// It deliberately stays outside the v1 security boundary: the Node host plugin
// still terminates credentials and E2EE. The gateway only rewrites transport so
// a phone can reach the loopback-bound Host through one stable origin.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"log/slog"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/gorilla/websocket"
)

const version = "0.1.0"

type config struct {
	listen   string
	upstream string
}

func main() {
	cfg := config{}
	flag.StringVar(&cfg.listen, "listen", "127.0.0.1:3091", "gateway listen address")
	flag.StringVar(&cfg.upstream, "upstream", "http://127.0.0.1:3090", "DSH web origin")
	flag.Parse()

	logger := slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: slog.LevelInfo}))
	if err := run(cfg, logger); err != nil {
		logger.Error("gateway stopped", "error", err)
		os.Exit(1)
	}
}

func run(cfg config, logger *slog.Logger) error {
	upstream, err := url.Parse(cfg.upstream)
	if err != nil {
		return err
	}
	if upstream.Scheme != "http" && upstream.Scheme != "https" {
		return errors.New("upstream must be an http(s) URL")
	}
	if upstream.Host == "" {
		return errors.New("upstream has no host")
	}

	rtc, stopRTC, err := loadRTCSettings(logger)
	if err != nil {
		return err
	}
	defer stopRTC()
	handler := newHandler(upstream, rtc, logger)
	server := &http.Server{
		Addr:              cfg.listen,
		Handler:           handler,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       120 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go func() {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = server.Shutdown(shutdown)
	}()

	logger.Info("dsh gateway listening", "listen", cfg.listen, "upstream", upstream.String())
	err = server.ListenAndServe()
	if errors.Is(err, http.ErrServerClosed) {
		return nil
	}
	return err
}

// newHandler wires the transport routes. Everything under /api/mobile/v1/ is a
// transparent proxy; /ws is a small control channel reserved for P2P signaling
// and future framed requests; /gateway/health reports the local view.
func newHandler(upstream *url.URL, rtc rtcSettings, logger *slog.Logger) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /gateway/health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, http.StatusOK, map[string]any{
			"ok":       true,
			"service":  "dsh-gateway",
			"version":  version,
			"upstream": upstream.String(),
			"time":     time.Now().UnixMilli(),
		})
	})

	proxy := newProxy(upstream, logger)
	mux.Handle("/api/mobile/v1/", proxy)
	mux.Handle("/api/mobile/v1", proxy)

	mux.Handle("GET /ws", newControlChannel(logger))
	mux.Handle("GET /rtc/ws", newRTCHandler(upstream, rtc, logger))
	return mux
}

func newProxy(upstream *url.URL, logger *slog.Logger) *httputil.ReverseProxy {
	proxy := httputil.NewSingleHostReverseProxy(upstream)
	// SSE is long-lived; a negative interval means "flush every write".
	proxy.FlushInterval = -1
	// The transport adds Accept-Encoding after Director runs, so disable
	// compression here as well: gzip would buffer SSE frames.
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.DisableCompression = true
	proxy.Transport = transport
	original := proxy.Director
	proxy.Director = func(req *http.Request) {
		original(req)
		// DSH Web validates Host. Present the loopback authority so a public
		// ingress name never needs to be added to --trusted-host.
		req.Host = upstream.Host
		req.Header.Set("X-Dsh-Gateway", version)
		// Compression would buffer SSE at the proxy or upstream.
		req.Header.Del("Accept-Encoding")
	}
	proxy.ModifyResponse = func(resp *http.Response) error {
		if strings.HasPrefix(resp.Header.Get("Content-Type"), "text/event-stream") {
			resp.Header.Set("Cache-Control", "no-cache")
			resp.Header.Set("X-Accel-Buffering", "no")
		}
		return nil
	}
	proxy.ErrorHandler = func(w http.ResponseWriter, r *http.Request, err error) {
		logger.Warn("upstream request failed", "path", r.URL.Path, "error", err)
		writeJSON(w, http.StatusBadGateway, map[string]any{
			"ok":    false,
			"error": map[string]any{"code": "gateway-upstream", "message": "DSH host is unreachable", "retryable": true},
		})
	}
	return proxy
}

var upgrader = websocket.Upgrader{
	ReadBufferSize:  4096,
	WriteBufferSize: 4096,
	CheckOrigin:     func(r *http.Request) bool { return true },
}

type controlFrame struct {
	Type string `json:"type"`
	Time int64  `json:"time,omitempty"`
}

// newControlChannel is deliberately tiny: it proves the transport and gives
// P2P signaling a place to land without inventing an application protocol yet.
func newControlChannel(logger *slog.Logger) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			logger.Warn("websocket upgrade failed", "error", err)
			return
		}
		defer conn.Close()
		conn.SetReadLimit(64 << 10)
		// Clients send pings; the gateway answers on the same goroutine so there
		// is only one writer. Wire-level ping/pong still keeps NATs warm.
		_ = conn.SetReadDeadline(time.Now().Add(70 * time.Second))
		conn.SetPongHandler(func(string) error {
			return conn.SetReadDeadline(time.Now().Add(70 * time.Second))
		})

		for {
			var frame controlFrame
			if err := conn.ReadJSON(&frame); err != nil {
				return
			}
			switch frame.Type {
			case "ping":
				if err := conn.WriteJSON(controlFrame{Type: "pong", Time: time.Now().UnixMilli()}); err != nil {
					return
				}
			case "close":
				_ = conn.WriteControl(websocket.CloseMessage, websocket.FormatCloseMessage(websocket.CloseNormalClosure, ""), time.Now().Add(time.Second))
				return
			default:
				_ = conn.WriteJSON(map[string]any{
					"type":  "error",
					"error": map[string]any{"code": "gateway-frame", "message": "unsupported frame type"},
				})
			}
		}
	}
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}
