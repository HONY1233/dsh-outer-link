import test from 'node:test'
import assert from 'node:assert/strict'
import { deriveSurfaceStates } from '../../lib/mobile-v1/surface-states.js'
import { formatCliOutput } from '../../lib/mobile-v1/cli-commands.js'

import {
  AVAILABILITY_STATES,
  DIAGNOSTIC_ENUMS,
  LINE_CHANNELS,
  PRIVILEGED_METHODS,
  SURFACE_STATE_KEYS,
  DIAGNOSTIC_PACKAGE_MAX_BYTES,
  buildCapabilitiesDiagnostics,
  buildDiagnosticPackage,
  defaultPrivilegedStates,
  defaultSurfaceStates,
  normalizeLineMetadata,
  normalizePrivilegedStates,
  normalizeSurfaceStates,
  validateClosureHash,
} from '../../lib/mobile-v1/diagnostics.js'
import { normalizeConfig } from '../../lib/mobile-v1/index.js'
import { registerRoutes } from '../../lib/mobile-v1/routes.js'

function fakeContext() {
  const routes = []
  return {
    routes,
    ctx: {
      webServer: {
        register(route) { routes.push(route); return () => {} },
        registerUpgrade() { return () => {} },
      },
      effect(fn) { return fn() },
      on() { return () => true },
      logger: { error() {}, warn() {}, info() {}, debug() {} },
    },
  }
}

test('surfaceStates has exactly the 13 closed keys', () => {
  const states = defaultSurfaceStates()
  assert.equal(SURFACE_STATE_KEYS.length, 13)
  assert.deepEqual(Object.keys(states), [...SURFACE_STATE_KEYS])
  assert.ok(SURFACE_STATE_KEYS.includes('privilegedSurfaces'))
  assert.ok(Object.values(states).every((value) => value === 'absent'))
})

test('normalizeSurfaceStates rejects unknown keys and values', () => {
  assert.throws(() => normalizeSurfaceStates({ unknown: 'available' }), /unknown surfaceStates key/)
  assert.throws(() => normalizeSurfaceStates({ commands: 'maybe' }), /surfaceStates\.commands/)
  const states = normalizeSurfaceStates({ commands: 'available', feedback: 'locked' })
  assert.equal(states.commands, 'available')
  assert.equal(states.feedback, 'locked')
  assert.equal(states.privilegedSurfaces, 'absent')
})

test('privilegedStates covers three tiers and rejects unknown methods', () => {
  const states = defaultPrivilegedStates()
  assert.deepEqual(Object.keys(states), ['readonly', 'interactive', 'protected'])
  assert.deepEqual(states.readonly, Object.fromEntries(PRIVILEGED_METHODS.readonly.map((m) => [m, 'absent'])))
  assert.ok(states.protected['credentials.*'])
  assert.ok(states.protected['settings.*'])
  assert.throws(() => normalizePrivilegedStates({ readonly: { 'llm.balance': 'available' } }), /unknown privilegedStates/)
})

test('buildCapabilitiesDiagnostics defaults and overrides are closed enums', () => {
  const defaults = buildCapabilitiesDiagnostics()
  assert.equal(defaults.linesRevision, 0)
  assert.equal(defaults.sandboxProviderState, 'absent')
  assert.equal(defaults.answererState, 'stub')
  assert.equal(defaults.edition, 'remote')
  assert.equal(defaults.bootstrapState, 'absent')
  assert.equal('bootstrapFailure' in defaults, false)
  assert.equal('cliAssetsHash' in defaults, false)
  assert.equal(Object.keys(defaults.surfaceStates).length, 13)
  assert.equal(defaults.surfaceStates.commands, 'absent')

  const custom = buildCapabilitiesDiagnostics({
    linesRevision: 4,
    surfaceStates: { commands: 'available' },
    sandboxProviderState: 'poc',
    answererState: 'available',
    edition: 'local',
    bootstrapState: 'failed',
    bootstrapFailure: 'PORT_CONFLICT',
    cliAssetsHash: 'a'.repeat(32) + 'tail',
  })
  assert.equal(custom.linesRevision, 4)
  assert.equal(custom.surfaceStates.commands, 'available')
  assert.equal(custom.surfaceStates.askUser, 'absent')
  assert.equal(custom.sandboxProviderState, 'poc')
  assert.equal(custom.answererState, 'available')
  assert.equal(custom.edition, 'local')
  assert.equal(custom.bootstrapState, 'failed')
  assert.equal(custom.bootstrapFailure, 'PORT_CONFLICT')
  assert.equal(custom.cliAssetsHash, 'a'.repeat(32))
  assert.throws(() => buildCapabilitiesDiagnostics({ linesRevision: -1 }), /linesRevision/)
  assert.throws(() => buildCapabilitiesDiagnostics({ bootstrapFailure: 'NOPE' }), /bootstrapFailure/)
})

test('line metadata enum/access layers and quota copy', () => {
  assert.equal(LINE_CHANNELS.length, 6)
  const input = { url: 'https://x.example', channel: 'cloudflared', accessLayer: ['basic-auth', 'ip-allowlist'], quota: { requests: 10, p2p: false } }
  const normalized = normalizeLineMetadata(input)
  assert.equal(normalized.channel, 'cloudflared')
  assert.deepEqual(normalized.accessLayer, ['basic-auth', 'ip-allowlist'])
  assert.deepEqual(normalized.quota, { requests: 10, p2p: false })
  assert.notEqual(normalized.quota, input.quota)
  assert.equal(normalizeLineMetadata({ url: 'http://lan' }).channel, 'lan')
  assert.throws(() => normalizeLineMetadata({ channel: 'mqtt' }), /lines\[\]\.channel/)
  assert.throws(() => normalizeLineMetadata({ accessLayer: ['unknown'] }), /accessLayer/)
})

