package main

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/pion/webrtc/v4"
)

// dialRTC performs the full signaling + ICE handshake against a gateway handler
// and returns the open data channel.
func dialRTC(t *testing.T, upstream string) (*webrtc.PeerConnection, *webrtc.DataChannel) {
	t.Helper()
	return dialRTCWith(t, upstream, rtcSettings{}, nil)
}

func dialRTCWith(
	t *testing.T,
	upstream string,
	settings rtcSettings,
	configure func(*webrtc.Configuration),
) (*webrtc.PeerConnection, *webrtc.DataChannel) {
	t.Helper()
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	parsed, err := url.Parse(upstream)
	if err != nil {
		t.Fatalf("parse upstream: %v", err)
	}
	server := httptest.NewServer(newRTCHandler(parsed, settings, logger))
	t.Cleanup(server.Close)

	wsURL := "ws" + strings.TrimPrefix(server.URL, "http") + "/rtc/ws"
	conn, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("dial signaling: %v", err)
	}
	t.Cleanup(func() { _ = conn.Close() })

	var hello signalMessage
	if err := conn.ReadJSON(&hello); err != nil {
		t.Fatalf("read hello: %v", err)
	}
	if hello.Type != "hello" || hello.Version != 1 {
		t.Fatalf("unexpected hello: %+v", hello)
	}

	config := webrtc.Configuration{}
	if configure != nil {
		configure(&config)
	}
	client, err := webrtc.NewPeerConnection(config)
	if err != nil {
		t.Fatalf("client peer connection: %v", err)
	}
	t.Cleanup(func() { _ = client.Close() })

	channel, err := client.CreateDataChannel(dataChannelLabel, nil)
	if err != nil {
		t.Fatalf("create data channel: %v", err)
	}
	opened := make(chan struct{})
	channel.OnOpen(func() { close(opened) })

	offer, err := client.CreateOffer(nil)
	if err != nil {
		t.Fatalf("create offer: %v", err)
	}
	if err := client.SetLocalDescription(offer); err != nil {
		t.Fatalf("set local offer: %v", err)
	}
	select {
	case <-webrtc.GatheringCompletePromise(client):
	case <-time.After(5 * time.Second):
		t.Fatal("client candidate gathering timed out")
	}
	if err := conn.WriteJSON(signalMessage{
		Type: "offer",
		SDP:  client.LocalDescription().SDP,
	}); err != nil {
		t.Fatalf("send offer: %v", err)
	}

	answerCh := make(chan string, 1)
	go func() {
		for {
			var msg signalMessage
			if err := conn.ReadJSON(&msg); err != nil {
				return
			}
			switch msg.Type {
			case "answer":
				answerCh <- msg.SDP
			case "ice":
				if msg.Candidate != nil {
					_ = client.AddICECandidate(*msg.Candidate)
				}
			}
		}
	}()

	select {
	case sdp := <-answerCh:
		if err := client.SetRemoteDescription(webrtc.SessionDescription{
			Type: webrtc.SDPTypeAnswer,
			SDP:  sdp,
		}); err != nil {
			t.Fatalf("set remote answer: %v", err)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("no answer from gateway")
	}

	select {
	case <-opened:
	case <-time.After(20 * time.Second):
		t.Fatal("data channel did not open")
	}
	return client, channel
}

// TestRTCDataChannelPing proves the full signaling path: WebSocket offer/answer
// plus a real ICE/DTLS/SCTP handshake over loopback.
func TestRTCDataChannelPing(t *testing.T) {
	_, channel := dialRTC(t, "http://127.0.0.1:1")

	pongs := make(chan map[string]any, 1)
	channel.OnMessage(func(msg webrtc.DataChannelMessage) {
		var frame map[string]any
		if json.Unmarshal(msg.Data, &frame) == nil {
			pongs <- frame
		}
	})

	payload, _ := json.Marshal(map[string]any{"t": "ping", "seq": 7, "ts": 123, "echo": "rtc"})
	if err := channel.SendText(string(payload)); err != nil {
		t.Fatalf("send ping: %v", err)
	}

	select {
	case pong := <-pongs:
		if pong["t"] != "pong" {
			t.Fatalf("unexpected frame: %+v", pong)
		}
		if pong["seq"] != float64(7) || pong["echo"] != "rtc" {
			t.Fatalf("pong did not echo ping: %+v", pong)
		}
		if _, ok := pong["now"].(float64); !ok {
			t.Fatalf("pong has no server time: %+v", pong)
		}
	case <-time.After(10 * time.Second):
		t.Fatal("no pong over data channel")
	}
}
