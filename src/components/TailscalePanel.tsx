import { Activity, Copy, Download, Play, RefreshCw, Square } from 'lucide-react'
import { useState } from 'react'
import { useContextMenu } from './ContextMenu'
import { SegmentedTabs } from './SegmentedTabs'
import { ToggleSwitch } from './ToggleSwitch'
import { api } from '../services/api'
import { copyTextWithFallback } from '../utils/clipboard'
import type { OverlayMeshConfig, OverlayMeshSnapshot } from '../types/sparklex'

function overlayPingTextClass(state: { ok: boolean; text: string }): string {
  if (!state.ok) return 'text-[var(--red-ink)]'
  const match = state.text.match(/(\d+)/)
  const ms = match ? Number(match[1]) : 0
  if (ms <= 100) return 'text-[var(--green-ink)]'
  if (ms <= 250) return 'text-[var(--amber-ink)]'
  return 'text-[var(--red-ink)]'
}

interface TailscalePanelProps {
  snap: OverlayMeshSnapshot | null
  draft: OverlayMeshConfig
  saving: boolean
  setErrorMsg: (v: string | null) => void
  onUpdateDraft: (
    fn: (prev: OverlayMeshConfig) => OverlayMeshConfig,
    refreshPreview?: boolean,
    markDirty?: boolean
  ) => void
  onApplySnapshot: (next: OverlayMeshSnapshot, syncDraft?: boolean) => void
  onNotify: (kind: 'ok' | 'err' | 'info', msg: string) => void
  pingMode?: 'icmp' | 'tcp'
  setPingMode?: (m: 'icmp' | 'tcp') => void
  pingPortText: string
  setPingPortText: (v: string) => void
  pingResults: Record<string, { ok: boolean; text: string }>
  pingingId: string | null
  onPingPeer: (peerId: string, ip: string) => Promise<void>
  onInstallTailscaleNic: () => void
  tsInstallBusy: boolean
}

