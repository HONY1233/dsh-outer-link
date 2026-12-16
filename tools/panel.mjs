#!/usr/bin/env node
/**
 * Local CLI client for the desktop mobile-gateway panel (P-02 phase 1).
 *
 *   tools/panel.mjs status  [--base http://127.0.0.1:3090] [--json]
 *   tools/panel.mjs pair    [--base http://127.0.0.1:3090] [--json]
 *   tools/panel.mjs devices [--base http://127.0.0.1:3090] [--json]
 *   tools/panel.mjs rename <deviceId> --name NAME [--base URL] [--json]
 *   tools/panel.mjs scope  <deviceId> --scope viewer|operator|admin [--base URL] [--json]
 *   tools/panel.mjs revoke <deviceId> [--base URL] [--json]
 *
 * Calls only `/api/mobile-gateway/panel/*` (the panel's local-source guard is
 * still enforced by the host). Never sends mobile device credentials or prints
 * device keys/tokens. A pairing URI contains a one-shot ticket by design; it is
 * printed only for the `pair` command and never persisted.
 */
import { argv, exit } from 'node:process'

const DEFAULT_BASE = 'http://127.0.0.1:3090'

class PanelError extends Error {
  constructor(message, status, code) {
    super(message)
    this.status = status
    this.code = code
  }
}

function parseArgs(args) {
  const out = { _: [] }
  const set = (key, value) => {
    if (out[key] === undefined) out[key] = value
    else if (Array.isArray(out[key])) out[key].push(value)
    else out[key] = [out[key], value]
  }
  for (let i = 0; i < args.length; i += 1) {
    const token = args[i]
    if (token === '-h') {
      out.help = true
    } else if (token.startsWith('--')) {
      const key = token.slice(2)
      const next = args[i + 1]
      if (next !== undefined && !next.startsWith('--')) {
        set(key, next)
        i += 1
      } else {
        set(key, true)
      }
    } else {
      out._.push(token)
    }
  }
  return out
}

function baseUrl(options) {
  const raw = typeof options.base === 'string' ? options.base : (process.env.DSH_PANEL_BASE ?? DEFAULT_BASE)
  let url
  try {
    url = new URL(raw)
  } catch {
    throw new PanelError(`invalid --base URL: ${raw}`)
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username !== '' || url.password !== '') {
    throw new PanelError('--base must be an http(s) URL without credentials')
  }
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '')
}

