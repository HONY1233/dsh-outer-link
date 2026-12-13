package main

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/pion/ice/v4"
	"github.com/pion/webrtc/v4"
)

// DataChannel label used by the mobile app. It is the carrier for future
// framed HTTP/SSE requests; the first PoC frame is ping/pong.
const dataChannelLabel = "dsh"

type signalMessage struct {
	Type      string                     `json:"type"`
	SDP       string                     `json:"sdp,omitempty"`
	Candidate *webrtc.ICECandidateInit   `json:"candidate,omitempty"`
	Error     string                     `json:"error,omitempty"`
	Version    int                        `json:"version,omitempty"`
	IceServers []iceServer                `json:"iceServers,omitempty"`
	RelayOnly  bool                       `json:"relayOnly,omitempty"`
	Payload    map[string]json.RawMessage `json:"payload,omitempty"`
}

// newRTCHandler upgrades a WebSocket and answers a WebRTC offer. The phone is
// always the offerer because it creates the DataChannel; the gateway only
// answers and echoes DataChannel frames.
func newRTCHandler(upstream *url.URL, settings rtcSettings, logger *slog.Logger) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			logger.Warn("rtc websocket upgrade failed", "error", err)
			return
		}
		defer conn.Close()
		conn.SetReadLimit(1 << 20)

		session, err := newRTCSession(upstream, logger)
		if err != nil {
			logger.Error("rtc session failed", "error", err)
			_ = conn.WriteJSON(signalMessage{Type: "error", Error: err.Error()})
			return
		}
		defer session.close()

		var writeMu sync.Mutex
		send := func(msg signalMessage) error {
			writeMu.Lock()
			defer writeMu.Unlock()
			_ = conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
			return conn.WriteJSON(msg)
		}

		if err := send(signalMessage{
			Type:       "hello",
			Version:    1,
			IceServers: settings.ICE,
			RelayOnly:  settings.RelayOnly,
		}); err != nil {
			return
		}

		session.pc.OnICECandidate(func(candidate *webrtc.ICECandidate) {
			if candidate == nil {
				return
			}
			init := candidate.ToJSON()
			_ = send(signalMessage{Type: "ice", Candidate: &init})
		})

		session.pc.OnDataChannel(func(dc *webrtc.DataChannel) {
			if dc.Label() != dataChannelLabel {
				logger.Warn("rtc unexpected data channel", "label", dc.Label())
				_ = dc.Close()
				return
			}
			session.attachChannel(dc, logger)
		})

		for {
			var msg signalMessage
			if err := conn.ReadJSON(&msg); err != nil {
				return
			}
			switch msg.Type {
			case "offer":
				if err := session.acceptOffer(msg.SDP); err != nil {
					logger.Warn("rtc offer rejected", "error", err)
					_ = send(signalMessage{Type: "error", Error: err.Error()})
					return
				}
				answer := session.localDescription()
				if err := send(signalMessage{Type: "answer", SDP: answer}); err != nil {
					return
				}
			case "ice":
				if msg.Candidate != nil {
					_ = session.pc.AddICECandidate(*msg.Candidate)
				}
			case "close":
				return
			default:
				_ = send(signalMessage{Type: "error", Error: "unsupported signaling message"})
			}
		}
	}
}

type rtcSession struct {
	pc     *webrtc.PeerConnection
	tunnel *tunnel
	mu     sync.Mutex
	answer string
	dc     *webrtc.DataChannel
}

func newRTCSession(upstream *url.URL, logger *slog.Logger) (*rtcSession, error) {
	settings := webrtc.SettingEngine{}
	// mDNS candidates cannot be resolved by the Android stack without extra
	// plumbing, and the PoC wants raw host candidates visible in logs.
	settings.SetICEMulticastDNSMode(ice.MulticastDNSModeDisabled)
	settings.SetNetworkTypes([]webrtc.NetworkType{
		webrtc.NetworkTypeUDP4,
		webrtc.NetworkTypeUDP6,
	})
	if strings.EqualFold(os.Getenv("DSH_RTC_DEBUG"), "1") {
		logger.Info("rtc gathering host candidates")
	}

	api := webrtc.NewAPI(webrtc.WithSettingEngine(settings))
	pc, err := api.NewPeerConnection(webrtc.Configuration{
		ICEServers: stunServers(),
	})
	if err != nil {
		return nil, err
	}
	return &rtcSession{pc: pc, tunnel: newTunnel(upstream, logger)}, nil
}

