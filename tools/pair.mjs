#!/usr/bin/env node
/**
 * Pairing CLI for the WSL dev host.
 *
 *   tools/pair.mjs new    [--instance dev4001] --url http://127.0.0.1:3090 [--name "WSL Dev"] [--json]
 *   tools/pair.mjs claim  --uri 'dshpair://v1?data=…' --base http://127.0.0.1:3090 [--name Pixel]
 *   tools/pair.mjs devices --base http://127.0.0.1:3090 [--creds /tmp/dsh-mobile-pair.json]
 *   tools/pair.mjs revoke  --device dev_… --base http://127.0.0.1:3090 [--creds …]
 *   tools/pair.mjs prompt  --session ses_… --text '…' [--mode auto|queue|steer] [--base …]
 *   tools/pair.mjs cancel  --session ses_… [--base …]
 *   tools/pair.mjs new-session [--cwd … | --workspace …] [--preset …] [--base …]
 *   tools/pair.mjs stats  --session ses_… [--base …]
 *   tools/pair.mjs git    --workspace w_… [--base …]
 *   tools/pair.mjs git-diff --workspace w_… --path src/a.txt [--staged]
 *   tools/pair.mjs git-log  --workspace w_… [--limit 20]
 *   tools/pair.mjs terminal-list --session ses_…
 *   tools/pair.mjs terminal-open --session ses_… [--rows 24 --cols 80]
 *   tools/pair.mjs terminal-input --session ses_… --terminal t_… --text 'echo hi'
 *   tools/pair.mjs terminal-output --session ses_… --terminal t_… [--after 0]
 *   tools/pair.mjs terminal-close --session ses_… --terminal t_…
 *
 * Terminal commands need a device with the `admin` scope.
 *
 * `new` writes the ticket the Host reads; `claim` acts as the Android client so
 * the whole pairing and device-auth path can be exercised before the app runs.
 */
import { randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

import { createTicket, readPersistedInstanceId } from '../host-plugin/src/store.js'
import e2ee from '../host-plugin/src/vendor/e2ee.cjs'

const DEFAULT_CREDS = '/tmp/dsh-mobile-pair.json'

/** Parse `--key value` and `--flag` arguments. */
function parseArgs(argv) {
  const out = { _: [] }
  const set = (key, value) => {
    if (out[key] === undefined) out[key] = value
    else if (Array.isArray(out[key])) out[key].push(value)
    else out[key] = [out[key], value]
  }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token.startsWith('--')) {
      const key = token.slice(2)
      const next = argv[i + 1]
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

/** Print a result as JSON or a short human line. */
function print(value, json) {
  console.log(json ? JSON.stringify(value, null, 2) : value)
}

/** POST JSON and return the parsed body. */
async function postJson(url, body) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const text = await response.text()
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error(`HTTP ${response.status}: ${text.slice(0, 200)}`)
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${parsed?.error?.message ?? text.slice(0, 200)}`)
  return parsed
}

/** Build the signed headers and sealed body for one authenticated request. */
function sign(creds, method, target, body) {
  const keys = e2ee.deriveSessionKeys(Buffer.from(creds.deviceKey, 'base64url'))
  const at = target.indexOf('?')
  const path = at >= 0 ? target.slice(0, at) : target
  const query = at >= 0 ? target.slice(at) : ''
  const ts = Date.now()
  const nonce = e2ee.b64url(randomBytes(16))
  let wire = Buffer.alloc(0)
  if (body !== undefined) {
    const sealed = e2ee.seal(keys.up, Buffer.from(JSON.stringify(body), 'utf8'), e2ee.upAad(method, path))
    wire = Buffer.from(JSON.stringify({ v: 2, c: sealed.toString('base64') }), 'utf8')
  }
  const canonical = e2ee.canonicalString({ method, path, query, ts, nonce, bodyBytes: wire })
  return {
    keys,
    ts,
    nonce,
    wire,
    headers: {
      'content-type': 'application/json',
      'x-dsh-key-id': creds.keyId,
      'x-dsh-ts': String(ts),
      'x-dsh-nonce': nonce,
      'x-dsh-sig': e2ee.sign(keys.sig, canonical),
      'x-dsh-device-credential': creds.credential,
    },
  }
}

/** Open one sealed response body. */
function openResponse(keys, method, path, ts, nonce, text) {
  const envelope = JSON.parse(text)
  const sealed = Buffer.concat([
    Buffer.from(envelope.n, 'base64url'),
    Buffer.from(envelope.c, 'base64'),
  ])
  return JSON.parse(e2ee.open(keys.down, sealed, e2ee.downAad(method, path, ts, nonce)).toString('utf8'))
}

/** Authenticated request that decrypts the response. */
async function authed(base, creds, method, target, body) {
  const signed = sign(creds, method, target, body)
  const response = await fetch(base + target, {
    method,
    headers: signed.headers,
    ...(signed.wire.length === 0 ? {} : { body: signed.wire }),
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${text.slice(0, 300)}`)
  const at = target.indexOf('?')
  const path = at >= 0 ? target.slice(0, at) : target
  return openResponse(signed.keys, method, path, signed.ts, signed.nonce, text)
}

