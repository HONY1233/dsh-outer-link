package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"sync"

	"github.com/pion/webrtc/v4"
)

// Binary framing for the `dsh` DataChannel. One SCTP message is one frame:
//
//	[type:1][streamId:4 BE][payloadLen:4 BE][payload]
//
// Request bodies and response bodies are split into <= maxFramePayload chunks;
// the receiver reassembles by stream id.
const (
	frameRequest      byte = 0x01
	frameRequestBody  byte = 0x02
	frameRequestEnd   byte = 0x03
	frameResponseHead byte = 0x04
	frameResponseBody byte = 0x05
	frameResponseEnd  byte = 0x06
	frameCancel       byte = 0x07
	framePing         byte = 0x08
	framePong         byte = 0x09

	maxFramePayload = 12 << 10
)

type tunnelRequest struct {
	Method  string              `json:"method"`
	Path    string              `json:"path"`
	Headers map[string][]string `json:"headers,omitempty"`
	// HasBody tells the gateway to wait for request-body frames.
	HasBody bool `json:"hasBody,omitempty"`
}

type tunnelResponseHead struct {
	Status  int                 `json:"status"`
	Headers map[string][]string `json:"headers,omitempty"`
}

type pendingRequest struct {
	id      uint32
	method  string
	path    string
	headers http.Header
	ctx     context.Context
	cancel  context.CancelFunc
	body    bytes.Buffer
	hasBody bool
	started bool
}

func frame(typ byte, id uint32, payload []byte) []byte {
	out := make([]byte, 9+len(payload))
	out[0] = typ
	binary.BigEndian.PutUint32(out[1:5], id)
	binary.BigEndian.PutUint32(out[5:9], uint32(len(payload)))
	copy(out[9:], payload)
	return out
}

func parseFrame(data []byte) (typ byte, id uint32, payload []byte, ok bool) {
	if len(data) < 9 {
		return 0, 0, nil, false
	}
	typ = data[0]
	id = binary.BigEndian.Uint32(data[1:5])
	length := binary.BigEndian.Uint32(data[5:9])
	if int(length) != len(data)-9 {
		return 0, 0, nil, false
	}
	return typ, id, data[9:], true
}

// tunnel carries framed HTTP requests from the phone to the upstream host and
// streams responses back. The gateway stays outside the security boundary: the
// v2 signature/E2EE headers pass through untouched.
type tunnel struct {
	upstream *url.URL
	client   *http.Client
	logger   *slog.Logger

	mu      sync.Mutex
	pending map[uint32]*pendingRequest
	sendMu  sync.Mutex
	dc      *webrtc.DataChannel
}

func newTunnel(upstream *url.URL, logger *slog.Logger) *tunnel {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.DisableCompression = true
	return &tunnel{
		upstream: upstream,
		client: &http.Client{
			Transport: transport,
			// The stream endpoint is long-lived; per-request contexts handle cancel.
			Timeout: 0,
		},
		logger:  logger,
		pending: make(map[uint32]*pendingRequest),
	}
}

func (t *tunnel) attach(dc *webrtc.DataChannel) {
	t.mu.Lock()
	t.dc = dc
	t.mu.Unlock()
	dc.OnClose(func() {
		t.mu.Lock()
		for _, p := range t.pending {
			if p.cancel != nil {
				p.cancel()
			}
		}
		t.pending = make(map[uint32]*pendingRequest)
		t.dc = nil
		t.mu.Unlock()
	})
}

func (t *tunnel) handleBinary(data []byte) {
	typ, id, payload, ok := parseFrame(data)
	if !ok {
		t.logger.Warn("rtc tunnel bad frame", "bytes", len(data))
		return
	}
	switch typ {
	case frameRequest:
		t.startRequest(id, payload)
	case frameRequestBody:
		t.appendBody(id, payload)
	case frameRequestEnd:
		t.beginExecution(id)
	case frameCancel:
		t.cancel(id)
	case framePing:
		_ = t.send(framePong, id, nil)
	default:
		t.logger.Warn("rtc tunnel unknown frame", "type", typ)
	}
}

