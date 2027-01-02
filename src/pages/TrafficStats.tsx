import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import {
  Activity,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BarChart3,
  Layers,
  RefreshCw,
  Search,
  Shield,
  Trash2
} from 'lucide-react'
import { CSelect, type CSelectOption } from '../components/CSelect'
import { FlagText } from '../components/FlagIcon'
import { Modal } from '../components/Modal'
import { ModuleCustomizerPopover } from '../components/ModuleCustomizerPopover'
import { SegmentedTabs } from '../components/SegmentedTabs'
import { usePointerReorder } from '../hooks/usePointerReorder'
import { useDocumentVisible } from '../hooks/useDocumentVisible'
import { api } from '../services/api'
import {
  clearTrafficStatsCache,
  getCachedTrafficStats,
  setCachedTrafficStats
} from '../services/runtimeWarmCache'
import { useAppStore } from '../store/useAppStore'
import { formatBytes, formatSpeed } from '../utils/format'
import {
  DEFAULT_ADVANCED_CUSTOMIZATION,
  DEFAULT_TRAFFIC_TABLE_COLUMNS,
  normalizeAdvancedCustomization,
  type TrafficBucketPoint,
  type TrafficBucketWindow,
  type TrafficStatsReport
} from '../types/sparklex'

const TRAFFIC_WIDGET_DEFS = [
  { id: 'summary_cards', label: '流量汇总指标卡' },
  { id: 'trend_chart', label: '流量与速率双轴趋势图' },
  { id: 'breakdown_table', label: '网卡 / 规则 / 节点 / 应用明细表' }
] as const

const TRAFFIC_COL_DEFS = [
  { id: 'download', label: '下载流量' },
  { id: 'upload', label: '上传流量' },
  { id: 'total', label: '总计与占比' },
  { id: 'connections', label: '连接数' },
  { id: 'avg_speed', label: '平均速率' },
  { id: 'share_ratio', label: '上下行占比' },
  { id: 'meta', label: '连接均量 / 元数据' }
] as const

export { formatBytes }

export type TrafficRangeKey =
  | 'today'
  | 'yesterday'
  | 'last_24h'
  | 'this_month'
  | 'last_month'
  | 'last_30d'

type BreakdownTab = 'rules' | 'proxies' | 'apps' | 'nics'
type TrafficSource = 'nic' | 'proxy' | 'combined'
type SortKey = 'total' | 'download' | 'upload' | 'count' | 'avgSpeed' | 'downRatio' | 'perConn'

const RANGE_OPTIONS: { key: TrafficRangeKey; label: string }[] = [
  { key: 'today', label: '今天' },
  { key: 'yesterday', label: '昨天' },
  { key: 'last_24h', label: '最近 24 小时' },
  { key: 'this_month', label: '本月' },
  { key: 'last_month', label: '上月' },
  { key: 'last_30d', label: '最近 30 天' }
]

export function toHourEpoch(ms: number): number {
  return Math.floor(ms / 3_600_000)
}

export function buildRangeWindows(
  range: TrafficRangeKey,
  nowDate = new Date()
): TrafficBucketWindow[] {
  const year = nowDate.getFullYear()
  const month = nowDate.getMonth()
  const day = nowDate.getDate()

  if (range === 'today' || range === 'yesterday') {
    const offsetDay = range === 'yesterday' ? -1 : 0
    const startDate = new Date(year, month, day + offsetDay, 0, 0, 0, 0)
    const startHour = toHourEpoch(startDate.getTime())
    return Array.from({ length: 24 }, (_, h) => {
      const hourStart = startHour + h
      return {
        startHourEpoch: hourStart,
        endHourEpoch: hourStart + 1,
        label: `${String(h).padStart(2, '0')}:00`
      }
    })
  }

  if (range === 'last_24h') {
    const currentHourStart = new Date(
      year,
      month,
      day,
      nowDate.getHours(),
      0,
      0,
      0
    ).getTime()
    const currentHourEpoch = toHourEpoch(currentHourStart)
    const firstHourEpoch = currentHourEpoch - 23
    return Array.from({ length: 24 }, (_, idx) => {
      const hEpoch = firstHourEpoch + idx
      const dt = new Date(hEpoch * 3_600_000)
      return {
        startHourEpoch: hEpoch,
        endHourEpoch: hEpoch + 1,
        label: `${String(dt.getHours()).padStart(2, '0')}:00`
      }
    })
  }

  if (range === 'this_month') {
    const daysCount = day
    return Array.from({ length: daysCount }, (_, i) => {
      const dStart = new Date(year, month, i + 1, 0, 0, 0, 0)
      const dEnd = new Date(year, month, i + 2, 0, 0, 0, 0)
      return {
        startHourEpoch: toHourEpoch(dStart.getTime()),
        endHourEpoch: toHourEpoch(dEnd.getTime()),
        label: `${month + 1}/${i + 1}`
      }
    })
  }

  if (range === 'last_month') {
    const prevMonthEnd = new Date(year, month, 0)
    const prevYear = prevMonthEnd.getFullYear()
    const prevMonth = prevMonthEnd.getMonth()
    const daysInPrev = prevMonthEnd.getDate()
    return Array.from({ length: daysInPrev }, (_, i) => {
      const dStart = new Date(prevYear, prevMonth, i + 1, 0, 0, 0, 0)
      const dEnd = new Date(prevYear, prevMonth, i + 2, 0, 0, 0, 0)
      return {
        startHourEpoch: toHourEpoch(dStart.getTime()),
        endHourEpoch: toHourEpoch(dEnd.getTime()),
        label: `${prevMonth + 1}/${i + 1}`
      }
    })
  }

  return Array.from({ length: 30 }, (_, i) => {
    const dOffset = i - 29
    const dStart = new Date(year, month, day + dOffset, 0, 0, 0, 0)
    const dEnd = new Date(year, month, day + dOffset + 1, 0, 0, 0, 0)
    return {
      startHourEpoch: toHourEpoch(dStart.getTime()),
      endHourEpoch: toHourEpoch(dEnd.getTime()),
      label: `${dStart.getMonth() + 1}/${dStart.getDate()}`
    }
  })
}

const NICE_UNIT_STEPS = [
  1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 15, 20, 25, 30, 40, 50, 60, 80, 100, 150, 200, 250, 300,
  400, 500, 600, 800, 1024
]

export function computeNiceScaleMax(rawMax: number): number {
  if (!Number.isFinite(rawMax) || rawMax <= 0) return 1024
  let scale = 1
  while (rawMax / scale > 1024) {
    scale *= 1024
  }
  const norm = rawMax / scale
  for (const step of NICE_UNIT_STEPS) {
    if (norm <= step) return step * scale
  }
  return 1024 * scale
}

function getBucketDurationSecs(b: TrafficBucketPoint): number {
  const hrs = Math.max(1, (b.endHourEpoch ?? 0) - (b.startHourEpoch ?? 0))
  return hrs * 3600
}

