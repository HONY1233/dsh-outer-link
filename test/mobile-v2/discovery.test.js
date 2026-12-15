import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import test from 'node:test'

import {
  advertise,
  answerForQuery,
  buildAdvertisement,
  createDiscoveryDoor,
  normalizeServiceType,
  startDiscovery,
} from '../../lib/mobile-v2/discovery.js'
import { normalizeConfig } from '../../lib/mobile-v2/config.js'

/** Quiet Cordis-context double. */
function context({ host = '127.0.0.1', port = 3090 } = {}) {
  const messages = []
  const effects = []
  return {
    webServer: { host, port },
    logger: {
      info: (message) => messages.push(['info', message]),
      warn: (message) => messages.push(['warn', message]),
    },
    messages,
    effects,
    effect(fn) {
      const stop = fn()
      effects.push(() => stop())
      return stop
    },
  }
}

/** multicast-dns double that records packets instead of opening a socket. */
class FakeMdns extends EventEmitter {
  constructor() {
    super()
    this.responses = []
    this.destroyed = false
  }
  respond(packet) {
    this.responses.push(packet)
  }
  destroy() {
    this.destroyed = true
  }
}

const advertisement = buildAdvertisement({
  address: '192.168.1.20',
  port: 3090,
  instanceId: 'dev4001',
  instanceName: 'WSL Dev',
  basePath: '/api/mobile/v2',
})

test('normalizes the DNS-SD service type', () => {
  assert.equal(normalizeServiceType('_dsh-v2._tcp'), '_dsh-v2._tcp')
  assert.equal(normalizeServiceType('_dsh-v2._tcp.local'), '_dsh-v2._tcp')
  assert.throws(() => normalizeServiceType('dsh'), /serviceType/)
  assert.throws(() => normalizeServiceType(undefined), /serviceType/)
})

test('builds PTR, SRV, TXT and A records from the bind address', () => {
  assert.equal(advertisement.serviceFqdn, '_dsh-v2._tcp.local')
  assert.equal(advertisement.instanceFqdn, 'WSL-Dev (dev4001)._dsh-v2._tcp.local')
  assert.match(advertisement.hostFqdn, /-dev4001\.local$/)

  assert.deepEqual(advertisement.ptr, {
    name: '_dsh-v2._tcp.local',
    type: 'PTR',
    ttl: 120,
    data: advertisement.instanceFqdn,
  })
  assert.equal(advertisement.srv.type, 'SRV')
  assert.equal(advertisement.srv.data.port, 3090)
  assert.equal(advertisement.srv.data.target, advertisement.hostFqdn)
  assert.deepEqual(advertisement.txt.data, [
    'proto=2',
    'instance=dev4001',
    'path=/api/mobile/v2',
    'name=WSL Dev',
  ])
  assert.deepEqual(advertisement.address, {
    name: advertisement.hostFqdn,
    type: 'A',
    ttl: 120,
    data: '192.168.1.20',
  })
})

test('uses AAAA for an IPv6 bind address and strips the zone', () => {
  const v6 = buildAdvertisement({
    address: 'fd00::20%eth0',
    port: 3090,
    instanceId: 'dev4001',
    basePath: '/api/mobile/v2',
  })
  assert.equal(v6.address.type, 'AAAA')
  assert.equal(v6.address.data, 'fd00::20')
})

test('answers only related questions and adds the records a resolver needs', () => {
  const ptr = answerForQuery('_dsh-v2._tcp.local', 'PTR', advertisement)
  assert.equal(ptr.answers.length, 1)
  assert.equal(ptr.answers[0].type, 'PTR')
  assert.deepEqual(ptr.additionals.map((record) => record.type), ['SRV', 'TXT', 'A'])

  const srv = answerForQuery(advertisement.instanceFqdn, 'SRV', advertisement)
  assert.equal(srv.answers[0].type, 'SRV')
  assert.equal(srv.additionals[0].type, 'A')

  assert.equal(answerForQuery(advertisement.instanceFqdn, 'TXT', advertisement).answers[0].type, 'TXT')
  assert.equal(answerForQuery(advertisement.hostFqdn, 'A', advertisement).answers[0].type, 'A')
  assert.equal(answerForQuery('_other._tcp.local', 'PTR', advertisement), undefined)
  assert.equal(answerForQuery(advertisement.instanceFqdn, 'MX', advertisement), undefined)
})

test('announces on start and answers matching queries', () => {
  const fake = new FakeMdns()
  const handle = advertise({
    context: context(),
    advertisement,
    create: () => fake,
  })
  assert.equal(fake.responses.length, 1)
  assert.equal(fake.responses[0].answers.length, 4)

  fake.emit('query', {
    questions: [{ name: '_dsh-v2._tcp.local', type: 'PTR' }, { name: 'elsewhere.local', type: 'A' }],
  })
  assert.equal(fake.responses.length, 2)
  assert.equal(fake.responses[1].answers[0].type, 'PTR')

  handle.stop()
  assert.equal(fake.destroyed, true)
})

