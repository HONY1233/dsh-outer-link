/**
 * Local Host edition session wiring (M4-02/M4-04/M4-05).
 *
 * Combines the explicit local environment contract, launch-token/cookie
 * authority facts, edition arbitration and closure-change gating into one
 * session object usable by the local Host launcher and tests. It never reads
 * `~/.dsh` implicitly and fails closed when the explicit triple or closure hash
 * is missing. Cookie exchange and API verification reuse the official host
 * cookie implementation so remote and local editions cannot drift.
 * @module dsh-mobile-v1/local-host
 */
import { randomBytes } from 'node:crypto'

import { createLaunchToken } from './auth/official-cookie.js'
import { createOfficialHost } from './official-host.js'
import {
  EDITIONS,
  LOCAL_FAILURE_CODES,
  checkClosureChange,
  createEditionArbiter,
  prepareLocalHostLaunch,
  snapshotMatchesActive,
  validateLocalEnvironment,
} from './local-edition.js'
import { buildCapabilitiesDiagnostics } from './diagnostics.js'
import { buildLocalEditionLines } from './local-lifecycle.js'

/**
 * Create a local Host session plan.
 * @param {{
 *   env: Record<string, string|undefined>,
 *   instanceId: string,
 *   authority: string,
 *   port: number,
 *   runtimeClosureHash: string,
 *   cliAssetsHash?: string,
 *   releaseId?: string,
 *   activeRelease?: { releaseId?: string, runtimeClosureHash?: string, cliAssetsHash?: string } | null,
 *   launchToken?: string,
 *   cookieSecret?: string|Buffer,
 *   officialMethods?: Record<string, Function>,
 *   serveOfficial?: boolean,
 *   outboundLines?: object[],
 * }} input - session inputs.
 * @returns {{ ok: true, session: object } | { ok: false, code: string, missing?: string[] }} plan result.
 */
export function createLocalHostSession(input = {}) {
  if (typeof input.instanceId !== 'string' || input.instanceId === '') {
    return { ok: false, code: LOCAL_FAILURE_CODES.configInvalid, missing: [] }
  }
  const envResult = validateLocalEnvironment(input.env)
  if (!envResult.ok) return envResult
  const launchToken = typeof input.launchToken === 'string' && input.launchToken !== ''
    ? input.launchToken
    : createLaunchToken()
  const cookieSecret = input.cookieSecret ?? randomBytes(32)
  const prepared = prepareLocalHostLaunch({
    env: input.env,
    launchToken,
    cookieSecret,
    authority: input.authority,
    port: input.port,
    runtimeClosureHash: input.runtimeClosureHash,
    ...(input.cliAssetsHash === undefined ? {} : { cliAssetsHash: input.cliAssetsHash }),
  })
  if (!prepared.ok) return prepared
  const closure = checkClosureChange({
    active: input.activeRelease ?? undefined,
    next: {
      ...(input.releaseId === undefined ? {} : { releaseId: input.releaseId }),
      runtimeClosureHash: input.runtimeClosureHash,
      ...(input.cliAssetsHash === undefined ? {} : { cliAssetsHash: input.cliAssetsHash }),
    },
  })
  if (!closure.ok) return { ok: false, code: closure.code }
  const arbiter = createEditionArbiter({ edition: 'local', instanceId: input.instanceId })
  const cookie = {
    secret: cookieSecret,
    authority: input.authority,
    launchToken,
    maxAgeDays: 30,
  }
  const host = createOfficialHost({
    methods: input.officialMethods ?? {},
    cookie,
    requireCookie: true,
    serveIndexExchange: true,
    serveConnect: true,
  })
  const lines = Object.freeze(buildLocalEditionLines({
    port: prepared.launch.port,
    ...(input.outboundLines === undefined ? {} : { outboundLines: input.outboundLines }),
  }))
  const linesRevision = 1
  const capabilitiesDiagnostics = (state = {}) => buildCapabilitiesDiagnostics({
    edition: 'local',
    linesRevision,
    surfaceStates: {},
    privilegedStates: {},
    sandboxProviderState: 'absent',
    answererState: 'stub',
    bootstrapState: 'absent',
    ...state,
  })
  const session = {
    edition: 'local',
    instanceId: input.instanceId,
    launch: prepared.launch,
    launchToken,
    cookie,
    arbiter,
    host,
    /** Verify that the selected edition snapshot matches the active local key. */
    snapshotMatches: (snapshot) => snapshotMatchesActive({
      active: arbiter.active(),
      snapshot: snapshot && typeof snapshot === 'object' ? snapshot : null,
    }),
    /** Explicit active edition key (`edition:instanceId`); only one key is active. */
    activeEdition: () => arbiter.active(),
    /** Local-edition line set: one loopback line plus optional validated outbound lines. */
    lines: () => lines.map((line) => ({ ...line })),
    /** Monotonic line revision; static local lines start at revision 1. */
    linesRevision: () => linesRevision,
    /** Local-edition diagnostics fields; never adds capability bits. */
    diagnostics: () => capabilitiesDiagnostics(),
    /**
     * Minimal capabilities projection for the bundled local Host. Feature
     * bits stay empty until the corresponding local Host routes are actually
     * mounted; diagnostics and loopback/outbound lines are read-only.
     */
    capabilities: () => ({
      proto: 1,
      contract: 2,
      minApp: 0,
      features: [],
      limits: {},
      ...capabilitiesDiagnostics(),
      host: { instanceId: input.instanceId },
      lines: lines.map((line) => ({ ...line })),
    }),
    /** Runtime closure facts are read-only and never carry tokens/cookies. */
    closure: () => Object.freeze({
      releaseId: input.releaseId ?? null,
      runtimeClosureHash: input.runtimeClosureHash,
      ...(input.cliAssetsHash === undefined ? {} : { cliAssetsHash: input.cliAssetsHash }),
    }),
    /** Whether a tentative next release can be applied without hot-swapping closure. */
    acceptsRelease: (next) => {
      const verdict = checkClosureChange({
        active: {
          releaseId: input.releaseId,
          runtimeClosureHash: input.runtimeClosureHash,
          ...(input.cliAssetsHash === undefined ? {} : { cliAssetsHash: input.cliAssetsHash }),
        },
        next,
      })
      return verdict.ok
    },
    selectEdition: (edition, instanceId) => {
      if (!EDITIONS.includes(edition)) return { ok: false, code: LOCAL_FAILURE_CODES.configInvalid }
      return arbiter.select({ edition, instanceId })
    },
    close: () => host.close(),
  }
  return { ok: true, session }
}