/** Issue a ticket and print its pairing URI. */
function commandNew(options) {
  const instanceId = options.instance ?? readPersistedInstanceId()
  if (typeof instanceId !== 'string' || instanceId === '') {
    throw new Error('--instance is required (or use the host\'s persisted instance.json)')
  }
  const urls = options.url === undefined ? [] : Array.isArray(options.url) ? options.url : [options.url]
  const created = createTicket({ instanceId })
  const payload = {
    v: 1,
    proto: 2,
    instanceId,
    ticket: created.ticket,
    ...(urls.length === 0 ? {} : { urls }),
    ...(options.name === undefined ? {} : { name: options.name }),
  }
  const uri = `dshpair://v1?data=${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')}`
  print(options.json === true ? { uri, ticket: created.ticket, instanceId, expiresAt: created.expiresAt } : uri, options.json === true)
}

/** Redeem a pairing URI as the client would. */
async function commandClaim(options) {
  const uri = options.uri
  const base = options.base ?? 'http://127.0.0.1:3090'
  if (typeof uri !== 'string') throw new Error('--uri is required')
  const data = uri.slice(uri.indexOf('data=') + 5)
  const payload = JSON.parse(Buffer.from(data, 'base64url').toString('utf8'))
  const pairKey = e2ee.derivePairKey(Buffer.from(payload.ticket, 'base64url'), payload.instanceId)
  const deviceKey = randomBytes(32).toString('base64url')
  const keyId = randomBytes(8).toString('hex')
  const plain = JSON.stringify({
    deviceKey,
    keyId,
    device: { name: options.name ?? 'CLI device', platform: 'cli' },
  })
  const sealed = e2ee.seal(pairKey, Buffer.from(plain, 'utf8'), e2ee.pairAad(payload.instanceId)).toString('base64')

  const body = await postJson(`${base}/api/mobile/v2/pair/claim`, {
    instanceId: payload.instanceId,
    sealed,
  })
  const opened = JSON.parse(e2ee.open(
    pairKey,
    Buffer.from(body.sealed, 'base64'),
    e2ee.pairAad(payload.instanceId),
  ).toString('utf8'))

  const credsPath = options.creds ?? DEFAULT_CREDS
  writeFileSync(credsPath, `${JSON.stringify({
    base,
    instanceId: payload.instanceId,
    deviceId: opened.deviceId,
    credential: opened.token,
    deviceKey,
    keyId,
    serverTime: opened.serverTime,
  }, null, 2)}\n`, { mode: 0o600 })
  print({
    deviceId: opened.deviceId,
    credential: `${opened.token.slice(0, 8)}…`,
    credentialExpiresAt: opened.credentialExpiresAt,
    saved: credsPath,
  }, true)
}

/** Load saved credentials. */
function loadCreds(options) {
  const path = options.creds ?? DEFAULT_CREDS
  const creds = JSON.parse(readFileSync(path, 'utf8'))
  if (options.base !== undefined) creds.base = options.base
  return creds
}

/** List sessions. */
async function commandSessions(options) {
  const creds = loadCreds(options)
  print(await authed(creds.base, creds, 'GET', '/api/mobile/v2/sessions'), true)
}