test('skips advertisement on a loopback bind', () => {
  const ctx = context({ host: '127.0.0.1' })
  startDiscovery(ctx, {
    basePath: '/api/mobile/v2',
    instanceId: 'dev4001',
    instanceName: 'WSL Dev',
    discovery: { enabled: true, serviceType: '_dsh-v2._tcp', address: '', ttl: 120 },
  })
  assert.equal(ctx.effects.length, 0)
  assert.equal(ctx.messages[0][0], 'info')
  assert.match(ctx.messages[0][1], /loopback/)
})

test('advertises the non-loopback bind address and tears down with the effect', () => {
  const ctx = context({ host: '192.168.1.20', port: 3090 })
  const fake = new FakeMdns()
  startDiscovery(ctx, {
    basePath: '/api/mobile/v2',
    instanceId: 'dev4001',
    instanceName: 'WSL Dev',
    discovery: { enabled: true, serviceType: '_dsh-v2._tcp', address: '', ttl: 120 },
  }, () => fake)
  assert.equal(ctx.effects.length, 1)
  assert.equal(fake.responses.length, 1)
  assert.equal(fake.responses[0].answers[3].data, '192.168.1.20')

  ctx.effects[0]()
  assert.equal(fake.destroyed, true)
})


test('advertises the mobile ingress address and port when ingress is enabled', () => {
  const ctx = context({ host: '127.0.0.1', port: 3090 })
  const fake = new FakeMdns()
  startDiscovery(ctx, {
    basePath: '/api/mobile/v2',
    instanceId: 'dev4001',
    instanceName: 'WSL Dev',
    ingress: { enabled: true, host: '192.168.50.10', port: 51887 },
    discovery: { enabled: true, serviceType: '_dsh-v2._tcp', address: '', ttl: 120 },
  }, () => fake)
  assert.equal(ctx.effects.length, 1)
  assert.equal(fake.responses.length, 1)
  assert.equal(fake.responses[0].answers[3].data, '192.168.50.10')
  assert.equal(fake.responses[0].answers[1].data.port, 51887)

  ctx.effects[0]()
  assert.equal(fake.destroyed, true)
})

test('wildcard ingress uses the configured discovery address and still skips loopback ingress', () => {
  const ctx = context({ host: '192.168.1.20', port: 3090 })
  const fake = new FakeMdns()
  startDiscovery(ctx, {
    basePath: '/api/mobile/v2',
    instanceId: 'dev4001',
    instanceName: 'WSL Dev',
    ingress: { enabled: true, host: '0.0.0.0', port: 51887 },
    discovery: { enabled: true, serviceType: '_dsh-v2._tcp', address: '10.0.0.5', ttl: 120 },
  }, () => fake)
  assert.equal(fake.responses.length, 1)
  assert.equal(fake.responses[0].answers[3].data, '10.0.0.5')
  assert.equal(fake.responses[0].answers[1].data.port, 51887)
  ctx.effects[0]()

  const loopback = context({ host: '192.168.1.20', port: 3090 })
  const skipped = new FakeMdns()
  startDiscovery(loopback, {
    basePath: '/api/mobile/v2',
    instanceId: 'dev4001',
    instanceName: 'WSL Dev',
    ingress: { enabled: true, host: '127.0.0.1', port: 51887 },
    discovery: { enabled: true, serviceType: '_dsh-v2._tcp', address: '', ttl: 120 },
  }, () => skipped)
  assert.equal(loopback.effects.length, 0)
  assert.equal(skipped.responses.length, 0)
})


test('wildcard ingress picks a LAN address over Tailscale for mDNS', () => {
  const fake = new FakeMdns()
  const config = normalizeConfig({
    enabled: true,
    instanceId: 'dev4001',
    instanceName: 'WSL Dev',
    ingress: { enabled: true, host: '0.0.0.0', port: 51887 },
    discovery: { enabled: true, address: '', ttl: 120 },
  })
  const door = createDiscoveryDoor(
    config,
    { provider: (key) => (key === 'logger' ? () => ({ info() {}, warn() {} }) : null) },
    () => fake,
    {
      lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
      tailscale0: [{ address: '100.64.1.9', family: 'IPv4', internal: false }],
      eth0: [{ address: '192.168.1.20', family: 'IPv4', internal: false }],
      eth1: [{ address: 'fe80::1', family: 'IPv6', internal: false }],
    },
  )
  assert.equal(fake.responses.length, 1)
  assert.equal(fake.responses[0].answers[3].data, '192.168.1.20')
  assert.equal(fake.responses[0].answers[1].data.port, 51887)
  door.stop()
  assert.equal(fake.destroyed, true)
})
