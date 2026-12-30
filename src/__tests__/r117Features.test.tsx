import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ContextMenuProvider } from '../components/ContextMenu'
import {
  FirstLaunchPrivilegeModal,
  shouldShowFirstLaunchPrivilegePrompt
} from '../components/FirstLaunchPrivilegeModal'
import { IpPureInspector } from '../components/IpPureInspector'
import { Layout } from '../components/Layout'
import { useNodeDelayActions } from '../hooks/useNodeDelayActions'
import { DashboardPage } from '../pages/Dashboard'
import { SettingsPage } from '../pages/Settings'
import { api } from '../services/api'
import { useAppStore } from '../store/useAppStore'
import {
  normalizeAdvancedCustomization,
  type AppSettings,
  type StartupPrivilegeSnapshot
} from '../types/sparklex'

function makePrivSnap(overrides: Partial<StartupPrivilegeSnapshot> = {}): StartupPrivilegeSnapshot {
  return {
    isElevated: false,
    integrityRid: 0x2000,
    integrityLabel: '标准权限 Medium (0x2000)',
    currentPid: 9999,
    exePath: 'C:\\Apps\\Prismline.exe',
    serviceInstalled: false,
    serviceRunning: false,
    servicePipeReachable: false,
    launchAtLogin: false,
    launchAtLoginElevated: false,
    silentAutostart: true,
    startMinimized: false,
    closeToTray: true,
    autoStartCore: true,
    autoRunBaselineAudit: true,
    hkcuRunRegistered: false,
    hkcuRunCommand: null,
    scheduledTaskRegistered: false,
    scheduledTaskCommand: null,
    registrationInSync: false,
    expectedArgs: '--autostart --silent',
    latestAuditAt: null,
    overlayConfigServerEnabled: false,
    overlayManagedEasytierEnabled: false,
    overlayTailscaleAutoStart: false,
    overlayNetworks: [],
    ...overrides
  }
}

