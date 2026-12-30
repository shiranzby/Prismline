import { ArrowDown, ArrowUp, Lock, Maximize2, Minimize2, RotateCcw, Unlock, Waypoints, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useDocumentVisible } from '../hooks/useDocumentVisible'
import { getNodeDelayTextClass } from '../hooks/useNodeDelayActions'
import { api, isTauriEnv } from '../services/api'
import { applyBrandAccentTokens } from '../store/useAppStore'
import {
  DEFAULT_FLOATING_WIDGET_CONFIG,
  normalizeAdvancedCustomization,
  type AppSettings,
  type FloatingWidgetConfig,
  type LiveTrayMetrics
} from '../types/sparklex'
import { FlagText } from './FlagIcon'

function formatCompactSpeed(bps: number): string {
  const safe = Number.isFinite(bps) && bps > 0 ? bps : 0
  if (safe < 1024) return `${Math.round(safe)} B/s`
  if (safe < 1024 * 1024) return `${(safe / 1024).toFixed(1)} KB/s`
  return `${(safe / (1024 * 1024)).toFixed(2)} MB/s`
}

const MODE_LABEL: Record<string, string> = {
  rule: '规则',
  global: '全局',
  direct: '直连'
}

function applyWidgetTheme(accentColor?: string, themeMode: 'auto' | 'light' | 'dark' = 'auto') {
  if (typeof document === 'undefined') return
  let resolved = 'light'
  if (themeMode === 'dark' || themeMode === 'light') {
    resolved = themeMode
  } else {
    try {
      const raw =
        localStorage.getItem('prismline-theme') ?? localStorage.getItem('sparklex-theme')
      resolved = raw === 'dark' ? 'dark' : 'light'
    } catch {
      resolved = 'light'
    }
  }
  const root = document.documentElement
  root.dataset.theme = resolved
  root.dataset.mode = resolved
  root.classList.toggle('dark', resolved === 'dark')
  root.style.background = 'transparent'
  if (document.body) document.body.style.background = 'transparent'
  applyBrandAccentTokens(root, accentColor)
}

function MiniSparkline({ samples }: { samples: Array<{ up: number; down: number }> }) {
  const pts = samples.length > 1 ? samples : [{ up: 0, down: 0 }, { up: 0, down: 0 }]
  const maxVal = Math.max(1024, ...pts.map((p) => Math.max(p.up, p.down)))
  const w = 180
  const h = 32
  const buildPath = (key: 'up' | 'down') =>
    pts
      .map((p, idx) => {
        const x = (idx / Math.max(1, pts.length - 1)) * w
        const y = h - 3 - Math.min(1, p[key] / maxVal) * (h - 6)
        return `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`
      })
      .join(' ')
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-8 block rounded-md bg-black/[0.04] dark:bg-white/[0.05]" preserveAspectRatio="none">
      <path d={buildPath('down')} fill="none" stroke="var(--brand)" strokeWidth="1.6" strokeLinecap="round" />
      <path d={buildPath('up')} fill="none" stroke="var(--amber-ink)" strokeWidth="1.3" strokeDasharray="3 2" strokeLinecap="round" />
    </svg>
  )
}

