import { LayoutPanelLeft, MonitorUp, RotateCcw, Sliders } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../services/api'
import { useAppStore } from '../store/useAppStore'
import {
  DEFAULT_FLOATING_WIDGET_CONFIG,
  DEFAULT_SIDEBAR_STATUS_FIELDS,
  DEFAULT_TRAY_CONFIG,
  normalizeAdvancedCustomization,
  type FloatingWidgetConfig,
  type TrayCustomization
} from '../types/sparklex'
import { CSelect } from './CSelect'
import { RangeSlider } from './RangeSlider'
import { SegmentedTabs } from './SegmentedTabs'
import { ToggleSwitch } from './ToggleSwitch'

const TOOLTIP_FIELD_DEFS = [
  { id: 'status', label: '内核状态' },
  { id: 'speed', label: '实时网速' },
  { id: 'node', label: '当前节点' },
  { id: 'delay', label: '节点延迟' },
  { id: 'connections', label: '活跃连接数' }
] as const

const COMPACT_HUD_FIELD_DEFS = [
  { id: 'speed', label: '实时速率' },
  { id: 'mode', label: '代理模式' },
  { id: 'sysproxy', label: '系统代理徽章' },
  { id: 'group_node', label: '当前节点' },
  { id: 'delay', label: '节点延迟' },
  { id: 'connections', label: '连接数' }
] as const

const FULL_HUD_FIELD_DEFS = [
  { id: 'speed', label: '实时速率' },
  { id: 'traffic', label: '会话流量/状态' },
  { id: 'mode', label: '模式与系统代理' },
  { id: 'group_node', label: '策略组与节点(含国旗)' },
  { id: 'delay', label: '节点延迟' },
  { id: 'connections', label: '活跃连接数' },
  { id: 'mesh', label: 'EasyTier 在线节点' },
  { id: 'graph', label: '迷你速率曲线' }
] as const

const SIDEBAR_FIELD_LABEL_MAP: Record<string, string> = {
  sys_proxy: '系统代理状态',
  dns_mode: 'DNS 模式',
  active_group: '当前策略组',
  active_node: '当前节点与国旗',
  active_delay: '节点延迟',
  mesh_status: 'EasyTier 在线节点',
  live_speed: '实时上传/下载速率',
  session_traffic: '速率摘要',
  connections: '活跃连接数'
}

function toggleArr(list: string[], id: string, minLen = 1): string[] {
  if (list.includes(id)) {
    if (list.length <= minLen) return list
    return list.filter((x) => x !== id)
  }
  return [...list, id]
}