func (t *tunnel) startRequest(id uint32, payload []byte) {
	t.logger.Info("rtc tunnel request frame", "id", id, "bytes", len(payload))
	var req tunnelRequest
	if err := json.Unmarshal(payload, &req); err != nil || req.Method == "" || req.Path == "" {
		t.sendError(id, http.StatusBadRequest, "bad request frame")
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	headers := make(http.Header, len(req.Headers))
	for key, values := range req.Headers {
		headers[http.CanonicalHeaderKey(key)] = values
	}
	p := &pendingRequest{
		id:      id,
		method:  strings.ToUpper(req.Method),
		path:    req.Path,
		headers: headers,
		ctx:     ctx,
		hasBody: req.HasBody,
		cancel:  cancel,
	}
	t.mu.Lock()
	if old, exists := t.pending[id]; exists && old.cancel != nil {
		old.cancel()
	}
	t.pending[id] = p
	t.mu.Unlock()
	if !p.hasBody {
		p.started = true
		t.execute(ctx, p)
	}
}

func (t *tunnel) appendBody(id uint32, payload []byte) {
	t.mu.Lock()
	p := t.pending[id]
	t.mu.Unlock()
	if p == nil {
		return
	}
	p.body.Write(payload)
}

func (t *tunnel) beginExecution(id uint32) {
	t.mu.Lock()
	p := t.pending[id]
	if p == nil || p.started {
		t.mu.Unlock()
		return
	}
	p.started = true
	ctx := p.ctx
	t.mu.Unlock()
	t.execute(ctx, p)
}

func (t *tunnel) cancel(id uint32) {
	t.mu.Lock()
	p := t.pending[id]
	delete(t.pending, id)
	t.mu.Unlock()
	if p != nil && p.cancel != nil {
		p.cancel()
	}
}

func (t *tunnel) execute(parent context.Context, p *pendingRequest) {
	defer func() {
		t.mu.Lock()
		delete(t.pending, p.id)
		t.mu.Unlock()
		if p.cancel != nil {
			p.cancel()
		}
	}()

	target := t.upstream.Scheme + "://" + t.upstream.Host + p.path
	var body io.Reader
	if p.hasBody {
		body = bytes.NewReader(p.body.Bytes())
	}
	req, err := http.NewRequestWithContext(parent, p.method, target, body)
	if err != nil {
		t.sendError(p.id, http.StatusBadRequest, err.Error())
		return
	}
	for key, values := range p.headers {
		if isHopHeader(key) || key == "Host" || key == "Content-Length" {
			continue
		}
		for _, value := range values {
			req.Header.Add(key, value)
		}
	}
	req.Host = t.upstream.Host
	req.Header.Set("X-Dsh-Gateway", version)
	req.Header.Del("Accept-Encoding")

	resp, err := t.client.Do(req)
	if err != nil {
		if errors.Is(err, context.Canceled) {
			return
		}
		t.sendError(p.id, http.StatusBadGateway, "DSH host is unreachable")
		return
	}
	defer resp.Body.Close()
	t.logger.Info("rtc tunnel request", "method", p.method, "path", p.path, "status", resp.StatusCode)

	headers := make(http.Header, len(resp.Header))
	for key, values := range resp.Header {
		if isHopHeader(key) {
			continue
		}
		headers[key] = values
	}
	if err := t.sendJSON(frameResponseHead, p.id, tunnelResponseHead{
		Status:  resp.StatusCode,
		Headers: headers,
	}); err != nil {
		return
	}

	buf := make([]byte, maxFramePayload)
	for {
		n, readErr := resp.Body.Read(buf)
		if n > 0 {
			if err := t.send(frameResponseBody, p.id, buf[:n]); err != nil {
				return
			}
		}
		if readErr != nil {
			if !errors.Is(readErr, io.EOF) && !errors.Is(readErr, context.Canceled) {
				t.logger.Warn("rtc tunnel upstream read", "path", p.path, "error", readErr)
			}
			break
		}
	}
	_ = t.sendJSON(frameResponseEnd, p.id, map[string]any{})
}

func (t *tunnel) sendError(id uint32, status int, message string) {
	t.logger.Warn("rtc tunnel error response", "id", id, "status", status, "message", message)
	payload, _ := json.Marshal(tunnelResponseHead{
		Status:  status,
		Headers: map[string][]string{"Content-Type": {"application/json; charset=utf-8"}},
	})
	_ = t.send(frameResponseHead, id, payload)
	body, _ := json.Marshal(map[string]any{
		"ok": false,
		"error": map[string]any{
			"code":    "gateway-rtc",
			"message": message,
		},
	})
	_ = t.send(frameResponseBody, id, body)
	_ = t.sendJSON(frameResponseEnd, id, map[string]any{})
}

func (t *tunnel) sendJSON(typ byte, id uint32, value any) error {
	payload, err := json.Marshal(value)
	if err != nil {
		return err
	}
	return t.send(typ, id, payload)
}

func (t *tunnel) send(typ byte, id uint32, payload []byte) error {
	t.sendMu.Lock()
	defer t.sendMu.Unlock()
	t.mu.Lock()
	dc := t.dc
	t.mu.Unlock()
	if dc == nil {
		return errors.New("data channel closed")
	}
	if len(payload) == 0 {
		return dc.Send(frame(typ, id, nil))
	}
	for offset := 0; offset < len(payload); offset += maxFramePayload {
		end := offset + maxFramePayload
		if end > len(payload) {
			end = len(payload)
		}
		if err := dc.Send(frame(typ, id, payload[offset:end])); err != nil {
			return err
		}
	}
	return nil
}

func isHopHeader(key string) bool {
	switch http.CanonicalHeaderKey(key) {
	case "Connection", "Keep-Alive", "Proxy-Authenticate", "Proxy-Authorization",
		"Te", "Trailer", "Transfer-Encoding", "Upgrade":
		return true
	}
	return false
}
