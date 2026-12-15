/**
 * DeepSeek Harness 移动网关桌面设置面板。
 *
 * 注册在设置（`settings.section`）里的“移动网关”一项：
 * - 显示网关状态、版本、可用配对地址与各通道开关；
 * - 生成一次性配对二维码（120 秒），可复制 `dshpair://` 配对串；
 * - 列出已配对设备，支持改名、调整作用域与撤销。
 *
 * 本文件不经过构建，不能写 JSX；统一用 React.createElement 的别名 `h`。
 * 请求使用文档相对地址（宿主会注入 `<base href="./">`），与页面同源，
 * 才符合宿主对本地控制面的同源/本地检查。
 */
window.__ModuleLoader__.load({
  id: 'dsh-mobile-gateway',
  factory(require) {
    const {
      createElement: h,
      useCallback,
      useEffect,
      useRef,
      useState,
    } = require('react')

    const STYLE_ID = 'dsh-mobile-gateway/panel.css'
    const PANEL = 'api/mobile-gateway/panel'
    const SCOPE_LABELS = {
      viewer: '查看（viewer）',
      operator: '操作（operator）',
      admin: '管理员（admin）',
    }

    const CSS = `
.dshmg_root{display:flex;flex-direction:column;gap:14px;width:100%;max-width:820px;color:var(--dsw-alias-label-primary,#111)}
.dshmg_head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;flex-wrap:wrap}
.dshmg_title{margin:0;font-size:18px;font-weight:600;line-height:26px}
.dshmg_subtitle{margin:2px 0 0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,#777)}
.dshmg_card{box-sizing:border-box;border:.5px solid var(--dsw-alias-settings-card-stroke,#d9d9d9);border-radius:var(--dsw-radius-xl,14px);background:var(--dsw-alias-settings-card-fill,#fff);display:flex;flex-direction:column;gap:10px;padding:14px 16px}
.dshmg_cardHead{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.dshmg_cardTitle{margin:0;font-size:14px;font-weight:600;line-height:20px}
.dshmg_cardMeta{font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,#777)}
.dshmg_facts{margin:0;display:flex;flex-direction:column;gap:6px}
.dshmg_fact{display:flex;gap:10px;align-items:baseline;font-size:12px;line-height:18px;min-width:0}
.dshmg_factKey{flex:none;min-width:82px;color:var(--dsw-alias-label-tertiary,#777)}
.dshmg_factValue{margin:0;min-width:0;word-break:break-all}
.dshmg_mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px}
.dshmg_chips{display:flex;flex-wrap:wrap;gap:6px}
.dshmg_chip{display:inline-flex;align-items:center;gap:4px;border:.5px solid var(--dsw-alias-border-l3,#d0d0d0);border-radius:999px;padding:2px 8px;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary,#555)}
.dshmg_chip[data-on="true"]{border-color:transparent;background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#2563eb) 12%,transparent);color:var(--dsw-alias-state-business-primary,#2563eb)}
.dshmg_actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.dshmg_btn{border:.5px solid var(--dsw-alias-border-l3,#d0d0d0);border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-primary,#111);cursor:pointer;font:inherit;font-size:13px;line-height:18px;padding:5px 12px;display:inline-flex;align-items:center;gap:6px}
.dshmg_btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05))}
.dshmg_btn:disabled{cursor:default;opacity:.45}
.dshmg_btn:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#2563eb));outline-offset:2px}
.dshmg_btnPrimary{background:var(--dsw-alias-state-business-primary,#2563eb);border-color:transparent;color:var(--dsw-alias-bg-layer-1,#fff)}
.dshmg_btnDanger{color:var(--dsw-alias-state-error-primary,#dc2626);border-color:color-mix(in srgb,var(--dsw-alias-state-error-primary,#dc2626) 35%,transparent)}
.dshmg_note{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,#777)}
.dshmg_error{margin:0;border-radius:var(--dsw-radius-md,10px);background:color-mix(in srgb,var(--dsw-alias-state-error-primary,#dc2626) 10%,transparent);color:var(--dsw-alias-state-error-primary,#dc2626);font-size:12px;line-height:18px;padding:8px 10px}
.dshmg_ok{margin:0;border-radius:var(--dsw-radius-md,10px);background:color-mix(in srgb,var(--dsw-alias-state-business-primary,#2563eb) 10%,transparent);color:var(--dsw-alias-state-business-primary,#2563eb);font-size:12px;line-height:18px;padding:8px 10px}
.dshmg_pairing{display:flex;gap:16px;align-items:flex-start;flex-wrap:wrap}
.dshmg_qrBox{flex:none;width:228px;height:228px;box-sizing:border-box;padding:4px;border-radius:var(--dsw-radius-lg,12px);border:.5px solid var(--dsw-alias-settings-card-stroke,#d9d9d9);background:#fff;display:flex;align-items:center;justify-content:center;position:relative}
.dshmg_qrBox img{display:block;width:100%;height:100%;image-rendering:pixelated}
.dshmg_qrBox[data-expired="true"] img{opacity:.25}
.dshmg_qrExpired{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:600;color:#111;background:rgba(255,255,255,.65)}
.dshmg_pairInfo{flex:1;min-width:220px;display:flex;flex-direction:column;gap:8px;min-width:0}
.dshmg_uriField{display:flex;gap:6px;align-items:flex-start}
.dshmg_uri{flex:1;min-width:0;box-sizing:border-box;width:100%;min-height:64px;resize:vertical;border:.5px solid var(--dsw-alias-border-l3,#d0d0d0);border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-primary,#111);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:16px;padding:6px 8px}
.dshmg_urlList{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:3px;font-size:12px;line-height:18px}
.dshmg_urlList li{display:flex;gap:6px;align-items:baseline;word-break:break-all}
.dshmg_urlName{flex:none;color:var(--dsw-alias-label-tertiary,#777)}
.dshmg_devices{display:flex;flex-direction:column;gap:0}
.dshmg_device{display:flex;flex-direction:column;gap:8px;padding:10px 0;border-top:.5px solid var(--dsw-alias-settings-card-stroke,#d9d9d9)}
.dshmg_device:first-child{border-top:none;padding-top:0}
.dshmg_deviceTop{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.dshmg_deviceName{font-size:13px;font-weight:600;line-height:20px;word-break:break-word}
.dshmg_deviceSub{font-size:11px;line-height:16px;color:var(--dsw-alias-label-tertiary,#777);word-break:break-all}
.dshmg_deviceControls{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.dshmg_input{border:.5px solid var(--dsw-alias-border-l3,#d0d0d0);border-radius:var(--dsw-radius-sm,8px);background:transparent;color:var(--dsw-alias-label-primary,#111);font:inherit;font-size:12px;line-height:18px;padding:4px 8px;min-width:0}
.dshmg_input:focus-visible{outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#2563eb));outline-offset:1px}
.dshmg_nameInput{flex:1;min-width:140px}
.dshmg_select{min-width:150px}
.dshmg_empty{margin:0;font-size:12px;line-height:18px;color:var(--dsw-alias-label-tertiary,#777)}
`

    if (typeof document !== 'undefined' && document.querySelector(`style[data-plugin-css="${STYLE_ID}"]`) === null) {
      const tag = document.createElement('style')
      tag.dataset.pluginCss = STYLE_ID
      tag.textContent = CSS
      document.head.appendChild(tag)
    }

    function errorText(body, status) {
      const raw = body && typeof body === 'object' ? body.error : body
      if (typeof raw === 'string' && raw) return raw
      if (raw && typeof raw === 'object') {
        const message = typeof raw.message === 'string' ? raw.message : ''
        const code = typeof raw.code === 'string' ? raw.code : ''
        if (message && code) return `${code}: ${message}`
        if (message) return message
        if (code) return code
      }
      return `HTTP ${status}`
    }

    async function call(path, init) {
      const response = await fetch(`${PANEL}${path}`, {
        credentials: 'same-origin',
        cache: 'no-store',
        ...(init || {}),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) {
        const error = new Error(errorText(body, response.status))
        error.status = response.status
        throw error
      }
      return body
    }

    async function copyText(text) {
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          await navigator.clipboard.writeText(text)
          return true
        }
      } catch {
        // Fall through to the selection-based path for insecure/denied contexts.
      }
      try {
        const area = document.createElement('textarea')
        area.value = text
        area.setAttribute('readonly', '')
        area.style.position = 'fixed'
        area.style.opacity = '0'
        document.body.appendChild(area)
        area.select()
        const ok = document.execCommand('copy')
        area.remove()
        return ok
      } catch {
        return false
      }
    }

    function formatTime(value) {
      if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return '—'
      try {
        return new Date(value).toLocaleString('zh-CN', {
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        })
      } catch {
        return new Date(value).toISOString()
      }
    }

    function statusChip(label, on, extra) {
      return h('span', {
        className: 'dshmg_chip',
        'data-on': on ? 'true' : 'false',
        key: label,
      }, extra ? `${label}${extra}` : label)
    }

    function DeviceRow({ device, scopes, busy, onSave, onRevoke }) {
      const [name, setName] = useState(device.name)
      const [scope, setScope] = useState(device.scope)

      useEffect(() => {
        setName(device.name)
        setScope(device.scope)
      }, [device.deviceId, device.name, device.scope])

      const trimmed = name.trim()
      const nameValid = trimmed.length > 0 && trimmed.length <= 64
      const dirty = trimmed !== device.name || scope !== device.scope
      const detail = [device.platform, device.model].filter((part) => typeof part === 'string' && part !== '').join(' · ')

      return h('div', { className: 'dshmg_device' },
        h('div', { className: 'dshmg_deviceTop' },
          h('div', { style: { minWidth: 0 } },
            h('div', { className: 'dshmg_deviceName' }, device.name),
            h('div', { className: 'dshmg_deviceSub' },
              detail === '' ? '未知设备' : detail,
              ' · ',
              h('span', { className: 'dshmg_mono' }, device.deviceId)
            )
          ),
          h('div', { className: 'dshmg_deviceSub' },
            `配对 ${formatTime(device.pairedAt)} · 最近活跃 ${formatTime(device.lastSeenAt)}`
          )
        ),
        h('div', { className: 'dshmg_deviceControls' },
          h('input', {
            className: 'dshmg_input dshmg_nameInput',
            type: 'text',
            value: name,
            maxLength: 64,
            disabled: busy,
            placeholder: '设备名',
            'aria-label': `设备 ${device.name} 的名称`,
            onChange: (event) => setName(event.target.value),
          }),
          h('select', {
            className: 'dshmg_input dshmg_select',
            value: scope,
            disabled: busy,
            'aria-label': `设备 ${device.name} 的作用域`,
            onChange: (event) => setScope(event.target.value),
          }, (scopes.length > 0 ? scopes : ['viewer', 'operator', 'admin']).map((item) =>
            h('option', { key: item, value: item }, SCOPE_LABELS[item] || item)
          )),
          h('button', {
            type: 'button',
            className: 'dshmg_btn dshmg_btnPrimary',
            disabled: busy || !dirty || !nameValid,
            title: nameValid ? undefined : '设备名必须是 1–64 个字符',
            onClick: () => onSave(device.deviceId, { ...(trimmed === device.name ? {} : { name: trimmed }), ...(scope === device.scope ? {} : { scope }) }),
          }, '保存'),
          h('button', {
            type: 'button',
            className: 'dshmg_btn dshmg_btnDanger',
            disabled: busy,
            onClick: () => onRevoke(device),
          }, '撤销')
        )
      )
    }

    function MobileGatewaySection() {
      const [status, setStatus] = useState(null)
      const [devices, setDevices] = useState([])
      const [scopes, setScopes] = useState(['viewer', 'operator', 'admin'])
      const [loading, setLoading] = useState(true)
      const [error, setError] = useState('')
      const [notice, setNotice] = useState('')
      const [pairing, setPairing] = useState(null)
      const [pairingBusy, setPairingBusy] = useState(false)
      const [pairingError, setPairingError] = useState('')
      const [copied, setCopied] = useState(false)
      const [busyDevice, setBusyDevice] = useState('')
      const [tick, setTick] = useState(() => Date.now())
      const copyingTimer = useRef(null)

      const load = useCallback(async () => {
        setLoading(true)
        setError('')
        try {
          const [nextStatus, nextDevices] = await Promise.all([
            call('/status'),
            call('/devices'),
          ])
          setStatus(nextStatus)
          setDevices(Array.isArray(nextDevices.devices) ? nextDevices.devices : [])
          if (Array.isArray(nextDevices.scopes) && nextDevices.scopes.length > 0) {
            setScopes(nextDevices.scopes)
          }
        } catch (failed) {
          setError(failed instanceof Error ? failed.message : String(failed))
        } finally {
          setLoading(false)
        }
      }, [])

      useEffect(() => {
        load()
      }, [load])

      useEffect(() => {
        return () => {
          if (copyingTimer.current !== null) clearTimeout(copyingTimer.current)
        }
      }, [])

      useEffect(() => {
        if (!pairing) return undefined
        setTick(Date.now())
        const timer = setInterval(() => setTick(Date.now()), 1000)
        return () => clearInterval(timer)
      }, [pairing])

      const remainingMs = pairing ? Math.max(0, pairing.expiresAt - tick) : 0
      const expired = pairing !== null && remainingMs <= 0
      const remainingSeconds = Math.ceil(remainingMs / 1000)

      const generatePairing = async () => {
        setPairingBusy(true)
        setPairingError('')
        setCopied(false)
        setNotice('')
        try {
          const issued = await call('/pairing', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{}',
          })
          setPairing(issued)
          setTick(Date.now())
        } catch (failed) {
          setPairingError(failed instanceof Error ? failed.message : String(failed))
        } finally {
          setPairingBusy(false)
        }
      }

      const copyUri = async () => {
        if (!pairing || expired) return
        const ok = await copyText(pairing.uri)
        if (!ok) {
          setPairingError('复制失败，请手动选择配对串复制')
          return
        }
        setCopied(true)
        if (copyingTimer.current !== null) clearTimeout(copyingTimer.current)
        copyingTimer.current = setTimeout(() => setCopied(false), 2000)
      }

      const saveDevice = async (deviceId, patch) => {
        setBusyDevice(deviceId)
        setError('')
        setNotice('')
        try {
          const result = await call(`/devices/${encodeURIComponent(deviceId)}`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(patch),
          })
          setDevices((rows) => rows.map((row) => (row.deviceId === deviceId ? result.device : row)))
          setNotice(`已更新设备“${result.device.name}”`)
        } catch (failed) {
          setError(failed instanceof Error ? failed.message : String(failed))
        } finally {
          setBusyDevice('')
        }
      }

      const revokeDevice = async (device) => {
        const confirmed = typeof window.confirm === 'function'
          ? window.confirm(`撤销“${device.name}”后，该设备会立即断开并需要重新配对。确定继续？`)
          : true
        if (!confirmed) return
        setBusyDevice(device.deviceId)
        setError('')
        setNotice('')
        try {
          await call(`/devices/${encodeURIComponent(device.deviceId)}`, { method: 'DELETE' })
          setDevices((rows) => rows.filter((row) => row.deviceId !== device.deviceId))
          setNotice(`已撤销设备“${device.name}”`)
        } catch (failed) {
          setError(failed instanceof Error ? failed.message : String(failed))
        } finally {
          setBusyDevice('')
        }
      }

      const hostLabel = status
        ? [status.host && status.host.name, status.host && status.host.instanceId].filter(Boolean).join(' · ')
        : '—'

      return h('div', { className: 'dshmg_root' },
        h('div', { className: 'dshmg_head' },
          h('div', null,
            h('h2', { className: 'dshmg_title' }, 'DeepSeek Harness 移动网关'),
            h('p', { className: 'dshmg_subtitle' }, '配对新手机、管理已配对设备与查看宿主线路。')
          ),
          h('button', {
            type: 'button',
            className: 'dshmg_btn',
            disabled: loading,
            onClick: load,
          }, loading ? '刷新中…' : '刷新')
        ),

        error ? h('p', { className: 'dshmg_error', role: 'alert' }, error) : null,
        notice ? h('p', { className: 'dshmg_ok', role: 'status' }, notice) : null,

        h('section', { className: 'dshmg_card', 'aria-label': '网关状态' },
          h('div', { className: 'dshmg_cardHead' },
            h('h3', { className: 'dshmg_cardTitle' }, '网关状态'),
            status && status.service ? h('span', { className: 'dshmg_cardMeta' },
              `协议 ${status.service.basePath} · 网关 ${status.service.version}`
            ) : null
          ),
          status
            ? h('div', null,
              h('dl', { className: 'dshmg_facts' },
                h('div', { className: 'dshmg_fact' },
                  h('dt', { className: 'dshmg_factKey' }, '宿主'),
                  h('dd', { className: 'dshmg_factValue' }, hostLabel)
                ),
                h('div', { className: 'dshmg_fact' },
                  h('dt', { className: 'dshmg_factKey' }, '配对地址'),
                  h('dd', { className: 'dshmg_factValue' },
                    Array.isArray(status.pairingUrls) && status.pairingUrls.length > 0
                      ? h('ul', { className: 'dshmg_urlList' }, status.pairingUrls.map((url, index) =>
                        h('li', { key: `${url}-${index}` },
                          h('span', { className: 'dshmg_urlName' }, '可用'),
                          h('span', { className: 'dshmg_mono' }, url)
                        )
                      ))
                      : '暂未发现可用地址（手机扫码后需手动填写宿主地址）'
                  )
                )
              ),
              h('div', { className: 'dshmg_chips', style: { marginTop: 10 } },
                statusChip('LAN 入口', Boolean(status.ingress && status.ingress.enabled), status.ingress && status.ingress.enabled ? ` :${status.ingress.port}` : ''),
                statusChip('Cloudflare', Boolean(status.cloudflare && status.cloudflare.enabled), status.cloudflare && status.cloudflare.enabled
                  ? (status.cloudflare.hostname ? ` · ${status.cloudflare.hostname}` : ` · ${status.cloudflare.mode}`)
                  : ''),
                statusChip('WebRTC P2P', Boolean(status.rtc && status.rtc.enabled)),
                statusChip('mDNS 发现', Boolean(status.discovery && status.discovery.enabled))
              ),
              Array.isArray(status.lines) && status.lines.length > 0
                ? h('div', { style: { marginTop: 10 } },
                  h('div', { className: 'dshmg_cardMeta', style: { marginBottom: 4 } }, '宿主线路'),
                  h('ul', { className: 'dshmg_urlList' }, status.lines.map((line, index) =>
                    h('li', { key: `${line.url}-${index}` },
                      h('span', { className: 'dshmg_urlName' }, line.name || line.source || '线路'),
                      h('span', { className: 'dshmg_mono' }, line.url)
                    )
                  ))
                )
                : null
            )
            : h('p', { className: 'dshmg_note' }, loading ? '正在读取网关状态…' : '尚未读取到网关状态。')
        ),

        h('section', { className: 'dshmg_card', 'aria-label': '配对新设备' },
          h('div', { className: 'dshmg_cardHead' },
            h('h3', { className: 'dshmg_cardTitle' }, '配对新设备'),
            h('span', { className: 'dshmg_cardMeta' }, '一次性二维码 · 120 秒有效')
          ),
          h('p', { className: 'dshmg_note' }, '用 DeepSeek Harness Android 扫码，或复制下方的 dshpair:// 配对串粘贴到 App。票据一次性使用，重新生成后旧码立即失效。'),
          pairingError ? h('p', { className: 'dshmg_error', role: 'alert' }, pairingError) : null,
          h('div', { className: 'dshmg_actions' },
            h('button', {
              type: 'button',
              className: 'dshmg_btn dshmg_btnPrimary',
              disabled: pairingBusy,
              onClick: generatePairing,
            }, pairingBusy ? '生成中…' : (pairing ? '重新生成配对二维码' : '生成配对二维码'))
          ),
          pairing
            ? h('div', { className: 'dshmg_pairing' },
              h('div', {
                className: 'dshmg_qrBox',
                'data-expired': expired ? 'true' : 'false',
                'aria-live': 'polite',
              },
                h('img', {
                  src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(pairing.qrSvg)}`,
                  alt: '配对二维码',
                  width: 220,
                  height: 220,
                }),
                expired ? h('div', { className: 'dshmg_qrExpired' }, '二维码已过期') : null
              ),
              h('div', { className: 'dshmg_pairInfo' },
                h('p', { className: 'dshmg_note', role: 'status' },
                  expired
                    ? '二维码已过期，请重新生成。'
                    : `剩余 ${remainingSeconds} 秒 · 宿主 ${pairing.name ? `${pairing.name} · ` : ''}${pairing.instanceId}`
                ),
                h('div', { className: 'dshmg_uriField' },
                  h('textarea', {
                    className: 'dshmg_uri',
                    readOnly: true,
                    rows: 3,
                    value: pairing.uri,
                    'aria-label': '配对串',
                    onFocus: (event) => event.target.select(),
                  }),
                  h('button', {
                    type: 'button',
                    className: 'dshmg_btn',
                    disabled: expired,
                    onClick: copyUri,
                  }, copied ? '已复制' : '复制')
                ),
                Array.isArray(pairing.urls) && pairing.urls.length > 0
                  ? h('ul', { className: 'dshmg_urlList' }, pairing.urls.map((url, index) =>
                    h('li', { key: `${url}-${index}` },
                      h('span', { className: 'dshmg_urlName' }, '地址'),
                      h('span', { className: 'dshmg_mono' }, url)
                    )
                  ))
                  : h('p', { className: 'dshmg_note' }, '配对串未包含宿主地址；手机扫码后需手动填写。')
              )
            )
            : null
        ),

        h('section', { className: 'dshmg_card', 'aria-label': '已配对设备' },
          h('div', { className: 'dshmg_cardHead' },
            h('h3', { className: 'dshmg_cardTitle' }, '已配对设备'),
            h('span', { className: 'dshmg_cardMeta' }, `${devices.length} 台`)
          ),
          h('p', { className: 'dshmg_note' }, '可在此改名、调整作用域或撤销。撤销立即生效：该设备下一次请求返回 401，活动 SSE 立即断开。viewer 只读，operator 可日常操作，admin 额外拥有终端、新建会话与插件开关等管理能力。'),
          devices.length === 0
            ? h('p', { className: 'dshmg_empty' }, loading ? '正在读取设备…' : '还没有设备配对。生成上方二维码，用手机扫码即可。')
            : h('div', { className: 'dshmg_devices' }, devices.map((device) =>
              h(DeviceRow, {
                key: device.deviceId,
                device,
                scopes,
                busy: busyDevice === device.deviceId,
                onSave: saveDevice,
                onRevoke: revokeDevice,
              })
            ))
        ),

        h('p', { className: 'dshmg_note' }, '此面板只接受本机与受信任本地网络的同源请求；经由手机入口、隧道或反向代理的访问会被拒绝（403）。')
      )
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'mobile-gateway',
          order: 25,
          label: '移动网关',
          inject: () => ({}),
        }, MobileGatewaySection))
      },
    }
  },
})