export function TrayMenuStatusCard() {
  const settings = useAppStore((s) => s.settings)
  const patchSettings = useAppStore((s) => s.patchSettings)

  const tray: TrayCustomization = useMemo(
    () => ({
      ...DEFAULT_TRAY_CONFIG,
      ...(settings?.trayConfig ?? {})
    }),
    [settings?.trayConfig]
  )

  if (!settings) return null

  const updateTray = (patch: Partial<TrayCustomization>) => {
    void patchSettings({ trayConfig: { ...tray, ...patch } }).catch(() => undefined)
  }

  return (
    <div className="sx-card p-5 space-y-4">
      <div className="flex items-center gap-2">
        <Sliders className="w-4 h-4 text-[var(--brand)]" />
        <h2 className="text-sm font-semibold text-[var(--ink)]">系统托盘菜单与动态状态图标</h2>
      </div>

      <div className="space-y-1.5">
        <label className="block text-xs text-[var(--muted)]">主托盘左键点击动作</label>
        <CSelect
          ariaLabel="主托盘左键点击动作"
          value={tray.leftClickAction}
          options={[
            { value: 'show_window', label: '显示 / 隐藏主窗口' },
            { value: 'toggle_floating', label: '切换悬浮流量窗' },
            { value: 'cycle_sysproxy', label: '循环切换系统代理模式' },
            { value: 'cycle_mode', label: '循环切换代理模式 (规则/全局/直连)' }
          ]}
          onChange={(v) => updateTray({ leftClickAction: v as TrayCustomization['leftClickAction'] })}
        />
      </div>

      <div className="space-y-2 pt-2 border-t border-[var(--line)]">
        <div className="text-xs font-medium text-[var(--ink-2)]">托盘右键菜单显隐</div>
        {(
          [
            ['showModeItems', '显示模式切换项（规则 / 全局 / 直连）'],
            ['showProfileSubmenu', '显示订阅配置子菜单'],
            ['showGroupSubmenu', '显示策略组与节点子菜单（含真实国旗图标）'],
            ['showOverlayItem', '显示异地组网多网络控制子菜单'],
            ['showLinkAggItem', '显示链路聚合控制子菜单'],
            ['showProxyPoolItem', '显示多端口代理池控制子菜单'],
            ['showOpenDirItem', '显示打开目录与快捷工具子菜单'],
            ['showFloatingItem', '显示悬浮流量窗控制项']
          ] as const
        ).map(([key, label]) => (
          <div key={key} className="flex items-center justify-between gap-3">
            <span className="text-xs text-[var(--ink-2)]">{label}</span>
            <ToggleSwitch
              checked={tray[key] !== false}
              ariaLabel={label}
              onChange={(v) => updateTray({ [key]: v })}
            />
          </div>
        ))}
      </div>

      <div className="space-y-1.5 pt-2 border-t border-[var(--line)]">
        <label className="block text-xs text-[var(--muted)]">托盘策略组展示方式</label>
        <CSelect
          ariaLabel="托盘策略组展示方式"
          value={tray.proxyGroupsMode ?? 'inline'}
          options={[
            { value: 'inline', label: '直接平铺在主菜单（Sparkle 风格）' },
            { value: 'nested', label: '收纳至“策略组与节点”子菜单' }
          ]}
          onChange={(v) =>
            updateTray({ proxyGroupsMode: v === 'nested' ? 'nested' : 'inline' })
          }
        />
      </div>

      <div className="space-y-2 pt-2 border-t border-[var(--line)]">
        <div className="text-xs font-medium text-[var(--ink-2)]">悬停提示 (Tooltip) 展示字段</div>
        <div className="flex flex-wrap gap-1.5">
          {TOOLTIP_FIELD_DEFS.map((f) => {
            const active = tray.tooltipFields.includes(f.id)
            return (
              <button
                key={f.id}
                type="button"
                aria-pressed={active}
                onClick={() => updateTray({ tooltipFields: toggleArr(tray.tooltipFields, f.id, 1) })}
                className={`px-2.5 py-1 rounded-lg border text-[11px] cursor-pointer transition-colors ${
                  active
                    ? 'bg-[var(--brand-soft)] border-[var(--brand)] text-[var(--brand-text)] font-medium'
                    : 'bg-[var(--surface-2)] border-[var(--line)] text-[var(--muted)]'
                }`}
              >
                {f.label}
              </button>
            )
          })}
        </div>
      </div>

      <div className="space-y-3 pt-2 border-t border-[var(--line)]">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="text-xs font-semibold text-[var(--ink)]">启用第二动态状态托盘图标</div>
            <div className="text-[11px] text-[var(--muted)]">
              在 Windows 托盘区新增独立 32×32 像素渲染图标，实时显示网速 / 延迟 / 连接数
            </div>
          </div>
          <ToggleSwitch
            checked={tray.statusTrayEnabled}
            ariaLabel="启用第二动态状态托盘图标"
            testId="settings-status-tray-toggle"
            onChange={(v) => updateTray({ statusTrayEnabled: v })}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-[var(--muted)] mb-1">状态图标显示模式</label>
            <CSelect
              ariaLabel="状态图标显示模式"
              value={tray.statusTrayMode}
              options={[
                { value: 'speed', label: '实时网速 (↓/↑)' },
                { value: 'delay', label: '当前节点延迟 (ms)' },
                { value: 'connections', label: '活跃连接数' },
                { value: 'speed_delay', label: '网速 + 延迟双行' }
              ]}
              onChange={(v) => updateTray({ statusTrayMode: v as TrayCustomization['statusTrayMode'] })}
            />
          </div>
          <div>
            <label className="block text-xs text-[var(--muted)] mb-1">动态图标刷新间隔</label>
            <CSelect
              ariaLabel="动态图标刷新间隔"
              value={String(tray.statusTrayRefreshMs)}
              options={[
                { value: '1000', label: '1 秒' },
                { value: '1500', label: '1.5 秒（默认）' },
                { value: '2000', label: '2 秒' },
                { value: '3000', label: '3 秒' },
                { value: '5000', label: '5 秒（省电）' }
              ]}
              onChange={(v) => updateTray({ statusTrayRefreshMs: Number(v) })}
            />
          </div>
        </div>
      </div>
    </div>
  )
}