/** Read one session's latest messages. */
async function commandMessages(options) {
  const creds = loadCreds(options)
  if (typeof options.session !== 'string') throw new Error('--session is required')
  const limit = Number(options.limit ?? 20)
  print(await authed(creds.base, creds, 'GET', `/api/mobile/v2/sessions/${options.session}/messages?limit=${limit}`), true)
}

/** Send one text prompt. */
async function commandPrompt(options) {
  const creds = loadCreds(options)
  if (typeof options.session !== 'string') throw new Error('--session is required')
  if (typeof options.text !== 'string' || options.text === '') throw new Error('--text is required')
  const body = {
    clientMessageId: options.id ?? `cli_${randomBytes(8).toString('hex')}`,
    mode: options.mode ?? 'auto',
    content: [{ type: 'text', text: options.text }],
  }
  print(await authed(creds.base, creds, 'POST', `/api/mobile/v2/sessions/${options.session}/prompt`, body), true)
}

/** Stop the running turn. */
async function commandCancel(options) {
  const creds = loadCreds(options)
  if (typeof options.session !== 'string') throw new Error('--session is required')
  print(await authed(creds.base, creds, 'POST', `/api/mobile/v2/sessions/${options.session}/cancel`), true)
}

/** Create a session; the host requires an admin device. */
async function commandNewSession(options) {
  const creds = loadCreds(options)
  const body = {}
  if (typeof options.cwd === 'string') body.cwd = options.cwd
  if (typeof options.workspace === 'string') body.workspaceId = options.workspace
  if (typeof options.preset === 'string') body.agentPreset = options.preset
  print(await authed(creds.base, creds, 'POST', '/api/mobile/v2/sessions', body), true)
}

/** Search message content. */
async function commandSearch(options) {
  const creds = loadCreds(options)
  if (typeof options.query !== 'string' || options.query === '') throw new Error('--query is required')
  const target = `/api/mobile/v2/sessions/search?q=${encodeURIComponent(options.query)}`
  print(await authed(creds.base, creds, 'GET', target), true)
}

/** Rename one session. */
async function commandRename(options) {
  const creds = loadCreds(options)
  if (typeof options.session !== 'string') throw new Error('--session is required')
  if (typeof options.title !== 'string' || options.title === '') throw new Error('--title is required')
  print(await authed(creds.base, creds, 'POST', `/api/mobile/v2/sessions/${options.session}/rename`, {
    title: options.title,
  }), true)
}

/** Read the session-local model catalog. */
async function commandModels(options) {
  const creds = loadCreds(options)
  if (typeof options.session !== 'string') throw new Error('--session is required')
  print(await authed(creds.base, creds, 'GET', `/api/mobile/v2/sessions/${options.session}/models`), true)
}

/** Select the model for one session. */
async function commandSelectModel(options) {
  const creds = loadCreds(options)
  if (typeof options.session !== 'string') throw new Error('--session is required')
  if (typeof options.provider !== 'string' || typeof options.model !== 'string') {
    throw new Error('--provider and --model are required')
  }
  const body = { provider: options.provider, model: options.model }
  if (typeof options.effort === 'string' && options.effort !== '') body.reasoningEffort = options.effort
  print(await authed(creds.base, creds, 'POST', `/api/mobile/v2/sessions/${options.session}/model`, body), true)
}

/** List registered workspaces. */
async function commandWorkspaces(options) {
  const creds = loadCreds(options)
  print(await authed(creds.base, creds, 'GET', '/api/mobile/v2/workspaces'), true)
}

/** List one workspace directory. */
async function commandLs(options) {
  const creds = loadCreds(options)
  if (typeof options.workspace !== 'string') throw new Error('--workspace is required')
  const path = typeof options.path === 'string' ? `?path=${encodeURIComponent(options.path)}` : ''
  print(await authed(
    creds.base, creds, 'GET',
    `/api/mobile/v2/workspaces/${encodeURIComponent(options.workspace)}/files${path}`,
  ), true)
}

