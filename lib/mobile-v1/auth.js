/**
 * Device authentication for v1 routes.
 *
 * The credential identifies the device; the signature and envelope prove the
 * caller holds its key. Both must agree on the same device record, so a
 * credential cannot be replayed with another device's key id.
 * @module dsh-mobile-gateway/auth
 */
import request from './vendor/e2ee-request.cjs'
import { DeviceStore } from './store.js'

const { headerOf, openRequest } = request

/**
 * Map a vendored envelope failure onto a contract error code.
 * @param {{ status: number, code: string }} failure - failure from `openRequest`.
 * @returns {{ status: number, code: string, message: string }} contract failure.
 */
function toContractFailure(failure) {
  if (failure.code === 'e2ee-unknown-device') {
    return { status: 401, code: 'unpaired', message: '设备凭据无效，请重新配对' }
  }
  if (failure.code === 'e2ee-clock-skew') {
    return { status: 401, code: 'clock-skew', message: '设备与宿主时间相差过大，请校准后重试' }
  }
  if (failure.code === 'e2ee-replay') {
    return { status: 409, code: 'invalid-argument', message: '重复的请求已拒绝' }
  }
  return { status: failure.status === 401 ? 401 : 400, code: 'invalid-argument', message: '请求信封无效' }
}

/**
 * Authenticate one request.
 * @param {import('node:http').IncomingMessage} req - incoming request.
 * @param {Buffer|undefined} rawBody - exact wire body, when already read.
 * @param {DeviceStore} [store] - device registry.
 * @returns {{ ok: true, device: object, body: object|undefined, keys: object, request: { ts: number, nonce: string } }
 *          | { ok: false, status: number, code: string, message: string }} result.
 */
export function authenticate(req, rawBody, store = new DeviceStore()) {
  const credential = headerOf(req, 'x-dsh-device-credential').trim()
  if (credential === '') {
    return { ok: false, status: 401, code: 'unpaired', message: '没有设备凭据，请先配对' }
  }
  const device = store.findByCredential(credential)
  if (!device) {
    return { ok: false, status: 401, code: 'unpaired', message: '设备已被撤销或凭据无效，请重新配对' }
  }

  if (typeof device.credentialExpiresAt === 'number' && Date.now() > device.credentialExpiresAt) {
    return { ok: false, status: 401, code: 'credential-expired', message: '设备凭据已过期，请重新配对' }
  }

  const opened = openRequest(req, {
    keyFor: (keyId) => (keyId === device.keyId ? { deviceKey: device.deviceKey } : null),
  }, rawBody)
  if (!opened.ok) {
    return { ok: false, ...toContractFailure({ status: opened.status, code: opened.code }) }
  }

  store.touch(device.deviceId)
  return {
    ok: true,
    device,
    body: opened.body,
    keys: opened.keys,
    request: opened.req,
  }
}

/**
 * Seal and send one authorized response.
 * @param {import('node:http').IncomingMessage} req - request that opened the exchange.
 * @param {import('node:http').ServerResponse} res - response to own.
 * @param {{ keys: object, request: { ts: number, nonce: string } }} auth - authentication result.
 * @param {object} payload - logical response body.
 * @param {(res: import('node:http').ServerResponse, status: number, body: unknown) => void} send - JSON sender.
 * @returns {void}
 */
export function reply(req, res, auth, payload, send) {
  send(res, 200, request.sealResponse(req, res, auth.keys, auth.request, payload))
}