/**
 * Register the local Host's official exchange/API routes when the local engine
 * needs this plugin to host them. Callers that already have an official host
 * should skip this and use `createLocalHostSession` only for the cookie plan.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context.
 * @param {ReturnType<typeof createLocalHostSession>} session - local session.
 * @returns {ReturnType<typeof createOfficialHost>} official host bridge.
 */
export function installLocalHostRoutes(ctx, session) {
  const host = session.host
  const registerEffect = (factory) => {
    if (typeof ctx.effect === 'function') ctx.effect(factory)
    else factory()
  }
  registerEffect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/',
    auth: 'anonymous',
    handler: (req, res) => {
      if (!host.handleIndexExchange(req, res) && res.headersSent !== true) {
        res.writeHead(404, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ ok: false, error: { code: 'not-found', message: 'not found', details: {} } }))
      }
    },
  }))
  registerEffect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/connect',
    auth: 'anonymous',
    handler: (req, res) => {
      if (!host.handleConnect(req, res) && res.headersSent !== true) {
        res.writeHead(404, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ ok: false, error: { code: 'not-found', message: 'not found', details: {} } }))
      }
    },
  }))
  registerEffect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/api/',
    auth: 'anonymous',
    handler: async (req, res) => {
      const handled = await host.handleHttp(req, res)
      if (!handled && res.headersSent !== true) {
        res.writeHead(404, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ ok: false, error: { code: 'not-found', message: 'not found', details: {} } }))
      }
    },
  }))
  for (const path of ['/api/events.mux', '/api/events.host']) {
    registerEffect(() => ctx.webServer.register({
      kind: 'exact',
      path,
      auth: 'anonymous',
      handler: async (req, res) => {
        const handled = await host.handleHttp(req, res)
        if (!handled && res.headersSent !== true) {
          res.writeHead(426, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
          res.end(JSON.stringify({ ok: false, error: { code: 'upgrade-required', message: 'use WebSocket', details: {} } }))
        }
      },
    }))
  }
  if (typeof ctx.webServer?.registerUpgrade === 'function') {
    for (const path of ['/api/events.mux', '/api/events.host']) {
      registerEffect(() => ctx.webServer.registerUpgrade({
        path,
        auth: 'anonymous',
        handler: (req, socket, head) => host.handleUpgrade(req, socket, head),
      }))
    }
  }
  registerEffect(() => () => { void host.close() })
  return host
}