/** Read one page of a workspace text file. */
async function commandRead(options) {
  const creds = loadCreds(options)
  if (typeof options.workspace !== 'string' || typeof options.path !== 'string') {
    throw new Error('--workspace and --path are required')
  }
  const offset = Number(options.offset ?? 0)
  const limit = Number(options.limit ?? 200)
  const query = `?path=${encodeURIComponent(options.path)}&offset=${offset}&limit=${limit}`
  print(await authed(
    creds.base, creds, 'GET',
    `/api/mobile/v2/workspaces/${encodeURIComponent(options.workspace)}/file${query}`,
  ), true)
}

/** Stage one file for the next prompt. */
async function commandUpload(options) {
  const creds = loadCreds(options)
  if (typeof options.session !== 'string') throw new Error('--session is required')
  if (typeof options.file !== 'string') throw new Error('--file is required')
  const data = readFileSync(options.file).toString('base64')
  print(await authed(creds.base, creds, 'POST', `/api/mobile/v2/sessions/${options.session}/upload`, {
    data,
    name: options.name ?? undefined,
  }), true)
}

/** Stream a complete session or a single message page. */
async function commandStream(options) {
  const creds = loadCreds(options)
  if (typeof options.session !== 'string') throw new Error('--session is required')
  const frames = Number(options.frames ?? 1)
  const target = `/api/mobile/v2/sessions/${options.session}/stream`
  const signed = sign(creds, 'GET', target)
  const response = await fetch(creds.base + target, { method: 'GET', headers: signed.headers })
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`)
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let frameSeq = 0
  let seen = 0
  const controller = new AbortController()
  while (seen < frames) {
    const { value, done } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let at
    while ((at = buffer.indexOf('\n\n')) >= 0) {
      const chunk = buffer.slice(0, at)
      buffer = buffer.slice(at + 2)
      const dataLine = chunk.split('\n').find((line) => line.startsWith('data: '))
      if (dataLine === undefined) continue
      frameSeq += 1
      const envelope = JSON.parse(dataLine.slice(6))
      const sealed = Buffer.concat([
        Buffer.from(envelope.n, 'base64url'),
        Buffer.from(envelope.c, 'base64'),
      ])
      const plain = e2ee.open(signed.keys.down, sealed, e2ee.sseAad(target, signed.ts, signed.nonce, frameSeq))
      console.log(JSON.stringify(JSON.parse(plain.toString('utf8')), null, 2))
      seen += 1
      if (seen >= frames) {
        controller.abort()
        break
      }
    }
  }
  await reader.cancel().catch(() => {})
}

/** List paired devices. */
async function commandDevices(options) {
  const creds = loadCreds(options)
  print(await authed(creds.base, creds, 'GET', '/api/mobile/v2/devices'), true)
}

/** Revoke one device. */
async function commandRevoke(options) {
  const creds = loadCreds(options)
  if (typeof options.device !== 'string') throw new Error('--device is required')
  print(await authed(creds.base, creds, 'DELETE', `/api/mobile/v2/devices/${options.device}`), true)
}

function requireWorkspace(options) {
  if (typeof options.workspace !== 'string') throw new Error('--workspace is required')
  return options.workspace
}

function requireSession(options) {
  if (typeof options.session !== 'string') throw new Error('--session is required')
  return options.session
}

/** Read whole-log statistics for one session. */
async function commandStats(options) {
  const creds = loadCreds(options)
  const session = requireSession(options)
  print(await authed(creds.base, creds, 'GET', `/api/mobile/v2/sessions/${session}/stats`), true)
}

/** Read the workspace Git summary. */
async function commandGit(options) {
  const creds = loadCreds(options)
  const workspace = requireWorkspace(options)
  print(await authed(creds.base, creds, 'GET', `/api/mobile/v2/workspaces/${workspace}/git`), true)
}

/** Read one bounded diff. */
async function commandGitDiff(options) {
  const creds = loadCreds(options)
  const workspace = requireWorkspace(options)
  if (typeof options.path !== 'string') throw new Error('--path is required')
  const staged = options.staged === true ? '&staged=1' : ''
  print(await authed(
    creds.base, creds, 'GET',
    `/api/mobile/v2/workspaces/${workspace}/git/diff?path=${encodeURIComponent(options.path)}${staged}`,
  ), true)
}

/** Read recent commits. */
async function commandGitLog(options) {
  const creds = loadCreds(options)
  const workspace = requireWorkspace(options)
  const limit = Number(options.limit ?? 20)
  print(await authed(
    creds.base, creds, 'GET',
    `/api/mobile/v2/workspaces/${workspace}/git/log?limit=${limit}`,
  ), true)
}

/** List live terminals for one session. */
async function commandTerminalList(options) {
  const creds = loadCreds(options)
  const session = requireSession(options)
  print(await authed(creds.base, creds, 'GET', `/api/mobile/v2/sessions/${session}/terminals`), true)
}

/** Open one terminal (admin only). */
async function commandTerminalOpen(options) {
  const creds = loadCreds(options)
  const session = requireSession(options)
  const rows = options.rows === undefined ? undefined : Number(options.rows)
  const cols = options.cols === undefined ? undefined : Number(options.cols)
  print(await authed(creds.base, creds, 'POST', `/api/mobile/v2/sessions/${session}/terminals`, {
    ...(rows === undefined ? {} : { rows }),
    ...(cols === undefined ? {} : { cols }),
  }), true)
}

/** Write one line to a terminal. */
async function commandTerminalInput(options) {
  const creds = loadCreds(options)
  const session = requireSession(options)
  if (typeof options.terminal !== 'string') throw new Error('--terminal is required')
  if (typeof options.text !== 'string') throw new Error('--text is required')
  print(await authed(
    creds.base, creds, 'POST',
    `/api/mobile/v2/sessions/${session}/terminals/${options.terminal}/input`,
    { text: options.text, submit: options.noSubmit !== true },
  ), true)
}

/** Poll output after a sequence number. */
async function commandTerminalOutput(options) {
  const creds = loadCreds(options)
  const session = requireSession(options)
  if (typeof options.terminal !== 'string') throw new Error('--terminal is required')
  const after = Number(options.after ?? 0)
  print(await authed(
    creds.base, creds, 'GET',
    `/api/mobile/v2/sessions/${session}/terminals/${options.terminal}/output?after=${after}`,
  ), true)
}

/** Close a terminal. */
async function commandTerminalClose(options) {
  const creds = loadCreds(options)
  const session = requireSession(options)
  if (typeof options.terminal !== 'string') throw new Error('--terminal is required')
  print(await authed(
    creds.base, creds, 'DELETE',
    `/api/mobile/v2/sessions/${session}/terminals/${options.terminal}`,
  ), true)
}

const options = parseArgs(process.argv.slice(2))
const command = options._[0]
try {
  switch (command) {
    case 'new': commandNew(options); break
    case 'claim': await commandClaim(options); break
    case 'sessions': await commandSessions(options); break
    case 'messages': await commandMessages(options); break
    case 'prompt': await commandPrompt(options); break
    case 'cancel': await commandCancel(options); break
    case 'new-session': await commandNewSession(options); break
    case 'search': await commandSearch(options); break
    case 'rename': await commandRename(options); break
    case 'models': await commandModels(options); break
    case 'select-model': await commandSelectModel(options); break
    case 'workspaces': await commandWorkspaces(options); break
    case 'ls': await commandLs(options); break
    case 'read': await commandRead(options); break
    case 'upload': await commandUpload(options); break
    case 'stream': await commandStream(options); break
    case 'devices': await commandDevices(options); break
    case 'revoke': await commandRevoke(options); break
    case 'stats': await commandStats(options); break
    case 'git': await commandGit(options); break
    case 'git-diff': await commandGitDiff(options); break
    case 'git-log': await commandGitLog(options); break
    case 'terminal-list': await commandTerminalList(options); break
    case 'terminal-open': await commandTerminalOpen(options); break
    case 'terminal-input': await commandTerminalInput(options); break
    case 'terminal-output': await commandTerminalOutput(options); break
    case 'terminal-close': await commandTerminalClose(options); break
    default:
      console.error('usage: tools/pair.mjs new|claim|sessions|messages|prompt|cancel|new-session|search|rename|models|select-model|workspaces|ls|read|upload|stream|devices|revoke|stats|git|git-diff|git-log|terminal-list|terminal-open|terminal-input|terminal-output|terminal-close [options]')
      process.exit(2)
  }
} catch (error) {
  console.error(`error: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(1)
}
