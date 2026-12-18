/**
 * QR pairing: build the ticket URI and redeem one sealed claim.
 *
 * The ticket is the only secret channel; the claim and its response are sealed
 * with a key derived from it (PROTOCOL.md §3.1). A ticket is single-use and
 * bound to the instance that issued it.
 * @module dsh-mobile-gateway/pairing
 */
import { randomBytes } from 'node:crypto'

import { buildPairingUri, qrSafeUrls } from './pairing-contract.js'
import { DEVICE_KEY_RE, KEY_ID_RE, openSealedPairRequest, sealPairResponse } from './vendor/e2ee-pair.cjs'
import { CREDENTIAL_TTL_MS, DeviceStore, consumeTicket, createTicket, readTicket } from './store.js'

/**
 * Build the `dshpair://` URI a QR code carries.
 * @param {{ instanceId: string, ticket: string, urls?: string[], name?: string }} input - ticket and reachable base URLs.
 * @returns {string} pairing URI.
 */
export function buildPairUri({ instanceId, ticket, urls = [], name }) {
  return buildPairingUri({
    instanceId,
    ticket,
    urls: qrSafeUrls(urls),
    ...(name === undefined ? {} : { name }),
  })
}

/**
 * Create a ticket and return everything the host needs to show a QR code.
 * @param {{ instanceId: string, urls?: string[], name?: string, ttlMs?: number }} input - issuance options.
 * @returns {{ ticket: string, uri: string, expiresAt: number }} newly issued ticket.
 */
export function issuePairing({ instanceId, urls = [], name, ttlMs }) {
  // Panel and CLI share one source ticket: repeated issuance for the same
  // instance returns the active ticket instead of minting a second code.
  if (ttlMs === undefined) {
    const current = readTicket()
    if (current && current.instanceId === instanceId) {
      return {
        ticket: current.ticket,
        uri: buildPairUri({ instanceId, ticket: current.ticket, urls, name }),
        expiresAt: current.expiresAt,
      }
    }
  }
  const created = createTicket({ instanceId, ...(ttlMs === undefined ? {} : { ttlMs }) })
  return {
    ticket: created.ticket,
    uri: buildPairUri({ instanceId, ticket: created.ticket, urls, name }),
    expiresAt: created.expiresAt,
  }
}

/**
 * Redeem a sealed pairing claim.
 *
 * Failure codes are deliberately coarse: the caller must not learn whether the
 * ticket existed, expired, or simply did not decrypt.
 * @param {{ instanceId: string, sealed: string, claimedInstanceId?: string }} input - claim.
 * @returns {{ ok: true, body: object, device: object } | { ok: false, status: number, code: string, message: string }} result.
 */
export function claimPairing({ instanceId, sealed, claimedInstanceId }) {
  const ticket = readTicket()
  if (!ticket || ticket.instanceId !== instanceId) {
    return { ok: false, status: 400, code: 'pairing-retired', message: '配对二维码已过期，请在宿主重新生成' }
  }
  if (typeof sealed !== 'string' || sealed === '') {
    return { ok: false, status: 400, code: 'pairing-failed', message: '配对请求缺少 sealed' }
  }

  const opened = openSealedPairRequest({ ticket: ticket.ticket, instanceId, sealed, claimedInstanceId })
  if (!opened.ok) {
    return { ok: false, status: 401, code: 'pairing-failed', message: '配对失败，请重新扫码' }
  }
  if (!DEVICE_KEY_RE.test(opened.deviceKey) || !KEY_ID_RE.test(opened.keyId)) {
    return { ok: false, status: 401, code: 'pairing-failed', message: '配对失败，请重新扫码' }
  }

  const meta = opened.device
  const name = typeof meta.name === 'string' && meta.name.trim() !== '' ? meta.name.trim().slice(0, 64) : 'Android 设备'
  const credential = randomBytes(32).toString('base64url')
  let record
  try {
    record = new DeviceStore().create({
      name,
      ...(typeof meta.platform === 'string' ? { platform: meta.platform } : {}),
      ...(typeof meta.model === 'string' ? { model: meta.model } : {}),
      keyId: opened.keyId,
      deviceKey: opened.deviceKey,
      credential,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (message.includes('already paired')) {
      return { ok: false, status: 409, code: 'already-paired', message: '这台设备已经配对了，请先在宿主撤销旧设备' }
    }
    if (message.includes('device limit')) {
      return { ok: false, status: 409, code: 'device-limit', message: '已达到单实例 16 台设备上限，请先在宿主撤销一台设备' }
    }
    throw error
  }

  consumeTicket()
  const now = Date.now()
  const body = sealPairResponse(opened.pairKey, instanceId, {
    ok: true,
    proto: 1,
    instanceId,
    token: credential,
    cookie: `dsh_lan=${credential}`,
    deviceId: record.deviceId,
    deviceCredential: credential,
    credentialExpiresAt: now + CREDENTIAL_TTL_MS,
    serverTime: now,
  })
  return { ok: true, body, device: record }
}

/** Revoke the current pairing ticket (device revocation invalidates unused QR codes). */
export function revokePairing() {
  consumeTicket()
}
