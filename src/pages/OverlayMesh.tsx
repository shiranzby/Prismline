import { AlertTriangle, Copy, Download, RefreshCw, Save, Waypoints } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { EasyTierPanel } from '../components/EasyTierPanel'
import { Modal } from '../components/Modal'
import { OverlayCoexistCard } from '../components/OverlayCoexistCard'
import { PageSectionHost } from '../components/PageSectionHost'
import { SegmentedTabs } from '../components/SegmentedTabs'
import { TailscalePanel } from '../components/TailscalePanel'
import { ToggleSwitch } from '../components/ToggleSwitch'
import { useDocumentVisible } from '../hooks/useDocumentVisible'
import { api } from '../services/api'
import {
  getCachedOverlayMesh,
  invalidateRulesRuntimeCache,
  setCachedOverlayMesh
} from '../services/runtimeWarmCache'
import { useAppStore } from '../store/useAppStore'
import { copyTextWithFallback } from '../utils/clipboard'
import { filterOverlayRulesByProvider } from '../utils/overlayMesh'
import {
  OVERLAY_OUTBOUND_NAME,
  type OverlayMeshConfig,
  type OverlayMeshSnapshot,
  type TailscaleInstallerInfo
} from '../types/sparklex'

type ProviderTab = 'easytier' | 'tailscale'
type RulesFilter = 'all' | 'easytier' | 'tailscale'

const OVERLAY_SECTION_DEFS = [
  { id: 'top_split', label: '组网工作台与共存设置' },
  { id: 'provider_workspace', label: '协议节点与运行工作区' },
  { id: 'rules_preview', label: '合成 Mihomo 规则预览' }
]

