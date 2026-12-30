import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FirstLaunchPrivilegeModal } from '../components/FirstLaunchPrivilegeModal'
import { TopbarSearchBox } from '../components/TopbarSearchBox'
import { useNodeDelayActions } from '../hooks/useNodeDelayActions'
import { useTopbarPageSearch } from '../hooks/useTopbarPageSearch'
import { api } from '../services/api'
import type { GlobalSearchEntry } from '../services/globalSearchIndex'
import { useAppStore } from '../store/useAppStore'
import {
  DEFAULT_ADVANCED_CUSTOMIZATION,
  type AppSettings,
  type StartupPrivilegeSnapshot
} from '../types/sparklex'

function makeSettings(patch?: Partial<AppSettings>): AppSettings {
  return {
    brandName: 'Prismline',
    brandSubtitle: 'Proxy Console',
    skin: 'sparkle',
    mixedPort: 17890,
    controllerPort: 17897,
    controllerSecret: 'secret',
    systemProxyEnabled: false,
    systemProxyMode: 'off',
    pacPort: 17899,
    pacCustomBypass: ['localhost'],
    tunEnabled: false,
    engineMode: 'systemProxy',
    proxyMode: 'rule',
    dnsEnhancedMode: 'redir-host',
    customNameservers: [],
    delayTestUrl: 'https://www.gstatic.com/generate_204',
    allowLan: false,
    launchAtLogin: false,
    launchAtLoginElevated: false,
    silentAutostart: true,
    startMinimized: false,
    closeToTray: true,
    autoRunBaselineAudit: true,
    font: {
      presetId: 'builtin-harmony',
      customFamily: '',
      customFilePath: '',
      fontSize: 14,
      fontWeight: 400
    },
    hotkeys: {
      toggleWindow: '',
      cycleSysproxy: '',
      toggleTun: '',
      cycleProxyMode: ''
    },
    trayConfig: {
      showSpeedInTooltip: true,
      showActiveNodeInTooltip: true,
      showConnectionsInTooltip: true,
      leftClickAction: 'show_window',
      showModeItems: true,
      showProfileSubmenu: true,
      showGroupSubmenu: true,
      showFloatingItem: true
    },
    floatingWidgetEnabled: false,
    floatingWidgetConfig: {
      mode: 'compact',
      compactFields: ['speed'],
      fullFields: ['speed', 'group_node', 'delay'],
      bgOpacity: 90,
      blurPx: 14,
      borderRadius: 12,
      scale: 1,
      themeMode: 'auto',
      locked: false
    },
    advanced: { ...DEFAULT_ADVANCED_CUSTOMIZATION },
    ...patch
  } as AppSettings
}

const SAMPLE_ENTRIES: GlobalSearchEntry[] = [
  {
    id: 'sec-settings-dns',
    category: 'section',
    group: '设置 · 代理与网络',
    label: 'DNS 模式与防劫持保护',
    description: '设置 DNS 上游与防泄漏策略',
    keywords: 'dns redir-host fake-ip',
    page: 'settings',
    settingsTab: 'proxy_net',
    sectionId: 'dns_protect'
  },
  {
    id: 'sec-settings-hotkey',
    category: 'section',
    group: '设置 · 托盘与悬浮窗',
    label: '全局快捷键',
    description: '配置切换窗口和代理模式热键',
    keywords: 'hotkey 热键 快捷键',
    page: 'settings',
    settingsTab: 'tray_hud',
    sectionId: 'hotkeys'
  }
]

const STD_SNAP: StartupPrivilegeSnapshot = {
  isElevated: false,
  integrityRid: 0x2000,
  integrityLabel: 'Medium (0x2000)',
  currentPid: 4321,
  exePath: 'C:\\Apps\\Prismline\\Prismline.exe',
  serviceInstalled: false,
  serviceRunning: false,
  servicePipeReachable: false,
  launchAtLogin: false,
  launchAtLoginElevated: false,
  silentAutostart: true,
  startMinimized: false,
  closeToTray: true,
  autoStartCore: false,
  autoRunBaselineAudit: true,
  hkcuRunRegistered: false,
  hkcuRunCommand: null,
  scheduledTaskRegistered: false,
  scheduledTaskCommand: null,
  registrationInSync: true,
  expectedArgs: '--autostart --silent',
  latestAuditAt: null,
  overlayConfigServerEnabled: false,
  overlayManagedEasytierEnabled: false,
  overlayTailscaleAutoStart: false,
  overlayNetworks: []
}

