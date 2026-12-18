package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"io"
	"sync"
	"testing"
	"time"

	"github.com/pion/webrtc/v4"
)

type tunnelResult struct {
	status  int
	headers map[string][]string
	body    []byte
}

func tunnelRoundTrip(t *testing.T, channel *webrtc.DataChannel, id uint32, method, path string, body []byte) tunnelResult {
	t.Helper()
	head, _ := json.Marshal(tunnelRequest{
		Method:  method,
		Path:    path,
		HasBody: len(body) > 0,
	})
	if err := channel.Send(frame(frameRequest, id, head)); err != nil {
		t.Fatalf("send request head: %v", err)
	}
	if len(body) > 0 {
		if err := channel.Send(frame(frameRequestBody, id, body)); err != nil {
			t.Fatalf("send request body: %v", err)
		}
	}
	if err := channel.Send(frame(frameRequestEnd, id, nil)); err != nil {
		t.Fatalf("send request end: %v", err)
	}

	var (
		mu     sync.Mutex
		result tunnelResult
		done   = make(chan struct{})
		once   sync.Once
	)
	channel.OnMessage(func(msg webrtc.DataChannelMessage) {
		if msg.IsString {
			return
		}
		typ, frameID, payload, ok := parseFrame(msg.Data)
		if !ok || frameID != id {
			return
		}
		mu.Lock()
		defer mu.Unlock()
		switch typ {
		case frameResponseHead:
			var head tunnelResponseHead
			if err := json.Unmarshal(payload, &head); err == nil {
				result.status = head.Status
				result.headers = head.Headers
			}
		case frameResponseBody:
			result.body = append(result.body, payload...)
		case frameResponseEnd:
			once.Do(func() { close(done) })
		}
	})

	select {
	case <-done:
	case <-time.After(10 * time.Second):
		t.Fatal("tunnel response timed out")
	}
	mu.Lock()
	defer mu.Unlock()
	return result
}

func TestRTCTunnelForwardsHTTPAndSSE(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/mobile/v1/health":
			w.Header().Set("Content-Type", "application/json")
			fmt.Fprint(w, `{"ok":true,"service":"dsh-mobile"}`)
		case "/stream":
			w.Header().Set("Content-Type", "text/event-stream")
			flusher := w.(http.Flusher)
			fmt.Fprint(w, "data: one\n\n")
			flusher.Flush()
			time.Sleep(40 * time.Millisecond)
			fmt.Fprint(w, "data: two\n\n")
			flusher.Flush()
		case "/echo":
			w.Header().Set("Content-Type", "application/json")
			body, _ := io.ReadAll(r.Body)
			fmt.Fprintf(w, `{"method":%q,"body":%q,"key":%q}`, r.Method, string(body), r.Header.Get("X-Dsh-Key-Id"))
		default:
			http.NotFound(w, r)
		}
	}))
	defer upstream.Close()

	_, channel := dialRTC(t, upstream.URL)

	health := tunnelRoundTrip(t, channel, 1, "GET", "/api/mobile/v1/health", nil)
	if health.status != 200 || !strings.Contains(string(health.body), `"ok":true`) {
		t.Fatalf("health over tunnel: %+v body=%s", health.status, health.body)
	}

	echo := tunnelRoundTrip(t, channel, 2, "POST", "/echo", []byte(`{"v":2}`))
	if echo.status != 200 || !strings.Contains(string(echo.body), `{\"v\":2}`) {
		t.Fatalf("post over tunnel: %+v body=%s", echo.status, echo.body)
	}

	stream := tunnelRoundTrip(t, channel, 3, "GET", "/stream", nil)
	if stream.status != 200 {
		t.Fatalf("sse status: %+v", stream.status)
	}
	text := string(stream.body)
	if !strings.Contains(text, "data: one") || !strings.Contains(text, "data: two") {
		t.Fatalf("sse body: %q", text)
	}
	if stream.headers["Content-Type"][0] != "text/event-stream" {
		t.Fatalf("sse headers: %+v", stream.headers)
	}
}
