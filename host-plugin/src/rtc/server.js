/**
 * WebRTC signaling and DataChannel host, embedded in the Node gateway plugin.
 *
 * This replaces the former Go/Pion sidecar: the phone stays the offerer and
 * creates the `dsh` channel; we answer, then echo DataChannel frames. The
 * binary tunnel framing (`rtc_tunnel.go` semantics) is layered on top in a
 * later step; this module only owns signaling and the channel.
 *
 * Protocol shape is unchanged so the Android client needs no edits:
 *   server -> {"type":"hello","version":1,"iceServers":[],"relayOnly":false}
 *   client -> {"type":"offer","sdp":"..."}
 *   server -> {"type":"answer","sdp":"..."}
 *   both   -> {"type":"ice","candidate":{sdpMid,sdpMLineIndex,candidate}}
 */
import { RTCPeerConnection } from 'werift'
import { WebSocketServer } from 'ws'

import { createTunnel } from './tunnel.js'

const DATA_CHANNEL = 'dsh'
const MAX_SIGNAL_BYTES = 1 << 20

/**
 * @param {object} [options]
 * @param {Array<object>} [options.iceServers] - RTCIceServer-shaped entries.
 * @param {boolean} [options.relayOnly] - Advertise and enforce relay-only ICE.
 * @param {string} [options.upstream] - Local DeepSeek Harness origin the tunnel forwards to.
 * @param {Pick<Console, 'info'|'warn'|'error'>} [options.logger]
 */
export function createRtcHost({ iceServers = [], relayOnly = false, upstream = '', logger = console } = {}) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_SIGNAL_BYTES })
  const sessions = new Set()

  wss.on('connection', (ws) => {
    /** @type {RTCPeerConnection | null} */
    let pc = null
    /** @type {ReturnType<typeof createTunnel> | null} */
    let tunnel = null
    let closed = false

    const send = (message) => {
      if (closed || ws.readyState !== ws.OPEN) return
      ws.send(JSON.stringify(message))
    }

    const close = () => {
      if (closed) return
      closed = true
      tunnel?.close()
      tunnel = null
      if (pc) {
        sessions.delete(pc)
        try {
          pc.close()
        } catch {
          // A peer that already died must not keep the session in the set.
        }
        pc = null
      }
    }

    send({ type: 'hello', version: 1, iceServers, relayOnly })

    ws.on('message', async (raw) => {
      let message
      try {
        message = JSON.parse(String(raw))
      } catch {
        return
      }
      if (!message || typeof message !== 'object') return

      if (message.type === 'offer') {
        if (pc || typeof message.sdp !== 'string') {
          send({ type: 'error', error: 'unexpected offer' })
          return
        }
        try {
          pc = new RTCPeerConnection({ iceServers, iceGatheringCompletion: 'standard' })
          const current = pc
          sessions.add(current)

          /** Candidates gathered before the answer leaves; flushed right after it. */
          const pendingCandidates = []
          let answerSent = false

          current.onIceCandidate.subscribe((candidate) => {
            if (!candidate) return
            const frame = {
              type: 'ice',
              candidate: {
                sdpMid: candidate.sdpMid,
                sdpMLineIndex: candidate.sdpMLineIndex,
                candidate: candidate.candidate,
              },
            }
            if (answerSent) send(frame)
            else pendingCandidates.push(frame)
          })
          current.connectionStateChange.subscribe((state) => {
            if (state === 'failed' || state === 'closed') close()
          })
          current.onDataChannel.subscribe((channel) => {
            if (channel.label !== DATA_CHANNEL) {
              channel.close()
              return
            }
            if (upstream) {
              const target = typeof upstream === 'function' ? upstream() : upstream
              if (target) {
                tunnel = createTunnel({
                  upstream: target,
                  logger,
                  send: (buffer) => {
                    if (channel.readyState !== 'open') throw new Error('data channel closed')
                    channel.send(buffer)
                  },
                })
              }
            }
            channel.onMessage.subscribe((data) => {
              const bytes = binaryBytes(data)
              if (bytes) {
                tunnel?.handleBinary(bytes)
                return
              }
              handleData(channel, data, logger)
            })
            channel.stateChanged.subscribe((state) => {
              if (state === 'closed') {
                tunnel?.close()
                tunnel = null
                close()
              }
            })
          })

          await current.setRemoteDescription({ type: 'offer', sdp: message.sdp })
          const answer = await current.createAnswer()
          await current.setLocalDescription(answer)
          send({ type: 'answer', sdp: answer.sdp })
          answerSent = true
          for (const frame of pendingCandidates.splice(0)) send(frame)
        } catch (error) {
          logger.warn?.('rtc offer failed', { error: error instanceof Error ? error.message : String(error) })
          send({ type: 'error', error: 'offer-failed' })
          close()
        }
        return
      }

      if (message.type === 'ice') {
        if (!pc || !message.candidate) return
        try {
          await pc.addIceCandidate(message.candidate)
        } catch (error) {
          logger.warn?.('rtc candidate failed', { error: error instanceof Error ? error.message : String(error) })
        }
      }
    })

    ws.on('close', close)
    ws.on('error', close)
  })

  return {
    /** Attach to an HTTP server's `upgrade` event (or ctx.webServer.registerUpgrade). */
    handleUpgrade(request, socket, head) {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request)
      })
    },
    /** Number of live peer connections; used by tests and diagnostics. */
    get size() {
      return sessions.size
    },
    close() {
      for (const pc of sessions) {
        try {
          pc.close()
        } catch {
          // Already closed.
        }
      }
      sessions.clear()
      wss.close()
    },
  }
}

/** Normalize werift's binary payload (Buffer / ArrayBuffer / view) for framing. */
function binaryBytes(data) {
  if (Buffer.isBuffer(data)) return data
  if (data instanceof ArrayBuffer) return Buffer.from(new Uint8Array(data))
  if (ArrayBuffer.isView(data)) return Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  return null
}

/**
 * Text ping/pong only for now. The binary tunnel arrives with the frame
 * bridge; a text frame must never be mistaken for it.
 */
function handleData(channel, data, logger) {  if (Buffer.isBuffer(data) || data instanceof Uint8Array) return
  let frame
  try {
    frame = JSON.parse(String(data))
  } catch {
    return
  }
  if (frame?.t !== 'ping') return
  try {
    channel.send(JSON.stringify({ t: 'pong', seq: frame.seq, now: Date.now() }))
  } catch (error) {
    logger.warn?.('rtc pong failed', { error: error instanceof Error ? error.message : String(error) })
  }
}