async function request(options, method, path, body) {
  const headers = {}
  if (body !== undefined) headers['content-type'] = 'application/json'
  let response
  try {
    response = await fetch(`${baseUrl(options)}${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      redirect: 'error',
    })
  } catch (error) {
    throw new PanelError(`request failed: ${error instanceof Error ? error.message : String(error)}`)
  }
  const text = await response.text()
  let payload
  try {
    payload = text === '' ? {} : JSON.parse(text)
  } catch {
    throw new PanelError(`HTTP ${response.status}: invalid JSON response`, response.status)
  }
  if (!response.ok) {
    const message = payload?.error?.message ?? `HTTP ${response.status}`
    throw new PanelError(message, response.status, payload?.error?.code)
  }
  return payload
}

function requireDeviceId(options) {
  const id = options._[1]
  if (typeof id !== 'string' || !/^dev_[0-9a-f]{16}$/.test(id)) {
    throw new PanelError('deviceId is required (dev_ + 16 lowercase hex chars)')
  }
  return id
}

function printHuman(command, data) {
  if (command === 'status') {
    const host = data.host ?? {}
    console.log(`host: ${host.instanceId ?? '?'}${host.name ? ` (${host.name})` : ''}`)
    console.log(`service: contract=${data.service?.contract ?? '?'} version=${data.service?.version ?? '?'} basePath=${data.service?.basePath ?? '?'}`)
    console.log(`pairing urls: ${(data.pairingUrls ?? []).join(', ') || '(none)'}`)
    console.log(`lines: ${(data.lines ?? []).map((line) => line.url).join(', ') || '(none)'}`)
    console.log(`ingress: ${data.ingress?.enabled ? `${data.ingress.host}:${data.ingress.port}` : 'off'}; cloudflare: ${data.cloudflare?.enabled ? data.cloudflare.mode : 'off'}; rtc: ${data.rtc?.enabled ? 'on' : 'off'}`)
    return
  }
  if (command === 'pair') {
    console.log(data.uri)
    if (data.expiresAt) console.log(`expires: ${new Date(data.expiresAt).toISOString()}`)
    if (Array.isArray(data.urls) && data.urls.length > 0) console.log(`urls: ${data.urls.join(', ')}`)
    return
  }
  if (command === 'devices') {
    const devices = data.devices ?? []
    if (devices.length === 0) {
      console.log('(no paired devices)')
      return
    }
    for (const device of devices) {
      const platform = device.platform ? ` platform=${device.platform}` : ''
      console.log(`${device.deviceId}  ${device.scope}  ${device.name}${platform}`)
    }
    return
  }
  if (command === 'rename' || command === 'scope') {
    const device = data.device ?? {}
    console.log(`${device.deviceId}  ${device.scope}  ${device.name}`)
    return
  }
  if (command === 'revoke') {
    console.log(`revoked: ${data.deviceId}`)
    return
  }
}

const USAGE = `usage: tools/panel.mjs <command> [options]
commands:
  status                          host identity, lines, pairing URLs and switches
  pair                            issue a one-shot pairing URI
  devices                         list paired devices
  rename <deviceId> --name NAME   rename a device
  scope  <deviceId> --scope S     set scope: viewer|operator|admin
  revoke <deviceId>               revoke a device (drops its live streams)
options:
  --base URL   panel origin (default http://127.0.0.1:3090 or DSH_PANEL_BASE)
  --json       print machine-readable JSON
  -h, --help   show this help`

async function main() {
  const options = parseArgs(argv.slice(2))
  const command = options._[0]
  if (options.help === true || command === undefined || command === 'help') {
    console.log(USAGE)
    return
  }
  const json = options.json === true
  let data
  switch (command) {
    case 'status':
      data = await request(options, 'GET', '/api/mobile-gateway/panel/status')
      break
    case 'pair':
      data = await request(options, 'POST', '/api/mobile-gateway/panel/pairing', {})
      break
    case 'devices':
      data = await request(options, 'GET', '/api/mobile-gateway/panel/devices')
      break
    case 'rename': {
      const deviceId = requireDeviceId(options)
      if (typeof options.name !== 'string' || options.name.trim() === '') {
        throw new PanelError('--name is required')
      }
      data = await request(options, 'PATCH', `/api/mobile-gateway/panel/devices/${deviceId}`, { name: options.name.trim() })
      break
    }
    case 'scope': {
      const deviceId = requireDeviceId(options)
      if (typeof options.scope !== 'string' || !['viewer', 'operator', 'admin'].includes(options.scope)) {
        throw new PanelError('--scope must be viewer, operator or admin')
      }
      data = await request(options, 'PATCH', `/api/mobile-gateway/panel/devices/${deviceId}`, { scope: options.scope })
      break
    }
    case 'revoke': {
      const deviceId = requireDeviceId(options)
      data = await request(options, 'DELETE', `/api/mobile-gateway/panel/devices/${deviceId}`)
      break
    }
    default:
      throw new PanelError(`unknown command: ${command}`)
  }
  if (command === 'pair' && data && typeof data === 'object') {
    // The SVG is for a GUI; keep CLI output small and never dump it by default.
    const { qrSvg: _qrSvg, ...rest } = data
    data = rest
  }
  if (json) console.log(JSON.stringify(data, null, 2))
  else printHuman(command, data)
}

main().catch((error) => {
  if (error instanceof PanelError) {
    console.error(`panel: ${error.message}`)
    exit(1)
  }
  console.error(`panel: ${error instanceof Error ? error.message : String(error)}`)
  exit(1)
})