test('closure hashes and closed diagnostic enums', () => {
  assert.equal(validateClosureHash('ab'.repeat(16)), 'ab'.repeat(16))
  assert.throws(() => validateClosureHash('short'), /runtimeClosureHash/)
  assert.ok(DIAGNOSTIC_ENUMS.bootstrapFailure.includes('CHECKSUM_MISMATCH'))
  assert.deepEqual(AVAILABILITY_STATES, ['available', 'locked', 'absent'])
})

test('deriveSurfaceStates marks only composed host services available', () => {
  const services = {
    typertGateway: {},
    permissionPresets: {
      catalog: () => ({ defaultOptions: [{ value: 'workspace-write', name: 'Workspace Write' }] }),
    },
    workspaceRegistry: {},
    userQuestions: {},
    jobs: {},
  }
  const ctx = { get: (name) => services[name] ?? null }
  const states = deriveSurfaceStates(ctx)
  assert.equal(states.commands, 'available')
  assert.equal(states.fileReferences, 'available')
  assert.equal(states.askUser, 'available')
  assert.equal(states.permissionPresets, 'available')
  assert.equal(states.workspaceAttach, 'available')
  assert.equal(states.goalsJobsTodosSkills, 'available')
  assert.equal(states.feedback, 'absent')
  assert.equal(states.runtimePanels, 'absent')
  assert.equal(states.nativeNotifications, 'absent')
  assert.equal(states.privilegedSurfaces, 'absent')
  assert.equal(Object.keys(states).length, 13)
})

test('deriveSurfaceStates enables runtimePanels for any composed runtime service', () => {
  for (const name of ['lsp', 'subagents', 'workflowEngine', 'cordisInspect']) {
    const ctx = { get: (service) => (service === name ? {} : null) }
    const states = deriveSurfaceStates(ctx)
    assert.equal(states.runtimePanels, 'available', name)
    assert.equal(states.feedback, 'absent', name)
  }
})

test('capabilities route includes diagnostic fields and preserves v1 frozen features', async () => {
  const { ctx, routes } = fakeContext()
  registerRoutes(ctx, normalizeConfig({ instanceId: 'diag1' }), {
    diagnostics: { linesRevision: 2, edition: 'remote', surfaceStates: { commands: 'available' } },
  })
  const route = routes.find((item) => item.path.endsWith('/capabilities'))
  let body
  let statusCode = 200
  const res = {
    writeHead(status) { statusCode = status },
    end(text) { body = JSON.parse(text) },
  }
  await route.handler({ method: 'GET', url: route.path, headers: { host: '127.0.0.1:3090' }, socket: { remoteAddress: '127.0.0.1' } }, res)
  assert.equal(statusCode, 200)
  assert.equal(body.features.length, 24)
  assert.equal(body.linesRevision, 2)
  assert.equal(body.surfaceStates.commands, 'available')
  assert.equal(body.privilegedStates.readonly['llm.listProviders'], 'absent')
  assert.equal(body.answererState, 'stub')
  assert.equal(body.edition, 'remote')
  assert.equal(body.bootstrapState, 'absent')
})


test('diagnostic package is bounded, redacted and never includes audit original text', () => {
  const auditEntry = 'pair token=raw-audit-secret-value'
  const pkg = buildDiagnosticPackage({
    generatedAt: 123,
    bootstrapState: 'ready',
    bootstrapFailure: 'ASSET_MISSING',
    cliAssetsHash: 'f'.repeat(64),
    lines: Array.from({ length: 30 }, (_, i) => ({
      channel: i % 2 === 0 ? 'lan' : 'zeronews',
      name: `line-${i}`,
      token: 'line-secret-value',
      privatePath: '/private/line/path',
    })),
    auditCount: 7,
    auditEntries: [{ command: 'pair', raw: auditEntry }],
    auditText: auditEntry,
    details: 'free-text-details',
    identityJson: '{"secret":"identity"}',
    devicesJson: '{"devices":[]}',
    cliAssetsJson: '{"binaries":[]}',
  })
  assert.equal(pkg.schema, 1)
  assert.equal(pkg.generatedAt, 123)
  assert.equal(pkg.cliAssetsHash.length, 32)
  assert.equal(pkg.lines.length, 16)
  assert.equal(pkg.auditCount, 7)
  assert.equal('auditEntries' in pkg, false)
  assert.equal('auditText' in pkg, false)
  assert.equal('details' in pkg, false)
  assert.equal('identityJson' in pkg, false)
  const serialized = JSON.stringify(pkg)
  assert.equal(serialized.includes('audit-secret'), false)
  assert.equal(serialized.includes('line-secret-value'), false)
  assert.equal(serialized.includes('/private/line/path'), false)
  assert.ok(Buffer.byteLength(serialized, 'utf8') <= DIAGNOSTIC_PACKAGE_MAX_BYTES)

  // The `doctor` CLI projection shares the same bounded/redacted shape and
  // never echoes audit originals, tickets or identity contents.
  const cli = formatCliOutput({ command: 'doctor', doctor: pkg })
  assert.ok(Buffer.byteLength(cli, 'utf8') <= DIAGNOSTIC_PACKAGE_MAX_BYTES + 128)
  assert.ok(!cli.includes('audit-secret'))
  assert.ok(!cli.includes('line-secret-value'))
  assert.ok(!cli.includes('/private/line/path'))
  assert.ok(!cli.includes('identity'))
  assert.throws(() => buildDiagnosticPackage([]), /must be an object/)
})