export function OverlayMeshPage() {
  const { refreshProxies, notify } = useAppStore()
  const docVisible = useDocumentVisible()
  const initialSnap = useMemo(() => getCachedOverlayMesh(), [])
  const [snap, setSnap] = useState<OverlayMeshSnapshot | null>(initialSnap)
  const [draft, setDraft] = useState<OverlayMeshConfig | null>(initialSnap?.config ?? null)
  const [portText, setPortText] = useState(String(initialSnap?.config.easytierSocks5Port ?? 17902))
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [providerTab, setProviderTab] = useState<ProviderTab>('easytier')
  const [rulesFilter, setRulesFilter] = useState<RulesFilter>('all')
  const [pingPortText, setPingPortText] = useState('80')
  const [pingResults, setPingResults] = useState<Record<string, { ok: boolean; text: string }>>({})
  const [pingingId, setPingingId] = useState<string | null>(null)
  const [previewRules, setPreviewRules] = useState<string[]>(initialSnap?.injectedRulesPreview ?? [])
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [pendingPublicConfirm, setPendingPublicConfirm] = useState<{
    cfg: OverlayMeshConfig
    forceParsePortText: boolean
  } | null>(null)
  const [pingMode, setPingMode] = useState<'icmp' | 'tcp'>('icmp')
  const [etNicBusy, setEtNicBusy] = useState(false)
  const [tsInstallModalOpen, setTsInstallModalOpen] = useState(false)
  const [tsInstallerInfo, setTsInstallerInfo] = useState<TailscaleInstallerInfo | null>(null)
  const [tsInstallerUseProxy, setTsInstallerUseProxy] = useState(true)
  const [tsInstallerLoading, setTsInstallerLoading] = useState(false)
  const [tsInstallBusy, setTsInstallBusy] = useState(false)

  const dirtyRef = useRef(false)
  dirtyRef.current = dirty
  const savingRef = useRef(false)
  const pingingIdsRef = useRef<Set<string>>(new Set())
  const pollSeqRef = useRef(0)
  const previewSeqRef = useRef(0)

  const applySnapshot = useCallback((next: OverlayMeshSnapshot, syncDraft = true) => {
    setCachedOverlayMesh(next)
    setSnap(next)
    if (syncDraft) {
      previewSeqRef.current += 1
      setDraft(next.config)
      setPortText(String(next.config.easytierSocks5Port))
      setPreviewRules(next.injectedRulesPreview)
      setDirty(false)
    }
  }, [])

  const refresh = useCallback(
    async (syncDraft = false) => {
      if (savingRef.current) return
      const reqId = ++pollSeqRef.current
      try {
        const next = await api.getOverlayMeshSnapshot()
        if (reqId !== pollSeqRef.current || savingRef.current) return
        applySnapshot(next, syncDraft || !dirtyRef.current)
      } catch (e) {
        if (reqId !== pollSeqRef.current || savingRef.current) return
        setErrorMsg(e instanceof Error ? e.message : String(e))
      }
    },
    [applySnapshot]
  )

  const didInitRef = useRef(false)
  useEffect(() => {
    if (!didInitRef.current) {
      didInitRef.current = true
      void refresh(!initialSnap)
    } else if (docVisible) {
      void refresh(false)
    }
    if (!docVisible) return
    const timer = window.setInterval(() => {
      void refresh(false)
    }, 4000)
    return () => window.clearInterval(timer)
  }, [docVisible, refresh, initialSnap])

  const requestRulesPreview = useCallback(
    async (cfg: OverlayMeshConfig, portOverride?: number) => {
      const reqId = ++previewSeqRef.current
      const parsedPort = portOverride ?? Number(portText.trim())
      const effectivePort =
        Number.isInteger(parsedPort) && parsedPort >= 1024 && parsedPort <= 65534
          ? parsedPort
          : cfg.easytierSocks5Port
      try {
        const lines = await api.previewOverlayYamlRules({
          ...cfg,
          easytierSocks5Port: effectivePort
        })
        if (reqId === previewSeqRef.current) {
          setPreviewRules(lines)
        }
      } catch (e) {
        if (reqId === previewSeqRef.current) {
          setErrorMsg(e instanceof Error ? e.message : String(e))
        }
      }
    },
    [portText]
  )

  const updateDraft = useCallback(
    (
      fn: (prev: OverlayMeshConfig) => OverlayMeshConfig,
      refreshPreview = false,
      markDirty = true
    ) => {
      setDraft((prev) => {
        if (!prev) return prev
        const next = fn(prev)
        if (refreshPreview) {
          void requestRulesPreview(next)
        }
        return next
      })
      if (markDirty) setDirty(true)
      setErrorMsg(null)
    },
    [requestRulesPreview]
  )

  const handleSave = useCallback(
    async (
      overrideCfg?: OverlayMeshConfig,
      forceParsePortText = false,
      skipPublicConfirm = false
    ): Promise<boolean> => {
      if (savingRef.current) return false
      const baseCfg = overrideCfg ?? draft
      if (!baseCfg) return false
      const parsedPort =
        !overrideCfg || forceParsePortText ? Number(portText.trim()) : baseCfg.easytierSocks5Port
      if (!Number.isInteger(parsedPort) || parsedPort < 1024 || parsedPort > 65534) {
        setErrorMsg('EasyTier SOCKS5 监听端口必须为 1024–65534 之间的整数')
        return false
      }
      const etOn = baseCfg.easytierCoexistEnabled ?? baseCfg.enabled
      if (
        !skipPublicConfirm &&
        snap?.windowsNetworkProfile === 'public' &&
        etOn &&
        baseCfg.mode === 'single_tun_userspace'
      ) {
        setPendingPublicConfirm({
          cfg: { ...baseCfg, easytierSocks5Port: parsedPort },
          forceParsePortText
        })
        return false
      }
      const reqId = ++pollSeqRef.current
      previewSeqRef.current += 1
      savingRef.current = true
      setSaving(true)
      setErrorMsg(null)
      try {
        const next = await api.saveOverlayMeshConfig({
          ...baseCfg,
          easytierSocks5Port: parsedPort
        })
        applySnapshot(next, true)
        invalidateRulesRuntimeCache()
        void refreshProxies().catch(() => undefined)
        notify('ok', '异地组网配置已保存并应用')
        return true
      } catch (e) {
        if (reqId === pollSeqRef.current) {
          const msg = e instanceof Error ? e.message : String(e)
          setErrorMsg(msg)
          notify('err', msg)
        }
        return false
      } finally {
        savingRef.current = false
        setSaving(false)
      }
    },
    [applySnapshot, draft, notify, portText, refreshProxies, snap?.windowsNetworkProfile]
  )

  const handleToggleManaged = async (running: boolean) => {
    if (savingRef.current) return
    if (running && snap?.windowsNetworkProfile === 'public' && draft) {
      await handleSave(
        {
          ...draft,
          managedEasytierEnabled: true,
          enabled: true,
          easytierCoexistEnabled: true,
          mode: 'single_tun_userspace'
        },
        dirty
      )
      return
    }
    if (dirty && draft) {
      await handleSave(
        {
          ...draft,
          managedEasytierEnabled: running,
          ...(running
            ? { enabled: true, easytierCoexistEnabled: true, mode: 'single_tun_userspace' }
            : {})
        },
        true
      )
      return
    }
    const reqId = ++pollSeqRef.current
    previewSeqRef.current += 1
    savingRef.current = true
    setSaving(true)
    setErrorMsg(null)
    try {
      const next = await api.setManagedEasytierRunning(running)
      applySnapshot(next, true)
      invalidateRulesRuntimeCache()
      void refreshProxies().catch(() => undefined)
      notify('ok', running ? '托管 EasyTier 已启动' : '托管 EasyTier 已停止')
    } catch (e) {
      if (reqId === pollSeqRef.current) {
        const msg = e instanceof Error ? e.message : String(e)
        setErrorMsg(msg)
        notify('err', msg)
      }
    } finally {
      savingRef.current = false
      setSaving(false)
    }
  }

  const handlePingModeChange = useCallback((nextMode: 'icmp' | 'tcp') => {
    setPingMode(nextMode)
    setPingResults({})
    setErrorMsg(null)
  }, [])

  const handlePingPeer = async (peerId: string, ip: string) => {
    const cleanIp = ip.trim().split('/')[0].trim()
    if (!cleanIp) {
      setErrorMsg('该节点暂无可用虚拟 IP 地址')
      return
    }
    let portParam: number | null = null
    if (pingMode === 'tcp') {
      const port = Number(pingPortText.trim())
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        setErrorMsg('探测端口必须为 1–65535 之间的整数')
        return
      }
      portParam = port
    }
    if (pingingIdsRef.current.has(peerId)) return
    pingingIdsRef.current.add(peerId)
    setPingingId(peerId)
    setErrorMsg(null)
    try {
      const rtt = await api.pingOverlayPeer(cleanIp, portParam)
      setPingResults((prev) => ({ ...prev, [peerId]: { ok: true, text: `${rtt} ms` } }))
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setPingResults((prev) => ({ ...prev, [peerId]: { ok: false, text: '失败' } }))
      setErrorMsg(msg)
    } finally {
      pingingIdsRef.current.delete(peerId)
      setPingingId((cur) => (cur === peerId ? null : cur))
    }
  }

  const cfg = draft ?? snap?.config
  const etCoexist = cfg ? (cfg.easytierCoexistEnabled ?? cfg.enabled) : false
  const tsCoexist = cfg ? (cfg.tailscaleCoexistEnabled ?? cfg.enabled) : false
  const anyCoexist = etCoexist || tsCoexist
  const runningEtCount = (snap?.easytierInstances ?? []).filter((i) => i.running).length
  const parsedPortNum = Number(portText.trim())
  const previewPort =
    Number.isInteger(parsedPortNum) && parsedPortNum >= 1024 && parsedPortNum <= 65534
      ? parsedPortNum
      : (cfg?.easytierSocks5Port ?? 17902)
  const firewallCmd =
    snap?.firewallLoopbackCommand ||
    [
      'netsh advfirewall firewall delete rule name="Prismline EasyTier SOCKS5 Block Non-Loopback"',
      `netsh advfirewall firewall add rule name="Prismline EasyTier SOCKS5 Block Non-Loopback" dir=in action=block protocol=TCP localport=${previewPort} remoteip=0.0.0.0-126.255.255.255,128.0.0.0-255.255.255.255`,
      `netsh advfirewall firewall add rule name="Prismline EasyTier SOCKS5 Block Non-Loopback" dir=in action=block protocol=TCP localport=${previewPort} remoteip=::,::2-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff`,
      `netsh advfirewall firewall add rule name="Prismline EasyTier SOCKS5 Block Non-Loopback" dir=in action=block protocol=UDP localport=${previewPort} remoteip=0.0.0.0-126.255.255.255,128.0.0.0-255.255.255.255`,
      `netsh advfirewall firewall add rule name="Prismline EasyTier SOCKS5 Block Non-Loopback" dir=in action=block protocol=UDP localport=${previewPort} remoteip=::,::2-ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff`
    ].join('\n')

  const handleInstallEasytierNic = async () => {
    if (etNicBusy) return
    setEtNicBusy(true)
    setErrorMsg(null)
    try {
      const msg = await api.installEasytierVirtualNic(true)
      notify('ok', msg)
      const fresh = await api.getOverlayMeshSnapshot()
      applySnapshot(fresh, false)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setErrorMsg(msg)
      notify('err', msg)
    } finally {
      setEtNicBusy(false)
    }
  }

  const openTailscaleNicInstaller = async (proxyFlag = tsInstallerUseProxy) => {
    setTsInstallModalOpen(true)
    setTsInstallerLoading(true)
    setErrorMsg(null)
    try {
      const info = await api.checkTailscaleInstaller(proxyFlag)
      setTsInstallerInfo(info)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setTsInstallerInfo(null)
      setErrorMsg(msg)
      notify('err', msg)
    } finally {
      setTsInstallerLoading(false)
    }
  }

  const handleConfirmInstallTailscale = async () => {
    if (tsInstallBusy) return
    setTsInstallBusy(true)
    setErrorMsg(null)
    try {
      const msg = await api.installTailscaleVirtualNic(tsInstallerUseProxy)
      notify('ok', msg)
      setTsInstallModalOpen(false)
      const fresh = await api.getOverlayMeshSnapshot()
      applySnapshot(fresh, false)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setErrorMsg(msg)
      notify('err', msg)
    } finally {
      setTsInstallBusy(false)
    }
  }

  const displayedRules = useMemo(() => {
    return filterOverlayRulesByProvider(previewRules, rulesFilter, cfg)
  }, [previewRules, rulesFilter, cfg])

  const nicStatus = snap?.virtualNicStatus
  const autoStartCount = useMemo(() => {
    if (!cfg) return 0
    const netCount = (cfg.easytierNetworks ?? []).filter((n) => n.autoStart).length
    return (
      netCount +
      (cfg.easytierConfigServerEnabled ? 1 : 0) +
      (cfg.managedEasytierEnabled ? 1 : 0) +
      (cfg.tailscaleAutoStart ? 1 : 0)
    )
  }, [cfg])

  return (
    <div className="space-y-4" data-testid="overlay-mesh-page">
      <PageSectionHost
        pageKey="overlay_mesh"
        defs={OVERLAY_SECTION_DEFS}
        toolbarTitle="异地组网页布局"
        renderSection={(sectionId) => {
          if (sectionId === 'top_split') {
            return (
      <div
        className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-stretch"
        data-testid="overlay-top-split-grid"
      >
        <section
          className="sx-card p-4 h-full flex flex-col justify-between gap-3.5"
          data-testid="overlay-workbench-card"
        >
          <div className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2.5">
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-[var(--brand-soft)] text-[var(--brand)] flex items-center justify-center shrink-0">
                  <Waypoints className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h2 className="text-sm font-semibold text-[var(--ink)]">
                      异地组网工作台（EasyTier / Tailscale 独立管控）
                    </h2>
                    <span
                      data-testid="overlay-status-badge"
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        anyCoexist
                          ? 'bg-[var(--green-bg)] text-[var(--green-ink)]'
                          : 'bg-[var(--surface-2)] text-[var(--muted)]'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          anyCoexist ? 'bg-[var(--green-ink)]' : 'bg-[var(--muted)]'
                        }`}
                      />
                      {etCoexist && tsCoexist
                        ? '双协议共存已启用'
                        : etCoexist
                          ? '仅 EasyTier 共存'
                          : tsCoexist
                            ? '仅 Tailscale 共存'
                            : '未启用共存保护'}
                    </span>
                    <span
                      data-testid="overlay-autostart-count-badge"
                      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        autoStartCount > 0
                          ? 'bg-[var(--brand-soft)] text-[var(--brand-text)]'
                          : 'bg-[var(--surface-2)] text-[var(--muted)]'
                      }`}
                    >
                      随软件自启 {autoStartCount} 项
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--muted)] mt-0.5">
                    双协议解耦独立管控，支持 <code className="text-[10px]">{OVERLAY_OUTBOUND_NAME}</code> 免网卡直通与虚拟网卡驱动自安装。
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg border border-[var(--line)] bg-[var(--surface-2)]/60">
                  <span className="text-[11px] text-[var(--ink-2)]">总开关</span>
                  <ToggleSwitch
                    checked={anyCoexist}
                    onChange={(v) => {
                      if (!cfg) return
                      void handleSave(
                        {
                          ...cfg,
                          enabled: v,
                          easytierCoexistEnabled: v,
                          tailscaleCoexistEnabled: v
                        },
                        true
                      )
                    }}
                    ariaLabel="启用或关闭全部异地组网共存保护"
                    disabled={saving || !cfg}
                    testId="overlay-master-toggle"
                  />
                </div>
                <button
                  type="button"
                  className="sx-btn sx-btn-sm text-xs"
                  onClick={() => void refresh(true)}
                  disabled={saving}
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>刷新探测</span>
                </button>
                <button
                  type="button"
                  className="sx-btn sx-btn-sm sx-btn-primary text-xs"
                  onClick={() => void handleSave()}
                  disabled={saving || !cfg}
                  data-testid="overlay-save-btn"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{saving ? '保存中...' : dirty ? '保存并应用 *' : '保存并应用'}</span>
                </button>
              </div>
            </div>

            {/* Independent Provider Cards + Virtual NIC Driver Installers */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5" data-testid="overlay-coexist-banner">
              <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/40 p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <span className="text-xs font-semibold text-[var(--ink)]">EasyTier</span>
                    <span
                      className={`inline-flex rounded-full px-1.5 py-0.5 text-[10px] ${
                        snap?.externalEasytierRunning || runningEtCount > 0
                          ? 'bg-[var(--green-bg)] text-[var(--green-ink)]'
                          : 'bg-[var(--surface-2)] text-[var(--muted)]'
                      }`}
                    >
                      {runningEtCount > 0
                        ? `${runningEtCount} 运行中`
                        : snap?.externalEasytierRunning
                          ? '外部运行中'
                          : '未运行'}
                    </span>
                  </div>
                  <ToggleSwitch
                    checked={etCoexist}
                    onChange={(v) => {
                      if (!cfg) return
                      void handleSave(
                        { ...cfg, easytierCoexistEnabled: v, enabled: v || tsCoexist },
                        true
                      )
                    }}
                    ariaLabel="独立启用或关闭 EasyTier 共存保护"
                    disabled={saving || !cfg}
                    testId="overlay-et-coexist-toggle"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px]">
                  <span className="font-mono text-[var(--muted)] truncate">
                    {snap?.detectedEasytierNics.length
                      ? `网卡：${snap.detectedEasytierNics.join(', ')}`
                      : nicStatus?.easytierWintunPresent
                        ? 'Wintun 就绪'
                        : '缺失 Wintun 驱动'}
                  </span>
                  <button
                    type="button"
                    data-testid="overlay-install-et-nic-btn"
                    disabled={etNicBusy}
                    onClick={() => void handleInstallEasytierNic()}
                    className="sx-btn sx-btn-sm text-[10px] min-h-[24px] px-2 py-0.5"
                  >
                    <Download className="w-3 h-3" />
                    <span>{etNicBusy ? '安装中...' : nicStatus?.easytierDriverReady ? '验证驱动' : '安装虚拟网卡'}</span>
                  </button>
                </div>
              </div>

              <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/40 p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                    <span className="text-xs font-semibold text-[var(--ink)]">Tailscale</span>
                    <span
                      className={`inline-flex rounded-full px-1.5 py-0.5 text-[10px] ${
                        snap?.externalTailscaleRunning
                          ? 'bg-[var(--green-bg)] text-[var(--green-ink)]'
                          : 'bg-[var(--surface-2)] text-[var(--muted)]'
                      }`}
                    >
                      {snap?.tailscaleSelf?.backendState ||
                        (snap?.externalTailscaleRunning ? 'Running' : '未运行')}
                    </span>
                  </div>
                  <ToggleSwitch
                    checked={tsCoexist}
                    onChange={(v) => {
                      if (!cfg) return
                      void handleSave(
                        { ...cfg, tailscaleCoexistEnabled: v, enabled: etCoexist || v },
                        true
                      )
                    }}
                    ariaLabel="独立启用或关闭 Tailscale 共存保护"
                    disabled={saving || !cfg}
                    testId="overlay-ts-coexist-toggle"
                  />
                </div>
                <div className="flex flex-wrap items-center justify-between gap-1.5 text-[10px]">
                  <span className="font-mono text-[var(--muted)] truncate">
                    {snap?.detectedTailscaleNics.length
                      ? `网卡：${snap.detectedTailscaleNics.join(', ')}`
                      : nicStatus?.tailscaleInstalled
                        ? '已安装待启动'
                        : '未安装客户端/驱动'}
                  </span>
                  <button
                    type="button"
                    data-testid="overlay-install-ts-nic-btn"
                    disabled={tsInstallBusy}
                    onClick={() => void openTailscaleNicInstaller()}
                    className="sx-btn sx-btn-sm text-[10px] min-h-[24px] px-2 py-0.5"
                  >
                    <Download className="w-3 h-3" />
                    <span>{nicStatus?.tailscaleInstalled ? '重装驱动' : '安装虚拟网卡'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--line)]/60">
            <SegmentedTabs<ProviderTab>
              options={[
                {
                  value: 'easytier',
                  label: `EasyTier (${runningEtCount > 0 ? `${runningEtCount} 运行` : '配置'})`,
                  testId: 'overlay-provider-easytier'
                },
                {
                  value: 'tailscale',
                  label: `Tailscale (${snap?.tailscalePeers?.length ?? 0} 节点)`,
                  testId: 'overlay-provider-tailscale'
                }
              ]}
              value={providerTab}
              onChange={setProviderTab}
              size="sm"
              variant="brand"
              ariaLabel="异地组网协议切换"
              testId="overlay-provider-tabs"
            />
            <span className="text-[10px] text-[var(--muted)]">
              {providerTab === 'easytier'
                ? '右侧可切换 Mode B 双网卡 / Mode A 免网卡'
                : '右侧可管理 MagicDNS 与网段规则'}
            </span>
          </div>

          {(errorMsg || snap?.lastError) && (
            <div
              role="alert"
              data-testid="overlay-error-alert"
              className="flex items-start gap-2 rounded-xl border border-[var(--red-ink)]/25 bg-[var(--red-bg)] px-3 py-2 text-xs text-[var(--red-ink)]"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span className="break-words">{errorMsg || snap?.lastError}</span>
            </div>
          )}
        </section>

        {cfg ? (
          <OverlayCoexistCard
            providerTab={providerTab}
            snap={snap}
            draft={cfg}
            portText={portText}
            setPortText={setPortText}
            saving={saving}
            setErrorMsg={setErrorMsg}
            firewallCmd={firewallCmd}
            onUpdateDraft={updateDraft}
            onToggleManaged={handleToggleManaged}
            onNotify={notify}
            onInstallTailscaleNic={() => void openTailscaleNicInstaller()}
            tsInstallBusy={tsInstallBusy}
          />
        ) : (
          <section className="sx-card p-4 flex items-center justify-center text-xs text-[var(--muted)]">
            正在加载异地组网共存设置...
          </section>
        )}
      </div>
            )
          }

          if (sectionId === 'provider_workspace') {
            return (
              <>
      {cfg && providerTab === 'easytier' && (
        <EasyTierPanel
          snap={snap}
          draft={cfg}
          saving={saving}
          setErrorMsg={setErrorMsg}
          onUpdateDraft={updateDraft}
          onSave={handleSave}
          onApplySnapshot={(next, syncDraft = false) => applySnapshot(next, syncDraft)}
          onNotify={notify}
          pingMode={pingMode}
          setPingMode={handlePingModeChange}
          pingPortText={pingPortText}
          setPingPortText={setPingPortText}
          pingResults={pingResults}
          pingingId={pingingId}
          onPingPeer={handlePingPeer}
          onInstallEasytierNic={() => void handleInstallEasytierNic()}
          etNicBusy={etNicBusy}
        />
      )}

      {cfg && providerTab === 'tailscale' && (
        <TailscalePanel
          snap={snap}
          draft={cfg}
          saving={saving}
          setErrorMsg={setErrorMsg}
          onUpdateDraft={updateDraft}
          onApplySnapshot={(next, syncDraft = false) => applySnapshot(next, syncDraft)}
          onNotify={notify}
          pingMode={pingMode}
          setPingMode={handlePingModeChange}
          pingPortText={pingPortText}
          setPingPortText={setPingPortText}
          pingResults={pingResults}
          pingingId={pingingId}
          onPingPeer={handlePingPeer}
          onInstallTailscaleNic={() => void openTailscaleNicInstaller()}
          tsInstallBusy={tsInstallBusy}
        />
      )}
              </>
            )
          }

          if (sectionId === 'rules_preview') {
            return (
      <section className="sx-card p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-[var(--ink)]">
              合成 Mihomo 共存规则预览（{displayedRules.length} 条）
            </h3>
          </div>
          <SegmentedTabs<RulesFilter>
            options={[
              { value: 'all', label: '全部规则' },
              { value: 'easytier', label: '仅 EasyTier' },
              { value: 'tailscale', label: '仅 Tailscale' }
            ]}
            value={rulesFilter}
            onChange={setRulesFilter}
            size="xs"
            variant="surface"
            ariaLabel="规则预览筛选"
          />
        </div>
        <pre
          data-testid="overlay-yaml-preview"
          className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/55 p-3 text-[11px] font-mono text-[var(--ink-2)] whitespace-pre-wrap break-all max-h-[220px] overflow-y-auto m-0"
        >
          {displayedRules.length > 0 ? displayedRules.join('\n') : '# 当前筛选下未启用异地组网规则注入'}
        </pre>
      </section>
            )
          }

          return null
        }}
      />

      <Modal
        open={pendingPublicConfirm !== null}
        title="公共网络高风险暴露确认"
        subtitle="当前 Windows 网络配置包含公共网络 (Public)"
        onClose={() => setPendingPublicConfirm(null)}
        widthClass="max-w-lg"
        footer={
          <>
            <button
              type="button"
              className="sx-btn"
              onClick={() => {
                void copyTextWithFallback(firewallCmd).then((ok) => {
                  notify(
                    ok ? 'ok' : 'info',
                    ok ? '已复制防火墙阻断命令' : '请手动复制页面中的防火墙阻断命令'
                  )
                })
              }}
            >
              <Copy className="w-3.5 h-3.5" />
              <span>复制防火墙命令</span>
            </button>
            <button type="button" className="sx-btn" onClick={() => setPendingPublicConfirm(null)}>
              取消
            </button>
            <button
              type="button"
              data-testid="overlay-confirm-public-btn"
              className="sx-btn bg-[var(--red-solid)] text-white border-transparent hover:opacity-90"
              onClick={() => {
                if (!pendingPublicConfirm) return
                const { cfg: nextCfg, forceParsePortText } = pendingPublicConfirm
                setPendingPublicConfirm(null)
                void handleSave(nextCfg, forceParsePortText, true)
              }}
            >
              我已了解风险，继续启用
            </button>
          </>
        }
      >
        <div
          className="space-y-2 text-xs text-[var(--ink-2)] leading-relaxed"
          data-testid="overlay-public-net-modal"
        >
          <p>
            Mode A 的 <code className="font-mono">--socks5</code> 参数默认监听{' '}
            <code className="font-mono">
              0.0.0.0:{pendingPublicConfirm?.cfg.easytierSocks5Port ?? previewPort}
            </code>{' '}
            且无认证。在公共 Wi-Fi 或不可信局域网中可能被他人接入。
          </p>
          <p className="text-[var(--amber-ink)]">
            强烈建议先点击下方「复制防火墙命令」并在管理员终端（PowerShell / CMD）执行阻断规则，仅允许本机回环访问。
          </p>
        </div>
      </Modal>
      <Modal
        open={tsInstallModalOpen}
        title="安装 Tailscale 虚拟网卡驱动"
        subtitle="仅从官方 pkgs.tailscale.com 下载并强制校验 Windows Authenticode 签名"
        onClose={() => setTsInstallModalOpen(false)}
        widthClass="max-w-lg"
        footer={
          <>
            <button type="button" className="sx-btn text-xs" onClick={() => setTsInstallModalOpen(false)}>
              取消
            </button>
            <button
              type="button"
              data-testid="tailscale-confirm-install-btn"
              className="sx-btn sx-btn-primary text-xs"
              disabled={tsInstallerLoading || tsInstallBusy || !tsInstallerInfo?.downloadUrl}
              onClick={() => void handleConfirmInstallTailscale()}
            >
              <Download className="w-3.5 h-3.5" />
              <span>{tsInstallBusy ? '下载并验签安装中...' : '下载并安装'}</span>
            </button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="text-[var(--ink-2)]">经由本地代理下载安装包</span>
            <ToggleSwitch
              checked={tsInstallerUseProxy}
              onChange={(v) => {
                setTsInstallerUseProxy(v)
                void openTailscaleNicInstaller(v)
              }}
              ariaLabel="经由本地代理检查 Tailscale 安装包"
            />
          </div>
          {tsInstallerLoading && (
            <div className="text-[var(--muted)]">正在查询官方 Tailscale 稳定版元数据...</div>
          )}
          {!tsInstallerLoading && tsInstallerInfo && (
            <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/45 p-3 space-y-1.5 text-[11px]">
              <div>
                <span className="text-[var(--muted)]">稳定版本：</span>
                <span className="font-mono font-semibold">{tsInstallerInfo.version}</span>
              </div>
              <div>
                <span className="text-[var(--muted)]">架构：</span>
                <span className="font-mono">{tsInstallerInfo.arch}</span>
              </div>
              <div className="break-all">
                <span className="text-[var(--muted)]">官方安装包：</span>
                <span className="font-mono">{tsInstallerInfo.fileName}</span>
              </div>
              <div className="text-[var(--muted)] leading-relaxed pt-1">
                下载完成后会自动验证官方 Tailscale 数字签名；如当前非管理员身份运行，将弹出系统 UAC 提权安装提示。
              </div>
            </div>
          )}
        </div>
      </Modal>
    </div>
  )
}
