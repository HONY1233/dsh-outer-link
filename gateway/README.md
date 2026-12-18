# DeepSeek Harness Go gateway

Host-side network layer for the mobile client. It is deliberately **not** part
of the security boundary: the Node `host-plugin` still terminates credentials,
signatures, and E2EE. This process only changes transport so a phone or a tunnel
has one stable origin.

## Routes

| Route | Behavior |
|---|---|
| `GET /gateway/health` | Local health + upstream URL |
| `/api/mobile/v1/*` | Transparent HTTP/SSE proxy to the DeepSeek Harness host |
| `GET /ws` | WebSocket control channel (`ping` → `pong`) |
| `GET /rtc/ws` | WebRTC signaling (offer/answer/ICE) + `dsh` DataChannel: ping and framed HTTP/SSE tunneling |

The proxy sets `Host` to the upstream authority, so a public ingress name does
not need to be added to DeepSeek Harness's `--trusted-host`. SSE is flushed immediately and
compression is disabled to avoid buffering.

## Run

```sh
source tools/env.sh
go build -C gateway -o /tmp/dsh-gateway .
/tmp/dsh-gateway -listen 127.0.0.1:3091 -upstream http://127.0.0.1:3090
```

The `dsh` data channel carries binary frames
`[type:1][streamId:4][length:4][payload]` (12 KiB chunks). Types `0x01..0x03`
are request head/body/end, `0x04..0x06` response head/body/end, `0x07` cancel,
`0x08/0x09` client keepalive ping/pong.
The phone exposes a loopback HTTP proxy on top so its normal HTTP/SSE stack can
use the tunnel unchanged.

P2P knobs:

- `DSH_STUN_URLS=stun:host:3478,...` adds STUN servers (default: host candidates only).
- `DSH_RTC_DEBUG=1` logs candidate gathering; DataChannel open/close is always logged.
- `DSH_TURN_ENABLE=1` starts the embedded Pion TURN server (UDP + TCP on the same
  address) and advertises it in the signaling `hello` frame. Related knobs:
  `DSH_TURN_LISTEN` (default `127.0.0.1:3478`), `DSH_TURN_PUBLIC_URL`
  (default `turn:<listen>?transport=tcp`), `DSH_TURN_USER`/`DSH_TURN_PASS`
  (default `dsh` / `dsh-turn`), `DSH_TURN_RELAY_IP` and `DSH_TURN_RELAY_BIND`
  (both default to the listen host).
- `DSH_RTC_RELAY_ONLY=1` tells the phone to use relay candidates only
  (`iceTransportsType=RELAY`); pair it with `DSH_TURN_ENABLE=1` to exercise
  symmetric-NAT fallback. The phone defers its offer until `hello` arrives so
  the policy and ICE servers apply before gathering.

The phone reaches a loopback TURN server through `adb reverse tcp:3478 tcp:3478`
during emulator testing. `DSH_TURN_LISTEN=0.0.0.0:3478` plus a routable
`DSH_TURN_PUBLIC_URL` is the production shape.

Expose it through Tailscale or Cloudflare only after the listening address is
intentionally changed; the default is loopback.

## Test

```sh
source tools/env.sh
cd gateway
go test ./...   # 7 tests: health, proxy/SSE headers, WS ping, RTC ping, HTTP/SSE tunnel, TURN relay-only, hello payload
go vet ./...
```

## Not here yet

- ICE restart, congestion/backpressure, multi-stream fairness.
- DTLS fingerprint pinning and signaling auth (the v1 credential still guards
  every proxied request).
- Auth at the gateway; it currently relies on the v1 device credential and
  E2EE passing through unchanged.
- Multi-user routing/HA; this is a single-user deployment.
