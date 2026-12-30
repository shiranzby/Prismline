import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CSelect } from '../components/CSelect'
import { FloatingWidget } from '../components/FloatingWidget'
import { PageSectionHost } from '../components/PageSectionHost'
import { LogsPage } from '../pages/Logs'
import { SettingsPage } from '../pages/Settings'
import { ToolboxPage } from '../pages/Toolbox'
import { TrafficStatsPage } from '../pages/TrafficStats'
import { api } from '../services/api'
import { useAppStore } from '../store/useAppStore'
import { normalizeAdvancedCustomization } from '../types/sparklex'

describe('R114 features & UX suite', () => {
  beforeEach(async () => {
    window.localStorage.clear()
    await useAppStore.getState().bootstrap()
    useAppStore.setState({ layoutEditMode: false, settingsTabIntent: null })
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('CSelect hides check icon by default and merges delay badge & action click', () => {
    const onAction = vi.fn()
    const onChange = vi.fn()
    render(
      <CSelect
        value="SG-HY2"
        ariaLabel="节点选择器"
        inferFlags
        mergeActionIntoBadge
        options={[
          {
            value: 'SG-HY2',
            label: 'SG|SG-HY2 · 新加坡',
            badge: '78ms',
            secondaryBadge: 'Hysteria2',
            onAction
          },
          {
            value: 'JP-HY2',
            label: 'JP|JP-HY2 · 日本',
            onAction
          }
        ]}
        onChange={onChange}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: '节点选择器' }))
    const delayBtn = screen.getByRole('button', { name: /SG-HY2.*重新测速/i })
    expect(delayBtn).toHaveTextContent('78ms')
    fireEvent.click(delayBtn)
    expect(onAction).toHaveBeenCalledTimes(1)
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getAllByText('Hysteria2').length).toBeGreaterThanOrEqual(2)
  })

  it('PageSectionHost supports hide/show toggle and reset in layoutEditMode', async () => {
    useAppStore.setState({ layoutEditMode: true })
    render(
      <PageSectionHost
        pageKey="test_r114"
        defs={[
          { id: 'alpha', label: '卡片甲' },
          { id: 'beta', label: '卡片乙' }
        ]}
        renderSection={(id) => <div>{id === 'alpha' ? '内容甲' : '内容乙'}</div>}
      />
    )
    expect(screen.getByTestId('page-layout-bar-test_r114')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('page-sec-toggle-test_r114-alpha'))
    await waitFor(() => {
      const adv = normalizeAdvancedCustomization(useAppStore.getState().settings?.advanced)
      const sec = adv.pageSections?.test_r114?.find((s) => s.id === 'alpha')
      expect(sec?.visible).toBe(false)
    })
  })

  it('TrafficStats renders dual-axis chart, wide search with /应用名, and column customizer', async () => {
    render(<TrafficStatsPage />)
    expect(await screen.findByPlaceholderText(/\/ 应用名/)).toBeInTheDocument()
    expect(screen.getByTestId('traffic-columns-customizer')).toBeInTheDocument()
    expect(screen.getByText(/下载量\/曲线/)).toBeInTheDocument()
  })

  it('Toolbox mounts RouteTraceCard and BandwidthSpeedtestCard', async () => {
    render(<ToolboxPage />)
    expect(await screen.findByTestId('toolbox-route-trace-card')).toBeInTheDocument()
    expect(screen.getByTestId('toolbox-speedtest-card')).toBeInTheDocument()
  })

  it('Logs renders crisp regex button, policy panel, archive modal, and scoped clear modal', async () => {
    render(<LogsPage />)
    const regexBtn = await screen.findByTestId('logs-regex-toggle')
    expect(regexBtn).toHaveTextContent('正则')
    expect(regexBtn).not.toHaveTextContent('.*')

    fireEvent.click(screen.getByTestId('logs-policy-btn'))
    expect(screen.getByTestId('logs-policy-panel')).toBeInTheDocument()

    fireEvent.click(screen.getByTestId('logs-archives-btn'))
    expect(await screen.findByTestId('logs-archive-modal')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '关闭弹窗' }))

    fireEvent.click(screen.getByTestId('logs-clear-btn'))
    expect(await screen.findByTestId('logs-clear-modal')).toBeInTheDocument()
  })

  it('Settings renders 6 tabs, custom icon uploader, tray/hud, update center mirrors, and backup lists', async () => {
    render(<SettingsPage />)
    expect(screen.getByRole('tab', { name: '常规与外观' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: '代理与网络' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: '托盘与悬浮窗' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: '内核与更新' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: '备份与同步' })).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: '关于与许可' })).toBeInTheDocument()
    expect(screen.getByTestId('settings-custom-icon-box')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: '托盘与悬浮窗' }))
    expect(await screen.findByTestId('tray-hud-settings-panel')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('tab', { name: '内核与更新' }))
    expect(await screen.findByTestId('update-center-panel')).toBeInTheDocument()
    const probeSpy = vi.spyOn(api, 'testGithubMirrors')
    fireEvent.click(screen.getByTestId('settings-probe-mirrors-btn'))
    await waitFor(() => expect(probeSpy).toHaveBeenCalledTimes(1))

    fireEvent.click(screen.getByRole('tab', { name: '备份与同步' }))
    expect(await screen.findByTestId('local-backup-list')).toBeInTheDocument()
    expect(screen.getByTestId('webdav-backup-list')).toBeInTheDocument()
    fireEvent.click(screen.getByTestId('webdav-list-btn'))
    await waitFor(() => {
      expect(screen.getByTestId('webdav-backup-list')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('tab', { name: '关于与许可' }))
    expect(await screen.findByTestId('settings-about-license-card')).toBeInTheDocument()
  })

  it('FloatingWidget toggles compact/full modes and opens custom right-click menu', async () => {
    render(<FloatingWidget />)
    const widget = await screen.findByTestId('floating-widget')
    expect(widget).toHaveAttribute('data-hud-mode', 'compact')
    fireEvent.click(screen.getByTestId('floating-widget-toggle-mode'))
    await waitFor(() => {
      expect(screen.getByTestId('floating-widget')).toHaveAttribute('data-hud-mode', 'full')
    })
    fireEvent.contextMenu(screen.getByTestId('floating-widget'))
    expect(await screen.findByTestId('floating-widget-context-menu')).toBeInTheDocument()
  })
})
