import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  GitMerge,
  Network,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  Zap
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { CSelect, type CSelectOption } from '../components/CSelect'
import { RangeSlider } from '../components/RangeSlider'
import { SegmentedTabs } from '../components/SegmentedTabs'
import { ToggleSwitch } from '../components/ToggleSwitch'
import { PageSectionHost } from '../components/PageSectionHost'
import { useDocumentVisible } from '../hooks/useDocumentVisible'
import { formatNodeDelayBadge, getNodeDelayBadgeTone, isNodeDelayTestable, useNodeDelayActions } from '../hooks/useNodeDelayActions'
import { api } from '../services/api'
import {
  getCachedLinkAggregation,
  setCachedLinkAggregation
} from '../services/runtimeWarmCache'
import { useAppStore } from '../store/useAppStore'
import {
  MUX_OUTBOUND_NAME,
  type LinkAggregationConfig,
  type LinkAggregationLeg,
  type LinkAggregationSelftestResult,
  type LinkAggregationSnapshot,
  type LiveNicTelemetry
} from '../types/sparklex'

const FORBIDDEN_PROXY_OUTBOUNDS = new Set([
  MUX_OUTBOUND_NAME,
  'DIRECT',
  'REJECT',
  'REJECT-DROP',
  'PASS',
  'COMPATIBLE',
  'GLOBAL'
])

let legSeq = 0
function nextLegId(prefix: string): string {
  legSeq += 1
  return `${prefix}_${Date.now().toString(36)}_${legSeq.toString(36)}`
}

