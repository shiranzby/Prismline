import { Activity, Play, Plus, RefreshCw, Square, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { api } from '../services/api'
import {
  getEffectiveEasytierCidrs,
  getEffectiveEasytierDomains,
  getEffectiveTailscaleCidrs,
  getEffectiveTailscaleDomains
} from '../utils/overlayMesh'
import type { OverlayMeshConfig, OverlayMeshSnapshot } from '../types/sparklex'

interface TailscalePanelProps {
  snap: OverlayMeshSnapshot | null
  draft: OverlayMeshConfig
  saving: boolean
  setErrorMsg: (v: string | null) => void
  onUpdateDraft: (fn: (prev: OverlayMeshConfig) => OverlayMeshConfig, refreshPreview?: boolean) => void
  onApplySnapshot: (next: OverlayMeshSnapshot, syncDraft?: boolean) => void
  onNotify: (kind: 'ok' | 'err' | 'info', msg: string) => void
  pingPortText: string
  setPingPortText: (v: string) => void
  pingResults: Record<string, { ok: boolean; text: string }>
  pingingId: string | null
  onPingPeer: (peerId: string, ip: string) => Promise<void>
}

export function TailscalePanel({
  snap,
  draft,
  saving,
  setErrorMsg,
  onUpdateDraft,
  onApplySnapshot,
  onNotify,
  pingPortText,
  setPingPortText,
  pingResults,
  pingingId,
  onPingPeer
}: TailscalePanelProps) {
  const [newCidr, setNewCidr] = useState('')
  const [newDomain, setNewDomain] = useState('')
  const [actionBusy, setActionBusy] = useState(false)

  const self = snap?.tailscaleSelf ?? null
  const peers =
    snap?.tailscalePeers ?? (snap?.peers ?? []).filter((p) => p.provider.toLowerCase() === 'tailscale')
  const tsCidrs = getEffectiveTailscaleCidrs(draft)
  const tsDomains = getEffectiveTailscaleDomains(draft)

  const handleTailscaleAction = async (action: 'up' | 'down') => {
    if (actionBusy || saving) return
    setActionBusy(true)
    setErrorMsg(null)
    try {
      const next = await api.tailscaleAction(action)
      onApplySnapshot(next, false)
      onNotify('ok', action === 'up' ? '已执行 tailscale up' : '已执行 tailscale down')
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setErrorMsg(msg)
      onNotify('err', msg)
    } finally {
      setActionBusy(false)
    }
  }

  const handleAddCidr = () => {
    const val = newCidr.trim()
    if (!val) return
    if (!val.includes('/') || /[,\r\n\0\s]/.test(val)) {
      setErrorMsg('CIDR 必须包含 /prefix 且不能包含空格或逗号（例如 100.64.0.0/10）')
      return
    }
    if (tsCidrs.some((c) => c.toLowerCase() === val.toLowerCase())) {
      setErrorMsg(`Tailscale 网段已存在：${val}`)
      return
    }
    onUpdateDraft((prev) => {
      const nextTs = [...getEffectiveTailscaleCidrs(prev), val]
      const et = getEffectiveEasytierCidrs(prev)
      return {
        ...prev,
        tailscaleCidrs: nextTs,
        easytierCidrs: et,
        virtualCidrs: Array.from(new Set([...nextTs, ...et]))
      }
    }, true)
    setNewCidr('')
  }

  const handleAddDomain = () => {
    const val = newDomain.trim().toLowerCase()
    if (!val) return
    if (!val.includes('.') || /[,\r\n\0\s]/.test(val)) {
      setErrorMsg('组网域名格式非法（示例：+.ts.net）')
      return
    }
    if (tsDomains.includes(val)) {
      setErrorMsg(`MagicDNS 域名已存在：${val}`)
      return
    }
    onUpdateDraft((prev) => {
      const nextTs = [...getEffectiveTailscaleDomains(prev), val]
      const et = getEffectiveEasytierDomains(prev)
      return {
        ...prev,
        tailscaleDomains: nextTs,
        easytierDomains: et,
        meshDomains: Array.from(new Set([...nextTs, ...et]))
      }
    }, true)
    setNewDomain('')
  }

  return (
    <div className="space-y-4" data-testid="tailscale-panel">
      {/* Self Status Card */}
      <section className="sx-card p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-[var(--ink)]">Tailscale 本机节点状态</h3>
              <span
                className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium ${
                  self?.online || snap?.externalTailscaleRunning
                    ? 'bg-[var(--green-bg)] text-[var(--green-ink)]'
                    : 'bg-[var(--surface-2)] text-[var(--muted)]'
                }`}
              >
                {self?.backendState || (snap?.externalTailscaleRunning ? 'Running' : '未运行')}
              </span>
            </div>
            <p className="text-[11px] text-[var(--muted)] mt-0.5">
              独立管控本机 Tailscale 节点连接、MagicDNS 共存与虚拟网段直连规则，不影响 EasyTier 配置。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="sx-btn text-xs"
              disabled={actionBusy || saving}
              onClick={() => {
                setErrorMsg(null)
                void api
                  .getOverlayMeshSnapshot()
                  .then((next) => onApplySnapshot(next, false))
                  .catch((e) => setErrorMsg(e instanceof Error ? e.message : String(e)))
              }}
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>刷新状态</span>
            </button>
            <button
              type="button"
              className="sx-btn sx-btn-primary text-xs"
              disabled={actionBusy || saving}
              onClick={() => void handleTailscaleAction('up')}
              data-testid="tailscale-up-btn"
            >
              <Play className="w-3.5 h-3.5" />
              <span>启动连接</span>
            </button>
            <button
              type="button"
              className="sx-btn text-xs"
              disabled={actionBusy || saving}
              onClick={() => void handleTailscaleAction('down')}
              data-testid="tailscale-down-btn"
            >
              <Square className="w-3.5 h-3.5" />
              <span>断开连接</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-[11px]">
          <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/40 p-2.5">
            <div className="text-[var(--muted)]">主机名</div>
            <div className="mt-0.5 font-medium text-[var(--ink)] truncate">{self?.hostname || '-'}</div>
          </div>
          <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/40 p-2.5">
            <div className="text-[var(--muted)]">Tailscale IP</div>
            <div className="mt-0.5 font-mono text-[var(--ink)] truncate">{self?.tailscaleIps.join(', ') || '-'}</div>
          </div>
          <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/40 p-2.5">
            <div className="text-[var(--muted)]">MagicDNS 后缀</div>
            <div className="mt-0.5 font-mono text-[var(--ink)] truncate">{self?.magicDnsSuffix || '-'}</div>
          </div>
          <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/40 p-2.5">
            <div className="text-[var(--muted)]">网卡 / 版本</div>
            <div className="mt-0.5 font-mono text-[var(--ink)] truncate">
              {snap?.detectedTailscaleNics.join(', ') || '无'} · {self?.version || '-'}
            </div>
          </div>
        </div>
      </section>

      {/* Independent CIDRs, MagicDNS & DNS Server */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="sx-card p-4 space-y-3">
          <h3 className="text-sm font-semibold text-[var(--ink)]">Tailscale 虚拟网段 (CIDR)</h3>
          <div className="flex gap-2">
            <label htmlFor="ts-new-cidr" className="sr-only">新增 Tailscale 虚拟网段</label>
            <input
              id="ts-new-cidr"
              type="text"
              value={newCidr}
              onChange={(e) => setNewCidr(e.target.value)}
              className="sx-input flex-1 text-xs font-mono"
              placeholder="100.64.0.0/10"
            />
            <button type="button" className="sx-btn text-xs" onClick={handleAddCidr}>
              <Plus className="w-3.5 h-3.5" />
              <span>添加</span>
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {tsCidrs.map((cidr) => (
              <span key={cidr} className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--surface-2)]/70 px-2 py-0.5 text-[11px] font-mono">
                <span>{cidr}</span>
                <button
                  type="button"
                  aria-label={`移除 Tailscale 网段 ${cidr}`}
                  onClick={() =>
                    onUpdateDraft((prev) => {
                      const nextTs = getEffectiveTailscaleCidrs(prev).filter((x) => x !== cidr)
                      const et = getEffectiveEasytierCidrs(prev)
                      return {
                        ...prev,
                        tailscaleCidrs: nextTs,
                        easytierCidrs: et,
                        virtualCidrs: Array.from(new Set([...nextTs, ...et]))
                      }
                    }, true)
                  }
                  className="border-0 bg-transparent p-0 text-[var(--muted)] hover:text-[var(--red-ink)] cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        </div>

        <div className="sx-card p-4 space-y-3">
          <h3 className="text-sm font-semibold text-[var(--ink)]">MagicDNS 域名与解析服务器</h3>
          <div className="flex gap-2">
            <label htmlFor="ts-new-domain" className="sr-only">新增 MagicDNS 域名</label>
            <input
              id="ts-new-domain"
              type="text"
              value={newDomain}
              onChange={(e) => setNewDomain(e.target.value)}
              className="sx-input flex-1 text-xs font-mono"
              placeholder="+.ts.net"
            />
            <button type="button" className="sx-btn text-xs" onClick={handleAddDomain}>
              <Plus className="w-3.5 h-3.5" />
              <span>添加</span>
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {tsDomains.map((dom) => (
              <span key={dom} className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--surface-2)]/70 px-2 py-0.5 text-[11px] font-mono">
                <span>{dom}</span>
                <button
                  type="button"
                  aria-label={`移除 MagicDNS 域名 ${dom}`}
                  onClick={() =>
                    onUpdateDraft((prev) => {
                      const nextTs = getEffectiveTailscaleDomains(prev).filter((x) => x !== dom)
                      const et = getEffectiveEasytierDomains(prev)
                      return {
                        ...prev,
                        tailscaleDomains: nextTs,
                        easytierDomains: et,
                        meshDomains: Array.from(new Set([...nextTs, ...et]))
                      }
                    }, true)
                  }
                  className="border-0 bg-transparent p-0 text-[var(--muted)] hover:text-[var(--red-ink)] cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
          <div>
            <label htmlFor="overlay-ts-dns" className="block text-[11px] font-medium text-[var(--ink-2)] mb-1">
              Tailscale MagicDNS 服务器 IP
            </label>
            <input
              id="overlay-ts-dns"
              type="text"
              value={draft.tailscaleDnsServer}
              onChange={(e) => onUpdateDraft((prev) => ({ ...prev, tailscaleDnsServer: e.target.value }))}
              className="sx-input w-full text-xs font-mono"
              placeholder="100.100.100.100"
            />
          </div>
        </div>
      </section>

      {/* Tailscale-only Peers Table */}
      <section className="sx-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[var(--ink)]">
            Tailscale 对等节点（{peers.length}）
          </h3>
          <div className="flex items-center gap-2">
            <label htmlFor="ts-ping-port" className="text-[11px] text-[var(--muted)] whitespace-nowrap">探测端口</label>
            <input
              id="ts-ping-port"
              type="number"
              min={1}
              max={65535}
              value={pingPortText}
              onChange={(e) => setPingPortText(e.target.value)}
              className="sx-input w-[84px] text-xs tabular-nums"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse min-w-[540px]">
            <thead>
              <tr className="border-b border-[var(--line)] text-left text-[11px] text-[var(--muted)]">
                <th className="py-2 pr-3 font-medium">主机名</th>
                <th className="py-2 px-3 font-medium">虚拟 IP</th>
                <th className="py-2 px-3 font-medium">链路方式</th>
                <th className="py-2 px-3 font-medium">状态</th>
                <th className="py-2 pl-3 font-medium text-right">TCP 测速</th>
              </tr>
            </thead>
            <tbody>
              {peers.map((peer) => {
                const pingState = pingResults[peer.id]
                return (
                  <tr key={peer.id} className="border-b border-[var(--line)]/60 last:border-b-0">
                    <td className="py-2 pr-3 font-medium text-[var(--ink)]">{peer.hostname}</td>
                    <td className="py-2 px-3 font-mono text-[var(--ink-2)]">{peer.virtualIp || '-'}</td>
                    <td className="py-2 px-3 text-[var(--muted)]">{peer.relayOrDirect}</td>
                    <td className="py-2 px-3">
                      <span
                        className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-medium ${
                          peer.online
                            ? 'bg-[var(--green-bg)] text-[var(--green-ink)]'
                            : 'bg-[var(--surface-2)] text-[var(--muted)]'
                        }`}
                      >
                        {peer.online ? '在线' : '离线'}
                      </span>
                    </td>
                    <td className="py-2 pl-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        {pingState && (
                          <span
                            data-testid={`overlay-ping-result-${peer.id}`}
                            className={`text-[11px] tabular-nums ${
                              pingState.ok ? 'text-[var(--green-ink)]' : 'text-[var(--red-ink)]'
                            }`}
                          >
                            {pingState.text}
                          </span>
                        )}
                        <button
                          type="button"
                          className="sx-btn text-[11px] py-1 px-2"
                          disabled={pingingId === peer.id || !peer.virtualIp}
                          onClick={() => void onPingPeer(peer.id, peer.virtualIp)}
                          data-testid={`overlay-ping-btn-${peer.id}`}
                        >
                          <Activity className="w-3 h-3" />
                          <span>{pingingId === peer.id ? '探测中' : '测速'}</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
              {peers.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-xs text-[var(--muted)]">
                    未检测到 Tailscale 对等节点
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  )
}