export function TailscalePanel({
  snap,
  draft,
  saving,
  setErrorMsg,
  onUpdateDraft,
  onApplySnapshot,
  onNotify,
  pingMode = 'icmp',
  setPingMode,
  pingPortText,
  setPingPortText,
  pingResults,
  pingingId,
  onPingPeer,
  onInstallTailscaleNic,
  tsInstallBusy
}: TailscalePanelProps) {
  const { openContextMenu } = useContextMenu()
  const [actionBusy, setActionBusy] = useState(false)
  const [autostartBusy, setAutostartBusy] = useState(false)

  const handleToggleAutostart = async (checked: boolean) => {
    if (autostartBusy || saving) return
    setAutostartBusy(true)
    setErrorMsg(null)
    try {
      const next = await api.setOverlayAutostart('tailscale', checked)
      onApplySnapshot(next, false)
      onUpdateDraft((prev) => ({ ...prev, tailscaleAutoStart: checked }), false, false)
      onNotify('ok', checked ? '已开启 Tailscale 随软件自动连接' : '已关闭 Tailscale 随软件自动连接')
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setErrorMsg(msg)
      onNotify('err', msg)
    } finally {
      setAutostartBusy(false)
    }
  }

  const self = snap?.tailscaleSelf ?? null
  const peers =
    snap?.tailscalePeers ?? (snap?.peers ?? []).filter((p) => p.provider.toLowerCase() === 'tailscale')
  const nicStatus = snap?.virtualNicStatus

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
              <span
                className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium ${
                  nicStatus?.tailscaleDriverReady
                    ? 'bg-[var(--green-bg)] text-[var(--green-ink)]'
                    : 'bg-[var(--amber-bg)] text-[var(--amber-ink)]'
                }`}
              >
                {nicStatus?.tailscaleDriverReady
                  ? '虚拟网卡就绪'
                  : nicStatus?.tailscaleInstalled
                    ? '待启动服务'
                    : '未安装客户端/驱动'}
              </span>
            </div>
            <p className="text-[11px] text-[var(--muted)] mt-0.5">
              独立管控本机 Tailscale 节点连接与对等节点测速；网段与 MagicDNS 共存规则已并入右上方卡片。
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="h-8 px-2.5 rounded-[9px] border border-[var(--line)] bg-[var(--surface-2)]/70 inline-flex items-center gap-2 text-[11px] font-medium text-[var(--ink-2)] whitespace-nowrap">
              <ToggleSwitch
                checked={Boolean(draft.tailscaleAutoStart)}
                disabled={autostartBusy || saving}
                ariaLabel="随软件自动连接 Tailscale"
                testId="tailscale-autostart-toggle"
                onChange={(checked) => void handleToggleAutostart(checked)}
              />
              <span>随软件自启</span>
            </div>
            <button
              type="button"
              className="sx-btn text-xs"
              disabled={tsInstallBusy}
              onClick={onInstallTailscaleNic}
              data-testid="tailscale-install-nic-btn"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{nicStatus?.tailscaleInstalled ? '更新/重装虚拟网卡' : '安装虚拟网卡'}</span>
            </button>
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

      {/* Tailscale-only Peers Table */}
      <section className="sx-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-[var(--ink)]">
            Tailscale 对等节点（{peers.length}）
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            {setPingMode && (
              <SegmentedTabs<'icmp' | 'tcp'>
                size="xs"
                ariaLabel="测速方式"
                testId="overlay-ping-mode-tabs"
                value={pingMode}
                onChange={setPingMode}
                options={[
                  { value: 'icmp', label: 'ICMP 延迟' },
                  { value: 'tcp', label: 'TCP 端口' }
                ]}
              />
            )}
            {pingMode === 'tcp' && (
              <div className="flex items-center gap-1.5">
                <label htmlFor="ts-ping-port" className="text-[11px] text-[var(--muted)] whitespace-nowrap">探测端口</label>
                <input
                  id="ts-ping-port"
                  type="number"
                  min={1}
                  max={65535}
                  value={pingPortText}
                  onChange={(e) => setPingPortText(e.target.value)}
                  className="sx-input w-[76px] !min-h-[30px] h-[30px] py-0.5 text-xs tabular-nums"
                />
              </div>
            )}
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
                <th className="py-2 pl-3 font-medium text-right">延迟测速</th>
              </tr>
            </thead>
            <tbody>
              {peers.map((peer) => {
                const pingState = pingResults[peer.id]
                return (
                  <tr
                    key={peer.id}
                    onContextMenu={(e) => {
                      openContextMenu(e, [
                        { kind: 'label', id: `ts-hdr-${peer.id}`, label: peer.hostname || peer.virtualIp },
                        {
                          id: `ts-ping-${peer.id}`,
                          label: pingMode === 'tcp' ? 'TCP 端口测速' : 'ICMP 延迟测速',
                          icon: <Activity className="w-3.5 h-3.5" />,
                          disabled: !peer.virtualIp,
                          onSelect: () => void onPingPeer(peer.id, peer.virtualIp)
                        },
                        {
                          id: `ts-copy-ip-${peer.id}`,
                          label: '复制虚拟 IP',
                          icon: <Copy className="w-3.5 h-3.5" />,
                          disabled: !peer.virtualIp,
                          onSelect: () => {
                            void copyTextWithFallback(peer.virtualIp).then((ok) => {
                              if (ok) onNotify('ok', `已复制虚拟 IP：${peer.virtualIp}`)
                            })
                          }
                        },
                        {
                          id: `ts-copy-host-${peer.id}`,
                          label: '复制主机名',
                          onSelect: () => {
                            void copyTextWithFallback(peer.hostname).then((ok) => {
                              if (ok) onNotify('ok', '已复制主机名')
                            })
                          }
                        }
                      ])
                    }}
                    className="border-b border-[var(--line)]/60 last:border-b-0 hover:bg-[var(--surface-2)]/35 transition-colors"
                  >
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
                            className={`text-[11px] tabular-nums ${overlayPingTextClass(pingState)}`}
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
