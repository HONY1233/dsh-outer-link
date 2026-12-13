package main

import (
	"fmt"
	"log/slog"
	"net"
	"os"
	"strings"

	"github.com/pion/turn/v5"
)

// iceServer mirrors the browser RTCIceServer shape so the Android client can
// hand it straight to org.webrtc.PeerConnection.RTCConfiguration.
type iceServer struct {
	URLs       []string `json:"urls"`
	Username   string   `json:"username,omitempty"`
	Credential string   `json:"credential,omitempty"`
}

type rtcSettings struct {
	ICE       []iceServer
	RelayOnly bool
}

// loadRTCSettings starts an embedded TURN server when DSH_TURN_ENABLE=1 and
// returns the ICE servers to advertise in the signaling `hello` frame.
func loadRTCSettings(logger *slog.Logger) (rtcSettings, func(), error) {
	settings := rtcSettings{
		RelayOnly: strings.EqualFold(os.Getenv("DSH_RTC_RELAY_ONLY"), "1"),
	}
	if stun := strings.TrimSpace(os.Getenv("DSH_STUN_URLS")); stun != "" {
		urls := splitList(stun)
		if len(urls) > 0 {
			settings.ICE = append(settings.ICE, iceServer{URLs: urls})
		}
	}
	if !strings.EqualFold(os.Getenv("DSH_TURN_ENABLE"), "1") {
		return settings, func() {}, nil
	}

	listen := envOr("DSH_TURN_LISTEN", "127.0.0.1:3478")
	relayIP := envOr("DSH_TURN_RELAY_IP", hostOf(listen))
	relayBind := envOr("DSH_TURN_RELAY_BIND", hostOf(listen))
	user := envOr("DSH_TURN_USER", "dsh")
	pass := envOr("DSH_TURN_PASS", "dsh-turn")
	publicURL := envOr("DSH_TURN_PUBLIC_URL", "turn:"+listen+"?transport=tcp")

	server, err := startTURNServer(listen, relayIP, relayBind, user, pass, logger)
	if err != nil {
		return settings, func() {}, fmt.Errorf("start TURN: %w", err)
	}
	settings.ICE = append(settings.ICE, iceServer{
		URLs:       splitList(publicURL),
		Username:   user,
		Credential: pass,
	})
	logger.Info("rtc TURN enabled", "listen", listen, "url", publicURL, "relay", relayIP)
	return settings, func() { _ = server.Close() }, nil
}

func startTURNServer(listen, relayIP, relayBind, user, pass string, logger *slog.Logger) (*turn.Server, error) {
	udpAddr, err := net.ResolveUDPAddr("udp4", listen)
	if err != nil {
		return nil, err
	}
	udpConn, err := net.ListenUDP("udp4", udpAddr)
	if err != nil {
		return nil, err
	}
	tcpAddr, err := net.ResolveTCPAddr("tcp4", listen)
	if err != nil {
		_ = udpConn.Close()
		return nil, err
	}
	tcpListener, err := net.ListenTCP("tcp4", tcpAddr)
	if err != nil {
		_ = udpConn.Close()
		return nil, err
	}
	relay := &turn.RelayAddressGeneratorStatic{
		RelayAddress: net.ParseIP(relayIP),
		Address:      relayBind,
	}
	auth := func(ra *turn.RequestAttributes) (string, []byte, bool) {
		if ra.Username != user {
			return "", nil, false
		}
		return ra.Username, turn.GenerateAuthKey(user, ra.Realm, pass), true
	}
	server, err := turn.NewServer(turn.ServerConfig{
		Realm:       "dsh",
		AuthHandler: auth,
		PacketConnConfigs: []turn.PacketConnConfig{{
			PacketConn:            udpConn,
			RelayAddressGenerator: relay,
		}},
		ListenerConfigs: []turn.ListenerConfig{{
			Listener:              tcpListener,
			RelayAddressGenerator: relay,
		}},
	})
	if err != nil {
		_ = udpConn.Close()
		_ = tcpListener.Close()
		return nil, err
	}
	logger.Info("rtc TURN relay listening", "listen", listen, "relayBind", relayBind)
	return server, nil
}

func envOr(key, fallback string) string {
	if value := strings.TrimSpace(os.Getenv(key)); value != "" {
		return value
	}
	return fallback
}

func hostOf(address string) string {
	host, _, err := net.SplitHostPort(address)
	if err != nil || host == "" {
		return "127.0.0.1"
	}
	return host
}

func splitList(raw string) []string {
	parts := strings.Split(raw, ",")
	out := make([]string, 0, len(parts))
	for _, part := range parts {
		if trimmed := strings.TrimSpace(part); trimmed != "" {
			out = append(out, trimmed)
		}
	}
	return out
}