describe('Prismline R117 features', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('useNodeDelayActions 真实并发执行测速并流式先行刷新已返回节点', async () => {
    await useAppStore.getState().bootstrap()
    const resolvers = new Map<string, (ms: number) => void>()
    const activeCalls: string[] = []
    let maxConcurrency = 0
    const delaySpy = vi.spyOn(api, 'testProxyDelay').mockImplementation((name) => {
      activeCalls.push(name)
      maxConcurrency = Math.max(maxConcurrency, activeCalls.length)
      return new Promise<number>((resolve) => {
        resolvers.set(name, (ms) => {
          const i = activeCalls.indexOf(name)
          if (i >= 0) activeCalls.splice(i, 1)
          resolve(ms)
        })
      })
    })
    vi.spyOn(api, 'getProxiesSnapshot').mockResolvedValue(useAppStore.getState().proxies)

    let apiRef!: ReturnType<typeof useNodeDelayActions>
    function Harness() {
      apiRef = useNodeDelayActions()
      return (
        <div>
          <span data-testid="delay-a">{apiRef.delayOverrides['Node-A'] ?? '-'}</span>
          <span data-testid="delay-b">{apiRef.delayOverrides['Node-B'] ?? '-'}</span>
        </div>
      )
    }

    const view = render(<Harness />)
    let pending!: Promise<void>
    act(() => {
      pending = apiRef.testGroup('Group-1', ['Node-A', 'Node-B', 'DIRECT'], { silent: true })
    })

    await waitFor(() => {
      expect(delaySpy).toHaveBeenCalledTimes(2)
      expect(maxConcurrency).toBe(2)
    })

    // Node-A finishes while Node-B is still pending -> UI updates immediately
    await act(async () => {
      resolvers.get('Node-A')?.(118)
      await Promise.resolve()
    })
    await waitFor(() => {
      expect(view.getByTestId('delay-a')).toHaveTextContent('118')
    })
    expect(view.getByTestId('delay-b')).toHaveTextContent('-')

    await act(async () => {
      resolvers.get('Node-B')?.(265)
      await pending
    })
    expect(view.getByTestId('delay-b')).toHaveTextContent('265')
    view.unmount()
  })

  it('DashboardPage 打开节点列表自动静默并发测速一次（冷却防抖），外部按钮触发整组并发测速', async () => {
    await useAppStore.getState().bootstrap()
    const origProxies = useAppStore.getState().proxies
    const customProxies = {
      coreRunning: true,
      groups: [
        {
          name: 'PROXY',
          groupType: 'Selector',
          now: 'HK-1',
          all: ['HK-1', 'SG-2', 'DIRECT'],
          icon: null,
          hidden: false
        }
      ],
      nodes: {
        'HK-1': { name: 'HK-1', proxyType: 'Hysteria2', now: null, all: [], delay: 90, dialerProxy: null, udp: true },
        'SG-2': { name: 'SG-2', proxyType: 'Hysteria2', now: null, all: [], delay: 140, dialerProxy: null, udp: true },
        DIRECT: { name: 'DIRECT', proxyType: 'Direct', now: null, all: [], delay: null, dialerProxy: null, udp: true }
      }
    }
    useAppStore.setState({ proxies: customProxies })
    vi.spyOn(api, 'getProxiesSnapshot').mockResolvedValue(customProxies)
    const delaySpy = vi.spyOn(api, 'testProxyDelay').mockResolvedValue(111)

    const dv = render(
      <ContextMenuProvider>
        <DashboardPage />
      </ContextMenuProvider>
    )
    try {
      const nodeWrap = await dv.findByTestId('overview-node-select')
      fireEvent.click(within(nodeWrap).getByRole('button'))
      await waitFor(() => {
        expect(delaySpy).toHaveBeenCalledWith('HK-1')
        expect(delaySpy).toHaveBeenCalledWith('SG-2')
      })
      expect(delaySpy).not.toHaveBeenCalledWith('DIRECT')
      expect(delaySpy).toHaveBeenCalledTimes(2)

      // Close and immediately re-open -> cooldown suppresses duplicate auto-test
      fireEvent.keyDown(document, { key: 'Escape' })
      fireEvent.click(within(nodeWrap).getByRole('button'))
      await new Promise((r) => setTimeout(r, 40))
      expect(delaySpy).toHaveBeenCalledTimes(2)
      fireEvent.keyDown(document, { key: 'Escape' })

      // Clicking external group concurrent test button explicitly bypasses auto-open cooldown
      fireEvent.click(dv.getByTestId('dashboard-group-concurrent-test-btn'))
      await waitFor(() => {
        expect(delaySpy).toHaveBeenCalledTimes(4)
      })
    } finally {
      dv.unmount()
      useAppStore.setState({ proxies: origProxies })
    }
  })

  it('FirstLaunchPrivilegeModal 判定逻辑与提权/保存/不再提示交互完整闭环', async () => {
    await useAppStore.getState().bootstrap()
    const baseSettings = useAppStore.getState().settings!
    const notDismissed: AppSettings = {
      ...baseSettings,
      advanced: { ...normalizeAdvancedCustomization(baseSettings.advanced), privilegePromptDismissed: false }
    }
    const dismissed: AppSettings = {
      ...baseSettings,
      advanced: { ...normalizeAdvancedCustomization(baseSettings.advanced), privilegePromptDismissed: true }
    }

    expect(shouldShowFirstLaunchPrivilegePrompt(null, makePrivSnap())).toBe(false)
    expect(shouldShowFirstLaunchPrivilegePrompt(dismissed, makePrivSnap())).toBe(false)
    expect(shouldShowFirstLaunchPrivilegePrompt(notDismissed, makePrivSnap({ isElevated: false }))).toBe(true)
    expect(
      shouldShowFirstLaunchPrivilegePrompt(
        notDismissed,
        makePrivSnap({ isElevated: true, launchAtLogin: false, launchAtLoginElevated: false, registrationInSync: false })
      )
    ).toBe(true)
    expect(
      shouldShowFirstLaunchPrivilegePrompt(
        notDismissed,
        makePrivSnap({ isElevated: true, launchAtLogin: true, launchAtLoginElevated: true, registrationInSync: true })
      )
    ).toBe(false)

    const applySpy = vi.spyOn(api, 'applyFirstLaunchPrivilegeSetup').mockResolvedValue(dismissed)
    const onClose = vi.fn()
    const mv = render(
      <FirstLaunchPrivilegeModal
        open
        snap={makePrivSnap({ isElevated: false })}
        onClose={onClose}
      />
    )
    expect(mv.getByTestId('first-launch-apply-admin-btn')).toBeInTheDocument()
    fireEvent.click(mv.getByTestId('first-launch-apply-admin-btn'))
    await waitFor(() => {
      expect(applySpy).toHaveBeenCalledWith(
        expect.objectContaining({ relaunchAsAdmin: true, launchAtLoginElevated: true })
      )
    })
    mv.unmount()

    const mv2 = render(
      <FirstLaunchPrivilegeModal
        open
        snap={makePrivSnap({ isElevated: true })}
        onClose={onClose}
      />
    )
    expect(mv2.getByTestId('first-launch-apply-elevated-btn')).toBeInTheDocument()
    fireEvent.click(mv2.getByTestId('first-launch-apply-elevated-btn'))
    await waitFor(() => {
      expect(applySpy).toHaveBeenCalledWith(
        expect.objectContaining({ relaunchAsAdmin: false })
      )
    })
    mv2.unmount()

    const saveSpy = vi.spyOn(api, 'saveSettings').mockResolvedValue(dismissed)
    useAppStore.setState({ settings: notDismissed })
    const mv3 = render(
      <FirstLaunchPrivilegeModal open snap={makePrivSnap({ isElevated: false })} onClose={onClose} />
    )
    fireEvent.click(mv3.getByTestId('first-launch-dismiss-btn'))
    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          advanced: expect.objectContaining({ privilegePromptDismissed: true })
        })
      )
    })
    mv3.unmount()
  })

  it('IpPureInspector 统一 text-[13px] 字号并收敛左侧信息栏与地图留白', () => {
    const view = render(
      <IpPureInspector
        data={{
          ip: '104.251.123.45',
          country: 'United States',
          countryCode: 'US',
          city: 'Phoenix',
          asn: 'AS14315',
          org: 'Example ISP',
          riskScore: 72,
          latitude: 33.45,
          longitude: -112.07
        }}
        showMap
        showExternalLink
      />
    )
    expect(view.getByTestId('ippure-ip-value').className).toContain('text-[13px]')
    expect(view.getByTestId('ippure-info-card').className).toContain('justify-between')
    expect(view.getByTestId('ippure-info-card').className).toContain('text-[13px]')
    expect(view.getByTestId('ippure-purity-meter').className).toContain('mt-auto')
    expect(view.getByTestId('ippure-split-layout').className).toContain(
      '@[540px]:grid-cols-[minmax(256px,1.02fr)_minmax(216px,0.98fr)]'
    )
    view.unmount()
  })

  it('TopbarSearchBox 支持本页实时过滤/字段高亮及点击展开全局搜索并跨页跳转', async () => {
    await useAppStore.getState().bootstrap()
    useAppStore.setState({ page: 'dashboard', topbarSearchQuery: '', searchFocusTarget: null })

    const view = render(
      <ContextMenuProvider>
        <Layout>
          <DashboardPage />
          {useAppStore.getState().page === 'settings' && <SettingsPage />}
        </Layout>
      </ContextMenuProvider>
    )

    const input = view.getByTestId('topbar-search-input')
    fireEvent.focus(input)
    expect(await screen.findByTestId('topbar-search-popover')).toBeInTheDocument()
    expect(screen.getByTestId('topbar-open-global-search-btn')).toBeInTheDocument()

    // Local filtering & field highlight on Dashboard
    fireEvent.change(input, { target: { value: 'IPv6' } })
    await waitFor(() => {
      expect(view.getByTestId('widget-core-guard').getAttribute('data-search-match')).toBe('hit')
      expect(view.getByTestId('widget-route-entry').getAttribute('data-search-match')).toBe('miss')
      expect(view.container.querySelector('[data-search-field-hit="true"]')).not.toBeNull()
    })

    // Global jump from popover to Settings -> 开机自启 clears topbarSearchQuery to avoid hiding target card
    fireEvent.change(input, { target: { value: '开机自启' } })
    const item = await screen.findByTestId('topbar-search-item-sec-settings-lifecycle')
    fireEvent.click(item)
    await waitFor(() => {
      expect(useAppStore.getState().page).toBe('settings')
      expect(useAppStore.getState().settingsTabIntent).toBe('tray_hud')
      expect(useAppStore.getState().topbarSearchQuery).toBe('')
    })

    // Re-enter query and open global CommandPalette with prefilled query
    fireEvent.change(input, { target: { value: '开机自启' } })
    fireEvent.focus(input)
    fireEvent.click(await screen.findByTestId('topbar-open-global-search-btn'))
    const pInput = await screen.findByTestId('command-palette-input')
    expect((pInput as HTMLInputElement).value).toBe('开机自启')
    fireEvent.keyDown(pInput, { key: 'Escape' })
    view.unmount()
  })
})