function formatRate(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return '0 B/s'
  if (bps < 1024) return `${Math.round(bps)} B/s`
  if (bps < 1024 * 1024) return `${(bps / 1024).toFixed(1)} KB/s`
  return `${(bps / (1024 * 1024)).toFixed(2)} MB/s`
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function normalizeSchedulerUi(raw: string): 'adaptive_balanced' | 'weighted_rr' | 'least_load' | 'latency_first' {
  switch ((raw || '').trim().toLowerCase()) {
    case 'weighted_rr':
      return 'weighted_rr'
    case 'least_load':
      return 'least_load'
    case 'latency_first':
      return 'latency_first'
    default:
      return 'adaptive_balanced'
  }
}

const LINK_AGG_SECTION_DEFS = [
  { id: 'header_controls', label: '链路聚合控制面板' },
  { id: 'live_nics', label: '活跃物理网卡监测' },
  { id: 'benchmark_card', label: '多线程负载均衡压测' },
  { id: 'legs_grid', label: '聚合支路卡片' }
]

export function LinkAggregationPage() {
  const { proxies, refreshProxies, notify } = useAppStore()
  const { testingNodes, testingGroups, delayOverrides, testNode, testGroup } = useNodeDelayActions()
  const docVisible = useDocumentVisible()
  const initialSnap = useMemo(() => getCachedLinkAggregation(), [])
  const [snap, setSnap] = useState<LinkAggregationSnapshot | null>(initialSnap)
  const [draft, setDraft] = useState<LinkAggregationConfig | null>(initialSnap?.config ?? null)
  const [portText, setPortText] = useState(String(initialSnap?.config.listenPort ?? 17901))
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [testing, setTesting] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [selftestStreams, setSelftestStreams] = useState<number>(16)
  const [selftestPayloadKib, setSelftestPayloadKib] = useState<number>(256)
  const [selftest, setSelftest] = useState<LinkAggregationSelftestResult | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [recentNicChanges, setRecentNicChanges] = useState<string[]>([])
  const [lastNicRefreshAt, setLastNicRefreshAt] = useState<string | null>(null)

  const prevNicKeysRef = useRef<Set<string> | null>(null)
  const dirtyRef = useRef(false)
  dirtyRef.current = dirty
  const savingRef = useRef(false)
  const pollSeqRef = useRef(0)

  const autoRefreshNics = draft?.autoRefreshNics ?? snap?.config.autoRefreshNics ?? true
  const nicIntervalSecs = Math.min(
    30,
    Math.max(2, Math.trunc(draft?.nicRefreshIntervalSecs ?? snap?.config.nicRefreshIntervalSecs ?? 3))
  )

  const refresh = useCallback(async (syncDraft = false) => {
    if (savingRef.current) return
    const reqId = ++pollSeqRef.current
    try {
      const next = await api.getLinkAggregationSnapshot()
      if (reqId !== pollSeqRef.current || savingRef.current) return
      setCachedLinkAggregation(next)
      setSnap(next)
      setLastNicRefreshAt(new Date().toLocaleTimeString('zh-CN', { hour12: false }))

      const curKeys = new Set(next.availableNics.map((n) => `${n.ifIndex}:${n.alias}`))
      if (prevNicKeysRef.current !== null) {
        const added: string[] = []
        for (const n of next.availableNics) {
          if (!prevNicKeysRef.current.has(`${n.ifIndex}:${n.alias}`)) {
            added.push(`${n.ifIndex}:${n.alias}`)
          }
        }
        if (added.length > 0) {
          setRecentNicChanges(added)
        }
      }
      prevNicKeysRef.current = curKeys

      if (syncDraft || !dirtyRef.current) {
        setDraft(next.config)
        setPortText(String(next.config.listenPort))
        setDirty(false)
      }
    } catch (e) {
      if (reqId !== pollSeqRef.current || savingRef.current) return
      setErrorMsg(e instanceof Error ? e.message : String(e))
    }
  }, [])

  const didInitRef = useRef(false)
  useEffect(() => {
    if (!didInitRef.current) {
      didInitRef.current = true
      void refresh(!initialSnap)
    } else if (docVisible) {
      void refresh(false)
    }
    if (!docVisible || !autoRefreshNics) return
    const timer = window.setInterval(() => {
      void refresh(false)
    }, nicIntervalSecs * 1000)
    return () => window.clearInterval(timer)
  }, [docVisible, autoRefreshNics, nicIntervalSecs, refresh, initialSnap])

  const nicOptions = useMemo<CSelectOption[]>(() => {
    const nics = snap?.availableNics ?? []
    return nics.map((n) => ({
      value: `${n.ifIndex}|${n.alias}`,
      label: `${n.alias} (#${n.ifIndex})${n.linkSpeedMbps ? ` · ${n.linkSpeedMbps} Mbps` : ''}`,
      hint: [n.ipv4, n.connected ? '已连接物理网卡' : '未连接'].filter(Boolean).join(' · ')
    }))
  }, [snap?.availableNics])

  const proxyOutboundOptions = useMemo<CSelectOption[]>(() => {
    const out: CSelectOption[] = []
    const seen = new Set<string>()
    for (const n of Object.values(proxies.nodes)) {
      const name = n.name.trim()
      if (!name || seen.has(name) || FORBIDDEN_PROXY_OUTBOUNDS.has(name) || FORBIDDEN_PROXY_OUTBOUNDS.has(name.toUpperCase())) {
        continue
      }
      if (n.all.length === 0) {
        seen.add(name)
        const delay = delayOverrides[name] ?? n.delay
        const testable = isNodeDelayTestable(name)
        out.push({
          value: name,
          label: name,
          badge: formatNodeDelayBadge(delay, n.proxyType || '节点'),
          badgeTone: getNodeDelayBadgeTone(delay),
          hint: n.proxyType || '节点',
          actionTitle: `测速 ${name}`,
          actionBusy: Boolean(testingNodes[name]),
          onAction: testable ? () => void testNode(name) : undefined
        })
      }
    }
    for (const g of proxies.groups) {
      const name = g.name.trim()
      if (
        !name ||
        g.hidden ||
        seen.has(name) ||
        FORBIDDEN_PROXY_OUTBOUNDS.has(name) ||
        FORBIDDEN_PROXY_OUTBOUNDS.has(name.toUpperCase())
      ) {
        continue
      }
      seen.add(name)
      out.push({ value: name, label: name, hint: `策略组 · ${g.groupType}` })
    }
    return out
  }, [delayOverrides, proxies, testNode, testingNodes])

  const updateDraft = useCallback((fn: (prev: LinkAggregationConfig) => LinkAggregationConfig) => {
    setDraft((prev) => {
      if (!prev) return prev
      return fn(prev)
    })
    setDirty(true)
    setErrorMsg(null)
  }, [])

  const handleSave = async (overrideCfg?: LinkAggregationConfig, forceParsePortText = false) => {
    if (savingRef.current) return
    const baseCfg = overrideCfg ?? draft
    if (!baseCfg) return
    const parsedPort =
      !overrideCfg || forceParsePortText ? Number(portText.trim()) : baseCfg.listenPort
    if (!Number.isInteger(parsedPort) || parsedPort < 1024 || parsedPort > 65534) {
      setErrorMsg('监听端口必须为 1024–65534 之间的整数')
      return
    }
    const reqId = ++pollSeqRef.current
    savingRef.current = true
    setSaving(true)
    setErrorMsg(null)
    try {
      const payload: LinkAggregationConfig = { ...baseCfg, listenPort: parsedPort }
      const next = await api.saveLinkAggregationConfig(payload)
      setCachedLinkAggregation(next)
      setSnap(next)
      setDraft(next.config)
      setPortText(String(next.config.listenPort))
      setDirty(false)
      void refreshProxies().catch(() => undefined)
      notify('ok', '链路聚合配置已保存并应用')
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

  const handleToggleMaster = async (enabled: boolean) => {
    if (savingRef.current) return
    if (dirty && draft) {
      await handleSave({ ...draft, enabled }, true)
      return
    }
    const reqId = ++pollSeqRef.current
    savingRef.current = true
    setSaving(true)
    setErrorMsg(null)
    try {
      const next = await api.setLinkAggregationRunning(enabled)
      setCachedLinkAggregation(next)
      setSnap(next)
      setDraft(next.config)
      setPortText(String(next.config.listenPort))
      setDirty(false)
      void refreshProxies().catch(() => undefined)
      notify('ok', enabled ? '链路聚合引擎已启动' : '链路聚合引擎已停止')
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

  const handleAddSingleNic = (n: LiveNicTelemetry) => {
    updateDraft((prev) => {
      if (prev.legs.length >= 16) {
        notify('err', '最多支持 16 条聚合支路')
        return prev
      }
      const exists = prev.legs.some(
        (l) => l.mode === 'direct' && (l.ifIndex === n.ifIndex || l.nicAlias === n.alias)
      )
      if (exists) {
        notify('info', `网卡「${n.alias}」已在聚合列表中`)
        return prev
      }
      notify('ok', `已添加物理网卡「${n.alias}」`)
      return {
        ...prev,
        legs: [
          ...prev.legs,
          {
            id: nextLegId('nic'),
            label: n.alias,
            nicAlias: n.alias,
            ifIndex: n.ifIndex,
            mode: 'direct',
            proxyName: '',
            weight: 10,
            maxActiveFlows: 0,
            role: 'primary',
            enabled: true
          }
        ]
      }
    })
  }

  const handleImportNics = () => {
    const nics = snap?.availableNics ?? []
    if (nics.length === 0) {
      notify('info', '未检测到已连接的物理网卡')
      return
    }
    updateDraft((prev) => {
      const nextLegs = [...prev.legs]
      let added = 0
      for (const n of nics) {
        if (nextLegs.length >= 16) break
        const exists = nextLegs.some(
          (l) => l.mode === 'direct' && (l.ifIndex === n.ifIndex || l.nicAlias === n.alias)
        )
        if (!exists) {
          nextLegs.push({
            id: nextLegId('nic'),
            label: n.alias,
            nicAlias: n.alias,
            ifIndex: n.ifIndex,
            mode: 'direct',
            proxyName: '',
            weight: 10,
            maxActiveFlows: 0,
            role: 'primary',
            enabled: true
          })
          added += 1
        }
      }
      if (added === 0) {
        notify('info', '活跃物理网卡均已在聚合列表中')
      } else {
        notify('ok', `已导入 ${added} 块活跃物理网卡`)
      }
      return { ...prev, legs: nextLegs }
    })
  }

  const handleAddLeg = () => {
    const firstNic = snap?.availableNics[0]
    updateDraft((prev) => {
      if (prev.legs.length >= 16) {
        notify('err', '最多支持 16 条聚合支路')
        return prev
      }
      const nextLeg: LinkAggregationLeg = {
        id: nextLegId('leg'),
        label: firstNic ? firstNic.alias : `支路 ${prev.legs.length + 1}`,
        nicAlias: firstNic?.alias ?? '',
        ifIndex: firstNic?.ifIndex ?? 0,
        mode: firstNic ? 'direct' : 'proxy',
        proxyName: firstNic ? '' : (proxyOutboundOptions[0]?.value ?? ''),
        weight: 10,
        maxActiveFlows: 0,
        role: 'primary',
        enabled: true
      }
      return { ...prev, legs: [...prev.legs, nextLeg] }
    })
  }

  const handleResetQuarantine = async (legId?: string) => {
    try {
      const next = await api.resetLinkAggregationQuarantine(legId)
      setCachedLinkAggregation(next)
      setSnap(next)
      notify('ok', legId ? '已解除该支路隔离状态' : '已解除全部支路隔离状态')
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setErrorMsg(msg)
      notify('err', msg)
    }
  }

  const handleSelftest = async () => {
    setTesting(true)
    setErrorMsg(null)
    try {
      const res = await api.runLinkAggregationSelftest(selftestStreams, selftestPayloadKib)
      setSelftest(res)
      notify('ok', `并发压测完成：${res.succeededStreams}/${res.totalStreams} 线程成功`)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setErrorMsg(msg)
      notify('err', msg)
    } finally {
      setTesting(false)
    }
  }

  const runtimeById = useMemo(
    () => new Map((snap?.legs ?? []).map((l) => [l.id, l])),
    [snap?.legs]
  )

  const totalUpBps = useMemo(
    () => (snap?.legs ?? []).reduce((sum, l) => sum + (l.upBps || 0), 0),
    [snap?.legs]
  )
  const totalDownBps = useMemo(
    () => (snap?.legs ?? []).reduce((sum, l) => sum + (l.downBps || 0), 0),
    [snap?.legs]
  )
  const totalLiveBps = totalUpBps + totalDownBps
  const nowMs = Date.now()
  const quarantinedCount = (snap?.legs ?? []).filter(
    (l) => l.enabled && l.quarantinedUntilMs > nowMs
  ).length
  const healthyCount = (snap?.legs ?? []).filter(
    (l) => l.enabled && l.quarantinedUntilMs <= nowMs
  ).length

  const cfg = draft ?? snap?.config
  const schedulerVal = normalizeSchedulerUi(cfg?.scheduler ?? 'adaptive_balanced')

  return (
    <div className="space-y-4" data-testid="link-aggregation-page">
      <PageSectionHost
        pageKey="link_aggregation"
        defs={LINK_AGG_SECTION_DEFS}
        toolbarTitle="链路聚合页布局"
        renderSection={(sectionId) => {
          if (sectionId === 'header_controls') {
            return (
      <section className="sx-card p-4 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[var(--brand-soft)] text-[var(--brand)] flex items-center justify-center shrink-0">
              <GitMerge className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-[var(--ink)]">
                  多网卡链路聚合（多路径调度）
                </h2>
                <span
                  data-testid="mux-status-badge"
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    snap?.running
                      ? 'bg-[var(--green-bg)] text-[var(--green-ink)]'
                      : 'bg-[var(--surface-2)] text-[var(--muted)]'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      snap?.running ? 'bg-[var(--green-ink)]' : 'bg-[var(--muted)]'
                    }`}
                  />
                  {snap?.running
                    ? `运行中 · 127.0.0.1:${snap.activeListenPort ?? cfg?.listenPort ?? 17901}`
                    : '未启动'}
                </span>
              </div>
              <p className="text-xs text-[var(--muted)] mt-0.5">
                基于原生 SOCKS5/HTTP 双协议与源 IP + WinSock <code className="text-[11px]">IP_UNICAST_IF</code> 双重绑定，汇聚多张物理网卡或代理节点，实时感知活跃传输负载与吞吐，避免单卡跑满闲置其他网卡。对外提供出口 <code className="text-[11px]">{MUX_OUTBOUND_NAME}</code>。
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="sx-ctrl-pill">
              <span className="text-xs text-[var(--ink-2)]">聚合引擎</span>
              <ToggleSwitch
                checked={Boolean(snap?.config.enabled)}
                onChange={(v) => void handleToggleMaster(v)}
                ariaLabel="启用链路聚合引擎"
                disabled={saving}
                testId="mux-master-toggle"
              />
            </div>
            {quarantinedCount > 0 && (
              <button
                type="button"
                className="sx-btn text-xs"
                onClick={() => void handleResetQuarantine()}
                data-testid="mux-reset-all-quarantine-btn"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>解除隔离 ({quarantinedCount})</span>
              </button>
            )}
            <button
              type="button"
              className="sx-btn text-xs"
              onClick={() => void refresh(true)}
              disabled={saving}
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>刷新</span>
            </button>
          </div>
        </div>

        {/* KPI Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5">
          <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/45 p-3 min-w-0">
            <div className="text-[11px] text-[var(--muted)]">聚合实时吞吐</div>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm font-semibold tabular-nums text-[var(--ink)]">
              <span className="text-[var(--amber-ink)] whitespace-nowrap">↑ {formatRate(totalUpBps)}</span>
              <span className="text-[var(--brand-text)] whitespace-nowrap">↓ {formatRate(totalDownBps)}</span>
            </div>
          </div>
          <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/45 p-3 min-w-0">
            <div className="text-[11px] text-[var(--muted)]">活跃流 / 大流 (≥{cfg?.heavyFlowThresholdKib ?? 64} KiB)</div>
            <div className="mt-1 text-sm font-semibold tabular-nums text-[var(--ink)]">
              {snap?.totalActiveFlows ?? 0} / <span className="text-[var(--secondary-text)]">{snap?.totalHeavyFlows ?? 0}</span>
            </div>
          </div>
          <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/45 p-3 min-w-0">
            <div className="text-[11px] text-[var(--muted)]">健康 / 隔离支路</div>
            <div className="mt-1 text-sm font-semibold tabular-nums text-[var(--ink)]">
              <span className="text-[var(--green-ink)]">{healthyCount}</span> /{' '}
              <span className={quarantinedCount > 0 ? 'text-[var(--red-ink)]' : 'text-[var(--muted)]'}>
                {quarantinedCount}
              </span>
            </div>
          </div>
          <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/45 p-3 min-w-0">
            <div className="text-[11px] text-[var(--muted)]">Mihomo 注入出口</div>
            <div className="mt-1 text-xs font-mono font-medium text-[var(--ink)] truncate">
              {snap?.outboundProxyName ?? MUX_OUTBOUND_NAME}
            </div>
          </div>
        </div>

        {(errorMsg || snap?.lastError) && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-[var(--red-ink)]/30 bg-[var(--red-bg)] px-3 py-2 text-xs text-[var(--red-ink)]"
          >
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{errorMsg ?? snap?.lastError}</span>
          </div>
        )}

        {/* Global Scheduler Settings */}
        {cfg && (
          <div className="space-y-3 pt-2 border-t border-[var(--line)]">
            <div className="grid grid-cols-1 lg:grid-cols-[180px_1fr] gap-3 items-end">
              <div className="space-y-1.5 min-w-0">
                <label htmlFor="mux-port-input" className="text-[11px] font-medium text-[var(--muted)]">
                  本地监听端口（1024–65534）
                </label>
                <input
                  id="mux-port-input"
                  type="number"
                  min={1024}
                  max={65534}
                  value={portText}
                  data-testid="mux-port-input"
                  aria-label="链路聚合本地监听端口"
                  onChange={(e) => {
                    setPortText(e.target.value)
                    setDirty(true)
                    setErrorMsg(null)
                  }}
                  className="sx-input w-full text-xs tabular-nums"
                />
              </div>

              <div className="space-y-1.5 min-w-0">
                <div className="text-[11px] font-medium text-[var(--muted)]">调度算法</div>
                <SegmentedTabs
                  fullWidth
                  wrap
                  value={schedulerVal}
                  onChange={(v) => updateDraft((p) => ({ ...p, scheduler: v }))}
                  options={[
                    { value: 'adaptive_balanced', label: '自适应带宽均衡', testId: 'mux-sched-adaptive' },
                    { value: 'weighted_rr', label: '平滑加权轮询', testId: 'mux-sched-wrr' },
                    { value: 'least_load', label: '最少实时负载', testId: 'mux-sched-least' },
                    { value: 'latency_first', label: '低延迟优先', testId: 'mux-sched-rtt' }
                  ]}
                  ariaLabel="选择聚合调度算法"
                  testId="mux-scheduler-tabs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="space-y-1.5 min-w-0">
                <div className="flex items-center justify-between text-[11px] text-[var(--muted)]">
                  <span>首字节前重试次数</span>
                  <span className="tabular-nums font-medium text-[var(--ink)]">{cfg.failoverRetries} 次</span>
                </div>
                <RangeSlider
                  value={cfg.failoverRetries}
                  min={0}
                  max={5}
                  step={1}
                  onChange={(v) => updateDraft((p) => ({ ...p, failoverRetries: v }))}
                  ariaLabel="首字节前重试次数"
                  testId="mux-retries-slider"
                />
              </div>

              <div className="space-y-1.5 min-w-0">
                <div className="flex items-center justify-between text-[11px] text-[var(--muted)]">
                  <span>故障隔离时长</span>
                  <span className="tabular-nums font-medium text-[var(--ink)]">{cfg.quarantineSecs} 秒</span>
                </div>
                <RangeSlider
                  value={cfg.quarantineSecs}
                  min={3}
                  max={120}
                  step={3}
                  onChange={(v) => updateDraft((p) => ({ ...p, quarantineSecs: v }))}
                  ariaLabel="故障隔离时长"
                  testId="mux-quarantine-slider"
                />
              </div>
            </div>

            <button
              type="button"
              className="flex items-center gap-1.5 text-xs font-medium text-[var(--ink-2)] hover:text-[var(--ink)] bg-transparent border-0 p-0 cursor-pointer"
              aria-expanded={advancedOpen}
              onClick={() => setAdvancedOpen((v) => !v)}
              data-testid="mux-advanced-toggle"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>高级调度与网卡绑定选项</span>
              {advancedOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>

            {advancedOpen && (
              <div
                className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/35 p-3.5 space-y-3"
                data-testid="mux-advanced-panel"
              >
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-[var(--muted)]">
                      <span>连续失败隔离阈值</span>
                      <span className="tabular-nums font-medium text-[var(--ink)]">{cfg.quarantineThreshold ?? 3} 次</span>
                    </div>
                    <RangeSlider
                      value={cfg.quarantineThreshold ?? 3}
                      min={1}
                      max={10}
                      step={1}
                      onChange={(v) => updateDraft((p) => ({ ...p, quarantineThreshold: v }))}
                      ariaLabel="连续失败隔离阈值"
                      testId="mux-q-threshold-slider"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-[var(--muted)]">
                      <span>大流判定阈值</span>
                      <span className="tabular-nums font-medium text-[var(--ink)]">{cfg.heavyFlowThresholdKib ?? 64} KiB</span>
                    </div>
                    <RangeSlider
                      value={cfg.heavyFlowThresholdKib ?? 64}
                      min={16}
                      max={1024}
                      step={16}
                      onChange={(v) => updateDraft((p) => ({ ...p, heavyFlowThresholdKib: v }))}
                      ariaLabel="大流判定阈值"
                      testId="mux-heavy-kib-slider"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-[var(--muted)]">
                      <span>单路拨号超时</span>
                      <span className="tabular-nums font-medium text-[var(--ink)]">{cfg.dialTimeoutMs ?? 4000} ms</span>
                    </div>
                    <RangeSlider
                      value={cfg.dialTimeoutMs ?? 4000}
                      min={1000}
                      max={15000}
                      step={500}
                      onChange={(v) => updateDraft((p) => ({ ...p, dialTimeoutMs: v }))}
                      ariaLabel="单路拨号超时"
                      testId="mux-dial-timeout-slider"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-2 border-t border-[var(--line)]/60">
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--line)]/80 bg-[var(--surface)] px-2.5 py-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium text-[var(--ink)] truncate">严格源 IP 双绑定</div>
                      <div className="text-[10px] text-[var(--muted)] truncate">绑定源 IP + IP_UNICAST_IF</div>
                    </div>
                    <ToggleSwitch
                      checked={cfg.strictSourceBind !== false}
                      onChange={(v) => updateDraft((p) => ({ ...p, strictSourceBind: v }))}
                      ariaLabel="严格源 IP 双绑定"
                      testId="mux-strict-bind-toggle"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--line)]/80 bg-[var(--surface)] px-2.5 py-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium text-[var(--ink)] truncate">跳过无 IPv6 支路</div>
                      <div className="text-[10px] text-[var(--muted)] truncate">避免 AAAA 超时误隔离</div>
                    </div>
                    <ToggleSwitch
                      checked={cfg.skipUnsupportedIpFamily !== false}
                      onChange={(v) => updateDraft((p) => ({ ...p, skipUnsupportedIpFamily: v }))}
                      ariaLabel="跳过无 IPv6 支路"
                      testId="mux-skip-v6-toggle"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--line)]/80 bg-[var(--surface)] px-2.5 py-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium text-[var(--ink)] truncate">UDP ASSOCIATE 聚合</div>
                      <div className="text-[10px] text-[var(--muted)] truncate">支持 QUIC/游戏 UDP 转发</div>
                    </div>
                    <ToggleSwitch
                      checked={cfg.udpRelayEnabled !== false}
                      onChange={(v) => updateDraft((p) => ({ ...p, udpRelayEnabled: v }))}
                      ariaLabel="UDP ASSOCIATE 聚合"
                      testId="mux-udp-toggle"
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--line)]/80 bg-[var(--surface)] px-2.5 py-2">
                    <div className="min-w-0">
                      <div className="text-[11px] font-medium text-[var(--ink)] truncate">自动刷新物理网卡</div>
                      <div className="text-[10px] text-[var(--muted)] truncate">热插拔即时识别</div>
                    </div>
                    <ToggleSwitch
                      checked={cfg.autoRefreshNics !== false}
                      onChange={(v) => updateDraft((p) => ({ ...p, autoRefreshNics: v }))}
                      ariaLabel="自动刷新物理网卡"
                      testId="mux-auto-nic-toggle"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </section>
            )
          }

          if (sectionId === 'live_nics') {
            return (
      <section className="sx-card p-4 space-y-2.5" data-testid="mux-live-nics-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Activity className="w-4 h-4 text-[var(--brand)]" />
            <h3 className="text-sm font-semibold text-[var(--ink)]">
              活跃物理网卡实时监测（{snap?.availableNics.length ?? 0}）
            </h3>
            {autoRefreshNics && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--green-bg)] px-2 py-0.5 text-[10px] font-medium text-[var(--green-ink)]">
                每 {nicIntervalSecs}s 自动刷新
              </span>
            )}
            {lastNicRefreshAt && (
              <span className="text-[10px] tabular-nums text-[var(--muted)]">
                最近探测 {lastNicRefreshAt}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-[var(--muted)]">刷新间隔</span>
            <div className="w-[88px]">
              <CSelect
                value={String(nicIntervalSecs)}
                options={[
                  { value: '2', label: '2 秒' },
                  { value: '3', label: '3 秒' },
                  { value: '5', label: '5 秒' },
                  { value: '10', label: '10 秒' }
                ]}
                onChange={(val) =>
                  updateDraft((p) => ({ ...p, nicRefreshIntervalSecs: Number(val) || 3 }))
                }
                ariaLabel="物理网卡自动刷新间隔"
              />
            </div>
          </div>
        </div>
        {(snap?.availableNics ?? []).length === 0 ? (
          <div className="text-xs text-[var(--muted)] py-2">暂未检测到已连接的物理网卡</div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {(snap?.availableNics ?? []).map((n) => {
              const key = `${n.ifIndex}:${n.alias}`
              const isNew = recentNicChanges.includes(key)
              const added = Boolean(
                cfg?.legs.some(
                  (l) => l.mode === 'direct' && (l.ifIndex === n.ifIndex || l.nicAlias === n.alias)
                )
              )
              return (
                <div
                  key={key}
                  className={`rounded-xl border px-3 py-2 flex items-center justify-between gap-2 ${
                    isNew
                      ? 'border-[var(--brand)] bg-[var(--brand-soft)]/50'
                      : 'border-[var(--line)] bg-[var(--surface-2)]/35'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-[var(--ink)]">
                      <span className="truncate">{n.alias}</span>
                      <span className="text-[10px] font-mono text-[var(--muted)] shrink-0">#{n.ifIndex}</span>
                      {n.linkSpeedMbps ? (
                        <span className="text-[10px] tabular-nums text-[var(--brand-text)] shrink-0">
                          {n.linkSpeedMbps} Mbps
                        </span>
                      ) : null}
                    </div>
                    <div className="text-[10px] font-mono text-[var(--muted)] truncate">
                      {n.ipv4 || '无 IPv4'}
                      {n.ipv6 ? ` · IPv6` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="sx-btn text-[11px] min-h-[26px] px-2 py-0.5 shrink-0"
                    disabled={added}
                    onClick={() => handleAddSingleNic(n)}
                  >
                    {added ? '已加入' : '加入'}
                  </button>
                </div>
              )
            })}
          </div>
        )}
      </section>
            )
          }

          if (sectionId === 'benchmark_card') {
            return (
      <section className="sx-card p-4 space-y-3" data-testid="mux-benchmark-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[var(--ink)]">隔离多线程负载均衡压测</h3>
            <p className="text-[11px] text-[var(--muted)]">
              在独立本地回环实例上向同一目标并发发送大数据流，检验各支路流数、字节分布、实测吞吐与 Jain 公平度指数（1.000 为完全均衡）。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="w-[96px]">
              <CSelect
                value={String(selftestStreams)}
                options={[
                  { value: '8', label: '8 线程' },
                  { value: '16', label: '16 线程' },
                  { value: '32', label: '32 线程' }
                ]}
                onChange={(v) => setSelftestStreams(Number(v) || 16)}
                ariaLabel="压测并发线程数"
              />
            </div>
            <div className="w-[104px]">
              <CSelect
                value={String(selftestPayloadKib)}
                options={[
                  { value: '64', label: '64 KiB' },
                  { value: '256', label: '256 KiB' },
                  { value: '512', label: '512 KiB' }
                ]}
                onChange={(v) => setSelftestPayloadKib(Number(v) || 256)}
                ariaLabel="单线程压测数据量"
              />
            </div>
            <button
              type="button"
              className={`sx-btn text-xs ${dirty ? '' : 'sx-btn-primary'}`}
              onClick={() => void handleSelftest()}
              disabled={testing}
              data-testid="mux-selftest-btn"
            >
              <Zap className="w-3.5 h-3.5" />
              <span>{testing ? '压测中...' : `${selftestStreams} 线程并发压测`}</span>
            </button>
          </div>
        </div>

        {selftest && (
          <div
            className="rounded-xl border border-[var(--brand-line)] bg-[var(--brand-soft)]/25 p-3 space-y-2.5"
            data-testid="mux-selftest-result"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-[var(--ink)]">
                <CheckCircle2 className="w-4 h-4 text-[var(--green-ink)]" />
                <span>
                  {selftest.succeededStreams}/{selftest.totalStreams} 线程成功 · {selftest.elapsedMs} ms
                </span>
                {typeof selftest.fairnessIndex === 'number' && selftest.fairnessIndex > 0 && (
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-medium tabular-nums ${
                      selftest.fairnessIndex >= 0.9
                        ? 'bg-[var(--green-bg)] text-[var(--green-ink)]'
                        : 'bg-[var(--amber-bg)] text-[var(--amber-ink)]'
                    }`}
                  >
                    公平度 {selftest.fairnessIndex.toFixed(3)}
                  </span>
                )}
                {selftest.aggregateBps ? (
                  <span className="text-[11px] font-normal tabular-nums text-[var(--brand-text)]">
                    聚合 {formatRate(selftest.aggregateBps)}
                  </span>
                ) : null}
              </div>
              <span className="text-[11px] text-[var(--muted)]">{selftest.detail}</span>
            </div>
            <div className="space-y-1.5">
              {Object.entries(selftest.perLegStreams).map(([legId, count]) => {
                const legBytes = selftest.perLegBytes?.[legId] ?? 0
                const totalBytes = selftest.totalBytes ?? 0
                const pct =
                  totalBytes > 0
                    ? Math.round((legBytes / totalBytes) * 100)
                    : selftest.totalStreams > 0
                      ? Math.round((count / selftest.totalStreams) * 100)
                      : 0
                const label = draft?.legs.find((l) => l.id === legId)?.label ?? legId
                return (
                  <div key={legId} className="flex items-center gap-2.5 text-xs">
                    <span className="w-32 shrink-0 truncate text-[var(--ink-2)]">{label}</span>
                    <div className="flex-1 h-2.5 rounded-full bg-[var(--surface-2)] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[var(--brand)] transition-all duration-300"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                    <span className="w-40 shrink-0 text-right tabular-nums text-[var(--muted)]">
                      {count} 流 · {legBytes > 0 ? `${formatBytes(legBytes)} ` : ''}({pct}%)
                    </span>
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </section>
            )
          }

          if (sectionId === 'legs_grid') {
            return (
              <>
      {/* Legs Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2 text-sm font-semibold text-[var(--ink)]">
          <Network className="w-4 h-4 text-[var(--brand)]" />
          <span>聚合支路列表（{cfg?.legs.length ?? 0}/16）</span>
          {dirty && (
            <span className="text-[11px] font-normal text-[var(--amber-ink)]">有未保存更改</span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="sx-btn text-xs"
            onClick={handleImportNics}
            data-testid="mux-import-nics-btn"
          >
            <Activity className="w-3.5 h-3.5" />
            <span>一键导入活跃物理网卡</span>
          </button>
          <button
            type="button"
            className="sx-btn text-xs"
            onClick={handleAddLeg}
            data-testid="mux-add-leg-btn"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>新增支路</span>
          </button>
          <button
            type="button"
            className="sx-btn sx-btn-primary text-xs"
            onClick={() => void handleSave()}
            disabled={saving || !dirty}
            data-testid="mux-save-btn"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{saving ? '保存中...' : '保存并应用'}</span>
          </button>
        </div>
      </div>

      {/* Legs Grid */}
      {!cfg || cfg.legs.length === 0 ? (
        <section className="sx-card p-8 text-center text-xs text-[var(--muted)]">
          暂无聚合支路，点击「一键导入活跃物理网卡」或「新增支路」添加多网卡直出或代理节点线路。
        </section>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
          {cfg.legs.map((leg) => {
            const rt = runtimeById.get(leg.id)
            const isQuarantined = Boolean(rt && rt.quarantinedUntilMs > nowMs)
            const qSecsLeft = isQuarantined && rt
              ? Math.max(1, Math.ceil((rt.quarantinedUntilMs - nowMs) / 1000))
              : 0
            const selectedNicVal = nicOptions.some((o) => o.value === `${leg.ifIndex}|${leg.nicAlias}`)
              ? `${leg.ifIndex}|${leg.nicAlias}`
              : (nicOptions[0]?.value ?? '')
            const legLiveBps = (rt?.upBps ?? 0) + (rt?.downBps ?? 0)
            const sharePct = totalLiveBps > 0 ? Math.round((legLiveBps / totalLiveBps) * 100) : 0

            return (
              <section
                key={leg.id}
                data-testid={`mux-leg-card-${leg.id}`}
                className="sx-card p-4 h-full flex flex-col justify-between gap-3"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <ToggleSwitch
                        checked={leg.enabled}
                        onChange={(enabled) =>
                          updateDraft((p) => ({
                            ...p,
                            legs: p.legs.map((x) => (x.id === leg.id ? { ...x, enabled } : x))
                          }))
                        }
                        ariaLabel={`启用支路 ${leg.label}`}
                        testId={`mux-leg-toggle-${leg.id}`}
                      />
                      <input
                        type="text"
                        value={leg.label}
                        maxLength={64}
                        onChange={(e) =>
                          updateDraft((p) => ({
                            ...p,
                            legs: p.legs.map((x) =>
                              x.id === leg.id ? { ...x, label: e.target.value } : x
                            )
                          }))
                        }
                        className="sx-input text-xs font-medium min-w-0 flex-1"
                        aria-label={`支路名称 ${leg.id}`}
                      />
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {!leg.enabled ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[11px] text-[var(--muted)]">
                          已停用
                        </span>
                      ) : isQuarantined ? (
                        <>
                          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--red-bg)] px-2 py-0.5 text-[11px] font-medium tabular-nums text-[var(--red-ink)]">
                            <ShieldAlert className="w-3 h-3" />
                            隔离 {qSecsLeft}s
                          </span>
                          <button
                            type="button"
                            className="sx-btn text-[11px] min-h-[24px] px-2 py-0.5"
                            onClick={() => void handleResetQuarantine(leg.id)}
                          >
                            恢复
                          </button>
                        </>
                      ) : rt?.connected ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--green-bg)] px-2 py-0.5 text-[11px] font-medium text-[var(--green-ink)]">
                          健康
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[11px] text-[var(--muted)]">
                          待命
                        </span>
                      )}
                      <button
                        type="button"
                        className="sx-btn px-2 py-1 text-xs text-[var(--red-ink)] hover:bg-[var(--red-bg)]"
                        aria-label={`删除支路 ${leg.label || '未命名'}`}
                        onClick={() =>
                          updateDraft((p) => ({
                            ...p,
                            legs: p.legs.filter((x) => x.id !== leg.id)
                          }))
                        }
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div className="space-y-1">
                      <div className="text-[11px] text-[var(--muted)]">出站模式</div>
                      <CSelect
                        value={leg.mode === 'proxy' ? 'proxy' : 'direct'}
                        options={[
                          { value: 'direct', label: '物理网卡直出 (IP_UNICAST_IF)' },
                          { value: 'proxy', label: '代理节点分流' }
                        ]}
                        onChange={(mode) =>
                          updateDraft((p) => ({
                            ...p,
                            legs: p.legs.map((x) =>
                              x.id === leg.id
                                ? {
                                    ...x,
                                    mode,
                                    proxyName:
                                      mode === 'proxy' && !x.proxyName
                                        ? (proxyOutboundOptions[0]?.value ?? '')
                                        : x.proxyName
                                  }
                                : x
                            )
                          }))
                        }
                        ariaLabel={`支路 ${leg.label} 出站模式`}
                      />
                    </div>

                    {leg.mode === 'proxy' ? (
                      <div className="space-y-1">
                        <div className="text-[11px] text-[var(--muted)]">代理目标（已禁用内置/自环出口）</div>
                        <CSelect
                          value={leg.proxyName}
                          options={proxyOutboundOptions}
                          searchable
                          wrapLabels
                          minMenuWidth={300}
                          onOpenChange={(isOpen) => {
                            if (isOpen) {
                              void testGroup(
                                '__all__',
                                proxyOutboundOptions
                                  .filter((o) => Boolean(o.onAction))
                                  .map((o) => o.value),
                                { silent: true, autoOpenCooldownMs: 2500 }
                              )
                            }
                          }}
                          headerAction={
                            <button
                              type="button"
                              className="sx-btn-sm text-[11px] whitespace-nowrap"
                              disabled={Boolean(testingGroups['__all__'])}
                              onMouseDown={(e) => e.preventDefault()}
                              onClick={(e) => {
                                e.stopPropagation()
                                void testGroup(
                                  '__all__',
                                  proxyOutboundOptions
                                    .filter((o) => Boolean(o.onAction))
                                    .map((o) => o.value)
                                )
                              }}
                            >
                              <Zap className={`w-3 h-3 ${testingGroups['__all__'] ? 'animate-pulse text-[var(--brand-text)]' : ''}`} />
                              <span>{testingGroups['__all__'] ? '测速中...' : '全部测速'}</span>
                            </button>
                          }
                          placeholder="选择节点或策略组"
                          onChange={(proxyName) =>
                            updateDraft((p) => ({
                              ...p,
                              legs: p.legs.map((x) => (x.id === leg.id ? { ...x, proxyName } : x))
                            }))
                          }
                          ariaLabel={`支路 ${leg.label} 代理目标`}
                        />
                      </div>
                    ) : (
                      <div className="space-y-1">
                        <div className="text-[11px] text-[var(--muted)]">绑定物理网卡</div>
                        <CSelect
                          value={selectedNicVal}
                          options={nicOptions}
                          placeholder="未检测到物理网卡"
                          onChange={(val) => {
                            const [idxStr, ...rest] = val.split('|')
                            const ifIndex = Number(idxStr) || 0
                            const nicAlias = rest.join('|')
                            updateDraft((p) => ({
                              ...p,
                              legs: p.legs.map((x) =>
                                x.id === leg.id ? { ...x, ifIndex, nicAlias } : x
                              )
                            }))
                          }}
                          ariaLabel={`支路 ${leg.label} 绑定网卡`}
                        />
                      </div>
                    )}
                  </div>

                  {leg.mode === 'direct' && (rt?.ipv4 || rt?.ipv6 || rt?.linkSpeedMbps || (rt?.resolvedIfIndex && rt.resolvedIfIndex !== leg.ifIndex)) && (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] font-mono text-[var(--muted)]">
                      {rt?.ipv4 && <span>IPv4 {rt.ipv4}</span>}
                      {rt?.ipv6 && <span className="truncate max-w-[200px]">IPv6 {rt.ipv6}</span>}
                      {rt?.linkSpeedMbps ? <span>{rt.linkSpeedMbps} Mbps</span> : null}
                      {rt?.resolvedIfIndex && rt.resolvedIfIndex !== leg.ifIndex ? (
                        <span className="text-[var(--brand-text)]">已自动重绑定 #{rt.resolvedIfIndex}</span>
                      ) : null}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-[1fr_110px_110px] gap-2.5 items-end">
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[11px] text-[var(--muted)]">
                        <span>调度权重</span>
                        <span className="tabular-nums font-medium text-[var(--ink)]">{leg.weight}</span>
                      </div>
                      <RangeSlider
                        value={leg.weight}
                        min={1}
                        max={20}
                        step={1}
                        onChange={(weight) =>
                          updateDraft((p) => ({
                            ...p,
                            legs: p.legs.map((x) => (x.id === leg.id ? { ...x, weight } : x))
                          }))
                        }
                        ariaLabel={`支路 ${leg.label} 权重`}
                        testId={`mux-leg-weight-${leg.id}`}
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="text-[11px] text-[var(--muted)]">角色</div>
                      <CSelect
                        value={leg.role === 'backup' ? 'backup' : 'primary'}
                        options={[
                          { value: 'primary', label: '主用' },
                          { value: 'backup', label: '备用' }
                        ]}
                        onChange={(role) =>
                          updateDraft((p) => ({
                            ...p,
                            legs: p.legs.map((x) => (x.id === leg.id ? { ...x, role } : x))
                          }))
                        }
                        ariaLabel={`支路 ${leg.label} 角色`}
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor={`mux-cap-${leg.id}`} className="text-[11px] text-[var(--muted)]">
                        并发上限(0不限)
                      </label>
                      <input
                        id={`mux-cap-${leg.id}`}
                        type="number"
                        min={0}
                        max={256}
                        value={leg.maxActiveFlows ?? 0}
                        onChange={(e) =>
                          updateDraft((p) => ({
                            ...p,
                            legs: p.legs.map((x) =>
                              x.id === leg.id
                                ? {
                                    ...x,
                                    maxActiveFlows: Math.min(256, Math.max(0, Math.trunc(Number(e.target.value) || 0)))
                                  }
                                : x
                            )
                          }))
                        }
                        className="sx-input w-full text-xs tabular-nums"
                      />
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5 pt-2 border-t border-[var(--line)]/70">
                  {totalLiveBps > 0 && (
                    <div className="h-1.5 rounded-full bg-[var(--surface-2)] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[var(--brand)] transition-all duration-300"
                        style={{ width: `${sharePct}%` }}
                      />
                    </div>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums text-[var(--muted)]">
                    <div className="flex items-center gap-3">
                      <span className="text-[var(--amber-ink)]">↑ {formatRate(rt?.upBps ?? 0)}</span>
                      <span className="text-[var(--brand-text)]">↓ {formatRate(rt?.downBps ?? 0)}</span>
                      <span>
                        累计 {formatBytes((rt?.totalTxBytes ?? 0) + (rt?.totalRxBytes ?? 0))}
                      </span>
                      {totalLiveBps > 0 && (
                        <span className="text-[var(--brand-text)]">占比 {sharePct}%</span>
                      )}
                    </div>
                    <div className="flex items-center gap-3">
                      <span>传输 {rt?.transferringFlows ?? 0}/{rt?.activeFlows ?? 0}</span>
                      <span>大流 {rt?.heavyFlows ?? 0}</span>
                      <span>RTT {rt?.ewmaRttMs != null ? `${rt.ewmaRttMs} ms` : '--'}</span>
                    </div>
                  </div>
                </div>
              </section>
            )
          })}
        </div>
      )}
              </>
            )
          }

          return null
        }}
      />
    </div>
  )
}
