import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Copy,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useContextMenu } from './ContextMenu'
import { CSelect, type CSelectOption } from './CSelect'
import { SegmentedTabs } from './SegmentedTabs'
import { ToggleSwitch } from './ToggleSwitch'
import { api } from '../services/api'
import { copyTextWithFallback } from '../utils/clipboard'
import type { NicMetricEntry, NicMetricsSnapshot } from '../types/sparklex'

type MetricFamily = 'ipv4' | 'both' | 'ipv6'

interface NicMetricCardProps {
  onNotify: (kind: 'ok' | 'err' | 'info', msg: string) => void
}

interface RowDraft {
  v4: string
  v4Auto: boolean
  v6: string
  v6Auto: boolean
}

function getEffectiveMetric(entry: NicMetricEntry, family: MetricFamily): number {
  if (family === 'ipv6') return entry.ipv6Metric ?? 9999
  return entry.ipv4Metric ?? entry.ipv6Metric ?? 9999
}

export function NicMetricCard({ onNotify }: NicMetricCardProps) {
  const { openContextMenu } = useContextMenu()
  const [snap, setSnap] = useState<NicMetricsSnapshot | null>(null)
  const [loading, setLoading] = useState(false)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [family, setFamily] = useState<MetricFamily>('ipv4')
  const [showAllAdapters, setShowAllAdapters] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [swapA, setSwapA] = useState<string>('')
  const [swapB, setSwapB] = useState<string>('')
  const [drafts, setDrafts] = useState<Record<number, RowDraft>>({})
  const [errMsg, setErrMsg] = useState<string | null>(null)

  const syncDrafts = useCallback((items: NicMetricEntry[]) => {
    setDrafts(() => {
      const next: Record<number, RowDraft> = {}
      for (const item of items) {
        next[item.ifIndex] = {
          v4: item.ipv4Metric ? String(item.ipv4Metric) : '25',
          v4Auto: item.ipv4Automatic,
          v6: item.ipv6Metric ? String(item.ipv6Metric) : '25',
          v6Auto: item.ipv6Automatic
        }
      }
      return next
    })
  }, [])

  const loadMetrics = useCallback(
    async (silent = false) => {
      setLoading(true)
      setErrMsg(null)
      try {
        const res = await api.listNicMetrics()
        setSnap(res)
        syncDrafts(res.items)
        if (!silent) onNotify('ok', `已刷新 ${res.items.length} 个网络接口跃点信息`)
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        setErrMsg(msg)
        if (!silent) onNotify('err', msg)
      } finally {
        setLoading(false)
      }
    },
    [onNotify, syncDrafts]
  )

  useEffect(() => {
    void loadMetrics(true)
  }, [loadMetrics])

  const visibleItems = useMemo(() => {
    const raw = snap?.items ?? []
    const filtered = showAllAdapters
      ? raw
      : raw.filter((i) => i.connected || i.isPhysical)
    return [...filtered].sort((a, b) => {
      if (a.connected !== b.connected) return a.connected ? -1 : 1
      const ma = getEffectiveMetric(a, family)
      const mb = getEffectiveMetric(b, family)
      if (ma !== mb) return ma - mb
      return a.alias.localeCompare(b.alias)
    })
  }, [family, showAllAdapters, snap?.items])

  useEffect(() => {
    if (visibleItems.length >= 2) {
      if (!swapA || !visibleItems.some((i) => String(i.ifIndex) === swapA)) {
        setSwapA(String(visibleItems[0].ifIndex))
      }
      if (
        !swapB ||
        swapB === swapA ||
        !visibleItems.some((i) => String(i.ifIndex) === swapB)
      ) {
        const candidate = visibleItems.find((i) => String(i.ifIndex) !== (swapA || String(visibleItems[0].ifIndex)))
        if (candidate) setSwapB(String(candidate.ifIndex))
      }
    }
  }, [swapA, swapB, visibleItems])

  const swapOptions = useMemo<CSelectOption[]>(
    () =>
      visibleItems.map((i) => {
        const m = family === 'ipv6' ? i.ipv6Metric : i.ipv4Metric
        return {
          value: String(i.ifIndex),
          label: `${i.alias} (#${i.ifIndex})`,
          badge: m !== null && m !== undefined ? `${m}` : 'N/A',
          hint: i.ipv4 || i.description
        }
      }),
    [family, visibleItems]
  )

  const handleSetMetric = async (
    ifIndex: number,
    targetFamily: MetricFamily,
    metric: number | null,
    label: string
  ) => {
    setBusyKey(`set-${ifIndex}-${targetFamily}`)
    setErrMsg(null)
    try {
      const next = await api.setNicMetric(ifIndex, targetFamily, metric)
      setSnap(next)
      syncDrafts(next.items)
      onNotify('ok', label)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setErrMsg(msg)
      onNotify('err', msg)
    } finally {
      setBusyKey(null)
    }
  }

  const handleSwap = async (idxA: number, idxB: number, label: string) => {
    if (!idxA || !idxB || idxA === idxB) {
      onNotify('info', '请选择两块不同的网卡进行跃点对调')
      return
    }
    setBusyKey(`swap-${idxA}-${idxB}`)
    setErrMsg(null)
    try {
      const next = await api.swapNicMetrics(idxA, idxB, family)
      setSnap(next)
      syncDrafts(next.items)
      onNotify('ok', label)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setErrMsg(msg)
      onNotify('err', msg)
    } finally {
      setBusyKey(null)
    }
  }

  const handleSetHighest = async (entry: NicMetricEntry) => {
    const others = visibleItems.filter((x) => x.ifIndex !== entry.ifIndex && x.connected)
    const minOther = others.reduce(
      (acc, cur) => Math.min(acc, getEffectiveMetric(cur, family)),
      25
    )
    const targetMetric = Math.max(1, minOther > 5 ? minOther - 5 : 1)
    await handleSetMetric(
      entry.ifIndex,
      family,
      targetMetric,
      `已将「${entry.alias}」设为最高优先级 (跃点 ${targetMetric})`
    )
  }

  const handleRestoreAllAuto = async () => {
    if (visibleItems.length === 0) return
    setBusyKey('restore-all')
    setErrMsg(null)
    try {
      let latest: NicMetricsSnapshot | null = null
      for (const item of visibleItems) {
        latest = await api.setNicMetric(item.ifIndex, family, null)
      }
      if (latest) {
        setSnap(latest)
        syncDrafts(latest.items)
      }
      onNotify('ok', '已将当前列表网卡恢复为 Windows 自动跃点')
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setErrMsg(msg)
      onNotify('err', msg)
    } finally {
      setBusyKey(null)
    }
  }

  const handleApplyAdvancedRow = async (entry: NicMetricEntry) => {
    const d = drafts[entry.ifIndex]
    if (!d) return
    const parseVal = (raw: string, auto: boolean, label: string): number | null | 'err' => {
      if (auto) return null
      const n = Number(raw.trim())
      if (!Number.isInteger(n) || n < 1 || n > 9999) {
        setErrMsg(`${entry.alias} 的 ${label} 跃点数必须是 1–9999 之间的整数`)
        return 'err'
      }
      return n
    }
    const v4 = parseVal(d.v4, d.v4Auto, 'IPv4')
    if (v4 === 'err') return
    const v6 = parseVal(d.v6, d.v6Auto, 'IPv6')
    if (v6 === 'err') return

    setBusyKey(`adv-${entry.ifIndex}`)
    setErrMsg(null)
    try {
      let latest: NicMetricsSnapshot | null = null
      if (entry.hasIpv4) {
        latest = await api.setNicMetric(entry.ifIndex, 'ipv4', v4)
      }
      if (entry.hasIpv6) {
        latest = await api.setNicMetric(entry.ifIndex, 'ipv6', v6)
      }
      if (latest) {
        setSnap(latest)
        syncDrafts(latest.items)
      }
      onNotify('ok', `已更新「${entry.alias}」自定义跃点设置`)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      setErrMsg(msg)
      onNotify('err', msg)
    } finally {
      setBusyKey(null)
    }
  }

  const buildNetshCommand = (entry: NicMetricEntry, targetFamily: 'ipv4' | 'ipv6', val: string, auto: boolean) => {
    const metricArg = auto ? 'auto' : val.trim() || '25'
    return `netsh interface ${targetFamily} set interface ${entry.ifIndex} metric=${metricArg}`
  }

  const permBadge = snap?.elevated
    ? { label: '管理员已就绪', cls: 'bg-[var(--green-bg)] text-[var(--green-ink)]' }
    : snap?.serviceAvailable
      ? { label: '服务模式可用', cls: 'bg-[var(--brand-soft)] text-[var(--brand-text)]' }
      : { label: '只读预览 · 需提权', cls: 'bg-[var(--amber-bg)] text-[var(--amber-ink)]' }

  return (
    <div className="space-y-3.5" data-testid="nic-metric-card">
      <div className="flex flex-wrap items-start justify-between gap-2.5">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="sx-card-title text-[var(--ink)] flex items-center gap-2">
              <ArrowLeftRight className="w-4 h-4 text-[var(--brand)] shrink-0" /> 网卡跃点与优先级调整
            </h2>
            <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${permBadge.cls}`}>
              <ShieldCheck className="w-3 h-3" />
              {permBadge.label}
            </span>
          </div>
          <p className="text-xs text-[var(--muted)]">
            跃点数越小路由优先级越高；仅调整 IP 接口跃点（绝不禁用或重启网卡）。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2" data-reorder-ignore="true">
          <SegmentedTabs<MetricFamily>
            size="xs"
            ariaLabel="跃点协议族"
            value={family}
            onChange={setFamily}
            options={[
              { value: 'ipv4', label: 'IPv4' },
              { value: 'both', label: 'IPv4+IPv6' },
              { value: 'ipv6', label: 'IPv6' }
            ]}
          />
          <div className="sx-ctrl-pill-sm text-[11px] text-[var(--ink-2)]">
            <ToggleSwitch
              checked={showAllAdapters}
              onChange={setShowAllAdapters}
              ariaLabel="显示虚拟与未连接网卡"
            />
            <span className="whitespace-nowrap leading-none">显示全部网卡</span>
          </div>
          <div className="sx-ctrl-pill-sm text-[11px] text-[var(--ink-2)]">
            <SlidersHorizontal className="w-3 h-3 text-[var(--muted)] shrink-0" />
            <ToggleSwitch
              checked={advancedOpen}
              onChange={setAdvancedOpen}
              ariaLabel="高级跃点编辑"
              testId="nic-metric-advanced-toggle"
            />
            <span className="whitespace-nowrap leading-none">高级选项</span>
          </div>
          <button
            type="button"
            className="sx-btn sx-btn-sm text-xs"
            disabled={loading}
            onClick={() => void loadMetrics(false)}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>刷新</span>
          </button>
        </div>
      </div>

      {errMsg && (
        <div
          role="alert"
          className="rounded-xl border border-[var(--amber-ink)]/30 bg-[var(--amber-bg)] px-3 py-2 text-xs text-[var(--amber-ink)]"
        >
          {errMsg}
        </div>
      )}

      {/* Quick Two-NIC Swap Bar */}
      {visibleItems.length >= 2 && (
        <div
          className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/55 p-3 flex flex-wrap items-center gap-2.5"
          data-reorder-ignore="true"
        >
          <span className="text-xs font-medium text-[var(--ink-2)] shrink-0">快捷跃点对调</span>
          <div className="min-w-[180px] flex-1 max-w-[260px]">
            <CSelect
              value={swapA}
              options={swapOptions}
              onChange={setSwapA}
              ariaLabel="选择对调网卡 A"
              testId="nic-swap-select-a"
            />
          </div>
          <ArrowLeftRight className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />
          <div className="min-w-[180px] flex-1 max-w-[260px]">
            <CSelect
              value={swapB}
              options={swapOptions}
              onChange={setSwapB}
              ariaLabel="选择对调网卡 B"
              testId="nic-swap-select-b"
            />
          </div>
          <button
            type="button"
            data-testid="nic-swap-btn"
            disabled={busyKey !== null || !swapA || !swapB || swapA === swapB}
            onClick={() => void handleSwap(Number(swapA), Number(swapB), '已完成两块网卡的跃点对调')}
            className="sx-btn sx-btn-sm sx-btn-primary text-xs"
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            <span>跃点对调</span>
          </button>
          <button
            type="button"
            data-testid="nic-restore-all-auto-btn"
            disabled={busyKey !== null}
            onClick={() => void handleRestoreAllAuto()}
            className="sx-btn sx-btn-sm text-xs"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>全部恢复自动</span>
          </button>
        </div>
      )}

      {/* Priority Ranked List */}
      <div className="space-y-2" data-reorder-ignore="true">
        {visibleItems.map((entry, idx) => {
          const prev = idx > 0 ? visibleItems[idx - 1] : null
          const next = idx < visibleItems.length - 1 ? visibleItems[idx + 1] : null
          const d = drafts[entry.ifIndex] ?? {
            v4: String(entry.ipv4Metric ?? 25),
            v4Auto: entry.ipv4Automatic,
            v6: String(entry.ipv6Metric ?? 25),
            v6Auto: entry.ipv6Automatic
          }
          const isTop = idx === 0 && entry.connected

          return (
            <div
              key={entry.ifIndex}
              data-testid={`nic-metric-row-${entry.ifIndex}`}
              onContextMenu={(e) => {
                openContextMenu(e, [
                  { kind: 'label', id: `nic-hdr-${entry.ifIndex}`, label: `${entry.alias} (#${entry.ifIndex})` },
                  {
                    id: `nic-up-${entry.ifIndex}`,
                    label: '提升优先级（与上一项对调）',
                    icon: <ArrowUp className="w-3.5 h-3.5" />,
                    disabled: !prev,
                    onSelect: () => {
                      if (prev) void handleSwap(entry.ifIndex, prev.ifIndex, `已提升「${entry.alias}」优先级`)
                    }
                  },
                  {
                    id: `nic-down-${entry.ifIndex}`,
                    label: '降低优先级（与下一项对调）',
                    icon: <ArrowDown className="w-3.5 h-3.5" />,
                    disabled: !next,
                    onSelect: () => {
                      if (next) void handleSwap(entry.ifIndex, next.ifIndex, `已降低「${entry.alias}」优先级`)
                    }
                  },
                  {
                    id: `nic-top-${entry.ifIndex}`,
                    label: '设为最高优先级',
                    onSelect: () => void handleSetHighest(entry)
                  },
                  {
                    id: `nic-auto-${entry.ifIndex}`,
                    label: '恢复自动跃点',
                    icon: <RotateCcw className="w-3.5 h-3.5" />,
                    onSelect: () =>
                      void handleSetMetric(entry.ifIndex, family, null, `已恢复「${entry.alias}」自动跃点`)
                  },
                  { kind: 'separator', id: `nic-sep-${entry.ifIndex}` },
                  {
                    id: `nic-copy-info-${entry.ifIndex}`,
                    label: '复制网卡与 IP 信息',
                    icon: <Copy className="w-3.5 h-3.5" />,
                    onSelect: () => {
                      void copyTextWithFallback(
                        `${entry.alias} (ifIndex=${entry.ifIndex}) IPv4=${entry.ipv4 ?? '-'} Metric=${entry.ipv4Metric ?? '-'}`
                      ).then((ok) => {
                        if (ok) onNotify('ok', '已复制网卡信息')
                      })
                    }
                  },
                  {
                    id: `nic-copy-netsh-${entry.ifIndex}`,
                    label: '复制 netsh 设置命令',
                    onSelect: () => {
                      const cmd = buildNetshCommand(entry, family === 'ipv6' ? 'ipv6' : 'ipv4', d.v4, d.v4Auto)
                      void copyTextWithFallback(cmd).then((ok) => {
                        if (ok) onNotify('ok', '已复制 netsh 命令')
                      })
                    }
                  }
                ])
              }}
              className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/40 p-3 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <span
                    className={`mt-0.5 inline-flex items-center justify-center rounded-lg px-2 py-0.5 text-[11px] font-mono font-semibold shrink-0 ${
                      isTop
                        ? 'bg-[var(--green-bg)] text-[var(--green-ink)]'
                        : 'bg-[var(--surface)] border border-[var(--line)] text-[var(--muted)]'
                    }`}
                  >
                    #{idx + 1}
                    {isTop ? ' 优先' : ''}
                  </span>
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5 sx-row-text">
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          entry.connected ? 'bg-[var(--green-ink)]' : 'bg-[var(--muted)]'
                        }`}
                      />
                      <span className="font-semibold text-[var(--ink)] truncate">{entry.alias}</span>
                      <span className="sx-row-badge px-1.5 py-0.5 rounded bg-[var(--surface)] border border-[var(--line)] text-[var(--muted)]">
                        {entry.isPhysical ? '物理' : '虚拟'}
                      </span>
                      <span className="sx-row-badge font-mono text-[var(--muted)]">
                        #{entry.ifIndex}
                      </span>
                      {entry.linkSpeedMbps ? (
                        <span className="sx-row-badge font-mono text-[var(--muted)]">
                          {entry.linkSpeedMbps >= 1000
                            ? `${(entry.linkSpeedMbps / 1000).toFixed(1)} Gbps`
                            : `${entry.linkSpeedMbps} Mbps`}
                        </span>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-[var(--muted)]">
                      {entry.ipv4 && <span className="font-mono">IPv4 {entry.ipv4}</span>}
                      {entry.description && <span className="truncate max-w-[340px]">{entry.description}</span>}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {entry.hasIpv4 && (
                    <span className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-[var(--surface)] border border-[var(--line)] text-[var(--ink-2)]">
                      v4: {entry.ipv4Metric ?? '-'} ({entry.ipv4Automatic ? '自动' : '手动'})
                    </span>
                  )}
                  {entry.hasIpv6 && (
                    <span className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-[var(--surface)] border border-[var(--line)] text-[var(--ink-2)]">
                      v6: {entry.ipv6Metric ?? '-'} ({entry.ipv6Automatic ? '自动' : '手动'})
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={busyKey !== null || !prev}
                    title="提升优先级（与上一项对调）"
                    aria-label={`提升 ${entry.alias} 优先级`}
                    onClick={() =>
                      prev && void handleSwap(entry.ifIndex, prev.ifIndex, `已提升「${entry.alias}」优先级`)
                    }
                    className="sx-btn sx-btn-sm px-2"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={busyKey !== null || !next}
                    title="降低优先级（与下一项对调）"
                    aria-label={`降低 ${entry.alias} 优先级`}
                    onClick={() =>
                      next && void handleSwap(entry.ifIndex, next.ifIndex, `已降低「${entry.alias}」优先级`)
                    }
                    className="sx-btn sx-btn-sm px-2"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={busyKey !== null || isTop}
                    onClick={() => void handleSetHighest(entry)}
                    className="sx-btn sx-btn-sm text-[11px]"
                  >
                    设为最高
                  </button>
                  <button
                    type="button"
                    disabled={busyKey !== null}
                    onClick={() =>
                      void handleSetMetric(entry.ifIndex, family, null, `已恢复「${entry.alias}」自动跃点`)
                    }
                    className="sx-btn sx-btn-sm text-[11px]"
                  >
                    自动
                  </button>
                </div>
              </div>

              {advancedOpen && (
                <div
                  className="pt-2 border-t border-[var(--line)]/60 flex flex-wrap items-center gap-3 text-[11px]"
                  data-testid={`nic-metric-advanced-${entry.ifIndex}`}
                >
                  {entry.hasIpv4 && (
                    <div className="flex items-center gap-2">
                      <span className="text-[var(--muted)]">IPv4</span>
                      <input
                        type="number"
                        min={1}
                        max={9999}
                        disabled={d.v4Auto}
                        aria-label={`${entry.alias} IPv4 跃点数`}
                        value={d.v4}
                        onChange={(e) =>
                          setDrafts((prevMap) => ({
                            ...prevMap,
                            [entry.ifIndex]: { ...d, v4: e.target.value }
                          }))
                        }
                        className="sx-input w-[84px] py-1 text-xs font-mono tabular-nums"
                      />
                      <ToggleSwitch
                        checked={d.v4Auto}
                        ariaLabel={`${entry.alias} IPv4 自动跃点`}
                        onChange={(checked) =>
                          setDrafts((prevMap) => ({
                            ...prevMap,
                            [entry.ifIndex]: { ...d, v4Auto: checked }
                          }))
                        }
                      />
                      <span className="text-[var(--muted)]">自动</span>
                    </div>
                  )}
                  {entry.hasIpv6 && (
                    <div className="flex items-center gap-2">
                      <span className="text-[var(--muted)]">IPv6</span>
                      <input
                        type="number"
                        min={1}
                        max={9999}
                        disabled={d.v6Auto}
                        aria-label={`${entry.alias} IPv6 跃点数`}
                        value={d.v6}
                        onChange={(e) =>
                          setDrafts((prevMap) => ({
                            ...prevMap,
                            [entry.ifIndex]: { ...d, v6: e.target.value }
                          }))
                        }
                        className="sx-input w-[84px] py-1 text-xs font-mono tabular-nums"
                      />
                      <ToggleSwitch
                        checked={d.v6Auto}
                        ariaLabel={`${entry.alias} IPv6 自动跃点`}
                        onChange={(checked) =>
                          setDrafts((prevMap) => ({
                            ...prevMap,
                            [entry.ifIndex]: { ...d, v6Auto: checked }
                          }))
                        }
                      />
                      <span className="text-[var(--muted)]">自动</span>
                    </div>
                  )}
                  <div className="flex items-center gap-2 ml-auto">
                    <button
                      type="button"
                      className="sx-btn sx-btn-sm text-[11px]"
                      onClick={() => {
                        const cmd = buildNetshCommand(
                          entry,
                          family === 'ipv6' ? 'ipv6' : 'ipv4',
                          family === 'ipv6' ? d.v6 : d.v4,
                          family === 'ipv6' ? d.v6Auto : d.v4Auto
                        )
                        void copyTextWithFallback(cmd).then((ok) =>
                          onNotify(ok ? 'ok' : 'info', ok ? '已复制 netsh 命令' : cmd)
                        )
                      }}
                    >
                      <Copy className="w-3 h-3" />
                      <span>复制命令</span>
                    </button>
                    <button
                      type="button"
                      data-testid={`nic-apply-btn-${entry.ifIndex}`}
                      disabled={busyKey !== null}
                      onClick={() => void handleApplyAdvancedRow(entry)}
                      className="sx-btn sx-btn-sm sx-btn-primary text-[11px]"
                    >
                      应用跃点
                    </button>
                  </div>
                </div>
              )}
            </div>
          )
        })}

        {visibleItems.length === 0 && (
          <div className="rounded-xl border border-dashed border-[var(--line)] p-6 text-center text-xs text-[var(--muted)]">
            {loading ? '正在读取网络接口跃点...' : '未检测到符合条件的网络接口，可开启「显示全部网卡」'}
          </div>
        )}
      </div>
    </div>
  )
}