export function FloatingHudSettingsCard() {
  const settings = useAppStore((s) => s.settings)
  const patchSettings = useAppStore((s) => s.patchSettings)
  const notify = useAppStore((s) => s.notify)

  const hud: FloatingWidgetConfig = useMemo(
    () => ({
      ...DEFAULT_FLOATING_WIDGET_CONFIG,
      ...(settings?.floatingWidgetConfig ?? {})
    }),
    [settings?.floatingWidgetConfig]
  )

  const [hudDraft, setHudDraft] = useState<Partial<FloatingWidgetConfig>>({})
  const hudTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingHudPatchRef = useRef<Partial<FloatingWidgetConfig>>({})
  const latestHudRef = useRef<FloatingWidgetConfig>(hud)
  latestHudRef.current = hud

  useEffect(() => {
    return () => {
      if (hudTimerRef.current) {
        clearTimeout(hudTimerRef.current)
        hudTimerRef.current = null
        if (Object.keys(pendingHudPatchRef.current).length > 0) {
          const merged = { ...latestHudRef.current, ...pendingHudPatchRef.current }
          pendingHudPatchRef.current = {}
          void useAppStore
            .getState()
            .patchSettings({ floatingWidgetConfig: merged })
            .catch(() => undefined)
        }
      }
    }
  }, [])

  if (!settings) return null

  const effectiveHud: FloatingWidgetConfig = { ...hud, ...hudDraft }

  const updateHud = (patch: Partial<FloatingWidgetConfig>) => {
    if (hudTimerRef.current) {
      clearTimeout(hudTimerRef.current)
      hudTimerRef.current = null
    }
    const merged = { ...hud, ...pendingHudPatchRef.current, ...patch }
    pendingHudPatchRef.current = {}
    setHudDraft({})
    void patchSettings({ floatingWidgetConfig: merged }).catch(() => undefined)
  }

  const updateHudDebounced = (patch: Partial<FloatingWidgetConfig>) => {
    pendingHudPatchRef.current = { ...pendingHudPatchRef.current, ...patch }
    setHudDraft((prev) => ({ ...prev, ...patch }))
    if (hudTimerRef.current) clearTimeout(hudTimerRef.current)
    hudTimerRef.current = setTimeout(() => {
      hudTimerRef.current = null
      const merged = { ...latestHudRef.current, ...pendingHudPatchRef.current }
      pendingHudPatchRef.current = {}
      setHudDraft({})
      void patchSettings({ floatingWidgetConfig: merged }).catch(() => undefined)
    }, 120)
  }

  return (
    <div className="sx-card p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <MonitorUp className="w-4 h-4 text-[var(--brand)]" />
          <h2 className="text-sm font-semibold text-[var(--ink)]">桌面悬浮窗 (HUD) 定制</h2>
        </div>
        <button
          type="button"
          className="sx-btn-sm text-[11px]"
          onClick={() => {
            void api
              .resetFloatingWidgetPosition()
              .then(() => notify('ok', '已重置悬浮窗位置到屏幕右下角'))
              .catch((e) => notify('err', String(e)))
          }}
        >
          <RotateCcw className="w-3 h-3" />
          <span>重置位置</span>
        </button>
      </div>

      <div className="flex items-center justify-between gap-3">
        <span className="text-xs text-[var(--ink-2)]">显示悬浮流量状态窗</span>
        <ToggleSwitch
          checked={Boolean(settings.floatingWidgetEnabled)}
          ariaLabel="悬浮流量状态窗"
          testId="settings-floating-hud-toggle"
          onChange={(v) => void patchSettings({ floatingWidgetEnabled: v }).catch(() => undefined)}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-[var(--ink-2)]">默认显示模式</span>
        <SegmentedTabs<'compact' | 'full'>
          size="xs"
          value={hud.mode}
          onChange={(mode) => {
            updateHud({ mode })
            void api.setFloatingWidgetMode(mode).catch(() => undefined)
          }}
          options={[
            { value: 'compact', label: '紧凑模式' },
            { value: 'full', label: '完整模式' }
          ]}
          ariaLabel="悬浮窗显示模式"
          testId="settings-hud-mode-tabs"
        />
      </div>

      <div className="space-y-2">
        <div className="text-xs font-medium text-[var(--ink-2)]">紧凑模式显示字段</div>
        <div className="flex flex-wrap gap-1.5">
          {COMPACT_HUD_FIELD_DEFS.map((f) => {
            const active = hud.compactFields.includes(f.id)
            return (
              <button
                key={f.id}
                type="button"
                aria-pressed={active}
                onClick={() => updateHud({ compactFields: toggleArr(hud.compactFields, f.id, 1) })}
                className={`px-2 py-1 rounded-lg border text-[11px] cursor-pointer transition-colors ${
                  active
                    ? 'bg-[var(--brand-soft)] border-[var(--brand)] text-[var(--brand-text)] font-medium'
                    : 'bg-[var(--surface-2)] border-[var(--line)] text-[var(--muted)]'
                }`}
              >
                {f.label}
              </button>
            )
          })}
        </div>
      </div>

      <div className="space-y-2">
        <div className="text-xs font-medium text-[var(--ink-2)]">完整模式显示字段</div>
        <div className="flex flex-wrap gap-1.5">
          {FULL_HUD_FIELD_DEFS.map((f) => {
            const active = hud.fullFields.includes(f.id)
            return (
              <button
                key={f.id}
                type="button"
                aria-pressed={active}
                onClick={() => updateHud({ fullFields: toggleArr(hud.fullFields, f.id, 1) })}
                className={`px-2 py-1 rounded-lg border text-[11px] cursor-pointer transition-colors ${
                  active
                    ? 'bg-[var(--brand-soft)] border-[var(--brand)] text-[var(--brand-text)] font-medium'
                    : 'bg-[var(--surface-2)] border-[var(--line)] text-[var(--muted)]'
                }`}
              >
                {f.label}
              </button>
            )
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
        <div className="space-y-1">
          <div className="flex justify-between text-[11px] text-[var(--muted)]">
            <span>背景不透明度</span>
            <span className="font-mono">{effectiveHud.bgOpacity}%</span>
          </div>
          <RangeSlider
            value={effectiveHud.bgOpacity}
            min={25}
            max={100}
            step={1}
            ariaLabel="悬浮窗背景不透明度"
            onChange={(v) => updateHudDebounced({ bgOpacity: v })}
          />
        </div>
        <div className="space-y-1">
          <div className="flex justify-between text-[11px] text-[var(--muted)]">
            <span>模糊度</span>
            <span className="font-mono">{effectiveHud.blurPx}px</span>
          </div>
          <RangeSlider
            value={effectiveHud.blurPx}
            min={0}
            max={32}
            step={1}
            ariaLabel="悬浮窗模糊度"
            onChange={(v) => updateHudDebounced({ blurPx: v })}
          />
        </div>
        <div className="space-y-1">
          <div className="flex justify-between text-[11px] text-[var(--muted)]">
            <span>圆角半径</span>
            <span className="font-mono">{effectiveHud.borderRadius}px</span>
          </div>
          <RangeSlider
            value={effectiveHud.borderRadius}
            min={4}
            max={24}
            step={1}
            ariaLabel="悬浮窗圆角半径"
            onChange={(v) => updateHudDebounced({ borderRadius: v })}
          />
        </div>
        <div className="space-y-1">
          <div className="flex justify-between text-[11px] text-[var(--muted)]">
            <span>整体缩放</span>
            <span className="font-mono">{Math.round(effectiveHud.scale * 100)}%</span>
          </div>
          <RangeSlider
            value={Math.round(effectiveHud.scale * 100)}
            min={80}
            max={140}
            step={5}
            ariaLabel="悬浮窗缩放"
            onChange={(v) => updateHudDebounced({ scale: v / 100 })}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--line)]">
        <span className="text-xs text-[var(--ink-2)]">主题外观</span>
        <SegmentedTabs<'auto' | 'light' | 'dark'>
          size="xs"
          value={hud.themeMode}
          onChange={(themeMode) => updateHud({ themeMode })}
          options={[
            { value: 'auto', label: '跟随主程序' },
            { value: 'light', label: '浅色' },
            { value: 'dark', label: '深色' }
          ]}
          ariaLabel="悬浮窗主题"
        />
      </div>

      <div className="flex items-center justify-between gap-3">
        <span className="text-xs text-[var(--ink-2)]">锁定悬浮窗位置（防止误拖拽）</span>
        <ToggleSwitch
          checked={hud.locked}
          ariaLabel="锁定悬浮窗位置"
          onChange={(locked) => updateHud({ locked })}
        />
      </div>
    </div>
  )
}

export function SidebarStatusFieldsCard() {
  const settings = useAppStore((s) => s.settings)
  const patchAdvanced = useAppStore((s) => s.patchAdvanced)

  const adv = useMemo(
    () => normalizeAdvancedCustomization(settings?.advanced),
    [settings?.advanced]
  )

  const sidebarFields = useMemo(
    () =>
      adv.sidebarStatusFields && adv.sidebarStatusFields.length > 0
        ? adv.sidebarStatusFields
        : DEFAULT_SIDEBAR_STATUS_FIELDS,
    [adv.sidebarStatusFields]
  )

  if (!settings) return null

  return (
    <div className="sx-card p-5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <LayoutPanelLeft className="w-4 h-4 text-[var(--brand)]" />
          <h2 className="text-sm font-semibold text-[var(--ink)]">侧边栏左下角状态卡字段</h2>
        </div>
        <ToggleSwitch
          checked={adv.showSidebarStatusCard}
          ariaLabel="显示侧边栏状态卡片"
          onChange={(v) => void patchAdvanced({ showSidebarStatusCard: v }).catch(() => undefined)}
        />
      </div>
      <div className="flex flex-wrap gap-1.5">
        {sidebarFields.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={item.visible}
            onClick={() => {
              const next = sidebarFields.map((x) =>
                x.id === item.id ? { ...x, visible: !x.visible } : x
              )
              void patchAdvanced({ sidebarStatusFields: next }).catch(() => undefined)
            }}
            className={`px-2.5 py-1 rounded-lg border text-[11px] cursor-pointer transition-colors ${
              item.visible
                ? 'bg-[var(--brand-soft)] border-[var(--brand)] text-[var(--brand-text)] font-medium'
                : 'bg-[var(--surface-2)] border-[var(--line)] text-[var(--muted)]'
            }`}
          >
            {SIDEBAR_FIELD_LABEL_MAP[item.id] ?? item.id}
          </button>
        ))}
      </div>
    </div>
  )
}

export function TrayHudSettingsPanel() {
  const settings = useAppStore((s) => s.settings)
  if (!settings) return null

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start" data-testid="tray-hud-settings-panel">
      <TrayMenuStatusCard />
      <div className="space-y-4">
        <FloatingHudSettingsCard />
        <SidebarStatusFieldsCard />
      </div>
    </div>
  )
}