function getBucketSpeeds(b: TrafficBucketPoint) {
  const secs = getBucketDurationSecs(b)
  const downBps =
    typeof b.avgDownloadBps === 'number' && Number.isFinite(b.avgDownloadBps) && b.avgDownloadBps >= 0
      ? b.avgDownloadBps
      : (b.downloadBytes || 0) / secs
  const upBps =
    typeof b.avgUploadBps === 'number' && Number.isFinite(b.avgUploadBps) && b.avgUploadBps >= 0
      ? b.avgUploadBps
      : (b.uploadBytes || 0) / secs
  const peakDownBps =
    typeof b.peakDownloadBps === 'number' && Number.isFinite(b.peakDownloadBps) && b.peakDownloadBps > 0
      ? b.peakDownloadBps
      : downBps
  const peakUpBps =
    typeof b.peakUploadBps === 'number' && Number.isFinite(b.peakUploadBps) && b.peakUploadBps > 0
      ? b.peakUploadBps
      : upBps
  return { downBps, upBps, peakDownBps, peakUpBps }
}

function buildSmoothCurvePath(pts: Array<{ x: number; y: number }>, minY: number, maxY: number): string {
  if (pts.length === 0) return ''
  if (pts.length === 1) return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`
  const clampY = (y: number) => Math.max(minY, Math.min(maxY, y))
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[Math.max(0, i - 1)]
    const p1 = pts[i]
    const p2 = pts[i + 1]
    const p3 = pts[Math.min(pts.length - 1, i + 2)]
    const cp1x = p1.x + (p2.x - p0.x) / 6
    const cp1y = clampY(p1.y + (p2.y - p0.y) / 6)
    const cp2x = p2.x - (p3.x - p1.x) / 6
    const cp2y = clampY(p2.y - (p3.y - p1.y) / 6)
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`
  }
  return d
}