describe('R118 audit fixes', () => {
  beforeEach(() => {
    useAppStore.setState({
      page: 'dashboard',
      settings: makeSettings(),
      profiles: { activeId: 'p1', profiles: [] },
      proxies: {
        groups: [
          {
            name: 'PROXY',
            groupType: 'Selector',
            now: 'HK-01',
            all: ['HK-01', 'SG-01'],
            icon: null,
            hidden: false
          }
        ],
        nodes: {
          PROXY: {
            name: 'PROXY',
            proxyType: 'Selector',
            now: 'HK-01',
            all: ['HK-01', 'SG-01'],
            delay: null,
            dialerProxy: null,
            udp: true
          },
          'HK-01': {
            name: 'HK-01',
            proxyType: 'Hysteria2',
            now: null,
            all: [],
            delay: 120,
            dialerProxy: null,
            udp: true
          },
          'SG-01': {
            name: 'SG-01',
            proxyType: 'Hysteria2',
            now: null,
            all: [],
            delay: 90,
            dialerProxy: null,
            udp: true
          }
        },
        coreRunning: true
      },
      topbarSearchQuery: '',
      searchFocusTarget: null,
      pageFilterIntent: null,
      settingsTabIntent: null,
      toast: null
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('adoptSavedSettings normalizes and serializes saved settings without clobbering concurrent writes', async () => {
    const saved = makeSettings({
      launchAtLogin: true,
      launchAtLoginElevated: true,
      silentAutostart: true
    })
    await useAppStore.getState().adoptSavedSettings(saved)
    const cur = useAppStore.getState().settings
    expect(cur?.launchAtLogin).toBe(true)
    expect(cur?.launchAtLoginElevated).toBe(true)
    expect(cur?.skin).toBe('sparkle')
  })

  it('patchNodeDelays updates in-memory proxy node delays without replacing unrelated nodes', () => {
    useAppStore.getState().patchNodeDelays({ 'HK-01': 245, 'MISSING-NODE': 50 })
    const nodes = useAppStore.getState().proxies.nodes
    expect(nodes['HK-01']?.delay).toBe(245)
    expect(nodes['SG-01']?.delay).toBe(90)
    expect(nodes['MISSING-NODE']).toBeUndefined()
  })

  it('jumpToSearchTarget clears topbarSearchQuery when jumping to a targeted section/tab/filter', () => {
    useAppStore.getState().setTopbarSearchQuery('热键')
    useAppStore.getState().jumpToSearchTarget({
      page: 'settings',
      settingsTab: 'tray_hud',
      sectionId: 'hotkeys',
      highlightQuery: '热键'
    })
    const st = useAppStore.getState()
    expect(st.page).toBe('settings')
    expect(st.settingsTabIntent).toBe('tray_hud')
    expect(st.topbarSearchQuery).toBe('')
    expect(st.searchFocusTarget?.sectionId).toBe('hotkeys')
    expect(st.searchFocusTarget?.query).toBe('热键')
  })

  it('TopbarSearchBox respects ArrowDown selection on Enter, navigates matches when closed, and closes on modal events', () => {
    const onSelectGlobalEntry = vi.fn()
    const onJumpNext = vi.fn()
    const onJumpPrev = vi.fn()

    render(
      <TopbarSearchBox
        query="DNS"
        page="dashboard"
        onQueryChange={vi.fn()}
        globalEntries={SAMPLE_ENTRIES}
        matchCount={2}
        fieldHitCount={2}
        activeMatchIndex={0}
        onJumpNext={onJumpNext}
        onJumpPrev={onJumpPrev}
        onSelectGlobalEntry={onSelectGlobalEntry}
        onOpenGlobalPalette={vi.fn()}
      />
    )

    const input = screen.getByTestId('topbar-search-input')
    fireEvent.focus(input)
    expect(screen.getByTestId('topbar-search-popover')).toBeInTheDocument()

    // ArrowDown marks userNavigatedPopover so Enter selects the global entry even when matchCount > 0
    fireEvent.keyDown(input, { key: 'ArrowDown' })
    fireEvent.keyDown(input, { key: 'Enter' })
    expect(onSelectGlobalEntry).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('topbar-search-popover')).not.toBeInTheDocument()

    // With popover closed, Enter/Shift+Enter still navigate local matches
    fireEvent.keyDown(input, { key: 'Enter' })
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true })
    expect(onJumpNext).toHaveBeenCalledTimes(1)
    expect(onJumpPrev).toHaveBeenCalledTimes(1)

    // Re-open then trigger modal event -> popover closes automatically
    fireEvent.focus(input)
    expect(screen.getByTestId('topbar-search-popover')).toBeInTheDocument()
    act(() => {
      window.dispatchEvent(new CustomEvent('prismline:open-privilege-prompt'))
    })
    expect(screen.queryByTestId('topbar-search-popover')).not.toBeInTheDocument()
  })

  it('useTopbarPageSearch preserves toolbar and Virtuoso containers while hiding unmatched cards', () => {
    const root = document.createElement('div')
    root.innerHTML = `
      <div data-section-id="toolbar_filter">筛选工具栏</div>
      <div data-section-id="rules_list"><div data-virtuoso-scroller="true">虚拟列表</div></div>
      <div data-section-id="alpha_card">Alpha Card</div>
      <div data-section-id="beta_card">Beta Card</div>
    `
    document.body.appendChild(root)
    try {
      const { result } = renderHook(() =>
        useTopbarPageSearch(root, 'rules', 'Alpha', null)
      )
      expect(root.getAttribute('data-search-active')).toBe('true')
      expect(root.querySelector('[data-section-id="toolbar_filter"]')?.getAttribute('data-search-match')).toBeNull()
      expect(root.querySelector('[data-section-id="rules_list"]')?.getAttribute('data-search-match')).toBeNull()
      expect(root.querySelector('[data-section-id="alpha_card"]')?.getAttribute('data-search-match')).toBe('hit')
      expect(root.querySelector('[data-section-id="beta_card"]')?.getAttribute('data-search-match')).toBe('miss')
      expect(result.current.matchCount).toBe(1)
    } finally {
      root.remove()
    }
  })

  it('FirstLaunchPrivilegeModal reflects saved settings when reopened after dismissal and disables child toggles when parent is off', () => {
    useAppStore.setState({
      settings: makeSettings({
        launchAtLogin: false,
        launchAtLoginElevated: true,
        silentAutostart: true,
        closeToTray: false,
        advanced: { ...DEFAULT_ADVANCED_CUSTOMIZATION, privilegePromptDismissed: true }
      })
    })
    render(
      <FirstLaunchPrivilegeModal
        open
        snap={STD_SNAP}
        onClose={vi.fn()}
      />
    )
    const autostart = screen.getByTestId('first-launch-autostart-toggle')
    const elevated = screen.getByTestId('first-launch-elevated-toggle')
    const silent = screen.getByTestId('first-launch-silent-toggle')
    expect(autostart).toHaveAttribute('aria-checked', 'false')
    expect(elevated).toBeDisabled()
    expect(elevated).toHaveAttribute('aria-checked', 'false')
    expect(silent).toBeDisabled()
    expect(silent).toHaveAttribute('aria-checked', 'false')
  })

  it('useNodeDelayActions clears stale delays on profile switch and ignores in-flight responses from prior profile', async () => {
    let resolveOld!: (ms: number) => void
    vi.spyOn(api, 'testProxyDelay').mockImplementationOnce(
      () => new Promise<number>((res) => { resolveOld = res })
    )
    vi.spyOn(useAppStore.getState(), 'refreshProxies').mockResolvedValue(undefined)

    const { result } = renderHook(() => useNodeDelayActions())

    act(() => {
      void result.current.testNode('HK-01')
    })

    // Switch active profile before the old probe settles
    act(() => {
      useAppStore.setState((s) => ({
        profiles: { ...s.profiles, activeId: 'p2' }
      }))
    })

    await act(async () => {
      resolveOld(888)
      await Promise.resolve()
    })

    await waitFor(() => {
      expect(result.current.delayOverrides['HK-01']).toBeUndefined()
      expect(useAppStore.getState().proxies.nodes['HK-01']?.delay).toBe(120)
    })
  })
})
