package main

import (
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/pion/webrtc/v4"
)

func freePort(t *testing.T) int {
	t.Helper()
	probe, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("probe port: %v", err)
	}
	port := probe.Addr().(*net.TCPAddr).Port
	_ = probe.Close()
	return port
}

// TestRTCDataChannelOverTURN forces relay-only ICE through the embedded TURN
// server over TCP, proving the symmetric-NAT fallback path.
func TestRTCDataChannelOverTURN(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	port := freePort(t)
	listen := fmt.Sprintf("127.0.0.1:%d", port)
	server, err := startTURNServer(listen, "127.0.0.1", "127.0.0.1", "u", "p", logger)
	if err != nil {
		t.Fatalf("start turn: %v", err)
	}
	defer server.Close()

	turnURL := fmt.Sprintf("turn:127.0.0.1:%d?transport=tcp", port)
	_, channel := dialRTCWith(t, "http://127.0.0.1:1", rtcSettings{}, func(config *webrtc.Configuration) {
		config.ICEServers = []webrtc.ICEServer{{
			URLs:       []string{turnURL},
			Username:   "u",
			Credential: "p",
		}}
		config.ICETransportPolicy = webrtc.ICETransportPolicyRelay
	})

	pongs := make(chan map[string]any, 1)
	channel.OnMessage(func(msg webrtc.DataChannelMessage) {
		var frame map[string]any
		if json.Unmarshal(msg.Data, &frame) == nil {
			pongs <- frame
		}
	})
	if err := channel.SendText(`{"t":"ping","seq":1,"ts":1}`); err != nil {
		t.Fatalf("send ping: %v", err)
	}
	select {
	case pong := <-pongs:
		if pong["t"] != "pong" {
			t.Fatalf("unexpected frame: %+v", pong)
		}
	case <-time.After(15 * time.Second):
		t.Fatal("no pong over TURN relay")
	}
}

func TestRTCSessionHeartbeat(t *testing.T) {
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	parsed, _ := url.Parse("http://127.0.0.1:1")
	settings := rtcSettings{
		ICE: []iceServer{{
			URLs:       []string{"turn:127.0.0.1:3478?transport=tcp"},
			Username:   "dsh",
			Credential: "dsh-turn",
		}},
		RelayOnly: true,
	}
	server := httptest.NewServer(newRTCHandler(parsed, settings, logger))
	defer server.Close()

	conn, _, err := websocket.DefaultDialer.Dial(
		"ws"+strings.TrimPrefix(server.URL, "http")+"/rtc/ws", nil,
	)
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	defer conn.Close()
	var hello signalMessage
	if err := conn.ReadJSON(&hello); err != nil {
		t.Fatalf("read hello: %v", err)
	}
	if !hello.RelayOnly {
		t.Fatal("relayOnly not advertised")
	}
	if len(hello.IceServers) != 1 || hello.IceServers[0].Username != "dsh" {
		t.Fatalf("ice servers: %+v", hello.IceServers)
	}
	if hello.IceServers[0].URLs[0] != "turn:127.0.0.1:3478?transport=tcp" {
		t.Fatalf("ice urls: %+v", hello.IceServers[0].URLs)
	}
}
