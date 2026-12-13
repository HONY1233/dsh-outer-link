package main

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
)

func testLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

func TestHealth(t *testing.T) {
	upstream, _ := url.Parse("http://127.0.0.1:3090")
	server := httptest.NewServer(newHandler(upstream, rtcSettings{}, testLogger()))
	defer server.Close()

	resp, err := http.Get(server.URL + "/gateway/health")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status = %d", resp.StatusCode)
	}
	var body map[string]any
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		t.Fatal(err)
	}
	if body["ok"] != true || body["service"] != "dsh-gateway" {
		t.Fatalf("unexpected body: %#v", body)
	}
}

func TestProxyPresentsLoopbackHostAndKeepsSSEUnbuffered(t *testing.T) {
	type seen struct {
		host, path, acceptEncoding string
	}
	got := make(chan seen, 1)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got <- seen{host: r.Host, path: r.URL.Path, acceptEncoding: r.Header.Get("Accept-Encoding")}
		w.Header().Set("Content-Type", "text/event-stream")
		w.WriteHeader(http.StatusOK)
		_, _ = io.WriteString(w, "event: heartbeat\ndata: {}\n\n")
	}))
	defer upstream.Close()
	target, _ := url.Parse(upstream.URL)

	gateway := httptest.NewServer(newHandler(target, rtcSettings{}, testLogger()))
	defer gateway.Close()

	resp, err := http.Get(gateway.URL + "/api/mobile/v2/sessions")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("status = %d body=%s", resp.StatusCode, body)
	}
	if !strings.Contains(string(body), "heartbeat") {
		t.Fatalf("missing SSE body: %s", body)
	}
	if resp.Header.Get("X-Accel-Buffering") != "no" {
		t.Fatalf("X-Accel-Buffering = %q", resp.Header.Get("X-Accel-Buffering"))
	}
	request := <-got
	if request.path != "/api/mobile/v2/sessions" {
		t.Fatalf("path = %q", request.path)
	}
	if request.host != target.Host {
		t.Fatalf("host = %q, want %q", request.host, target.Host)
	}
	if request.acceptEncoding != "" {
		t.Fatalf("Accept-Encoding leaked: %q", request.acceptEncoding)
	}
}

func TestControlChannelPing(t *testing.T) {
	upstream, _ := url.Parse("http://127.0.0.1:3090")
	server := httptest.NewServer(newHandler(upstream, rtcSettings{}, testLogger()))
	defer server.Close()

	wsURL := "ws" + strings.TrimPrefix(server.URL, "http") + "/ws"
	conn, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	_ = conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	if err := conn.WriteJSON(controlFrame{Type: "ping"}); err != nil {
		t.Fatal(err)
	}
	var frame controlFrame
	if err := conn.ReadJSON(&frame); err != nil {
		t.Fatal(err)
	}
	if frame.Type != "pong" || frame.Time == 0 {
		t.Fatalf("unexpected frame: %#v", frame)
	}
}