func stunServers() []webrtc.ICEServer {
	raw := strings.TrimSpace(os.Getenv("DSH_STUN_URLS"))
	if raw == "" {
		return nil
	}
	parts := strings.Split(raw, ",")
	urls := make([]string, 0, len(parts))
	for _, part := range parts {
		if trimmed := strings.TrimSpace(part); trimmed != "" {
			urls = append(urls, trimmed)
		}
	}
	if len(urls) == 0 {
		return nil
	}
	return []webrtc.ICEServer{{URLs: urls}}
}

func (s *rtcSession) acceptOffer(sdp string) error {
	if strings.TrimSpace(sdp) == "" {
		return errEmptyOffer
	}
	if err := s.pc.SetRemoteDescription(webrtc.SessionDescription{
		Type: webrtc.SDPTypeOffer,
		SDP:  sdp,
	}); err != nil {
		return err
	}
	answer, err := s.pc.CreateAnswer(nil)
	if err != nil {
		return err
	}
	if err := s.pc.SetLocalDescription(answer); err != nil {
		return err
	}
	// Non-trickle answer: wait for host/srflx candidates so the phone can start
	// checks immediately. Offer-side candidates still arrive over the socket.
	select {
	case <-webrtc.GatheringCompletePromise(s.pc):
	case <-time.After(5 * time.Second):
	}
	s.mu.Lock()
	s.answer = s.pc.LocalDescription().SDP
	s.mu.Unlock()
	return nil
}

func (s *rtcSession) localDescription() string {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.answer != "" {
		return s.answer
	}
	if local := s.pc.LocalDescription(); local != nil {
		return local.SDP
	}
	return ""
}

func (s *rtcSession) attachChannel(dc *webrtc.DataChannel, logger *slog.Logger) {
	s.mu.Lock()
	s.dc = dc
	s.mu.Unlock()
	s.tunnel.attach(dc)

	dc.OnOpen(func() {
		logger.Info("rtc data channel open", "label", dc.Label())
	})
	dc.OnClose(func() {
		logger.Info("rtc data channel closed", "label", dc.Label())
	})
	dc.OnMessage(func(msg webrtc.DataChannelMessage) {
		if !msg.IsString {
			s.tunnel.handleBinary(msg.Data)
			return
		}
		var frame map[string]any
		if err := json.Unmarshal(msg.Data, &frame); err != nil {
			_ = dc.SendText(`{"t":"error","error":"bad-frame"}`)
			return
		}
		switch frame["t"] {
		case "ping":
			reply := map[string]any{
				"t":    "pong",
				"seq":  frame["seq"],
				"ts":   frame["ts"],
				"echo": frame["echo"],
				"now":  time.Now().UnixMilli(),
			}
			if data, err := json.Marshal(reply); err == nil {
				_ = dc.SendText(string(data))
			}
		case "echo":
			if data, err := json.Marshal(frame); err == nil {
				_ = dc.SendText(string(data))
			}
		default:
			_ = dc.SendText(`{"t":"error","error":"unsupported-frame"}`)
		}
	})
}

func (s *rtcSession) close() {
	s.mu.Lock()
	dc := s.dc
	s.dc = nil
	s.mu.Unlock()
	if dc != nil {
		_ = dc.Close()
	}
	_ = s.pc.Close()
}

var errEmptyOffer = &rtcError{"empty offer"}

type rtcError struct{ msg string }

func (e *rtcError) Error() string { return e.msg }
