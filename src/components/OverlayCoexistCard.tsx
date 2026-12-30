import {
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  Play,
  Plus,
  ShieldAlert,
  Square,
  Trash2
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { SegmentedTabs } from './SegmentedTabs'
import { copyTextWithFallback } from '../utils/clipboard'
import {
  getEffectiveEasytierCidrs,
  getEffectiveEasytierDomains,
  getEffectiveTailscaleCidrs,
  getEffectiveTailscaleDomains
} from '../utils/overlayMesh'
import type {
  OverlayMeshConfig,
  OverlayMeshMode,
  OverlayMeshSnapshot
} from '../types/sparklex'

interface OverlayCoexistCardProps {
  providerTab: 'easytier' | 'tailscale'
  snap: OverlayMeshSnapshot | null
  draft: OverlayMeshConfig
  portText: string
  setPortText: (v: string) => void
  saving: boolean
  setErrorMsg: (v: string | null) => void
  firewallCmd: string
  onUpdateDraft: (fn: (prev: OverlayMeshConfig) => OverlayMeshConfig, refreshPreview?: boolean) => void
  onToggleManaged: (running: boolean) => Promise<void>
  onNotify: (kind: 'ok' | 'err' | 'info', msg: string) => void
  onInstallTailscaleNic: () => void
  tsInstallBusy: boolean
}

export function OverlayCoexistCard({
  providerTab,
  snap,
  draft,
  portText,
  setPortText,
  saving,
  setErrorMsg,
  firewallCmd,
  onUpdateDraft,
  onToggleManaged,
  onNotify,
  onInstallTailscaleNic,
  tsInstallBusy
}: OverlayCoexistCardProps) {
  const [newEtCidr, setNewEtCidr] = useState('')
  const [newEtDomain, setNewEtDomain] = useState('')
  const [newModeAPeer, setNewModeAPeer] = useState('')
  const [showModeASecret, setShowModeASecret] = useState(false)
  const [copiedFirewall, setCopiedFirewall] = useState(false)
  const [newTsCidr, setNewTsCidr] = useState('')
  const [newTsDomain, setNewTsDomain] = useState('')
  const copyTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = null
      }
    }
  }, [])

  const mode = (draft.mode === 'single_tun_userspace' ? 'single_tun_userspace' : 'external_coexist') as OverlayMeshMode
  const activeEtCidrs = getEffectiveEasytierCidrs(draft)
  const activeEtDomains = getEffectiveEasytierDomains(draft)
  const tsCidrs = getEffectiveTailscaleCidrs(draft)
  const tsDomains = getEffectiveTailscaleDomains(draft)

  const netProfileMeta = (() => {
    switch (snap?.windowsNetworkProfile) {
      case 'public':
        return { label: '公共网络（高风险）', cls: 'bg-[var(--red-bg)] text-[var(--red-ink)]' }
      case 'private':
        return { label: '专用网络', cls: 'bg-[var(--green-bg)] text-[var(--green-ink)]' }
      case 'domain':
        return { label: '域网络', cls: 'bg-[var(--brand-soft)] text-[var(--brand-text)]' }
      default:
        return { label: '未知网络', cls: 'bg-[var(--surface-2)] text-[var(--muted)]' }
    }
  })()

  const handleAddEtCidr = () => {
    const val = newEtCidr.trim()
    if (!val) return
    if (!val.includes('/') || /[,\r\n\0\s]/.test(val)) {
      setErrorMsg('CIDR 必须包含 /prefix 且不能包含空格或逗号（例如 10.144.144.0/24）')
      return
    }
    if (activeEtCidrs.some((c) => c.toLowerCase() === val.toLowerCase())) {
      setErrorMsg(`CIDR 已存在：${val}`)
      return
    }
    onUpdateDraft((prev) => {
      const nextEt = [...getEffectiveEasytierCidrs(prev), val]
      const ts = getEffectiveTailscaleCidrs(prev)
      return {
        ...prev,
        easytierCidrs: nextEt,
        tailscaleCidrs: ts,
        virtualCidrs: Array.from(new Set([...ts, ...nextEt]))
      }
    }, true)
    setNewEtCidr('')
  }

  const handleAddEtDomain = () => {
    const val = newEtDomain.trim().toLowerCase()
    if (!val) return
    if (!val.includes('.') || /[,\r\n\0\s]/.test(val)) {
      setErrorMsg('组网域名格式非法（示例：+.et.net）')
      return
    }
    if (activeEtDomains.includes(val)) {
      setErrorMsg(`组网域名已存在：${val}`)
      return
    }
    onUpdateDraft((prev) => {
      const nextEt = [...getEffectiveEasytierDomains(prev), val]
      const ts = getEffectiveTailscaleDomains(prev)
      return {
        ...prev,
        easytierDomains: nextEt,
        tailscaleDomains: ts,
        meshDomains: Array.from(new Set([...ts, ...nextEt]))
      }
    }, true)
    setNewEtDomain('')
  }

  const handleAddModeAPeer = () => {
    const val = newModeAPeer.trim()
    if (!val) return
    if (draft.easytierPeers.includes(val)) {
      setErrorMsg(`节点已存在：${val}`)
      return
    }
    onUpdateDraft((prev) => ({
      ...prev,
      easytierPeers: [...prev.easytierPeers, val]
    }))
    setNewModeAPeer('')
  }

  const handleAddTsCidr = () => {
    const val = newTsCidr.trim()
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
    setNewTsCidr('')
  }

  const handleAddTsDomain = () => {
    const val = newTsDomain.trim().toLowerCase()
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
    setNewTsDomain('')
  }

  if (providerTab === 'tailscale') {
    const tsNic = snap?.virtualNicStatus
    return (
      <section className="sx-card p-4 h-full flex flex-col gap-3.5" data-testid="overlay-coexist-card">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[var(--ink)]">
              Tailscale 独立 Mihomo 共存设置
            </h3>
            <p className="text-[11px] text-[var(--muted)] mt-0.5">
              独立管理 Tailscale 虚拟网段、MagicDNS 域名与解析服务器，不影响 EasyTier 规则。
            </p>
          </div>
          <button
            type="button"
            className="sx-btn sx-btn-sm text-[11px]"
            disabled={tsInstallBusy}
            onClick={onInstallTailscaleNic}
            data-testid="tailscale-coexist-install-nic-btn"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{tsNic?.tailscaleInstalled ? '更新/重装虚拟网卡' : '安装虚拟网卡'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 flex-1">
          <div className="space-y-2">
            <label htmlFor="ts-new-cidr" className="block text-[11px] font-medium text-[var(--ink-2)]">
              Tailscale 虚拟网段 (CIDR)
            </label>
            <div className="flex gap-1.5">
              <input
                id="ts-new-cidr"
                type="text"
                value={newTsCidr}
                onChange={(e) => setNewTsCidr(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                    e.preventDefault()
                    handleAddTsCidr()
                  }
                }}
                className="sx-input flex-1 min-w-0 text-xs font-mono"
                placeholder="100.64.0.0/10"
              />
              <button type="button" className="sx-btn sx-btn-sm text-xs shrink-0" onClick={handleAddTsCidr}>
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

          <div className="space-y-2">
            <label htmlFor="ts-new-domain" className="block text-[11px] font-medium text-[var(--ink-2)]">
              MagicDNS 域名
            </label>
            <div className="flex gap-1.5">
              <input
                id="ts-new-domain"
                type="text"
                value={newTsDomain}
                onChange={(e) => setNewTsDomain(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                    e.preventDefault()
                    handleAddTsDomain()
                  }
                }}
                className="sx-input flex-1 min-w-0 text-xs font-mono"
                placeholder="+.ts.net"
              />
              <button type="button" className="sx-btn sx-btn-sm text-xs shrink-0" onClick={handleAddTsDomain}>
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
          </div>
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
      </section>
    )
  }

  return (
    <section className="sx-card p-4 h-full flex flex-col gap-3" data-testid="overlay-coexist-card">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-[var(--ink)]">
            EasyTier 独立 Mihomo 共存设置
          </h3>
          <p className="text-[11px] text-[var(--muted)] mt-0.5">
            独立控制双网卡共存 (Mode B) 或免网卡 SOCKS5 托管直通 (Mode A) 与网段规则
          </p>
        </div>
        <SegmentedTabs<OverlayMeshMode>
          options={[
            { value: 'external_coexist', label: 'Mode B 双网卡', testId: 'overlay-mode-b' },
            { value: 'single_tun_userspace', label: 'Mode A 托管', testId: 'overlay-mode-a' }
          ]}
          value={mode}
          onChange={(nextMode) => onUpdateDraft((prev) => ({ ...prev, mode: nextMode }), true)}
          size="xs"
          variant="brand"
          ariaLabel="EasyTier 共存模式"
          testId="overlay-mode-tabs"
        />
      </div>

      {mode === 'single_tun_userspace' && (
        <div
          className="space-y-2.5 rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/30 p-3 max-h-[260px] overflow-y-auto"
          data-testid="overlay-mode-a-panel"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--ink)]">托管 EasyTier（免虚拟网卡）</span>
            <button
              type="button"
              className={`sx-btn sx-btn-sm text-[11px] ${snap?.managedEasytierRunning ? '' : 'sx-btn-primary'}`}
              onClick={() => void onToggleManaged(!snap?.managedEasytierRunning)}
              disabled={saving}
              data-testid="overlay-managed-toggle-btn"
            >
              {snap?.managedEasytierRunning ? (
                <>
                  <Square className="w-3 h-3" />
                  <span>停止托管进程</span>
                </>
              ) : (
                <>
                  <Play className="w-3 h-3" />
                  <span>启动托管进程</span>
                </>
              )}
            </button>
          </div>

          <div
            data-testid="overlay-socks5-warning"
            className="flex items-start gap-1.5 rounded-lg border border-[var(--amber-ink)]/30 bg-[var(--amber-bg)] px-2.5 py-1.5 text-[11px] text-[var(--amber-ink)]"
          >
            <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span className="leading-snug">
              {snap?.socks5BindWarning ||
                'easytier-core --socks5 仅接受纯端口号且默认监听 0.0.0.0；请在公共局域网配置防火墙隔离。'}
            </span>
          </div>

          <div
            data-testid="overlay-firewall-card"
            className="rounded-lg border border-[var(--line)] bg-[var(--surface)] p-2 space-y-1"
          >
            <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
              <div className="flex items-center gap-1.5">
                <span className="font-medium text-[var(--ink)]">防火墙隔离建议</span>
                <span
                  data-testid="overlay-net-profile-badge"
                  className={`inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-medium ${netProfileMeta.cls}`}
                >
                  {netProfileMeta.label}
                </span>
              </div>
              <button
                type="button"
                data-testid="overlay-copy-firewall-btn"
                className="sx-btn sx-btn-sm text-[10px] min-h-[24px] px-2 py-0.5"
                onClick={() => {
                  void copyTextWithFallback(firewallCmd).then((ok) => {
                    if (ok) {
                      setCopiedFirewall(true)
                      onNotify('ok', '已复制 Windows 防火墙阻断命令')
                      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
                      copyTimerRef.current = window.setTimeout(() => {
                        copyTimerRef.current = null
                        setCopiedFirewall(false)
                      }, 1600)
                    } else {
                      onNotify('info', '请手动复制上方防火墙命令并以管理员身份执行')
                    }
                  })
                }}
              >
                {copiedFirewall ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                <span>{copiedFirewall ? '已复制' : '复制命令'}</span>
              </button>
            </div>
            <pre className="text-[10px] font-mono text-[var(--ink-2)] whitespace-pre-wrap break-all m-0 max-h-[60px] overflow-y-auto">
              {firewallCmd}
            </pre>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label htmlFor="overlay-socks5-port" className="block text-[10px] font-medium text-[var(--ink-2)] mb-0.5">
                SOCKS5 纯端口号（1024–65534）
              </label>
              <input
                id="overlay-socks5-port"
                type="number"
                min={1024}
                max={65534}
                value={portText}
                onChange={(e) => {
                  setPortText(e.target.value)
                  onUpdateDraft((prev) => prev)
                }}
                className="sx-input w-full text-xs py-1 tabular-nums"
                placeholder="17902"
              />
            </div>
            <div>
              <label htmlFor="overlay-et-ipv4" className="block text-[10px] font-medium text-[var(--ink-2)] mb-0.5">
                虚拟 IPv4（可选）
              </label>
              <input
                id="overlay-et-ipv4"
                type="text"
                value={draft.easytierIpv4}
                onChange={(e) => onUpdateDraft((prev) => ({ ...prev, easytierIpv4: e.target.value }))}
                className="sx-input w-full text-xs py-1 font-mono"
                placeholder="10.144.144.2"
              />
            </div>
            <div>
              <label htmlFor="overlay-et-netname" className="block text-[10px] font-medium text-[var(--ink-2)] mb-0.5">
                网络名称
              </label>
              <input
                id="overlay-et-netname"
                type="text"
                value={draft.easytierNetworkName}
                onChange={(e) => onUpdateDraft((prev) => ({ ...prev, easytierNetworkName: e.target.value }))}
                className="sx-input w-full text-xs py-1 font-mono"
                placeholder="demo-mesh"
              />
            </div>
            <div>
              <label htmlFor="overlay-et-secret" className="block text-[10px] font-medium text-[var(--ink-2)] mb-0.5">
                网络密钥
              </label>
              <div className="relative flex items-center">
                <input
                  id="overlay-et-secret"
                  type={showModeASecret ? 'text' : 'password'}
                  value={draft.easytierNetworkSecret}
                  onChange={(e) => onUpdateDraft((prev) => ({ ...prev, easytierNetworkSecret: e.target.value }))}
                  className="sx-input w-full text-xs py-1 font-mono pr-8"
                  placeholder="留空或共享密钥"
                />
                <button
                  type="button"
                  aria-label={showModeASecret ? '隐藏网络密钥' : '显示网络密钥'}
                  onClick={() => setShowModeASecret((v) => !v)}
                  className="absolute right-1 p-1 rounded-md text-[var(--muted)] hover:text-[var(--ink)] border-0 bg-transparent cursor-pointer"
                >
                  {showModeASecret ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                </button>
              </div>
            </div>
          </div>

          <div className="flex gap-1.5">
            <input
              aria-label="添加托管对等节点"
              type="text"
              value={newModeAPeer}
              onChange={(e) => setNewModeAPeer(e.target.value)}
              className="sx-input flex-1 min-w-0 text-xs py-1 font-mono"
              placeholder="tcp://public.example.com:11010"
            />
            <button type="button" className="sx-btn sx-btn-sm text-xs shrink-0" onClick={handleAddModeAPeer}>
              <Plus className="w-3 h-3" />
              <span>节点</span>
            </button>
          </div>
          {snap?.cliPreview && (
            <pre
              data-testid="overlay-cli-preview"
              className="rounded-lg border border-[var(--line)] bg-[var(--surface)] px-2 py-1.5 text-[10px] font-mono text-[var(--ink-2)] whitespace-pre-wrap break-all m-0"
            >
              {snap.cliPreview}
            </pre>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-auto">
        <div className="space-y-1.5">
          <label htmlFor="overlay-new-cidr" className="block text-[11px] font-medium text-[var(--ink-2)]">
            新增虚拟网段 CIDR
          </label>
          <div className="flex gap-1.5">
            <input
              id="overlay-new-cidr"
              type="text"
              value={newEtCidr}
              onChange={(e) => setNewEtCidr(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                  e.preventDefault()
                  handleAddEtCidr()
                }
              }}
              className="sx-input flex-1 min-w-0 text-xs font-mono"
              placeholder="10.144.144.0/24"
            />
            <button type="button" className="sx-btn sx-btn-sm text-xs shrink-0" onClick={handleAddEtCidr} data-testid="overlay-add-cidr-btn">
              <Plus className="w-3.5 h-3.5" />
              <span>添加</span>
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {activeEtCidrs.map((cidr) => (
              <span key={cidr} className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--surface-2)]/70 px-2 py-0.5 text-[11px] font-mono">
                <span>{cidr}</span>
                <button
                  type="button"
                  aria-label={`移除 EasyTier 网段 ${cidr}`}
                  onClick={() =>
                    onUpdateDraft((prev) => {
                      const nextEt = getEffectiveEasytierCidrs(prev).filter((x) => x !== cidr)
                      const ts = getEffectiveTailscaleCidrs(prev)
                      return {
                        ...prev,
                        easytierCidrs: nextEt,
                        tailscaleCidrs: ts,
                        virtualCidrs: Array.from(new Set([...ts, ...nextEt]))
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

        <div className="space-y-1.5">
          <label htmlFor="overlay-new-et-domain" className="block text-[11px] font-medium text-[var(--ink-2)]">
            EasyTier 组网域名
          </label>
          <div className="flex gap-1.5">
            <input
              id="overlay-new-et-domain"
              type="text"
              value={newEtDomain}
              onChange={(e) => setNewEtDomain(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                  e.preventDefault()
                  handleAddEtDomain()
                }
              }}
              className="sx-input flex-1 min-w-0 text-xs font-mono"
              placeholder="+.et.net"
            />
            <button type="button" className="sx-btn sx-btn-sm text-xs shrink-0" onClick={handleAddEtDomain}>
              <Plus className="w-3.5 h-3.5" />
              <span>添加</span>
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {activeEtDomains.map((dom) => (
              <span key={dom} className="inline-flex items-center gap-1 rounded-lg border border-[var(--line)] bg-[var(--surface-2)]/70 px-2 py-0.5 text-[11px] font-mono">
                <span>{dom}</span>
                <button
                  type="button"
                  aria-label={`移除 EasyTier 域名 ${dom}`}
                  onClick={() =>
                    onUpdateDraft((prev) => {
                      const nextEt = getEffectiveEasytierDomains(prev).filter((x) => x !== dom)
                      const ts = getEffectiveTailscaleDomains(prev)
                      return {
                        ...prev,
                        easytierDomains: nextEt,
                        tailscaleDomains: ts,
                        meshDomains: Array.from(new Set([...ts, ...nextEt]))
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
      </div>
    </section>
  )
}
