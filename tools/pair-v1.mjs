#!/usr/bin/env node
/**
 * Issue a v1 pairing ticket / QR code from the command line.
 *
 * Usage:
 *   node tools/pair-v1.mjs new --instance dev4001 --url http://127.0.0.1:51887
 *   node tools/pair-v1.mjs new --config ~/.dsh/mobile-v1.json --svg pair.svg
 *   node tools/pair-v1.mjs new --json
 *
 * Reads `mobile-v1.json` (or --config / DSH_MOBILE_V1_CONFIG) for the instance
 * identity and display name, then writes the one-shot ticket through the same
 * store the running plugin reads (`<DSH_HOME>/storages/dsh-mobile-v1/`).
 */
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import QRCode from 'qrcode'

import { configPath, loadConfig, normalizeConfig } from '../lib/mobile-v1/config.js'
import { issuePairing } from '../lib/mobile-v1/pairing.js'

function usage() {
  process.stdout.write(`用法：node tools/pair-v1.mjs new [选项]

选项：
  --instance <id>    覆盖实例号（默认取 mobile-v1.json）
  --url <url>        可达地址，可重复（如 http://127.0.0.1:51887）
  --name <name>      展示名（默认取配置/主机名）
  --config <path>    指定 mobile-v1.json
  --svg <path>       同时导出 SVG 二维码
  --json             只输出 JSON（uri/ticket/expiresAt）
  --check            只检查配置与载荷，不创建票据
  --help             显示本帮助

票据 120 秒内一次性有效；不要把二维码或 uri 发给不可信的人。
`)
}

function parseArgs(argv) {
  const args = { command: 'new', urls: [], json: false, check: false, svg: '', config: '', instance: '', name: '' }
  for (let i = 0; i < argv.length; i += 1) {
    const item = argv[i]
    if (item === '--help' || item === '-h') return { ...args, help: true }
    if (item === '--json') { args.json = true; continue }
    if (item === '--check') { args.check = true; continue }
    if (item === '--svg' || item === '--config' || item === '--instance' || item === '--url' || item === '--name') {
      const value = argv[i + 1]
      if (value === undefined || value.startsWith('--')) throw new Error(`${item} 需要一个值`)
      i += 1
      if (item === '--svg') args.svg = value
      else if (item === '--config') args.config = value
      else if (item === '--instance') args.instance = value
      else if (item === '--name') args.name = value
      else args.urls.push(value)
      continue
    }
    if (item === 'new') { args.command = 'new'; continue }
    if (!item.startsWith('-') && args.command === 'new' && item !== 'new') throw new Error(`未知命令：${item}`)
    throw new Error(`未知选项：${item}`)
  }
  return args
}

async function main(argv) {
  const args = parseArgs(argv)
  if (args.help) {
    usage()
    return
  }
  if (args.command !== 'new') throw new Error(`未知命令：${args.command}`)
  const path = args.config ? resolve(args.config) : configPath(process.env)
  const overrideId = args.instance.trim()
  const base = loadConfig(overrideId === '' ? {} : { instanceId: overrideId }, {
    path,
    requireIdentity: true,
    persistIdentity: false,
  })
  const instanceId = overrideId || base.instanceId
  if (instanceId === '') {
    throw new Error('缺少 instanceId：请在 mobile-v1.json 里填写，或传 --instance')
  }
  const urls = args.urls.map((value) => value.trim()).filter((value) => value !== '')
  for (const url of urls) {
    let parsed
    try { parsed = new URL(url) } catch { throw new Error(`--url 不是合法地址：${url}`) }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error(`--url 只支持 http(s)：${url}`)
    if (parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error(`--url 不能带凭据/查询串：${url}`)
  }
  const name = args.name.trim() || base.instanceName || undefined
  const config = normalizeConfig({ ...base, instanceId, ...(name === undefined ? {} : { instanceName: name }) })
  if (args.check) {
    process.stdout.write(`${JSON.stringify({ ok: true, path, instanceId: config.instanceId, name: config.instanceName, urls, enabled: config.enabled, ingress: config.ingress }, null, 2)}\n`)
    return
  }
  const pairing = issuePairing({ instanceId: config.instanceId, urls, ...(name === undefined ? {} : { name }) })
  if (args.json) {
    process.stdout.write(`${JSON.stringify({ instanceId: config.instanceId, ...pairing }, null, 2)}\n`)
    return
  }
  process.stdout.write(`实例：${config.instanceId}${name ? `（${name}）` : ''}\n`)
  if (urls.length > 0) process.stdout.write(`线路：${urls.join('  ')}\n`)
  process.stdout.write(`配对 URI：${pairing.uri}\n`)
  process.stdout.write(`有效期至：${new Date(pairing.expiresAt).toLocaleString()}（一次性，120 秒）\n\n`)
  if (args.svg) {
    const target = resolve(args.svg)
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, await QRCode.toString(pairing.uri, { type: 'svg', errorCorrectionLevel: 'M', margin: 4, width: 1024 }))
    process.stdout.write(`二维码已写入：${target}\n`)
  }
  process.stdout.write(`${await QRCode.toString(pairing.uri, { type: 'terminal', small: true, errorCorrectionLevel: 'M' })}\n`)
  process.stdout.write('用 App 扫描这张码完成 v1 配对；票据只可使用一次。\n')
}

main(process.argv.slice(2)).catch((error) => {
  process.stderr.write(`pair-v1: ${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
})
