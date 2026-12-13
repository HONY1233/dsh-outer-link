#!/usr/bin/env node
/**
 * Standalone werift signaling host for A1 interop checks.
 *
 * Serves `GET /rtc/ws` on 127.0.0.1:3091 (overridable via RTC_POC_PORT) so the
 * Android client can probe a line without the DSH plugin. The plugin wires the
 * same `createRtcHost` through `ctx.webServer.registerUpgrade` in the next step.
 *
 *   node tools/rtc-poc.mjs
 *   adb reverse tcp:3091 tcp:3091
 */
import http from 'node:http'

import { createRtcHost } from '../src/rtc/server.js'

const port = Number(process.env.RTC_POC_PORT ?? 3091)
const bind = process.env.RTC_POC_BIND ?? '127.0.0.1'
const upstream = process.env.RTC_POC_UPSTREAM ?? 'http://127.0.0.1:3090'
const host = createRtcHost({
  upstream,
  logger: {
    info: (...args) => console.log(new Date().toISOString(), ...args),
    warn: (...args) => console.warn(new Date().toISOString(), ...args),
    error: (...args) => console.error(new Date().toISOString(), ...args),
  },
})

const server = http.createServer((req, res) => {
  res.writeHead(404, { 'Content-Type': 'text/plain' }).end('rtc poc: websocket only\n')
})
server.on('upgrade', (req, socket, head) => {
  console.log(new Date().toISOString(), 'upgrade', req.url, 'from', req.socket.remoteAddress)
  host.handleUpgrade(req, socket, head)
})
server.listen(port, bind, () => {
  console.log(`rtc poc listening on ws://${bind}:${port}/rtc/ws -> ${upstream}`)
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    host.close()
    server.close(() => process.exit(0))
  })
}