function StackedTrafficChart({ buckets }: { buckets: TrafficBucketPoint[] }) {
  const chartUid = useId().replace(/[^a-zA-Z0-9]/g, '')
  const containerRef = useRef<HTMLDivElement | null>(null)
  const tooltipRef = useRef<HTMLDivElement | null>(null)
  const [chartWidth, setChartWidth] = useState(720)
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null)
  const [pointerPos, setPointerPos] = useState<{ x: number; y: number } | null>(null)

  useEffect(() => {
    const el = containerRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 120) {
          setChartWidth(Math.floor(entry.contentRect.width))
        }
      }
    })
    ro.observe(el)
    setChartWidth(Math.max(320, Math.floor(el.clientWidth || 720)))
    return () => ro.disconnect()
  }, [])

  const height = 240
  const padLeft = 68
  const padRight = 66
  const padTop = 16
  const padBottom = 28
  const plotW = Math.max(120, chartWidth - padLeft - padRight)
  const plotH = height - padTop - padBottom

  const rawMax = Math.max(
    0,
    ...buckets.map((b) => (b.uploadBytes || 0) + (b.downloadBytes || 0))
  )
  const scaleMax = computeNiceScaleMax(rawMax)
  const bucketSpeeds = useMemo(() => buckets.map(getBucketSpeeds), [buckets])
  const rawSpeedMax = Math.max(
    0,
    ...bucketSpeeds.map((s) => Math.max(s.downBps, s.upBps))
  )
  const speedScaleMax = computeNiceScaleMax(Math.max(16, rawSpeedMax * 1.15))
  const yTicks = [1, 0.75, 0.5, 0.25, 0]

  const count = Math.max(1, buckets.length)
  const colW = plotW / count
  const barW = Math.max(4, Math.min(24, colW * 0.52))
  const labelStride = count > 20 ? Math.ceil(count / 8) : count > 12 ? 2 : 1

  const downPts = bucketSpeeds.map((s, idx) => ({
    x: padLeft + idx * colW + colW / 2,
    y: padTop + plotH * (1 - Math.min(1, s.downBps / speedScaleMax))
  }))
  const upPts = bucketSpeeds.map((s, idx) => ({
    x: padLeft + idx * colW + colW / 2,
    y: padTop + plotH * (1 - Math.min(1, s.upBps / speedScaleMax))
  }))
  const downCurvePath = buildSmoothCurvePath(downPts, padTop, padTop + plotH)
  const upCurvePath = buildSmoothCurvePath(upPts, padTop, padTop + plotH)

  const hoveredBucket = hoveredIdx !== null ? buckets[hoveredIdx] ?? null : null
  const hoveredSpeed = hoveredIdx !== null ? bucketSpeeds[hoveredIdx] ?? null : null
  const anchorX =
    pointerPos !== null
      ? pointerPos.x
      : hoveredIdx !== null
        ? padLeft + hoveredIdx * colW + colW / 2
        : 0
  const anchorY = pointerPos !== null ? pointerPos.y : padTop + 42
  const tipW = tooltipRef.current?.offsetWidth || 236
  const tipH = tooltipRef.current?.offsetHeight || 124
  const rawTipLeft = anchorX + 14 + tipW > chartWidth - 8 ? anchorX - 14 - tipW : anchorX + 14
  const tipLeft = Math.round(Math.max(8, Math.min(rawTipLeft, Math.max(8, chartWidth - tipW - 8))))
  const tipTop = Math.round(
    Math.max(6, Math.min(anchorY - tipH * 0.45, Math.max(6, height - tipH - 6)))
  )

  return (
    <div ref={containerRef} className="relative w-full select-none">
      <svg
        width={chartWidth}
        height={height}
        viewBox={`0 0 ${chartWidth} ${height}`}
        className="w-full h-[240px] overflow-visible"
        onMouseMove={(e) => {
          const rect = containerRef.current?.getBoundingClientRect()
          if (!rect || rect.width <= 0) return
          const x = e.clientX - rect.left
          const y = e.clientY - rect.top
          setPointerPos({ x, y })
          if (x >= padLeft && x <= chartWidth - padRight) {
            const idx = Math.max(0, Math.min(count - 1, Math.floor((x - padLeft) / colW)))
            setHoveredIdx(idx)
          }
        }}
        onMouseLeave={() => {
          setHoveredIdx(null)
          setPointerPos(null)
        }}
      >
        <defs>
          {buckets.map((b, idx) => {
            const total = b.uploadBytes + b.downloadBytes
            if (total <= 0) return null
            let downH = b.downloadBytes > 0 ? Math.max(1.5, (b.downloadBytes / scaleMax) * plotH) : 0
            let upH = b.uploadBytes > 0 ? Math.max(1.5, (b.uploadBytes / scaleMax) * plotH) : 0
            if (downH + upH > plotH) {
              const factor = plotH / (downH + upH)
              downH *= factor
              upH *= factor
            }
            const totalH = Math.min(plotH, Math.max(3, downH + upH))
            const cx = padLeft + idx * colW + (colW - barW) / 2
            const topY = padTop + plotH - totalH
            return (
              <clipPath
                key={`clip-${b.startHourEpoch}-${idx}`}
                id={`bar-clip-${chartUid}-${idx}`}
              >
                <rect x={cx} y={topY} width={barW} height={totalH} rx={3} />
              </clipPath>
            )
          })}
        </defs>

        {yTicks.map((ratio) => {
          const y = padTop + plotH * (1 - ratio)
          const labelVal = scaleMax * ratio
          const speedTickVal = speedScaleMax * ratio
          return (
            <g key={ratio}>
              <line
                x1={padLeft}
                y1={y}
                x2={chartWidth - padRight}
                y2={y}
                stroke="var(--line)"
                strokeDasharray={ratio === 0 ? undefined : '3 3'}
              />
              <text
                x={padLeft - 8}
                y={y + 3.5}
                textAnchor="end"
                fontSize={10}
                fill="var(--muted)"
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                {ratio === 0 ? '0 B' : formatBytes(labelVal)}
              </text>
              {(ratio === 0 || ratio === 0.5 || ratio === 1) && (
                <text
                  x={chartWidth - padRight + 8}
                  y={y + 3.5}
                  textAnchor="start"
                  fontSize={10}
                  fill="var(--muted)"
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {ratio === 0 ? '0 B/s' : formatSpeed(speedTickVal)}
                </text>
              )}
            </g>
          )
        })}

        {buckets.map((b, idx) => {
          const cx = padLeft + idx * colW + (colW - barW) / 2
          const colStart = padLeft + idx * colW
          const total = b.uploadBytes + b.downloadBytes
          const dimmed = hoveredIdx !== null && hoveredIdx !== idx
          const isHovered = hoveredIdx === idx

          let downH = b.downloadBytes > 0 ? Math.max(1.5, (b.downloadBytes / scaleMax) * plotH) : 0
          let upH = b.uploadBytes > 0 ? Math.max(1.5, (b.uploadBytes / scaleMax) * plotH) : 0
          if (downH + upH > plotH) {
            const factor = plotH / (downH + upH)
            downH *= factor
            upH *= factor
          }

          const downY = padTop + plotH - downH
          const upY = downY - upH

          return (
            <g
              key={`${b.startHourEpoch}-${idx}`}
              onMouseEnter={() => setHoveredIdx(idx)}
              className="cursor-pointer"
              style={{
                opacity: dimmed ? 0.34 : 1,
                transition: 'opacity 140ms var(--ease-out)'
              }}
            >
              {isHovered && (
                <rect
                  x={colStart + 1}
                  y={padTop}
                  width={Math.max(2, colW - 2)}
                  height={plotH}
                  rx={4}
                  fill="var(--brand-soft)"
                />
              )}
              {total > 0 && (
                <g clipPath={`url(#bar-clip-${chartUid}-${idx})`}>
                  {downH > 0 && (
                    <rect
                      x={cx}
                      y={downY}
                      width={barW}
                      height={downH}
                      fill="var(--brand)"
                      fillOpacity={0.72}
                    />
                  )}
                  {upH > 0 && (
                    <rect
                      x={cx}
                      y={upY}
                      width={barW}
                      height={upH}
                      fill="var(--amber)"
                      fillOpacity={0.72}
                    />
                  )}
                </g>
              )}
              <rect
                x={colStart}
                y={padTop}
                width={colW}
                height={plotH}
                fill="transparent"
              />
              {idx % labelStride === 0 && (
                <text
                  x={colStart + colW / 2}
                  y={height - 6}
                  textAnchor="middle"
                  fontSize={10}
                  fill={isHovered ? 'var(--ink)' : 'var(--muted)'}
                  fontWeight={isHovered ? 600 : 400}
                >
                  {b.label}
                </text>
              )}
            </g>
          )
        })}

        {/* Speed Curves Overlay */}
        {downCurvePath && (
          <path
            d={downCurvePath}
            fill="none"
            stroke="var(--brand)"
            strokeWidth={2}
            strokeLinecap="round"
            className="pointer-events-none"
          />
        )}
        {upCurvePath && (
          <path
            d={upCurvePath}
            fill="none"
            stroke="var(--amber-ink)"
            strokeWidth={1.75}
            strokeDasharray="4 3"
            strokeLinecap="round"
            className="pointer-events-none"
          />
        )}
        {hoveredIdx !== null && downPts[hoveredIdx] && (
          <circle
            cx={downPts[hoveredIdx].x}
            cy={downPts[hoveredIdx].y}
            r={3.5}
            fill="var(--surface)"
            stroke="var(--brand)"
            strokeWidth={2}
            className="pointer-events-none"
          />
        )}
        {hoveredIdx !== null && upPts[hoveredIdx] && (
          <circle
            cx={upPts[hoveredIdx].x}
            cy={upPts[hoveredIdx].y}
            r={3.5}
            fill="var(--surface)"
            stroke="var(--amber-ink)"
            strokeWidth={2}
            className="pointer-events-none"
          />
        )}
      </svg>

      {hoveredBucket && hoveredSpeed && (
        <div
          ref={tooltipRef}
          data-testid="traffic-chart-tooltip"
          className="sx-traffic-tooltip pointer-events-none absolute z-10 min-w-[224px] rounded-xl px-3 py-2 text-xs shadow-lg"
          style={{
            left: 0,
            top: 0,
            transform: `translate3d(${tipLeft}px, ${tipTop}px, 0)`
          }}
        >
          <div className="font-semibold text-[var(--ink)] mb-1">{hoveredBucket.label}</div>
          <div className="flex items-center justify-between gap-4 text-[var(--ink-2)]">
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-xs bg-[var(--brand)]" /> 下载
            </span>
            <span className="font-mono tabular-nums">
              {formatBytes(hoveredBucket.downloadBytes)} · {formatSpeed(hoveredSpeed.downBps)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-4 text-[var(--ink-2)] mt-0.5">
            <span className="flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-xs bg-[var(--amber)]" /> 上传
            </span>
            <span className="font-mono tabular-nums">
              {formatBytes(hoveredBucket.uploadBytes)} · {formatSpeed(hoveredSpeed.upBps)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-4 border-t mt-1.5 pt-1 font-medium text-[var(--ink)]">
            <span>合计</span>
            <span className="font-mono tabular-nums">
              {formatBytes(hoveredBucket.uploadBytes + hoveredBucket.downloadBytes)}
            </span>
          </div>
          {(hoveredSpeed.peakDownBps > hoveredSpeed.downBps * 1.05 ||
            hoveredSpeed.peakUpBps > hoveredSpeed.upBps * 1.05) && (
            <div className="flex items-center justify-between gap-4 mt-0.5 text-[10px] text-[var(--muted)]">
              <span>峰值速率</span>
              <span className="font-mono tabular-nums">
                ↓ {formatSpeed(hoveredSpeed.peakDownBps)} / ↑ {formatSpeed(hoveredSpeed.peakUpBps)}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function SortIcon({ active, asc }: { active: boolean; asc: boolean }) {
  if (!active) return <ArrowUpDown className="w-3 h-3 opacity-60" />
  return asc ? (
    <ArrowUp className="w-3 h-3 text-[var(--brand)]" />
  ) : (
    <ArrowDown className="w-3 h-3 text-[var(--brand)]" />
  )
}

export function TrafficStatsPage() {
  const {
    settings,
    layoutEditMode,
    processIcons,
    resolveProcessIcon,
    patchAdvanced,
    navigateWithFilter,
    notify
  } = useAppStore()
  const adv = useMemo(
    () => normalizeAdvancedCustomization(settings?.advanced),
    [settings?.advanced]
  )
  const colItems = useMemo(
    () => (adv.trafficTableColumns && adv.trafficTableColumns.length > 0 ? adv.trafficTableColumns : DEFAULT_TRAFFIC_TABLE_COLUMNS),
    [adv.trafficTableColumns]
  )
  const colOrderedIds = useMemo(() => colItems.map((c) => c.id), [colItems])
  const colVisibleIds = useMemo(() => colItems.filter((c) => c.visible).map((c) => c.id), [colItems])
  const colVisibleSet = useMemo(() => new Set(colVisibleIds), [colVisibleIds])
  const trafficOrder = adv.trafficWidgets
  const trafficReorder = usePointerReorder<string>({
    groupId: 'traffic-widgets',
    items: trafficOrder,
    disabled: !layoutEditMode && trafficOrder.length < 2,
    holdMs: layoutEditMode ? 0 : 240,
    slopPx: 6,
    ignoreInteractiveChildren: true,
    onReorder: (next) => {
      void patchAdvanced({ trafficWidgets: next }).catch(() => undefined)
    }
  })
  const visibleTrafficOrder = trafficReorder.previewOrder ?? trafficOrder

  const [range, setRange] = useState<TrafficRangeKey>('today')
  const [source, setSource] = useState<TrafficSource>('nic')
  const [selectedNic, setSelectedNic] = useState<string>('all_physical')
  const [report, setReport] = useState<TrafficStatsReport | null>(() =>
    getCachedTrafficStats('today|nic|all_physical')
  )
  const [loading, setLoading] = useState(() => getCachedTrafficStats('today|nic|all_physical') === null)
  const [tab, setTab] = useState<BreakdownTab>('nics')
  const [query, setQuery] = useState('')
  const [sortKey, setSortKey] = useState<SortKey>('total')
  const [sortAsc, setSortAsc] = useState(false)
  const [confirmClearOpen, setConfirmClearOpen] = useState(false)
  const [clearing, setClearing] = useState(false)
  const reqIdRef = useRef(0)
  const loadedKeyRef = useRef('')
  const prevVisibleRef = useRef(true)
  const docVisible = useDocumentVisible()

  const loadStats = useCallback(async (options?: { silent?: boolean; manual?: boolean }) => {
    const cacheKey = `${range}|${source}|${selectedNic}`
    const cached = getCachedTrafficStats(cacheKey)
    const silent = Boolean(options?.silent)
    const myReqId = ++reqIdRef.current
    if (cached && !options?.manual) {
      setReport(cached)
      setLoading(false)
    } else if (!silent) {
      setLoading(true)
    }
    try {
      const freshWindows = buildRangeWindows(range)
      const data =
        selectedNic === 'all_physical'
          ? await api.getTrafficStats(freshWindows, source)
          : await api.getTrafficStats(freshWindows, source, selectedNic)
      if (reqIdRef.current !== myReqId) return
      setCachedTrafficStats(cacheKey, data)
      setReport(data)
    } catch (e) {
      if (reqIdRef.current === myReqId && !silent && (!cached || Boolean(options?.manual))) {
        notify('err', `读取流量统计失败：${String(e)}`)
      }
    } finally {
      if (reqIdRef.current === myReqId) {
        setLoading(false)
      }
    }
  }, [notify, range, selectedNic, source])

  useEffect(() => {
    const key = `${range}:${source}:${selectedNic}`
    const keyChanged = loadedKeyRef.current !== key
    if (keyChanged) {
      loadedKeyRef.current = key
      void loadStats({ silent: false })
    } else if (!prevVisibleRef.current && docVisible) {
      void loadStats({ silent: true })
    }
    prevVisibleRef.current = docVisible

    if (!docVisible) return
    const timer = window.setInterval(() => {
      void loadStats({ silent: true })
    }, 10000)
    return () => {
      window.clearInterval(timer)
    }
  }, [docVisible, loadStats, range, selectedNic, source])

  useEffect(() => {
    return () => {
      loadedKeyRef.current = ''
      reqIdRef.current += 1
    }
  }, [])

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortAsc((v) => !v)
    } else {
      setSortKey(key)
      setSortAsc(false)
    }
  }

  const nicOptions = useMemo<CSelectOption[]>(() => {
    const opts: CSelectOption[] = [
      { value: 'all_physical', label: '全部物理网卡（默认）', hint: '排除虚拟与 TUN 网卡防双计' },
      { value: 'all_nics', label: '全部网卡（含虚拟 / TUN）', hint: '含虚拟 / TUN，叠加路径流量会并入合计' }
    ]
    const nics = report?.nics ?? []
    for (const n of nics) {
      const badge =
        n.isPhysical === false
          ? n.connected === false
            ? '虚拟·离线'
            : '虚拟'
          : n.connected === false
            ? '离线'
            : '物理'
      opts.push({
        value: n.nicName,
        label: n.nicName,
        badge,
        hint: `↓ ${formatBytes(n.downloadBytes)} / ↑ ${formatBytes(n.uploadBytes)}`
      })
    }
    if (
      selectedNic !== 'all_physical' &&
      selectedNic !== 'all_nics' &&
      !nics.some((n) => n.nicName === selectedNic)
    ) {
      opts.push({
        value: selectedNic,
        label: selectedNic,
        badge: '已选',
        hint: '当前周期暂无新增流量'
      })
    }
    return opts
  }, [report?.nics, selectedNic])

  const nicTableTotalBytes = useMemo(
    () => (report?.nics ?? []).reduce((acc, n) => acc + n.uploadBytes + n.downloadBytes, 0),
    [report?.nics]
  )

  const handleSelectNic = useCallback(
    (nextNic: string) => {
      setSelectedNic(nextNic)
      if (source === 'proxy') setSource('nic')
    },
    [source]
  )

  const toggleNicSelection = (nicName: string) => {
    if (source === 'proxy') {
      setSource('nic')
      setSelectedNic(nicName)
      return
    }
    setSelectedNic((curr) => (curr === nicName ? 'all_physical' : nicName))
  }

  const windowSecs = useMemo(() => {
    const bs = report?.buckets ?? []
    if (bs.length > 0) {
      return bs.reduce((acc, b) => acc + getBucketDurationSecs(b), 0)
    }
    return range === 'today' || range === 'yesterday' || range === 'last_24h' ? 86400 : 30 * 86400
  }, [range, report?.buckets])

  useEffect(() => {
    if (tab !== 'apps' || !report?.apps?.length) return
    for (const a of report.apps.slice(0, 40)) {
      const pName = a.processName?.trim()
      if (!pName) continue
      const key = (a.processPath?.trim() || pName).toLowerCase()
      if (processIcons[key] === undefined && processIcons[pName.toLowerCase()] === undefined) {
        void resolveProcessIcon(a.processPath?.trim() || pName)
      }
    }
  }, [processIcons, report?.apps, resolveProcessIcon, tab])

  const normalizedRows = useMemo(() => {
    if (!report) return []
    const needle = query.trim().toLowerCase()
    const raw =
      tab === 'nics'
        ? (report.nics ?? []).map((n) => {
            const total = n.uploadBytes + n.downloadBytes
            return {
              id: `nic-${n.nicName}`,
              title: n.nicName,
              subtitle:
                n.isPhysical === false
                  ? n.connected === false
                    ? '虚拟 / TUN 网卡（离线）'
                    : '虚拟 / TUN 网卡'
                  : n.connected === false
                    ? '物理网卡（离线）'
                    : '物理网卡累计流量',
              iconKey: '',
              upload: n.uploadBytes,
              download: n.downloadBytes,
              total,
              count: 0,
              avgSpeed: windowSecs > 0 ? total / windowSecs : 0,
              downRatio: total > 0 ? (n.downloadBytes / total) * 100 : 0,
              perConn: 0,
              metaLabel: n.isPhysical === false ? (n.connected === false ? '虚拟·离线' : '虚拟') : n.connected === false ? '物理·离线' : '物理'
            }
          })
        : tab === 'rules'
        ? report.rules.map((r) => {
            const total = r.uploadBytes + r.downloadBytes
            return {
              id: `${r.rule}|${r.action}`,
              title: r.rule,
              subtitle: r.action,
              iconKey: '',
              upload: r.uploadBytes,
              download: r.downloadBytes,
              total,
              count: r.hitCount,
              avgSpeed: windowSecs > 0 ? total / windowSecs : 0,
              downRatio: total > 0 ? (r.downloadBytes / total) * 100 : 0,
              perConn: r.hitCount > 0 ? total / r.hitCount : 0,
              metaLabel: r.hitCount > 0 ? `${formatBytes(total / r.hitCount)}/次` : '—'
            }
          })
        : tab === 'proxies'
          ? report.proxies.map((p) => {
              const total = p.uploadBytes + p.downloadBytes
              return {
                id: p.proxyName,
                title: p.proxyName,
                subtitle: `${p.connectionCount} 次连接`,
                iconKey: '',
                upload: p.uploadBytes,
                download: p.downloadBytes,
                total,
                count: p.connectionCount,
                avgSpeed: windowSecs > 0 ? total / windowSecs : 0,
                downRatio: total > 0 ? (p.downloadBytes / total) * 100 : 0,
                perConn: p.connectionCount > 0 ? total / p.connectionCount : 0,
                metaLabel: p.connectionCount > 0 ? `${formatBytes(total / p.connectionCount)}/连` : '—'
              }
            })
          : report.apps.map((a) => {
              const total = a.uploadBytes + a.downloadBytes
              const iconKey = (a.processPath?.trim() || a.processName || '').toLowerCase()
              return {
                id: a.processName,
                title: a.processName,
                subtitle: a.processPath ?? `${a.connectionCount} 次连接`,
                iconKey,
                upload: a.uploadBytes,
                download: a.downloadBytes,
                total,
                count: a.connectionCount,
                avgSpeed: windowSecs > 0 ? total / windowSecs : 0,
                downRatio: total > 0 ? (a.downloadBytes / total) * 100 : 0,
                perConn: a.connectionCount > 0 ? total / a.connectionCount : 0,
                metaLabel: a.connectionCount > 0 ? `${formatBytes(total / a.connectionCount)}/连` : '—'
              }
            })

    const filtered = needle
      ? raw.filter(
          (row) =>
            row.title.toLowerCase().includes(needle) ||
            row.subtitle.toLowerCase().includes(needle)
        )
      : raw

    return [...filtered].sort((a, b) => {
      const diff = a[sortKey] - b[sortKey]
      return sortAsc ? diff : -diff
    })
  }, [query, report, sortAsc, sortKey, tab, windowSecs])

  const rangeTotalBytes = (report?.totalUploadBytes ?? 0) + (report?.totalDownloadBytes ?? 0)

  const handleConfirmClear = async () => {
    setClearing(true)
    try {
      await api.clearTrafficStats()
      clearTrafficStatsCache()
      setConfirmClearOpen(false)
      notify('ok', '已清空历史流量统计')
      await loadStats({ manual: true })
    } catch (e) {
      notify('err', `清空流量统计失败：${String(e)}`)
    } finally {
      setClearing(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedTabs<TrafficRangeKey>
          value={range}
          onChange={setRange}
          wrap
          ariaLabel="统计周期"
          testId="traffic-range-tabs"
          options={RANGE_OPTIONS.map((opt) => ({ value: opt.key, label: opt.label }))}
        />

        <div className="flex items-center gap-2">
          <ModuleCustomizerPopover
            buttonLabel="模块"
            title="流量统计模块显示与排序"
            items={TRAFFIC_WIDGET_DEFS}
            orderedIds={adv.trafficWidgets}
            visibleIds={adv.trafficWidgets}
            onChangeVisible={(next) => {
              void patchAdvanced({ trafficWidgets: next }).catch(() => undefined)
            }}
            onChangeOrder={(next) => {
              const visibleSet = new Set(adv.trafficWidgets)
              const filtered = next.filter((id) => visibleSet.has(id))
              void patchAdvanced({ trafficWidgets: filtered }).catch(() => undefined)
            }}
            onReset={() => {
              void patchAdvanced({
                trafficWidgets: [...DEFAULT_ADVANCED_CUSTOMIZATION.trafficWidgets]
              }).catch(() => undefined)
            }}
            testId="traffic-customizer"
          />
          <button
            type="button"
            className="sx-btn sx-pressable"
            onClick={() => void loadStats({ manual: true })}
            disabled={loading}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            刷新
          </button>
          <button
            type="button"
            className="sx-btn sx-pressable text-[var(--red-ink)]"
            onClick={() => setConfirmClearOpen(true)}
          >
            <Trash2 className="w-3.5 h-3.5" />
            清空统计
          </button>
        </div>
      </div>

      {/* Data source switcher, PC NIC selector & clickable NIC pills */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedTabs<TrafficSource>
            size="sm"
            role="group"
            ariaLabel="流量统计来源"
            testId="traffic-source-tabs"
            value={source}
            onChange={setSource}
            options={[
              { value: 'nic', label: '电脑网卡流量' },
              { value: 'proxy', label: '代理转发流量' },
              { value: 'combined', label: '全量合并' }
            ]}
          />
          <div className="w-72 max-w-full">
            <CSelect
              value={selectedNic}
              options={nicOptions}
              onChange={handleSelectNic}
              searchable={nicOptions.length > 6}
              ariaLabel="选择电脑网卡"
              testId="traffic-nic-select"
            />
          </div>
          {source === 'proxy' && (
            <span className="text-[11px] text-[var(--muted)]">
              代理模式下不按网卡过滤（选网卡将切回网卡口径）
            </span>
          )}
        </div>
        {(report?.nics ?? []).length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {(report?.nics ?? []).map((n) => {
              const active = source !== 'proxy' && selectedNic === n.nicName
              const stateTag =
                n.isPhysical === false
                  ? n.connected === false
                    ? '（虚拟·离线）'
                    : '（虚拟）'
                  : n.connected === false
                    ? '（离线）'
                    : ''
              return (
                <button
                  key={n.nicName}
                  type="button"
                  aria-pressed={active}
                  title={active ? '点击恢复为全部物理网卡' : `点击仅查看网卡 ${n.nicName}`}
                  onClick={() => toggleNicSelection(n.nicName)}
                  className={`px-2.5 py-0.5 rounded-full border num cursor-pointer transition-colors ${
                    active
                      ? 'bg-[var(--brand-soft)] border-[var(--brand)] text-[var(--brand-text)] font-medium'
                      : 'bg-[var(--surface-2)] border-[var(--line)] text-[var(--ink-2)] hover:border-[var(--brand-line)]'
                  }`}
                >
                  {n.nicName}
                  {stateTag} · ↓ {formatBytes(n.downloadBytes)} / ↑ {formatBytes(n.uploadBytes)}
                </button>
              )
            })}
          </div>
        )}
      </div>

      {(() => {
        const displayNic = report?.selectedNic || selectedNic
        return visibleTrafficOrder.map((widgetId) => {
        const dragProps = trafficReorder.bindDragSource(widgetId)
        const dragCls =
          trafficReorder.draggingId === widgetId
            ? 'cursor-grabbing'
            : layoutEditMode
              ? 'ring-1 ring-dashed ring-[var(--brand)]/50 cursor-grab'
              : ''

        if (widgetId === 'summary_cards') {
          return (
            <div key={widgetId} {...dragProps} className={`grid grid-cols-2 lg:grid-cols-4 gap-3 rounded-xl ${dragCls}`}>
              <div className="sx-card p-3.5">
                <div className="flex items-center justify-between text-xs text-[var(--muted)]">
                  <span>周期总流量</span>
                  <BarChart3 className="w-4 h-4 text-[var(--brand)]" />
                </div>
                <div className="mt-1.5 text-xl font-bold text-[var(--ink)] tabular-nums">
                  {formatBytes(rangeTotalBytes)}
                </div>
              </div>
              <div className="sx-card p-3.5">
                <div className="flex items-center justify-between text-xs text-[var(--muted)]">
                  <span>下载流量</span>
                  <ArrowDown className="w-4 h-4 text-[var(--brand)]" />
                </div>
                <div className="mt-1.5 text-xl font-bold text-[var(--brand-text)] tabular-nums">
                  {formatBytes(report?.totalDownloadBytes ?? 0)}
                </div>
              </div>
              <div className="sx-card p-3.5">
                <div className="flex items-center justify-between text-xs text-[var(--muted)]">
                  <span>上传流量</span>
                  <ArrowUp className="w-4 h-4 text-[var(--amber)]" />
                </div>
                <div className="mt-1.5 text-xl font-bold text-[var(--amber-ink)] tabular-nums">
                  {formatBytes(report?.totalUploadBytes ?? 0)}
                </div>
              </div>
              <div className="sx-card p-3.5">
                <div className="flex items-center justify-between text-xs text-[var(--muted)]">
                  <span>
                    {source === 'nic'
                      ? displayNic === 'all_physical'
                        ? '活跃物理网卡'
                        : displayNic === 'all_nics'
                          ? '活跃网卡（含虚拟）'
                          : '当前选中网卡'
                      : '代理连接累计'}
                  </span>
                  <Activity className="w-4 h-4 text-[var(--green)]" />
                </div>
                <div
                  className={`mt-1.5 font-bold text-[var(--ink)] tabular-nums truncate ${
                    source === 'nic' && displayNic !== 'all_physical' && displayNic !== 'all_nics'
                      ? 'text-base'
                      : 'text-xl'
                  }`}
                  title={
                    source === 'nic' && displayNic !== 'all_physical' && displayNic !== 'all_nics'
                      ? displayNic
                      : undefined
                  }
                >
                  {source === 'nic'
                    ? displayNic === 'all_physical'
                      ? (report?.nics ?? [])
                          .filter((n) => n.isPhysical !== false && n.connected !== false)
                          .length.toLocaleString()
                      : displayNic === 'all_nics'
                        ? (report?.nics ?? []).filter((n) => n.connected !== false).length.toLocaleString()
                        : displayNic
                    : (report?.totalConnections ?? 0).toLocaleString()}
                </div>
              </div>
            </div>
          )
        }

        if (widgetId === 'trend_chart') {
          return (
            <section key={widgetId} {...dragProps} className={`sx-card p-4 space-y-3 ${dragCls}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="sx-card-title text-[var(--ink)]">
                    {source === 'nic'
                      ? displayNic === 'all_physical'
                        ? '电脑网卡流量趋势'
                        : displayNic === 'all_nics'
                          ? '全部网卡流量趋势（含虚拟 / TUN）'
                          : `网卡流量趋势 · ${displayNic}`
                      : source === 'combined'
                        ? displayNic === 'all_physical'
                          ? '全量流量趋势'
                          : displayNic === 'all_nics'
                            ? '全量流量趋势（含虚拟 / TUN）'
                            : `全量流量趋势 · ${displayNic}`
                        : '代理流量趋势'}
                  </h3>
                  <p className="text-[11px] text-[var(--muted)] mt-0.5">
                    {source === 'nic'
                      ? displayNic === 'all_physical'
                        ? '每 2 秒采样物理网卡字节计数（以太网 / Wi-Fi），无需启动托管内核即可观察本机流量'
                        : '已按所选网卡过滤时段趋势与汇总（再次点击已选网卡可切回全部物理网卡）'
                      : source === 'combined'
                        ? '按时段取 max(所选网卡, 代理转发)，避免代理流量经物理网卡被重复计算'
                        : '仅统计经代理线路转发的流量（自动排除直连与本地规则）· 悬停柱状条查看时段明细'}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--muted)]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[var(--brand)]/75" /> 下载量/曲线
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[var(--amber)]/75" /> 上传量/虚线
                  </span>
                </div>
              </div>

              <div data-reorder-ignore="true">
                <StackedTrafficChart buckets={report?.buckets ?? []} />
              </div>
            </section>
          )
        }

        if (widgetId === 'breakdown_table') {
          return (
            <section key={widgetId} {...dragProps} className={`sx-card p-4 space-y-3 ${dragCls}`}>
              <div className="flex flex-wrap items-center justify-between gap-3" data-reorder-ignore="true">
                <SegmentedTabs<BreakdownTab>
                  value={tab}
                  onChange={setTab}
                  ariaLabel="流量明细维度"
                  testId="traffic-breakdown-tabs"
                  options={[
                    {
                      value: 'nics',
                      label: `网卡明细 (${report?.nics?.length ?? 0})`,
                      icon: BarChart3
                    },
                    {
                      value: 'rules',
                      label: `规则明细 (${report?.rules.length ?? 0})`,
                      icon: Shield
                    },
                    {
                      value: 'proxies',
                      label: `代理节点 (${report?.proxies.length ?? 0})`,
                      icon: Layers
                    },
                    {
                      value: 'apps',
                      label: `应用明细 (${report?.apps.length ?? 0})`,
                      icon: Activity
                    }
                  ]}
                />

                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                  <div className="relative flex-1 sm:flex-none sm:w-80">
                    <Search className="w-3.5 h-3.5 text-[var(--muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      data-page-search="true"
                      aria-label="搜索网卡、规则、节点、进程名或应用名"
                      className="sx-input pl-8"
                      placeholder="搜索网卡 / 规则 / 节点 / 进程名 / 应用名..."
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                    />
                  </div>
                  <ModuleCustomizerPopover
                    size="sm"
                    buttonLabel="列显示"
                    title="流量明细表列显示与排序"
                    items={TRAFFIC_COL_DEFS}
                    orderedIds={colOrderedIds}
                    visibleIds={colVisibleIds}
                    onChangeVisible={(next) => {
                      const set = new Set(next)
                      const updated = colItems.map((c) => ({ ...c, visible: set.has(c.id) }))
                      void patchAdvanced({ trafficTableColumns: updated }).catch(() => undefined)
                    }}
                    onChangeOrder={(next) => {
                      const vis = new Set(colVisibleIds)
                      const updated = next.map((cid) => ({ id: cid, visible: vis.has(cid) }))
                      void patchAdvanced({ trafficTableColumns: updated }).catch(() => undefined)
                    }}
                    onReset={() => {
                      void patchAdvanced({
                        trafficTableColumns: DEFAULT_TRAFFIC_TABLE_COLUMNS.map((x) => ({ ...x }))
                      }).catch(() => undefined)
                    }}
                    testId="traffic-columns-customizer"
                  />
                </div>
              </div>

              <div className="overflow-x-auto" data-reorder-ignore="true">
          <table className="w-full min-w-[680px] sx-row-text border-collapse">
            <thead>
              <tr className="border-b text-[var(--muted)] text-left whitespace-nowrap">
                <th className="py-2 pr-3 font-medium">
                  {tab === 'nics'
                    ? '电脑网卡'
                    : tab === 'rules'
                      ? '匹配规则'
                      : tab === 'proxies'
                        ? '出口节点'
                        : '应用 / 进程'}
                </th>
                {colOrderedIds.filter((cid) => colVisibleSet.has(cid)).map((cid) => {
                  if (cid === 'download') {
                    return (
                      <th key={cid} className="py-2 px-2 font-medium text-right whitespace-nowrap" aria-sort={sortKey === 'download' ? (sortAsc ? 'ascending' : 'descending') : 'none'}>
                        <button type="button" className={`inline-flex items-center gap-1 bg-transparent border-0 cursor-pointer font-medium ${sortKey === 'download' ? 'text-[var(--brand-text)]' : 'text-inherit'}`} onClick={() => handleSort('download')}>
                          下载 <SortIcon active={sortKey === 'download'} asc={sortAsc} />
                        </button>
                      </th>
                    )
                  }
                  if (cid === 'upload') {
                    return (
                      <th key={cid} className="py-2 px-2 font-medium text-right whitespace-nowrap" aria-sort={sortKey === 'upload' ? (sortAsc ? 'ascending' : 'descending') : 'none'}>
                        <button type="button" className={`inline-flex items-center gap-1 bg-transparent border-0 cursor-pointer font-medium ${sortKey === 'upload' ? 'text-[var(--brand-text)]' : 'text-inherit'}`} onClick={() => handleSort('upload')}>
                          上传 <SortIcon active={sortKey === 'upload'} asc={sortAsc} />
                        </button>
                      </th>
                    )
                  }
                  if (cid === 'total') {
                    return (
                      <th key={cid} className="py-2 px-2 font-medium text-right whitespace-nowrap" aria-sort={sortKey === 'total' ? (sortAsc ? 'ascending' : 'descending') : 'none'}>
                        <button type="button" className={`inline-flex items-center gap-1 bg-transparent border-0 cursor-pointer font-medium ${sortKey === 'total' ? 'text-[var(--brand-text)]' : 'text-inherit'}`} onClick={() => handleSort('total')}>
                          总计 <SortIcon active={sortKey === 'total'} asc={sortAsc} />
                        </button>
                      </th>
                    )
                  }
                  if (cid === 'connections') {
                    return (
                      <th key={cid} className="py-2 px-2 font-medium text-right whitespace-nowrap" aria-sort={sortKey === 'count' ? (sortAsc ? 'ascending' : 'descending') : 'none'}>
                        <button type="button" className={`inline-flex items-center gap-1 bg-transparent border-0 cursor-pointer font-medium ${sortKey === 'count' ? 'text-[var(--brand-text)]' : 'text-inherit'}`} onClick={() => handleSort('count')}>
                          连接数 <SortIcon active={sortKey === 'count'} asc={sortAsc} />
                        </button>
                      </th>
                    )
                  }
                  if (cid === 'avg_speed') {
                    return (
                      <th key={cid} className="py-2 px-2 font-medium text-right whitespace-nowrap" aria-sort={sortKey === 'avgSpeed' ? (sortAsc ? 'ascending' : 'descending') : 'none'}>
                        <button type="button" className={`inline-flex items-center gap-1 bg-transparent border-0 cursor-pointer font-medium ${sortKey === 'avgSpeed' ? 'text-[var(--brand-text)]' : 'text-inherit'}`} onClick={() => handleSort('avgSpeed')}>
                          平均速率 <SortIcon active={sortKey === 'avgSpeed'} asc={sortAsc} />
                        </button>
                      </th>
                    )
                  }
                  if (cid === 'share_ratio') {
                    return (
                      <th key={cid} className="py-2 px-2 font-medium text-right whitespace-nowrap" aria-sort={sortKey === 'downRatio' ? (sortAsc ? 'ascending' : 'descending') : 'none'}>
                        <button type="button" className={`inline-flex items-center gap-1 bg-transparent border-0 cursor-pointer font-medium ${sortKey === 'downRatio' ? 'text-[var(--brand-text)]' : 'text-inherit'}`} onClick={() => handleSort('downRatio')}>
                          上下行占比 <SortIcon active={sortKey === 'downRatio'} asc={sortAsc} />
                        </button>
                      </th>
                    )
                  }
                  if (cid === 'meta') {
                    return (
                      <th key={cid} className="py-2 pl-2 font-medium text-right whitespace-nowrap" aria-sort={sortKey === 'perConn' ? (sortAsc ? 'ascending' : 'descending') : 'none'}>
                        <button type="button" className={`inline-flex items-center gap-1 bg-transparent border-0 cursor-pointer font-medium ${sortKey === 'perConn' ? 'text-[var(--brand-text)]' : 'text-inherit'}`} onClick={() => handleSort('perConn')}>
                          {tab === 'nics' ? '类型/状态' : '均量/元数据'} <SortIcon active={sortKey === 'perConn'} asc={sortAsc} />
                        </button>
                      </th>
                    )
                  }
                  return null
                })}
              </tr>
            </thead>
            <tbody>
              {normalizedRows.length === 0 ? (
                <tr>
                  <td colSpan={1 + colVisibleIds.length} className="py-8 text-center text-[var(--muted)]">
                    {tab === 'nics'
                      ? '当前周期暂无网卡流量记录'
                      : '当前周期暂无代理流量记录'}
                  </td>
                </tr>
              ) : (
                normalizedRows.map((row) => {
                  const pctBase = tab === 'nics' ? nicTableTotalBytes : rangeTotalBytes
                  const pct =
                    pctBase > 0
                      ? Math.min(100, Math.round((row.total / pctBase) * 1000) / 10)
                      : 0
                  const isNicRow = tab === 'nics'
                  const isNicSelected = isNicRow && source !== 'proxy' && selectedNic === row.title
                  const clickable = !isNicRow && row.title !== '其他（合并项）'
                  const appIconUrl =
                    tab === 'apps'
                      ? processIcons[row.iconKey] ?? processIcons[row.title.toLowerCase()] ?? null
                      : null
                  const navigateRow = () => {
                    if (!clickable) return
                    if (tab === 'apps') navigateWithFilter('connections', row.title)
                    else if (tab === 'rules') navigateWithFilter('rules', row.title)
                    else if (tab === 'proxies') navigateWithFilter('proxies', row.title)
                  }
                  return (
                    <tr
                      key={row.id}
                      role={clickable ? 'button' : undefined}
                      tabIndex={clickable ? 0 : undefined}
                      onClick={clickable ? navigateRow : undefined}
                      onKeyDown={
                        clickable
                          ? (e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault()
                                navigateRow()
                              }
                            }
                          : undefined
                      }
                      title={clickable ? '点击跳转并筛选对应明细' : undefined}
                      className={`border-b border-[var(--line)]/60 transition-colors ${
                        isNicSelected
                          ? 'bg-[var(--brand-soft)]/55 hover:bg-[var(--brand-soft)]/75'
                          : isNicRow
                            ? 'hover:bg-[var(--surface-2)]/70'
                            : clickable
                              ? 'hover:bg-[var(--surface-2)]/70 cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[var(--brand)]'
                              : ''
                      }`}
                    >
                      <td className="py-2.5 pr-3 max-w-[320px]">
                        {isNicRow ? (
                          <button
                            type="button"
                            aria-pressed={isNicSelected}
                            onClick={() => toggleNicSelection(row.title)}
                            title={
                              isNicSelected
                                ? '点击恢复为全部物理网卡'
                                : `点击筛选网卡 ${row.title}`
                            }
                            className="w-full text-left bg-transparent border-0 p-0 cursor-pointer rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]"
                          >
                            <div className="font-medium text-[var(--ink)] truncate">{row.title}</div>
                            <div className="text-[11px] text-[var(--muted)] truncate">
                              {row.subtitle}
                            </div>
                          </button>
                        ) : tab === 'apps' ? (
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="w-6 h-6 rounded-md bg-[var(--surface-2)] border border-[var(--line)] flex items-center justify-center shrink-0 overflow-hidden">
                              {appIconUrl ? (
                                <img src={appIconUrl} alt="" className="w-5 h-5 object-contain" />
                              ) : (
                                <Activity className="w-3.5 h-3.5 text-[var(--muted)]" />
                              )}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="font-medium text-[var(--ink)] truncate">{row.title}</div>
                              <div className="text-[11px] text-[var(--muted)] truncate">
                                {row.subtitle}
                              </div>
                            </div>
                          </div>
                        ) : (
                          <>
                            <div className="font-medium text-[var(--ink)] truncate">
                              <FlagText text={row.title} inferMissingFlag size="xs" />
                            </div>
                            <div className="text-[11px] text-[var(--muted)] truncate">
                              {tab === 'rules' ? (
                                <FlagText text={row.subtitle} inferMissingFlag size="xs" />
                              ) : (
                                row.subtitle
                              )}
                            </div>
                          </>
                        )}
                        <div className="mt-1 h-1 w-full rounded-full bg-[var(--soft)] overflow-hidden">
                          {row.total > 0 && (
                            <div
                              className="h-full rounded-full bg-[var(--brand)] transition-all duration-300"
                              style={{ width: `${Math.max(2, pct)}%` }}
                            />
                          )}
                        </div>
                      </td>
                      {colOrderedIds.filter((cid) => colVisibleSet.has(cid)).map((cid) => {
                        if (cid === 'download') {
                          return (
                            <td key={cid} className="py-2.5 px-2 text-right font-mono text-[var(--brand-text)] tabular-nums whitespace-nowrap">
                              {formatBytes(row.download)}
                            </td>
                          )
                        }
                        if (cid === 'upload') {
                          return (
                            <td key={cid} className="py-2.5 px-2 text-right font-mono text-[var(--amber-ink)] tabular-nums whitespace-nowrap">
                              {formatBytes(row.upload)}
                            </td>
                          )
                        }
                        if (cid === 'total') {
                          return (
                            <td key={cid} className="py-2.5 px-2 text-right font-mono font-semibold text-[var(--ink)] tabular-nums whitespace-nowrap">
                              {formatBytes(row.total)}
                              <span className="ml-1 text-[10px] font-normal text-[var(--muted)]">
                                ({pct}%)
                              </span>
                            </td>
                          )
                        }
                        if (cid === 'connections') {
                          return (
                            <td key={cid} className="py-2.5 px-2 text-right font-mono text-[var(--muted)] tabular-nums whitespace-nowrap">
                              {tab === 'nics' ? '—' : row.count}
                            </td>
                          )
                        }
                        if (cid === 'avg_speed') {
                          return (
                            <td key={cid} className="py-2.5 px-2 text-right font-mono text-[var(--ink-2)] tabular-nums whitespace-nowrap">
                              {formatSpeed(row.avgSpeed)}
                            </td>
                          )
                        }
                        if (cid === 'share_ratio') {
                          const downPct = Math.round(row.downRatio)
                          const upPct = row.total > 0 ? 100 - downPct : 0
                          return (
                            <td key={cid} className="py-2.5 px-2 text-right whitespace-nowrap">
                              <div className="inline-flex flex-col items-end gap-0.5 min-w-[78px]">
                                <div className="text-[10px] font-mono tabular-nums text-[var(--ink-2)]">
                                  ↓{downPct}% / ↑{upPct}%
                                </div>
                                <div className="w-16 h-1.5 rounded-full bg-[var(--amber)]/35 overflow-hidden">
                                  <div className="h-full bg-[var(--brand)]" style={{ width: `${downPct}%` }} />
                                </div>
                              </div>
                            </td>
                          )
                        }
                        if (cid === 'meta') {
                          return (
                            <td key={cid} className="py-2.5 pl-2 text-right font-mono text-[11px] text-[var(--muted)] tabular-nums whitespace-nowrap">
                              {row.metaLabel}
                            </td>
                          )
                        }
                        return null
                      })}
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </section>
          )
        }
        return null
      })})()}

      <Modal
        open={confirmClearOpen}
        title="清空持久化流量统计"
        subtitle="将清除本地记录的小时级历史流量、规则分布与节点排行"
        onClose={() => setConfirmClearOpen(false)}
        widthClass="max-w-md"
        footer={
          <>
            <button
              type="button"
              className="sx-btn"
              onClick={() => setConfirmClearOpen(false)}
            >
              取消
            </button>
            <button
              type="button"
              className="sx-btn sx-pressable bg-[var(--red-solid)] text-white border-transparent hover:opacity-90"
              onClick={() => void handleConfirmClear()}
              disabled={clearing}
            >
              {clearing ? '清空中...' : '确认清空'}
            </button>
          </>
        }
      >
        <p className="text-xs leading-relaxed text-[var(--ink-2)]">
          此操作仅清理 <code className="font-mono">traffic-stats.json</code> 中的历史统计，不会影响订阅配置、分流规则或内核运行状态。
        </p>
      </Modal>
    </div>
  )
}