export function FloatingWidget() {
  const docVisible = useDocumentVisible()
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [metrics, setMetrics] = useState<LiveTrayMetrics | null>(null)
  const [upBps, setUpBps] = useState(0)
  const [downBps, setDownBps] = useState(0)
  const [running, setRunning] = useState(false)
  const [samples, setSamples] = useState<Array<{ up: number; down: number }>>([])
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null)

  const mountedRef = useRef(true)
  const accentColorRef = useRef<string | undefined>(undefined)
  const themeModeRef = useRef<'auto' | 'light' | 'dark'>('auto')
  const pollingRef = useRef(false)
  const cyclingRef = useRef(false)
  const moveTimerRef = useRef<number | null>(null)
  const lastSizeSigRef = useRef('')

  const hudCfg: FloatingWidgetConfig = useMemo(
    () => ({
      ...DEFAULT_FLOATING_WIDGET_CONFIG,
      ...(settings?.floatingWidgetConfig ?? {})
    }),
    [settings?.floatingWidgetConfig]
  )

  const activeFields = useMemo(
    () => new Set(hudCfg.mode === 'full' ? hudCfg.fullFields : hudCfg.compactFields),
    [hudCfg.compactFields, hudCfg.fullFields, hudCfg.mode]
  )

  const poll = useCallback(async () => {
    if (pollingRef.current) return
    pollingRef.current = true
    try {
      const [s, tel, m] = await Promise.all([
        api.getSettings(),
        api.getLiveTelemetry(),
        api.getLiveTrayMetrics().catch(() => null)
      ])
      if (!mountedRef.current) return
      setSettings(s)
      if (m) setMetrics(m)
      const accent = normalizeAdvancedCustomization(s.advanced).accentColor
      const tMode = s.floatingWidgetConfig?.themeMode ?? 'auto'
      accentColorRef.current = accent
      themeModeRef.current = tMode
      applyWidgetTheme(accent, tMode)
      const nextUp = tel.running ? tel.upBps : (tel.sysUpBps ?? 0)
      const nextDown = tel.running ? tel.downBps : (tel.sysDownBps ?? 0)
      setUpBps(nextUp)
      setDownBps(nextDown)
      setRunning(tel.running)
      setSamples((prev) => [...prev.slice(-23), { up: nextUp, down: nextDown }])
    } catch {
      // Transient IPC hiccup; keep last known readout
    } finally {
      pollingRef.current = false
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    applyWidgetTheme(accentColorRef.current, themeModeRef.current)
    const onStorage = (e: StorageEvent) => {
      if (e.key === 'prismline-theme' || e.key === 'sparklex-theme') {
        applyWidgetTheme(accentColorRef.current, themeModeRef.current)
      }
    }
    window.addEventListener('storage', onStorage)
    let unlistenState: (() => void) | undefined
    let disposed = false
    if (isTauriEnv()) {
      void import('@tauri-apps/api/event')
        .then(async ({ listen }) => {
          const fn = await listen('prismline://state-changed', () => {
            void poll()
          })
          if (disposed) fn()
          else unlistenState = fn
        })
        .catch(() => undefined)
    }
    return () => {
      mountedRef.current = false
      disposed = true
      window.removeEventListener('storage', onStorage)
      unlistenState?.()
    }
  }, [poll])

  useEffect(() => {
    if (!docVisible) return
    void poll()
    const id = window.setInterval(() => {
      void poll()
    }, 1500)
    return () => window.clearInterval(id)
  }, [docVisible, poll])

  useEffect(() => {
    if (!menuPos) return
    const close = () => setMenuPos(null)
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [menuPos])

  useEffect(() => {
    if (!isTauriEnv() || !settings) return
    const scale = Math.max(0.8, Math.min(1.4, hudCfg.scale || 1))
    const baseW = hudCfg.mode === 'full' ? 272 : activeFields.has('group_node') ? 228 : 196
    const baseH =
      hudCfg.mode === 'full'
        ? 92 +
          (activeFields.has('traffic') ? 18 : 0) +
          (activeFields.has('group_node') ? 24 : 0) +
          (activeFields.has('connections') || activeFields.has('mesh') ? 20 : 0) +
          (activeFields.has('graph') && hudCfg.showGraph ? 38 : 0)
        : 62 + (activeFields.has('group_node') ? 18 : 0)
    const w = Math.round(baseW * scale)
    const h = Math.round(baseH * scale)
    const sig = `${w}x${h}`
    if (lastSizeSigRef.current === sig) return
    lastSizeSigRef.current = sig
    void api.resizeFloatingWidget(w, h).catch(() => undefined)
  }, [activeFields, hudCfg.mode, hudCfg.scale, hudCfg.showGraph, settings])

  useEffect(() => {
    if (!isTauriEnv()) return
    let unlisten: (() => void) | undefined
    let disposed = false
    void import('@tauri-apps/api/window')
      .then(async ({ getCurrentWindow }) => {
        const win = getCurrentWindow()
        const fn = await win.onMoved(({ payload }) => {
          if (payload.x <= -30000 || payload.y <= -30000) return
          if (moveTimerRef.current !== null) window.clearTimeout(moveTimerRef.current)
          moveTimerRef.current = window.setTimeout(() => {
            moveTimerRef.current = null
            void api.saveFloatingWidgetPosition(payload.x, payload.y).catch(() => undefined)
          }, 400)
        })
        if (disposed) fn()
        else unlisten = fn
      })
      .catch(() => undefined)
    return () => {
      disposed = true
      if (moveTimerRef.current !== null) {
        window.clearTimeout(moveTimerRef.current)
        moveTimerRef.current = null
      }
      unlisten?.()
    }
  }, [])

  const mode = (settings?.proxyMode || 'rule').toLowerCase()
  const sysProxyMode = !settings?.systemProxyEnabled
    ? 'off'
    : settings.systemProxyMode === 'pac'
      ? 'pac'
      : 'manual'

  const handleCycleMode = async () => {
    if (cyclingRef.current) return
    cyclingRef.current = true
    try {
      const saved = await api.cycleProxyMode()
      if (mountedRef.current) setSettings(saved)
    } catch {
      // Ignore save rejection inside compact HUD
    } finally {
      cyclingRef.current = false
    }
  }

  const handleToggleMode = async () => {
    const nextMode = hudCfg.mode === 'full' ? 'compact' : 'full'
    try {
      const saved = await api.setFloatingWidgetMode(nextMode)
      if (mountedRef.current) setSettings(saved)
    } catch {
      // ignore
    }
  }

  const handleToggleLock = async () => {
    if (!settings) return
    try {
      const saved = await api.saveSettings({
        ...settings,
        floatingWidgetConfig: { ...hudCfg, locked: !hudCfg.locked }
      })
      if (mountedRef.current) setSettings(saved)
    } catch {
      // ignore
    }
  }

  const bgAlpha = Math.max(0.25, Math.min(1, (hudCfg.bgOpacity ?? 88) / 100))
  const blurPx = Math.max(0, Math.min(32, hudCfg.blurPx ?? 14))
  const radiusPx = Math.max(4, Math.min(24, hudCfg.borderRadius ?? 14))
  const scale = Math.max(0.8, Math.min(1.4, hudCfg.scale ?? 1))

  return (
    <div
      data-testid="floating-widget"
      data-hud-mode={hudCfg.mode}
      className="relative h-screen w-screen overflow-hidden border border-[var(--line-strong)] text-[var(--ink)] select-none px-2.5 py-2 flex flex-col justify-between gap-1.5 shadow-sm"
      style={{
        borderRadius: `${radiusPx}px`,
        backgroundColor: `color-mix(in srgb, var(--surface-solid) ${Math.round(bgAlpha * 100)}%, transparent)`,
        backdropFilter: blurPx > 0 ? `blur(${blurPx}px)` : undefined,
        WebkitBackdropFilter: blurPx > 0 ? `blur(${blurPx}px)` : undefined,
        fontSize: `${Math.round(11 * scale)}px`
      }}
      onMouseDown={(e) => {
        if (e.button !== 0 || e.detail !== 1 || hudCfg.locked) return
        if (e.target instanceof Element && e.target.closest('button')) return
        if (isTauriEnv()) void api.windowStartDragging().catch(() => undefined)
      }}
      onDoubleClick={(e) => {
        if (e.target instanceof Element && e.target.closest('button')) return
        void api.showMainWindow().catch(() => undefined)
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        setMenuPos({
          x: Math.min(e.clientX, Math.max(4, window.innerWidth - 136)),
          y: Math.min(e.clientY, Math.max(4, window.innerHeight - 156))
        })
      }}
    >
      {/* Top Row: Speed + Mode / Controls */}
      <div className="flex items-center justify-between gap-2 min-w-0">
        <div
          className={`min-w-0 flex-1 space-y-0.5 ${hudCfg.locked ? 'cursor-default' : 'cursor-grab active:cursor-grabbing'}`}
        >
          <div className="flex items-center gap-1.5 text-[11px] font-mono leading-tight">
            <span
              className={`inline-block h-1.5 w-1.5 rounded-full shrink-0 ${
                running ? 'bg-[var(--green)]' : 'bg-[var(--muted-2)]'
              }`}
              aria-hidden="true"
            />
            <ArrowUp className="w-3 h-3 text-[var(--amber-ink)] shrink-0" aria-hidden="true" />
            <span data-testid="floating-widget-up" className="truncate text-[var(--ink-2)]">
              {formatCompactSpeed(upBps)}
            </span>
          </div>
          <div className="flex items-center gap-1.5 text-[11px] font-mono leading-tight pl-3">
            <ArrowDown className="w-3 h-3 text-[var(--brand-text)] shrink-0" aria-hidden="true" />
            <span data-testid="floating-widget-down" className="truncate text-[var(--ink)] font-medium">
              {formatCompactSpeed(downBps)}
            </span>
          </div>
        </div>

        <div className="flex flex-col items-end gap-1 shrink-0">
          {(activeFields.has('mode') || (hudCfg.mode === 'compact' && activeFields.has('sysproxy'))) && (
            <div className="flex items-center gap-1">
              {activeFields.has('mode') && (
                <button
                  type="button"
                  data-testid="floating-widget-mode"
                  title="点击切换代理模式（规则 / 全局 / 直连）"
                  className="rounded-md px-1.5 py-0.5 text-[10px] font-medium bg-[var(--brand-soft)] text-[var(--brand-text)] hover:opacity-85 cursor-pointer border-0"
                  onClick={() => void handleCycleMode()}
                >
                  {MODE_LABEL[mode] || '规则'}
                </button>
              )}
              {(hudCfg.mode === 'full' ? activeFields.has('mode') : activeFields.has('sysproxy')) && (
                <span
                  data-testid="floating-widget-sysproxy"
                  className={`rounded-md px-1 py-0.5 text-[10px] font-medium ${
                    sysProxyMode === 'off'
                      ? 'bg-[var(--surface-2)] text-[var(--ink-2)]'
                      : 'bg-[var(--green-bg)] text-[var(--green-ink)]'
                  }`}
                >
                  {sysProxyMode === 'pac' ? 'PAC' : sysProxyMode === 'manual' ? '代' : '直'}
                </span>
              )}
            </div>
          )}
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              aria-label={hudCfg.mode === 'full' ? '切换为紧凑模式' : '切换为完整模式'}
              data-testid="floating-widget-toggle-mode"
              className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--soft)] cursor-pointer border-0 bg-transparent"
              onClick={() => void handleToggleMode()}
            >
              {hudCfg.mode === 'full' ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
            </button>
            <button
              type="button"
              aria-label="打开主面板"
              data-testid="floating-widget-open-main"
              className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--soft)] cursor-pointer border-0 bg-transparent"
              onClick={() => void api.showMainWindow().catch(() => undefined)}
            >
              <ArrowUp className="w-3 h-3 rotate-45" />
            </button>
            <button
              type="button"
              aria-label="隐藏悬浮窗"
              data-testid="floating-widget-close"
              className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--muted)] hover:text-[var(--red-ink)] hover:bg-[var(--soft)] cursor-pointer border-0 bg-transparent"
              onClick={() => void api.setFloatingWidgetVisible(false).catch(() => undefined)}
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>

      {/* Group / Node / Delay Row */}
      {activeFields.has('group_node') && metrics?.activeNode && (
        <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--ink-2)] border-t border-[var(--line)]/60 pt-1 min-w-0">
          <span className="truncate min-w-0 inline-flex items-center gap-1">
            {hudCfg.mode === 'full' && metrics.activeGroup && (
              <span className="text-[var(--muted)] shrink-0">{metrics.activeGroup} ·</span>
            )}
            <FlagText text={metrics.activeNode} inferMissingFlag size="xs" className="truncate" />
          </span>
          {activeFields.has('delay') && (
            <span className={`font-mono shrink-0 ${getNodeDelayTextClass(metrics.activeDelayMs)}`}>
              {metrics.activeDelayMs != null
                ? metrics.activeDelayMs > 0
                  ? `${metrics.activeDelayMs}ms`
                  : '超时'
                : '--'}
            </span>
          )}
        </div>
      )}

      {/* Full Mode Session / Traffic Summary */}
      {hudCfg.mode === 'full' && activeFields.has('traffic') && (
        <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--muted)] tabular-nums">
          <span>状态：{running ? '内核运行中' : '系统网卡监测'}</span>
          <span className="font-mono text-[var(--ink-2)]">
            合计 {formatCompactSpeed(upBps + downBps)}
          </span>
        </div>
      )}

      {/* Full Mode Extra Telemetry */}
      {hudCfg.mode === 'full' && (activeFields.has('connections') || activeFields.has('mesh')) && (
        <div className="flex items-center justify-between gap-2 text-[10px] text-[var(--muted)] tabular-nums">
          {activeFields.has('connections') && (
            <span>连接 {metrics?.activeConnections ?? 0}</span>
          )}
          {activeFields.has('mesh') && (
            <span className="inline-flex items-center gap-1">
              <Waypoints className="w-2.5 h-2.5 text-[var(--brand)]" />
              组网 {metrics?.meshPeersOnline ?? 0}
            </span>
          )}
        </div>
      )}

      {hudCfg.mode === 'full' && activeFields.has('graph') && hudCfg.showGraph && (
        <MiniSparkline samples={samples} />
      )}

      {/* Custom Right-Click Menu */}
      {menuPos && (
        <div
          data-testid="floating-widget-context-menu"
          className="fixed z-50 min-w-[128px] rounded-xl border border-[var(--line-strong)] bg-[var(--popover-surface)] shadow-lg py-1 text-[11px] text-[var(--ink)]"
          style={{ left: menuPos.x, top: menuPos.y, backdropFilter: 'blur(14px)' }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className="w-full px-2.5 py-1.5 text-left flex items-center gap-1.5 hover:bg-black/[0.06] dark:hover:bg-white/[0.10] border-0 bg-transparent text-inherit cursor-pointer"
            onClick={() => {
              setMenuPos(null)
              void api.showMainWindow().catch(() => undefined)
            }}
          >
            <Maximize2 className="w-3 h-3" /> 打开主面板
          </button>
          <button
            type="button"
            className="w-full px-2.5 py-1.5 text-left flex items-center gap-1.5 hover:bg-black/[0.06] dark:hover:bg-white/[0.10] border-0 bg-transparent text-inherit cursor-pointer"
            onClick={() => {
              setMenuPos(null)
              void handleToggleMode()
            }}
          >
            {hudCfg.mode === 'full' ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
            {hudCfg.mode === 'full' ? '切换紧凑模式' : '切换完整模式'}
          </button>
          <button
            type="button"
            className="w-full px-2.5 py-1.5 text-left flex items-center gap-1.5 hover:bg-black/[0.06] dark:hover:bg-white/[0.10] border-0 bg-transparent text-inherit cursor-pointer"
            onClick={() => {
              setMenuPos(null)
              void handleToggleLock()
            }}
          >
            {hudCfg.locked ? <Unlock className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
            {hudCfg.locked ? '解锁拖拽' : '锁定位置'}
          </button>
          <button
            type="button"
            className="w-full px-2.5 py-1.5 text-left flex items-center gap-1.5 hover:bg-black/[0.06] dark:hover:bg-white/[0.10] border-0 bg-transparent text-inherit cursor-pointer"
            onClick={() => {
              setMenuPos(null)
              void api.resetFloatingWidgetPosition().catch(() => undefined)
            }}
          >
            <RotateCcw className="w-3 h-3" /> 重置位置
          </button>
          <div className="my-0.5 border-t border-[var(--line)]" />
          <button
            type="button"
            className="w-full px-2.5 py-1.5 text-left flex items-center gap-1.5 text-[var(--red-ink)] hover:bg-[var(--red-bg)] border-0 bg-transparent cursor-pointer"
            onClick={() => {
              setMenuPos(null)
              void api.setFloatingWidgetVisible(false).catch(() => undefined)
            }}
          >
            <X className="w-3 h-3" /> 隐藏悬浮窗
          </button>
        </div>
      )}
    </div>
  )
}
