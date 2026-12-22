import { AlertTriangle, Copy, RefreshCw, Save, Waypoints } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { EasyTierPanel } from '../components/EasyTierPanel'
import { Modal } from '../components/Modal'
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
  type OverlayMeshSnapshot
} from '../types/sparklex'

type ProviderTab = 'easytier' | 'tailscale'
type RulesFilter = 'all' | 'easytier' | 'tailscale'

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

  const dirtyRef = useRef(false)
  dirtyRef.current = dirty
  const savingRef = useRef(false)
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
    (fn: (prev: OverlayMeshConfig) => OverlayMeshConfig, refreshPreview = false) => {
      setDraft((prev) => {
        if (!prev) return prev
        const next = fn(prev)
        if (refreshPreview) {
          void requestRulesPreview(next)
        }
        return next
      })
      setDirty(true)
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

  const handlePingPeer = async (peerId: string, ip: string) => {
    const cleanIp = ip.trim()
    if (!cleanIp) {
      setErrorMsg('该节点暂无可用虚拟 IP 地址')
      return
    }
    const port = Number(pingPortText.trim())
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      setErrorMsg('探测端口必须为 1–65535 之间的整数')
      return
    }
    setPingingId(peerId)
    setErrorMsg(null)
    try {
      const rtt = await api.pingOverlayPeer(cleanIp, port)
      setPingResults((prev) => ({ ...prev, [peerId]: { ok: true, text: `${rtt} ms` } }))
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setPingResults((prev) => ({ ...prev, [peerId]: { ok: false, text: '失败' } }))
      setErrorMsg(msg)
    } finally {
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

  const displayedRules = useMemo(() => {
    return filterOverlayRulesByProvider(previewRules, rulesFilter, cfg)
  }, [previewRules, rulesFilter, cfg])

  return (
    <div className="space-y-4" data-testid="overlay-mesh-page">
      {/* Header & Decoupled Dual-Provider Coexistence Strip */}
      <section className="sx-card p-4 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[var(--brand-soft)] text-[var(--brand)] flex items-center justify-center shrink-0">
              <Waypoints className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-[var(--ink)]">
                  异地组网工作台（EasyTier / Tailscale 独立管控）
                </h2>
                <span
                  data-testid="overlay-status-badge"
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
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
              </div>
              <p className="text-xs text-[var(--muted)] mt-0.5">
                EasyTier 与 Tailscale 已完全解耦，可按需单独启用其中一种或同时使用；内置完整 EasyTier 多网络/TOML/ACL/VPN 门户管理与 <code className="text-[11px]">{OVERLAY_OUTBOUND_NAME}</code> 免网卡直通出口。
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-[var(--line)] bg-[var(--surface-2)]/60">
              <span className="text-xs text-[var(--ink-2)]">总开关</span>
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
              className="sx-btn text-xs"
              onClick={() => void refresh(true)}
              disabled={saving}
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>刷新探测</span>
            </button>
            <button
              type="button"
              className="sx-btn sx-btn-primary text-xs"
              onClick={() => void handleSave()}
              disabled={saving || !cfg}
              data-testid="overlay-save-btn"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? '保存中...' : dirty ? '保存并应用 *' : '保存并应用'}</span>
            </button>
          </div>
        </div>

        {/* Independent Provider Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3" data-testid="overlay-coexist-banner">
          <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/40 p-3 flex items-center justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-[var(--ink)]">EasyTier</span>
                <span
                  className={`inline-flex rounded-full px-1.5 py-0.5 text-[10px] ${
                    snap?.externalEasytierRunning || runningEtCount > 0
                      ? 'bg-[var(--green-bg)] text-[var(--green-ink)]'
                      : 'bg-[var(--surface-2)] text-[var(--muted)]'
                  }`}
                >
                  {runningEtCount > 0
                    ? `${runningEtCount} 实例运行中`
                    : snap?.externalEasytierRunning
                      ? '外部运行中'
                      : '未运行'}
                </span>
              </div>
              <div className="text-[11px] font-mono text-[var(--muted)] truncate">
                {snap?.detectedEasytierNics.length
                  ? `网卡：${snap.detectedEasytierNics.join(', ')}`
                  : '无虚拟网卡'}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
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
          </div>

          <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/40 p-3 flex items-center justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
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
              <div className="text-[11px] font-mono text-[var(--muted)] truncate">
                {snap?.detectedTailscaleNics.length
                  ? `网卡：${snap.detectedTailscaleNics.join(', ')}`
                  : '无虚拟网卡'}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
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
          </div>
        </div>

        {/* Provider Split Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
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
          <span className="text-[11px] text-[var(--muted)]">
            {providerTab === 'easytier'
              ? '完整覆盖多网络管理、TOML/CLI 导入、ACL 与 WireGuard 门户'
              : '独立管控 Tailscale 状态、MagicDNS 与虚拟网段直连规则'}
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

      {/* Active Provider Workspace */}
      {cfg && providerTab === 'easytier' && (
        <EasyTierPanel
          snap={snap}
          draft={cfg}
          portText={portText}
          setPortText={setPortText}
          saving={saving}
          setErrorMsg={setErrorMsg}
          firewallCmd={firewallCmd}
          onUpdateDraft={updateDraft}
          onSave={handleSave}
          onToggleManaged={handleToggleManaged}
          onApplySnapshot={(next, syncDraft = false) => applySnapshot(next, syncDraft)}
          onNotify={notify}
          pingPortText={pingPortText}
          setPingPortText={setPingPortText}
          pingResults={pingResults}
          pingingId={pingingId}
          onPingPeer={handlePingPeer}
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
          pingPortText={pingPortText}
          setPingPortText={setPingPortText}
          pingResults={pingResults}
          pingingId={pingingId}
          onPingPeer={handlePingPeer}
        />
      )}

      {/* Combined Mihomo Coexistence YAML Rules Preview */}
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
    </div>
  )
}
