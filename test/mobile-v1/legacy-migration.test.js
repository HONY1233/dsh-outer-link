import assert from 'node:assert/strict'
import http from 'node:http'
import test from 'node:test'

import { normalizeConfig } from '../../lib/mobile-v1/config.js'
import { registerRoutes } from '../../lib/mobile-v1/routes.js'

const BASE = '/api/mobile/v1'

function routeMatches(route, pathname) {
  if (route.kind === 'prefix') return pathname === route.path || pathname.startsWith(`${route.path}/`)
  return pathname === route.path
}

function mountRoutes() {
  const routes = []
  const ctx = {
    webServer: {
      port: 3090,
      host: '127.0.0.1',
      register(route) { routes.push(route); return () => {} },
      registerUpgrade() { return () => {} },
    },
    effect(factory) { return factory() },
    on() { return () => true },
    logger: { error() {}, warn() {}, info() {}, debug() {} },
  }
  registerRoutes(ctx, normalizeConfig({ instanceId: 'legacy01' }))
  return routes
}

test('unified v1 registers migrated capability routes', () => {
  const paths = mountRoutes().map((route) => `${route.kind}:${route.path}`)
  for (const expected of [
    `exact:${BASE}/health`,
    `exact:${BASE}/capabilities`,
    `exact:${BASE}/pair/claim`,
    `exact:${BASE}/commands`,
    `exact:${BASE}/skills`,
    `exact:${BASE}/session/goal`,
    `exact:${BASE}/stream`,
    `exact:${BASE}/schedule/list`,
    `prefix:${BASE}/sessions`,
    `prefix:${BASE}/workspaces`,
    `prefix:${BASE}/plugins`,
    `prefix:${BASE}/files`,
    `prefix:${BASE}/privileged`,
    `prefix:${BASE}/approvals`,
    `prefix:${BASE}/questions`,
    `prefix:${BASE}/devices`,
  ]) {
    assert.ok(paths.includes(expected), `missing unified v1 route ${expected}`)
  }
})

test('legacy-only v1 paths are unreachable once the unified v1 routes are mounted', async () => {
  const routes = mountRoutes()
  const server = http.createServer((req, res) => {
    const pathname = new URL(req.url ?? '/', 'http://gateway.invalid').pathname
    const route = routes.find((candidate) => routeMatches(candidate, pathname))
    if (route === undefined) {
      res.writeHead(404, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ok: false, error: { code: 'not-found' } }))
      return
    }
    Promise.resolve(route.handler(req, res)).catch(() => {
      if (!res.headersSent) res.writeHead(500)
      res.end()
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  try {
    for (const legacyPath of [
      `${BASE}/status`,
      `${BASE}/session/send`,
      `${BASE}/workspace/create`,
      `${BASE}/git/status`,
      `${BASE}/plugin/market`,
      `${BASE}/mux`,
      `${BASE}/pair`,
      `${BASE}/upload/begin`,
    ]) {
      const response = await fetch(`http://127.0.0.1:${port}${legacyPath}`)
      assert.equal(response.status, 404, `${legacyPath} must not be served by a legacy fallback`)
      await response.arrayBuffer()
    }
  } finally {
    server.closeAllConnections?.()
    await new Promise((resolve) => server.close(resolve))
  }
})
